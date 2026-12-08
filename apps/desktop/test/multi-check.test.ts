import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { partitionFindings, retryPhase, type ChangeReport, type CheckDiff, type MultiCheckDevice, type MultiCheckEvent, type MultiCheckState } from '@shared/device-reads'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import { parseSafe } from '../src/main/parse/safe'
import { registerParser } from '../src/main/productivity/parsers'
import { GuardedRunner } from '../src/main/productivity/runner'
import { excludedReason, MultiCheckService } from '../src/main/productivity/multi-check'
import { multiCheckTicket } from '../src/renderer/src/lib/device-ticket'
import { session, simHost, testSettings, type SimHost } from './fleet-helpers'

const diff = (over: Partial<CheckDiff>): CheckDiff => ({ id: 'interfaces', label: 'Interfaces', command: 'show interfaces status', outcome: 'same', mode: 'table', summary: [], added: [], removed: [], changed: [], ...over })
const report = (checks: CheckDiff[]): ChangeReport => {
  const s = { sessionId: 's', device: 'd', platform: 'iosxe', at: 0, checks: [] }
  return { before: s, after: s, checks, headline: checks.flatMap((c) => c.summary) }
}
const dev = (name: string, over: Partial<MultiCheckDevice> = {}): MultiCheckDevice => ({ sessionId: name, name, host: '127.0.0.1', platform: 'iosxe', status: 'done', phase: 'compare', ...over })

describe('check across devices: what goes where', () => {
  it('orders the devices worst first: gone, then changed, then new; no change last', () => {
    const quiet = dev('quiet', { report: report([diff({})]) })
    const added = dev('added', { report: report([diff({ outcome: 'changed', added: [['Gi1/0/9']] })]) })
    const changed = dev('changed', { report: report([diff({ outcome: 'changed', changed: [{ key: 'Gi1/0/3', changes: [] }] })]) })
    const gone = dev('gone', { report: report([diff({ outcome: 'changed', removed: [['10.0.0.2']] })]) })
    const failed = dev('failed', { status: 'failed' })
    const unread = dev('unread', { report: report([diff({ outcome: 'unreadable', afterFailed: true })]) })
    const notThere = dev('not-there', { report: report([diff({ outcome: 'unavailable' })]) })
    const p = partitionFindings([quiet, added, failed, changed, gone, unread, notThere])
    expect(p.findings.map((d) => d.name)).toEqual(['unread', 'gone', 'changed', 'added'])
    expect(p.same.map((d) => d.name)).toEqual(['quiet', 'not-there'])
  })

  it('never files a device with a check it could not compare under no change, even with a real change beside it', () => {
    const both = dev('both', { report: report([diff({ outcome: 'unreadable', afterFailed: true, label: 'Routing table' }), diff({ id: 'bgp', label: 'BGP peers', outcome: 'changed', summary: ['BGP peer 10.0.0.2: state Established → Idle'], changed: [{ key: '10.0.0.2', changes: [] }] })]) })
    const only = dev('only', { report: report([diff({ outcome: 'unreadable', reason: 'the before snapshot has no reading: timeout' })]) })
    expect(partitionFindings([both, only]).findings.map((d) => d.name)).toEqual(['both', 'only'])
    const md = multiCheckTicket({ id: 'x', checks: ['interfaces', 'bgp'], running: null, comparedAt: 1, devices: [both, only] })
    expect(md).not.toContain('**No change**')
    expect(md).toContain('Session: both')
    expect(md).toContain('BGP peer 10.0.0.2: state Established → Idle')
    expect(md).toContain('Session: only')
  })

  it('retries a failed before only until the first compare, and a failed compare only with a before', () => {
    const before = { sessionId: 's', device: 'd', platform: 'iosxe', at: 0, checks: [{ id: 'bgp' as const, label: 'BGP peers', command: 'x', status: 'ok' as const }] }
    expect(retryPhase(dev('a', { phase: 'before', status: 'failed' }), false)).toBe('before')
    // After Compare all a new before would baseline the changed state: never retaken.
    expect(retryPhase(dev('a', { phase: 'before', status: 'failed' }), true)).toBeUndefined()
    expect(retryPhase(dev('a', { phase: 'compare', status: 'failed' }), true)).toBeUndefined()
    expect(retryPhase(dev('a', { phase: 'compare', status: 'failed', before }), true)).toBe('compare')
    expect(retryPhase(dev('a', { phase: 'compare', status: 'stopped', before }), true)).toBe('compare')
    expect(retryPhase(dev('a', { phase: 'before', status: 'done', before: { ...before, checks: [{ ...before.checks[0]!, status: 'timeout' }] } }), false)).toBe('before')
    expect(retryPhase(dev('a', { phase: 'before', status: 'done', before }), false)).toBeUndefined()
    // Could not compare a check: retry; not available (no BGP on the box): not.
    expect(retryPhase(dev('a', { before, report: report([diff({ outcome: 'unreadable', afterFailed: true })]) }), true)).toBe('compare')
    // Not read before the change: reading again after it can't fix that.
    expect(retryPhase(dev('a', { before, report: report([diff({ outcome: 'unreadable' })]) }), true)).toBeUndefined()
    expect(retryPhase(dev('a', { before, report: report([diff({ outcome: 'unavailable' })]) }), true)).toBeUndefined()
    expect(retryPhase(dev('a', { excluded: 'telnet', status: 'idle', phase: undefined }), false)).toBeUndefined()
  })

  it('leaves out what cannot be read in the background, with the reason', () => {
    expect(excludedReason(session('a', 'iosxe', 22))).toBeUndefined()
    expect(excludedReason(session('a', 'auto', 22))).toMatch(/platform is not known/)
    expect(excludedReason(session('a', 'iosxe', 23, { protocol: 'telnet' }))).toMatch(/typed at the device/)
    expect(excludedReason(session('a', 'iosxe', 22, { credentialId: null }))).toMatch(/needs a typed sign-in/)
    expect(excludedReason(session('a', 'iosxe', 22, { ephemeral: true }))).toMatch(/quick-connect/)
  })

  it('copies Markdown for a ticket: findings by device, retries, no change, left out; device text literal and masked', () => {
    const st: MultiCheckState = {
      id: 'x',
      checks: ['interfaces'],
      running: null,
      beforeAt: Date.UTC(2026, 11, 8, 22, 0),
      comparedAt: Date.UTC(2026, 11, 8, 22, 30),
      devices: [
        dev('sw-quiet', { report: report([diff({})]) }),
        dev('sw-changed', { report: report([diff({ outcome: 'changed', summary: ['interface Gi1/0/3: status connected → disabled'], changed: [{ key: 'Gi1/0/3', changes: [{ column: 'STATUS', before: 'connected', after: 'disabled' }] }] })]) }),
        dev('sw-lost', { status: 'failed', reason: 'could not connect: timed out', retry: 'compare' }),
        dev('sw-telnet', { excluded: 'the sign-in is typed at the device', status: 'idle' }),
        dev('sw-secret', { report: report([diff({ outcome: 'changed', lines: [{ op: 'add', text: 'snmp-server community s3cr3t RO' }] })]) })
      ]
    }
    const md = multiCheckTicket(st)
    expect(md).toMatch(/^# Check across devices/)
    expect(md.indexOf('Session: sw-changed')).toBeLessThan(md.indexOf('Session: sw-secret'))
    expect(md).toContain('    ~ Gi1/0/3: status connected -> disabled')
    expect(md).toContain('**Not read or not compared**\n\n    sw-lost: could not connect: timed out')
    expect(md).toContain('**No change**\n\n    sw-quiet: Interfaces no change')
    expect(md).toContain('**Left out**\n\n    sw-telnet: the sign-in is typed at the device')
    expect(md).not.toContain('s3cr3t')
  })
})

describe('check across devices on simulated switches', () => {
  let host: SimHost
  beforeAll(async () => {
    registerParser((p, c, t, o) => parseSafe(p, c, t, o?.budgetMs, o?.budget))
    host = await simHost([{ name: 'sw-a', platform: 'iosxe' }, { name: 'sw-b', platform: 'iosxe' }, { name: 'sw-c', platform: 'eos' }])
  })
  afterAll(async () => {
    registerParser(null)
    await host.stop()
  })

  const setup = (failing = new Set<string>()) => {
    const audit = new AuditLog(openDb(':memory:'))
    const events: MultiCheckEvent[] = []
    const sessions = [...host.sessions, session('sw-telnet', 'iosxe', 23, { protocol: 'telnet' })]
    const svc = new MultiCheckService({
      runner: new GuardedRunner({ term: host, settings: testSettings(), audit }),
      host: { get: (id) => host.get(id), ownedBy: () => true, close: (id) => host.close(id), openBackground: (id, signal) => (failing.has(id) ? Promise.reject(new Error('connection refused')) : host.openBackground(id, signal)) },
      repo: { listSessions: () => sessions, listFolders: () => [], getSession: (id) => sessions.find((s) => s.id === id) },
      emit: (_o, e) => events.push(e)
    })
    const owner = {}
    const settle = async () => {
      for (let i = 0; i < 600 && svc.state(owner)?.running; i++) await new Promise((r) => setTimeout(r, 50))
      return svc.state(owner)!
    }
    const byName = (st: MultiCheckState, name: string) => st.devices.find((d) => d.name === name)!
    return { audit, events, svc, owner, settle, byName }
  }
  const targets = { sessions: ['sess-sw-a', 'sess-sw-b', 'sess-sw-c', 'sess-sw-telnet'] }

  it('takes before on every device, then reports the shut interface on that device only; read-only, audited, connections closed', async () => {
    const { audit, events, svc, owner, settle, byName } = setup()
    const opened = host.opened.length
    const closed = host.closed.length
    const started = svc.before({ targets, checks: ['interfaces', 'bgp'] }, owner)
    expect(started.running).toBe('before')
    expect(started.devices.find((d) => d.name === 'sw-telnet')?.excluded).toMatch(/typed at the device/)
    let st = await settle()
    for (const n of ['sw-a', 'sw-b', 'sw-c']) expect(byName(st, n)).toMatchObject({ status: 'done', phase: 'before' })
    expect(byName(st, 'sw-a').before?.checks.map((c) => c.id)).toEqual(['interfaces', 'bgp'])
    expect(events.some((e) => e.device?.status === 'reading')).toBe(true)

    const i = host.sims[1]!.device.interfaces.find((x) => x.short === 'Gi1/0/3')!
    i.adminUp = false
    try {
      svc.compare(owner)
      st = await settle()
    } finally {
      i.adminUp = true
    }
    expect(st.comparedAt).toBeDefined()
    const order = partitionFindings(st.devices).findings
    expect(order.map((d) => d.name)).toEqual(['sw-b'])
    expect(order[0]!.report!.headline[0]).toMatch(/^interface Gi1\/0\/3: status connected → disabled/)
    for (const n of ['sw-a', 'sw-c']) expect(byName(st, n).report!.checks.every((c) => c.outcome === 'same' || c.outcome === 'unavailable')).toBe(true)
    expect(st.devices.filter((d) => d.retry)).toEqual([])

    // Every read through the guard as a read, on record with the check's note; one connection per device per phase.
    const rows = audit.list()
    expect(rows.length).toBe(12)
    expect(rows.every((r) => r.source === 'change-check' && r.kind === 'read' && r.decision === 'executed')).toBe(true)
    expect(rows.every((r) => /check on 3 devices .*background connection/.test(r.reason))).toBe(true)
    expect(host.opened.length - opened).toBe(6)
    expect(host.closed.length - closed).toBe(6)
    expect(host.sent.filter((s) => s.kind !== 'read')).toEqual([])
    svc.discard(owner)
    expect(svc.state(owner)).toBeNull()
  }, 60_000)

  it('puts a device that could not be read in Retry these, and retries just that one', async () => {
    const failing = new Set(['sess-sw-c'])
    const { audit, svc, owner, settle, byName } = setup(failing)
    svc.before({ targets, checks: ['interfaces'] }, owner)
    let st = await settle()
    expect(byName(st, 'sw-c')).toMatchObject({ status: 'failed', retry: 'before', reason: 'could not connect: connection refused' })
    expect(audit.list().filter((r) => r.decision === 'error').map((r) => r.sessionName)).toEqual(['sw-c'])

    // Retry before the change: a before for that device only.
    failing.clear()
    svc.retry(owner)
    st = await settle()
    expect(byName(st, 'sw-c')).toMatchObject({ status: 'done', phase: 'before' })
    expect(byName(st, 'sw-c').retry).toBeUndefined()

    // Lost during compare: Retry these compares again (with the before it has).
    failing.add('sess-sw-a')
    svc.compare(owner)
    st = await settle()
    expect(byName(st, 'sw-a')).toMatchObject({ status: 'failed', phase: 'compare', retry: 'compare' })
    expect(byName(st, 'sw-b').report).toBeDefined()
    failing.clear()
    svc.retry(owner)
    st = await settle()
    expect(byName(st, 'sw-a')).toMatchObject({ status: 'done', phase: 'compare' })
    expect(byName(st, 'sw-a').report!.checks[0]!.outcome).toBe('same')
  }, 60_000)

  it('never takes a before after Compare all: a device with no before stays not compared', async () => {
    const failing = new Set(['sess-sw-b'])
    const { svc, owner, settle, byName } = setup(failing)
    svc.before({ targets, checks: ['interfaces'] }, owner)
    await settle()
    failing.clear()
    svc.compare(owner)
    const st = await settle()
    expect(byName(st, 'sw-b')).toMatchObject({ status: 'failed', phase: 'compare', reason: 'no before snapshot, so it was not compared' })
    expect(byName(st, 'sw-b').retry).toBeUndefined()
    expect(() => svc.retry(owner)).toThrow(/Nothing to retry/)
  }, 60_000)

  it('Stop ends the run: finished devices keep their snapshot, the others are stopped and can be retried', async () => {
    const slow = await simHost([{ name: 'slow-a', platform: 'iosxe' }, { name: 'slow-b', platform: 'iosxe' }], { connectDelayMs: 400 })
    try {
      const audit = new AuditLog(openDb(':memory:'))
      const svc = new MultiCheckService({ runner: new GuardedRunner({ term: slow, settings: testSettings(), audit }), host: { ...slow, ownedBy: () => true }, repo: { listSessions: () => slow.sessions, listFolders: () => [], getSession: (id) => slow.sessions.find((s) => s.id === id) }, emit: () => {} })
      const owner = {}
      svc.before({ targets: { sessions: slow.sessions.map((s) => s.id) }, checks: ['interfaces'] }, owner)
      expect(() => svc.compare(owner)).toThrow(/still reading/)
      svc.cancel(owner)
      for (let i = 0; i < 100 && svc.state(owner)?.running; i++) await new Promise((r) => setTimeout(r, 50))
      const st = svc.state(owner)!
      expect(st.devices.map((d) => d.status)).toEqual(['stopped', 'stopped'])
      expect(st.devices.every((d) => d.retry === 'before' && !d.before)).toBe(true)
      expect(slow.closed.length).toBe(slow.opened.length)
    } finally {
      await slow.stop()
    }
  }, 30_000)

  it('leaves out a device none of the chosen checks apply to', async () => {
    const { svc, owner, settle, byName } = setup()
    // SD-WAN health is FortiOS only.
    expect(() => svc.before({ targets, checks: ['sdwan'] }, owner)).toThrow(/with these checks/)
    svc.before({ targets: { sessions: ['sess-sw-a'] }, checks: ['interfaces'] }, owner)
    expect(byName(await settle(), 'sw-a').status).toBe('done')
  }, 30_000)

  it('refuses more than 32 devices that can be read', () => {
    const many = Array.from({ length: 33 }, (_, i) => session(`d${i}`, 'iosxe', 22))
    const svc = new MultiCheckService({ runner: {} as GuardedRunner, host: { get: () => undefined, ownedBy: () => false, close: () => {}, openBackground: () => Promise.reject(new Error('x')) }, repo: { listSessions: () => many, listFolders: () => [], getSession: () => undefined }, emit: () => {} })
    expect(() => svc.resolve({ sessions: many.map((s) => s.id) }, {})).toThrow(/33 devices; one check reads at most 32/)
    expect(svc.resolve({ sessions: many.slice(0, 32).map((s) => s.id) }, {}).devices).toHaveLength(32)
    // A tab of another window is not a target.
    expect(svc.resolve({ tabs: ['tab-other'] }, {}).devices).toEqual([])
  })
})
