/**
 * Input latency: a real key event (Playwright → Chromium input) → keystroke over the port → session
 * host → SSH → simulator echo → back → xterm parse → the next painted frame. Idle, and while another
 * tab floods (the session host and the renderer are shared by every tab). `recv` splits off the time
 * until the echo reaches the renderer (network + session host) from the render part.
 */
import { test } from '@playwright/test'
import { lab, percentile, record, rendererOf } from '../lib'
import { installProbe, typeSamples, write } from '../typing'

const SAMPLES = Number(process.env['BENCH_LATENCY_SAMPLES'] ?? 40)

for (const want of ['webgl', 'dom'] as const) {
  test(`input latency (${want})`, async () => {
    const l = await lab({ renderer: want, env: want === 'webgl' ? { NETAIRA_GPU: '1' } : {} })
    try {
      const flooder = await l.open()
      const tab = await l.open()
      const actual = await rendererOf(l.page, tab)
      await l.page.locator('.xterm:visible').first().click()
      await installProbe(l.page, tab)
      await typeSamples(l.page, 5) // warm-up
      const idle = await typeSamples(l.page, SAMPLES)
      const note = `renderer=${actual}, n=${idle.total.length}`
      record({ id: `latency.${want}.idle_p50_ms`, value: percentile(idle.total, 50), unit: 'ms', better: 'lower', note })
      record({ id: `latency.${want}.idle_p95_ms`, value: percentile(idle.total, 95), unit: 'ms', better: 'lower', note })
      record({ id: `latency.${want}.idle_max_ms`, value: Math.max(...idle.total), unit: 'ms', better: 'lower', note, info: true })
      record({ id: `latency.${want}.idle_recv_p50_ms`, value: percentile(idle.recv, 50), unit: 'ms', better: 'lower', note: 'key → echo at the renderer', info: true })
      record({ id: `latency.${want}.idle_parsed_p50_ms`, value: percentile(idle.parsed, 50), unit: 'ms', better: 'lower', note: 'key → echo parsed by xterm', info: true })
      // Another tab floods for the whole measurement.
      await write(l.page, flooder, 'bench flood 2000\r')
      await l.page.waitForTimeout(500)
      const busy = await typeSamples(l.page, SAMPLES)
      await write(l.page, flooder, '\x1e') // the IOS abort key stops the flood
      const n2 = `renderer=${actual}, other tab flooding, n=${busy.total.length}`
      record({ id: `latency.${want}.flood_other_tab_p50_ms`, value: percentile(busy.total, 50), unit: 'ms', better: 'lower', note: n2 })
      record({ id: `latency.${want}.flood_other_tab_p95_ms`, value: percentile(busy.total, 95), unit: 'ms', better: 'lower', note: n2 })
      record({ id: `latency.${want}.flood_other_tab_max_ms`, value: Math.max(...busy.total), unit: 'ms', better: 'lower', note: n2, info: true })
      record({ id: `latency.${want}.flood_other_tab_recv_p50_ms`, value: percentile(busy.recv, 50), unit: 'ms', better: 'lower', note: 'key → echo at the renderer', info: true })
    } finally {
      await l.close()
    }
  })
}
