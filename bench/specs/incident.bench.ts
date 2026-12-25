/**
 * An incident (docs/PERFORMANCE.md › Incident): 20 tabs with 10k lines each, one flooding out of
 * sight, Aira streaming an answer, on WebGL with Liquid Glass on and off, then again on a CPU
 * slowed by BENCH_THROTTLE (default 4). Typing latency in the visible tab, and frame times while the
 * palette, Aira, Settings and a new tab open. Each device is its own process (lib.ts `isolate`), and
 * the flood is checked before and after every measurement: a flood that ended would measure idle.
 */
import { expect, test, type Page } from '@playwright/test'
import { MOD } from '../../apps/desktop/e2e/fixtures'
import { fakeOllama } from '../../apps/desktop/test/fake-llm'
import { at60Hz, context, frameStats, installRecorder, lab, percentile, processMemory, record, rendererOf, runFlood } from '../lib'
import { installProbe, typeSamples, write } from '../typing'

const TABS = Number(process.env['BENCH_TABS'] ?? 20)
const LINES = Number(process.env['BENCH_TAB_LINES'] ?? 10_000)
const SAMPLES = Number(process.env['BENCH_LATENCY_SAMPLES'] ?? 100)
const REPS = Number(process.env['BENCH_CHROME_REPS'] ?? 5)
const THROTTLE = Number(process.env['BENCH_THROTTLE'] ?? 4)
/** The frames that count: from the key press until the surface has settled. */
const SETTLE_MS = 450

type Raw = { frames: number[]; long: number[]; loaf: number[] }
type Bench = { start: () => void; stop: () => Raw }

/** Aira's long answer: about 60 words a second for minutes. */
const ANSWER = Array.from({ length: 400 }, (_, i) => `- Step ${i + 1}: \`show interfaces status\` on the uplink, then compare **errors** with the far end.`).join('\n')

const VARIANTS = [
  { name: 'glass', renderer: 'webgl', glass: undefined },
  { name: 'no_glass', renderer: 'webgl', glass: 'off' },
  { name: 'dom', renderer: 'dom', glass: 'off' }
] as const

for (const v of VARIANTS) {
  test(`incident (${v.name})`, async () => {
    const llm = await fakeOllama()
    llm.route.fn = () => ({ text: ANSWER, tokenMs: 16 })
    const l = await lab({ isolate: true, renderer: v.renderer, glass: v.glass, env: v.renderer === 'webgl' ? { NETAIRA_GPU: '1' } : {} })
    const { page } = l
    try {
      await page.evaluate((url) => (window as unknown as { netaira: { settings: { update: (p: unknown) => Promise<unknown> } } }).netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b', aiReadOnly: true }), llm.url)
      await page.reload()
      await page.waitForFunction(() => performance.getEntriesByName('netaira:ready').length > 0)
      const glass = await page.evaluate(() => (window as unknown as { __netairaTest: { glass: () => boolean } }).__netairaTest.glass())
      expect(glass, 'Liquid Glass draws only in the glass variant').toBe(v.name === 'glass')

      const flooder = await l.open('core-sw1')
      await runFlood(page, flooder, `bench lines ${LINES} ansi`, LINES * 100)
      for (let i = 2; i < TABS; i++) await runFlood(page, await l.open('core-sw1'), `bench lines ${LINES} ansi`, LINES * 100)
      const tab = await l.open('dist-eos1')
      expect(await rendererOf(page, tab)).toBe(v.renderer)
      // What drew it: a hybrid machine may pick the other GPU, and the refresh rate bounds every frame time.
      context(`incident.${v.name}.gpu`, await page.evaluate(() => {
        const gl = document.createElement('canvas').getContext('webgl2')
        const ext = gl?.getExtension('WEBGL_debug_renderer_info')
        return gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'none'
      }))
      context(`incident.${v.name}.refresh_hz`, await page.evaluate(() => new Promise<number>((r) => {
        const at: number[] = []
        const f = (t: number) => (at.push(t) > 60 ? r(Math.round(1000 / ((at.at(-1)! - at[0]!) / (at.length - 1)))) : requestAnimationFrame(f))
        requestAnimationFrame(f)
      })))
      const mem = await processMemory(l.app)
      record({ id: `incident.${v.name}.total_mb`, value: mem.total, unit: 'MB', better: 'lower', note: `${TABS} tabs, no flood yet` })
      context(`incident.${v.name}.processes`, mem)

      await installRecorder(page)
      await page.evaluate((id) => {
        const w = window as unknown as { __flood: number; netaira: { term: { onData: (cb: (t: string, d: string) => void) => void } } }
        w.__flood = 0
        w.netaira.term.onData((t, d) => void (t === id && (w.__flood += d.length)))
      }, flooder)
      /** Characters of the flood parsed so far (received, less what still waits). */
      const flooded = () => page.evaluate((id) => {
        const t = (window as unknown as { __netairaTest: { raw: (id: string) => { _core: { _writeBuffer: { _pendingData: number } } }; feedWaiting?: (id: string) => number } }).__netairaTest
        return (window as unknown as { __flood: number }).__flood - t.raw(id)._core._writeBuffer._pendingData - (t.feedWaiting?.(id) ?? 0)
      }, flooder)
      const whileFlooding = async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
        const from = await flooded()
        const t0 = Date.now()
        const out = await fn()
        const now = await flooded()
        const mbps = (now - from) / 1024 / 1024 / ((Date.now() - t0) / 1000)
        expect(mbps, `the flood ran during ${what}`).toBeGreaterThan(0.05)
        // Still going afterwards (a slow renderer takes the flood in bursts, seconds apart).
        await expect.poll(flooded, { timeout: 20_000 }).toBeGreaterThan(now)
        record({ id: `incident.${v.name}.${what}.background_mb_per_s`, value: mbps, unit: 'MB/s', better: 'higher', info: true })
        return out
      }

      // Aira answers in her panel, beside the terminal.
      await page.keyboard.press(`${MOD}+I`)
      const composer = page.getByPlaceholder(/Ask about dist-eos1/)
      const running = page.getByText('Esc to stop').first()
      /** Aira is answering: ask again when her answer ended (a slow pass outlasts one). */
      const answering = async () => {
        if (await running.isVisible()) return
        await composer.fill('why is BGP down?')
        await composer.press('Enter')
        await expect(running).toBeVisible()
      }
      await answering()
      await expect(page.getByRole('log', { name: 'Assistant conversation' })).toContainText('Step 2')
      await write(page, flooder, 'bench flood 200000\r')
      await page.waitForTimeout(500)

      const term = page.locator('.xterm:visible').first()
      await term.click()
      await installProbe(page, tab)
      const cdp = await page.context().newCDPSession(page)
      for (const rate of [1, THROTTLE]) {
        await cdp.send('Emulation.setCPUThrottlingRate', { rate })
        await page.evaluate(() => void ((window as unknown as { __netairaTest: { glassFrames?: number[] } }).__netairaTest.glassFrames ?? []).splice(0))
        const p = `incident.${v.name}${rate === 1 ? '' : `.cpu${rate}x`}`
        const short = p.slice(`incident.${v.name}.`.length)
        const step = (s: string) => (short ? `${short}.${s}` : s)
        await answering()
        await term.click()
        await typeSamples(page, 5)
        const s = await whileFlooding(step('typing'), () => typeSamples(page, SAMPLES))
        const note = `n=${s.total.length}, another tab flooding, Aira answering`
        record({ id: `${p}.key_p50_ms`, value: percentile(s.total, 50), unit: 'ms', better: 'lower', note })
        record({ id: `${p}.key_p95_ms`, value: percentile(s.total, 95), unit: 'ms', better: 'lower', note })
        record({ id: `${p}.key_max_ms`, value: Math.max(...s.total), unit: 'ms', better: 'lower', note, info: true })
        record({ id: `${p}.key_recv_p50_ms`, value: percentile(s.recv, 50), unit: 'ms', better: 'lower', note: 'key → echo at the renderer', info: true })

        for (const [surface, open, close] of surfaces(page, l.open, TABS - 1)) {
          await answering()
          const passes = await whileFlooding(step(surface), async () => {
            const out: Raw[] = []
            for (let i = 0; i < REPS; i++) {
              await page.evaluate(() => (window as unknown as { __bench: Bench }).__bench.start())
              await open()
              await page.waitForTimeout(SETTLE_MS)
              out.push(await page.evaluate(() => (window as unknown as { __bench: Bench }).__bench.stop()))
              await close()
              await page.waitForTimeout(300)
            }
            return out
          })
          const f = frameStats({ frames: passes.flatMap((x) => at60Hz(x.frames)), long: passes.flatMap((x) => x.long), loaf: passes.flatMap((x) => x.loaf) })
          const n = `${REPS} opens, ${f.frames} frames, another tab flooding`
          record({ id: `${p}.${surface}.frame_p95_ms`, value: f.p95, unit: 'ms', better: 'lower', note: n })
          record({ id: `${p}.${surface}.frame_max_ms`, value: f.max, unit: 'ms', better: 'lower', note: n, info: true })
          record({ id: `${p}.${surface}.frames_over_20ms`, value: passes.flatMap((x) => x.frames).filter((x) => x > 20).length / REPS, unit: 'count', better: 'lower', note: 'frames over 20 ms, per opening', info: true })
          record({ id: `${p}.${surface}.dropped_frames_pct`, value: (100 * f.dropped) / (f.frames + f.dropped), unit: '%', better: 'lower', note: n, info: true })
        }
        if (v.name === 'glass') {
          const g = await page.evaluate(() => { const t = (window as unknown as { __netairaTest: { glass: () => boolean; glassFrames?: number[] } }).__netairaTest; return { on: t.glass(), ms: [...(t.glassFrames ?? [])] } })
          context(`${p}.still_on`, g.on)
          if (g.ms.length) {
            const n = `${g.ms.length} frames that drew glass, up to the step-down if there was one`
            record({ id: `${p}.glass_p50_ms`, value: percentile(g.ms, 50), unit: 'ms', better: 'lower', note: n, info: true })
            record({ id: `${p}.glass_p95_ms`, value: percentile(g.ms, 95), unit: 'ms', better: 'lower', note: n, info: true })
            record({ id: `${p}.glass_over_8ms_pct`, value: (100 * g.ms.filter((x) => x > 8).length) / g.ms.length, unit: '%', better: 'lower', note: n, info: true })
          }
        }
      }
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
      await write(page, flooder, '\x1e')
    } finally {
      await l.close()
      await llm.close()
    }
  })
}

type Surface = readonly [name: string, open: () => Promise<unknown>, close: () => Promise<unknown>]

function surfaces(page: Page, openTab: (name: string) => Promise<string>, typed: number): Surface[] {
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const aira = page.getByRole('button', { name: 'Toggle Aira', exact: true })
  return [
    ['palette', async () => { await page.keyboard.press(`${MOD}+K`); await expect(palette).toBeVisible() }, async () => { await page.keyboard.press('Escape'); await expect(palette).toBeHidden() }],
    ['settings', async () => { await page.keyboard.press(`${MOD}+Comma`); await expect(settings).toBeVisible() }, async () => { await page.keyboard.press('Escape'); await expect(settings).toBeHidden() }],
    // Aira is open while she answers: the opening is what counts, so each pass starts by closing her.
    ['aira', async () => { await page.keyboard.press(`${MOD}+I`); await expect(aira).toHaveAttribute('aria-pressed', 'false'); await page.waitForTimeout(SETTLE_MS); await page.evaluate(() => (window as unknown as { __bench: Bench }).__bench.start()); await page.keyboard.press(`${MOD}+I`); await expect(aira).toHaveAttribute('aria-pressed', 'true') }, async () => {}],
    // Back to the tab being typed in: each pass opens from the same place.
    ['new_tab', () => openTab('dist-eos1'), () => page.getByRole('tab').nth(typed).click()]
  ]
}
