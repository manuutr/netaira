import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { WatchEvent } from '@shared/device-reads'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import { GuardedRunner } from '../src/main/productivity/runner'
import { WatchService } from '../src/main/productivity/watch'
import { simHost, testSettings, type SimHost } from './fleet-helpers'

describe('watch a show command', () => {
  let host: SimHost
  beforeAll(async () => {
    host = await simHost([{ name: 'core-sw1', platform: 'iosxe' }])
  })
  afterAll(() => host.stop())

  const setup = async () => {
    const audit = new AuditLog(openDb(':memory:'))
    const events: WatchEvent[] = []
    const timers: (() => void)[] = []
    const owner = {}
    const watch = new WatchService({
      host,
      runner: new GuardedRunner({ term: host, settings: testSettings(), audit }),
      emit: (_o, e) => events.push(e),
      setTimer: (fn) => (timers.push(fn), timers.length),
      clearTimer: () => {}
    })
    // The user's open tab.
    const { tabId } = await host.openBackground('sess-core-sw1')
    const next = async () => {
      const n = events.length
      timers.shift()!()
      await expect.poll(() => events.length, { timeout: 10_000 }).toBeGreaterThan(n)
    }
    const first = async () => expect.poll(() => events.length, { timeout: 10_000 }).toBeGreaterThan(0)
    return { audit, events, watch, owner, tabId, next, first }
  }

  it('a tab on the address from before an edit is watched in the tab, never through the session', async () => {
    const { watch, owner, tabId, first } = await setup()
    const get = host.get.bind(host)
    host.get = (id) => { const t = get(id); return t && id === tabId ? { ...t, moved: true } : t }
    try {
      const opened = host.opened.length
      const req = { tabId, command: 'show interfaces status', intervalSec: 5 }
      await expect(watch.start(req, owner)).rejects.toThrow(/would read another device/)
      expect(host.opened.length).toBe(opened)
      expect(await watch.start({ ...req, inTab: true }, owner)).toMatchObject({ background: false })
      await first()
      watch.stopFor(owner)
    } finally {
      host.get = get
    }
  })

  it('reads on a background connection, reports the lines that changed, and is audited as watch', async () => {
    const { audit, events, watch, owner, tabId, next, first } = await setup()
    const opened = host.opened.length
    const info = await watch.start({ tabId, command: 'show interfaces status', intervalSec: 5 }, owner)
    expect(info).toMatchObject({ background: true, command: 'show interfaces status' })
    expect(host.opened.length).toBe(opened + 1)
    await first()
    expect(events[0]).toMatchObject({ status: 'ok', run: 1, changedCount: 0 })
    expect(events[0]!.output).toContain('Gi1/0/3')
    const i = host.sims[0]!.device.interfaces.find((x) => x.short === 'Gi1/0/3')!
    i.adminUp = false
    try {
      await next()
      const e = events.at(-1)!
      expect(e.run).toBe(2)
      expect(e.changedCount).toBe(2)
      expect(e.changed!.map((c) => c.op)).toEqual(['del', 'add'])
      expect(e.changed![1]!.text).toMatch(/Gi1\/0\/3.*disabled/)
      expect(e.addedLines!.map((n) => e.output!.split('\n')[n])).toEqual([expect.stringMatching(/Gi1\/0\/3.*disabled/)])
    } finally {
      i.adminUp = true
    }
    expect(watch.list(owner).map((w) => w.runs)).toEqual([2])
    expect(watch.list({})).toEqual([])
    const closed = host.closed.length
    watch.stop(info.id, owner)
    expect(events.at(-1)).toMatchObject({ done: true, reason: 'stopped' })
    expect(host.closed.length).toBe(closed + 1)
    expect(audit.list().map((r) => [r.source, r.kind, r.decision])).toEqual([['watch', 'read', 'executed'], ['watch', 'read', 'executed']])
    host.close(tabId)
  }, 30_000)

  it('untilChange: main ends the watch at the first changed read, with no window involved', async () => {
    const { events, watch, owner, tabId, next, first } = await setup()
    const info = await watch.start({ tabId, command: 'show interfaces status', intervalSec: 5, untilChange: true }, owner)
    expect(info.untilChange).toBe(true)
    await first()
    await next()
    expect(watch.list(owner)).toHaveLength(1)
    const i = host.sims[0]!.device.interfaces.find((x) => x.short === 'Gi1/0/3')!
    i.adminUp = false
    try {
      expect(events.some((e) => e.done)).toBe(false)
      await next()
      await expect.poll(() => events.at(-1)?.done, { timeout: 10_000 }).toBe(true)
    } finally {
      i.adminUp = true
    }
    expect(events.at(-2)!.changedCount).toBe(2)
    expect(events.at(-1)).toMatchObject({ done: true, reason: 'the output changed' })
    expect(watch.list(owner)).toEqual([])
    host.close(tabId)
  }, 30_000)

  it('show interfaces: rates from the counter difference between two reads; a filtered one gives a hint instead', async () => {
    const { events, watch, owner, tabId, next, first } = await setup()
    const i = host.sims[0]!.device.interfaces.find((x) => x.short === 'Gi1/0/5')!
    Object.assign(i, { crcRate: 600 })
    try {
      const info = await watch.start({ tabId, command: 'show interfaces', intervalSec: 5 }, owner)
      await first()
      expect(events[0]!.rates).toMatchObject({ state: 'waiting' })
      await new Promise((r) => setTimeout(r, 300))
      await next()
      const v = events.at(-1)!.rates!
      expect(v.state).toBe('ok')
      expect(v.intervalSec).toBeGreaterThan(0)
      const up = v.rows.find((r) => r.name === 'GigabitEthernet1/0/1')!
      expect(up.state).toBe('ok')
      expect(up.inBps).toBeGreaterThan(0)
      // Admin down: no traffic, no errors.
      expect(v.rows.find((r) => r.name === 'GigabitEthernet1/0/2')).toMatchObject({ state: 'ok', inBps: 0, outBps: 0 })
      expect(v.rows.find((r) => r.name === 'GigabitEthernet1/0/5')!.inErrors).toBeGreaterThan(0)
      watch.stop(info.id, owner)
      await watch.start({ tabId, command: 'show interfaces | include errors', intervalSec: 5 }, owner)
      const n = events.length
      await expect.poll(() => events.length, { timeout: 10_000 }).toBeGreaterThan(n)
      expect(events.at(-1)!.rates).toBeUndefined()
      expect(events.at(-1)!.ratesHint).toMatch(/unfiltered/)
      watch.stopFor(owner)
    } finally {
      Object.assign(i, { crcRate: undefined })
    }
    host.close(tabId)
  }, 30_000)

  it('refuses anything but a read before connecting, one watch per tab, and stops with its window', async () => {
    const { watch, owner, tabId, events } = await setup()
    const opened = host.opened.length
    await expect(watch.start({ tabId, command: 'reload', intervalSec: 5 }, owner)).rejects.toThrow(/Only read-only commands/)
    await expect(watch.start({ tabId, command: 'configure terminal', intervalSec: 5 }, owner)).rejects.toThrow(/Only read-only commands/)
    expect(host.opened.length).toBe(opened)
    await watch.start({ tabId, command: 'show clock', intervalSec: 5, inTab: true }, owner)
    // In the tab itself: no background connection.
    expect(host.opened.length).toBe(opened)
    await expect(watch.start({ tabId, command: 'show version', intervalSec: 5 }, owner)).rejects.toThrow(/already has a watch/)
    await expect.poll(() => events.length, { timeout: 10_000 }).toBeGreaterThan(0)
    watch.stopFor(owner)
    expect(events.at(-1)).toMatchObject({ done: true, reason: 'the window closed' })
    expect(watch.list(owner)).toEqual([])
    host.close(tabId)
  }, 30_000)

  it('ends when the tab it watches closes, and closes its background connection', async () => {
    const { watch, owner, tabId, events, first, next } = await setup()
    await watch.start({ tabId, command: 'show clock', intervalSec: 5 }, owner)
    await first()
    const closed = host.closed.length
    host.close(tabId)
    await next()
    expect(events.at(-1)).toMatchObject({ done: true, reason: 'the tab closed' })
    expect(host.closed.length).toBe(closed + 2)
    expect(watch.list(owner)).toEqual([])
  }, 30_000)
})

describe('watch normalisation', () => {
  it('ignores clocks and uptimes but reports a rising counter', async () => {
    const { normalizeOutput } = await import('@shared/output-diff')
    const a = 'Last input 00:00:01, output 00:00:02\n     12 input errors, 0 CRC\nuptime is 3 weeks, 2 days'
    const b = 'Last input 00:00:04, output 00:00:09\n     15 input errors, 0 CRC\nuptime is 3 weeks, 3 days'
    expect(normalizeOutput(a, { counters: true }).split('\n')[0]).toBe(normalizeOutput(b, { counters: true }).split('\n')[0])
    expect(normalizeOutput(a, { counters: true }).split('\n')[2]).toBe(normalizeOutput(b, { counters: true }).split('\n')[2])
    expect(normalizeOutput(a, { counters: true }).split('\n')[1]).not.toBe(normalizeOutput(b, { counters: true }).split('\n')[1])
    // Multi-device comparison keeps masking them.
    expect(normalizeOutput(a)).toBe(normalizeOutput(b))
  })
})
