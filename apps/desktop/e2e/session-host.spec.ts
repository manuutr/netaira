import { expect, test } from './fixtures'

test('a real show tech flood keeps the UI responsive (flow control end to end)', async ({ hop }) => {
  await hop.connect('core-sw1')
  await hop.page.keyboard.type('terminal length 0\r')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  // Measure renderer main-thread lag while ~4 MB flows device → session host → port → xterm.
  await hop.page.evaluate(() => {
    const w = window as unknown as { __lag: number[]; __lagTimer: number }
    w.__lag = []
    let last = performance.now()
    w.__lagTimer = window.setInterval(() => {
      const now = performance.now()
      w.__lag.push(now - last - 10)
      last = now
    }, 10)
  })
  // The same timer with nothing flowing: what the machine itself adds (a busy CPU, other test runs).
  await hop.page.waitForTimeout(1000)
  const idle = await hop.page.evaluate(() => {
    const w = window as unknown as { __lag: number[] }
    const s = [...w.__lag].sort((a, b) => a - b)
    w.__lag = []
    return s[Math.floor(s.length * 0.95)] ?? 0
  })
  const tail = () => hop.page.evaluate(() => (window as unknown as { __netairaTest: { tail: (n: number) => string } }).__netairaTest.tail(3))
  const t0 = Date.now()
  await hop.page.keyboard.type('show tech-support\r')
  // Output has started (the prompt is no longer last), then it ends back at the prompt.
  await expect.poll(tail, { timeout: 10_000, intervals: [20] }).not.toMatch(/core-sw1#\s*$/)
  await expect.poll(tail, { timeout: 30_000, intervals: [100] }).toMatch(/core-sw1#\s*$/)
  const ms = Date.now() - t0
  const lag = await hop.page.evaluate(() => {
    const w = window as unknown as { __lag: number[]; __lagTimer: number }
    clearInterval(w.__lagTimer)
    const s = [...w.__lag].sort((a, b) => a - b)
    return { p95: s[Math.floor(s.length * 0.95)] ?? 0, max: s.at(-1) ?? 0 }
  })
  const mbps = 4 / (ms / 1000)
  console.log(`show tech 4 MB in ${ms} ms (${mbps.toFixed(1)} MB/s); renderer lag p95 ${lag.p95.toFixed(0)} ms, max ${lag.max.toFixed(0)} ms (idle p95 ${idle.toFixed(0)} ms)`)
  test.info().annotations.push({ type: 'flood-e2e', description: `${mbps.toFixed(1)} MB/s, lag p95 ${lag.p95.toFixed(0)} ms` })
  // Target: <50 ms with GPU compositing (measured ~25 ms). Software compositing (WSL default, CI
  // under xvfb) adds paint stalls outside our code, so those runs get a looser budget.
  // The budget is for what the flood adds: the timer's own idle lag (other processes) comes on top.
  // Measured here: 18-65 ms under software compositing; 167-200 ms only with every core saturated
  // by other processes, which no budget can absorb (docs/BACKLOG.md › e2e hardening).
  const budget = Number(process.env['NETAIRA_LAG_BUDGET_MS'] ?? (process.env['NETAIRA_GPU'] === '1' ? 50 : 150))
  expect(lag.p95).toBeLessThan(budget + idle)
  // Typing still works right after the flood.
  await hop.page.keyboard.type('show clock\r')
  await expect.poll(hop.termText).toMatch(/UTC[\s\S]*core-sw1#\s*$/)
})

test('session host crash: tabs reconnect on their own', async ({ hop }) => {
  await hop.connect('core-sw1')
  await hop.app.evaluate(() => (globalThis as unknown as { __netairaHost: { crashForTest(): void } }).__netairaHost.crashForTest())
  // The same xterm gets a fresh connection: a second login banner/prompt appears after the restart.
  await expect.poll(async () => ((await hop.termText()).match(/core-sw1#/g) ?? []).length, { timeout: 20_000 }).toBeGreaterThan(1)
  await hop.page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Cisco IOS[\s\S]*core-sw1#\s*$/)
})

test('closing a hidden tab that still has output waiting saves that output with its history', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('terminal length 0\r')
  await expect.poll(hop.termText).toMatch(/length 0[\s\S]*core-sw1#\s*$/)
  await hop.connect('dist-eos1')
  // The flood starts with the tab already hidden: started before, it was at times over by then.
  // Close it in the same turn its queue is seen to be long, noting what reaches the terminal from then on.
  const seen = await page.evaluate(async () => {
    type Term = { write: (d: string, cb?: () => void) => void }
    const w = window as unknown as { __netairaTest: { tabs: () => string[]; raw: (id: string) => Term; feedWaiting: (id: string) => number }; __after: string }
    const t = w.__netairaTest
    const id = t.tabs()[0]!
    window.netaira.term.write(id, 'show tech-support\r')
    for (let i = 0; t.feedWaiting(id) < 200_000; i++) {
      if (i > 2000) throw new Error('the hidden tab never fell behind')
      await new Promise((r) => setTimeout(r, 5))
    }
    const term = t.raw(id)
    const write = term.write.bind(term)
    w.__after = ''
    term.write = (d, cb) => { w.__after += d; write(d, cb) }
    const waiting = t.feedWaiting(id)
    document.querySelector<HTMLElement>('[data-tab-close]')!.click()
    return waiting
  })
  const plain = (s: string) => s.replace(/\x1b\[[\d;?]*[a-zA-Z]/g, '')
  await expect(page.getByRole('tab')).toHaveCount(1)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __after: string }).__after.length)).toBeGreaterThanOrEqual(seen)
  const last = plain(await page.evaluate(() => (window as unknown as { __after: string }).__after)).split(/\r?\n/).slice(-6, -1).join('\n').trim()
  expect(last.length).toBeGreaterThan(10)
  await expect
    .poll(async () => plain(await page.evaluate(async () => {
      const s = (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'core-sw1')!
      return (await window.netaira.scrollback.load(s.id))?.data ?? ''
    })).replace(/\r/g, '').slice(-2000).includes(last))
    .toBe(true)
})
