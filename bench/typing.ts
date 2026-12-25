/** Typing probe shared by the latency and incident benches: key event → echo parsed → next frame. */
import type { Page } from '@playwright/test'

export async function installProbe(page: Page, tabId: string): Promise<void> {
  await page.evaluate((id) => {
    type Term = import('@xterm/xterm').Terminal
    type Key = { ch: string; t: number; recv?: number }
    const term = (window as unknown as { __netairaTest: { raw: (id: string) => Term } }).__netairaTest.raw(id)
    const api = (window as unknown as { netaira: { term: { onData: (cb: (t: string, d: string) => void) => void } } }).netaira.term
    const st = { samples: [] as number[], recv: [] as number[], parsed: [] as number[], pending: [] as Key[] }
    ;(window as unknown as { __lat: typeof st }).__lat = st
    // Capture phase: the browser's own event timestamp, before any app handler runs.
    window.addEventListener('keydown', (e) => e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && st.pending.push({ ch: e.key, t: e.timeStamp }), true)
    // When the echo reaches the renderer (port message).
    api.onData((t) => {
      const p = st.pending[0]
      if (t === id && p && p.recv === undefined) p.recv = performance.now()
    })
    term.onWriteParsed(() => {
      const p = st.pending[0]
      if (!p) return
      const b = term.buffer.active
      const line = b.getLine(b.baseY + b.cursorY)?.translateToString(true, 0, b.cursorX) ?? ''
      if (!line.endsWith(p.ch)) return
      st.pending.shift()
      const parsed = performance.now()
      requestAnimationFrame(() => {
        st.parsed.push(parsed - p.t)
        st.samples.push(performance.now() - p.t)
        st.recv.push((p.recv ?? performance.now()) - p.t)
      })
    })
  }, tabId)
}

export async function typeSamples(page: Page, n: number): Promise<{ total: number[]; recv: number[]; parsed: number[] }> {
  const letters = 'abcdefghijklmnopqrstuvwxyz'
  for (let i = 0; i < n; i++) {
    const before = await page.evaluate(() => (window as unknown as { __lat: { samples: number[] } }).__lat.samples.length)
    await page.keyboard.press(letters[i % 26]!)
    await page.waitForFunction((k) => (window as unknown as { __lat: { samples: number[] } }).__lat.samples.length > k, before, { timeout: 10_000 })
    // Keep the line short: clear it every 20 keys (Ctrl-U), out of band of the measurement.
    if (i % 20 === 19) {
      await page.keyboard.press('Control+u')
      await page.waitForTimeout(50)
    }
    await page.waitForTimeout(20)
  }
  await page.keyboard.press('Control+u')
  return page.evaluate((k) => {
    const st = (window as unknown as { __lat: { samples: number[]; recv: number[]; parsed: number[] } }).__lat
    return { total: st.samples.slice(-k), recv: st.recv.slice(-k), parsed: st.parsed.slice(-k) }
  }, n)
}

/** Type into any tab, seen or not. */
export const write = (page: Page, tab: string, d: string) =>
  page.evaluate(([id, data]) => (window as unknown as { netaira: { term: { write: (t: string, d: string) => void } } }).netaira.term.write(id, data), [tab, d] as const)
