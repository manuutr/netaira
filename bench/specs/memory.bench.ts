/**
 * Memory with 20 open tabs, each with 10k lines of scrollback: main, renderer and session host
 * RSS (Electron's app metrics; workingSetSize is RSS on Linux), plus the renderer's JS heap.
 * Also times the periodic scrollback save of all those tabs (renderer serialize + main encrypt).
 */
import { expect, test } from '@playwright/test'
import { context, installRecorder, frameStats, lab, processMemory, record, rendererOf, runFlood } from '../lib'

const TABS = Number(process.env['BENCH_TABS'] ?? 20)
const LINES = Number(process.env['BENCH_TAB_LINES'] ?? 10_000)

test(`memory: ${TABS} tabs × ${LINES} lines`, async () => {
  const l = await lab()
  try {
    const idle = await processMemory(l.app)
    record({ id: 'memory.idle.total_mb', value: idle.total, unit: 'MB', better: 'lower', note: 'no tabs', info: true })
    record({ id: 'memory.idle.main_mb', value: idle.main, unit: 'MB', better: 'lower', note: 'no tabs', info: true })
    record({ id: 'memory.idle.renderer_mb', value: idle.renderer, unit: 'MB', better: 'lower', note: 'no tabs', info: true })
    record({ id: 'memory.idle.session_host_mb', value: idle.host, unit: 'MB', better: 'lower', note: 'no tabs', info: true })
    record({ id: 'memory.idle.gpu_mb', value: idle.gpu, unit: 'MB', better: 'lower', note: 'no tabs', info: true })
    const tabs: string[] = []
    for (let i = 0; i < TABS; i++) {
      const id = await l.open()
      tabs.push(id)
      await runFlood(l.page, id, `bench lines ${LINES} ansi`, LINES * 100)
    }
    // Let GC and the host's buffers settle.
    await new Promise((r) => setTimeout(r, 5000))
    const m = await processMemory(l.app)
    const heap = await l.page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0)
    const note = `${TABS} tabs × ${LINES} lines`
    record({ id: 'memory.tabs.main_mb', value: m.main, unit: 'MB', better: 'lower', note })
    record({ id: 'memory.tabs.renderer_mb', value: m.renderer, unit: 'MB', better: 'lower', note })
    record({ id: 'memory.tabs.renderer_js_heap_mb', value: heap / 1024 / 1024, unit: 'MB', better: 'lower', note })
    record({ id: 'memory.tabs.session_host_mb', value: m.host, unit: 'MB', better: 'lower', note })
    record({ id: 'memory.tabs.gpu_mb', value: m.gpu, unit: 'MB', better: 'lower', note, info: true })
    record({ id: 'memory.tabs.total_mb', value: m.total, unit: 'MB', better: 'lower', note })
    record({ id: 'memory.tabs.per_tab_mb', value: (m.total - idle.total) / TABS, unit: 'MB', better: 'lower', note })
    context('memory.processes', m)
    // The same after a full collection: what is really held (the figures above include garbage, as a user sees).
    const cdp = await l.page.context().newCDPSession(l.page)
    await cdp.send('HeapProfiler.collectGarbage')
    await new Promise((r) => setTimeout(r, 2000))
    const held = await processMemory(l.app)
    record({ id: 'memory.tabs_gc.total_mb', value: held.total, unit: 'MB', better: 'lower', note: `${note}, after a full GC` })
    record({ id: 'memory.tabs_gc.renderer_mb', value: held.renderer, unit: 'MB', better: 'lower', note: `${note}, after a full GC` })
    const grid = await l.page.evaluate((ids) => {
      const t = (window as unknown as { __netairaTest: { raw: (id: string) => import('@xterm/xterm').Terminal } }).__netairaTest
      return ids.map((id) => ({ cols: t.raw(id).cols, lines: t.raw(id).buffer.active.length }))
    }, tabs)
    context('memory.grid', grid[0])
    // A smaller figure only counts with every line still there.
    for (const g of grid) expect(g.lines).toBeGreaterThanOrEqual(LINES)
    const renderers: Record<string, number> = {}
    for (const id of tabs) {
      const r = await rendererOf(l.page, id)
      renderers[r] = (renderers[r] ?? 0) + 1
    }
    context('memory.renderers', renderers)
    console.log('  renderers in use:', JSON.stringify(renderers))

    // The scrollback save that runs every 30 s, for every dirty tab at once (worst case: all dirty).
    await installRecorder(l.page)
    // Main's event loop while it encrypts and writes them (it serves every window's IPC).
    await l.app.evaluate(() => {
      const { monitorEventLoopDelay } = process.getBuiltinModule('node:perf_hooks') as typeof import('node:perf_hooks')
      const h = monitorEventLoopDelay({ resolution: 5 })
      h.enable()
      ;(globalThis as unknown as { __benchLoop: typeof h }).__benchLoop = h
    })
    const save = await l.page.evaluate(async () => {
      const b = (window as unknown as { __bench: { start: () => void; stop: () => { frames: number[]; long: number[] } } }).__bench
      b.start()
      const t0 = performance.now()
      window.dispatchEvent(new Event('netaira:bench:save-scrollback'))
      // Until every tab's save landed: a slower queue must not win by not finishing.
      const pending = () => (window as unknown as { __netairaTest: { pendingSaves: () => number } }).__netairaTest.pendingSaves()
      while (pending() && performance.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 50))
      if (pending()) throw new Error(`${pending()} scrollback saves never landed`)
      await new Promise((r) => setTimeout(r, 500))
      return { ms: performance.now() - t0 - 500, raw: b.stop() }
    })
    const mainLag = await l.app.evaluate(() => {
      const h = (globalThis as unknown as { __benchLoop: { disable: () => void; max: number } }).__benchLoop
      h.disable()
      return h.max / 1e6
    })
    record({ id: 'memory.save_all.main_loop_max_ms', value: mainLag, unit: 'ms', better: 'lower', note: 'main event-loop delay while the saves land' })
    const s = frameStats(save.raw)
    record({ id: 'memory.save_all.landed_ms', value: save.ms, unit: 'ms', better: 'lower', note: 'until every save landed', info: true })
    record({ id: 'memory.save_all.long_task_ms', value: s.longTaskMs, unit: 'ms', better: 'lower', note: `${TABS} tabs saved at once` })
    record({ id: 'memory.save_all.frame_max_ms', value: s.max, unit: 'ms', better: 'lower', note: `${TABS} tabs saved at once` })
    record({ id: 'memory.save_all.longest_task_ms', value: save.raw.long.length ? Math.max(...save.raw.long) : 0, unit: 'ms', better: 'lower', note: 'the longest single task' })
  } finally {
    await l.close()
  }
})
