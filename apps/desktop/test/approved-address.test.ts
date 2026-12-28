import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeIosDevice, startSim, type RunningSim } from '../../../packages/simulator/src/index.ts'
import type { AgentEventBody, Session, Settings } from '@shared/types'
import { deviceAt } from '@shared/endpoint'
import { Proposals, type ChangeContext } from '../src/main/agent/proposals'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import type { AgentTab, TabControl } from '../src/main/host/client'
import { analyze, GuardedRunner } from '../src/main/productivity/runner'
import { fakeTab, localControl } from './helpers'

/**
 * A card or a preview waits while its tab's session is edited to another address and reconnected. Two
 * sites can both have a core-sw1: what was approved for one never runs on the other.
 */
let sim: RunningSim
beforeAll(async () => {
  sim = await startSim({ device: makeIosDevice(), port: 0 })
})
afterAll(() => sim.close())

const settings = { get: () => ({ aiReadOnly: false, commandTimeoutMs: 5000, outputCapBytes: 512 * 1024 }) as Settings }

async function setup() {
  const { tab, client } = await fakeTab(sim.port)
  const audit = new AuditLog(openDb(':memory:'))
  const real = localControl(tab)
  let now: AgentTab = tab
  const ran: string[] = []
  const term = {
    ...real,
    get: () => now,
    prompt: (t: AgentTab) => real.prompt(t),
    mode: (t: AgentTab) => real.mode(t),
    exec: (...a: Parameters<TabControl['exec']>) => (ran.push(`${a[2]} ${a[1]}`), real.exec(...a))
  } as unknown as TabControl
  const edit = (s: Partial<Session>, hops?: string) => void (now = { ...tab, session: { ...tab.session, ...s }, ...(hops ? { hops } : {}) })
  return { tab, term, audit, edit, changes: () => ran.filter((r) => !r.startsWith('read ')), end: () => client.end() }
}

function proposals(t: Awaited<ReturnType<typeof setup>>, whileWaiting: () => void) {
  const p: Proposals = new Proposals({ term: t.term, settings, audit: t.audit, emit: (e: AgentEventBody) => {
    if (e.type === 'proposal') setTimeout(() => { whileWaiting(); p.decide(e.proposalId, true, 'user', 'core-sw1') })
  } })
  const ctx: ChangeContext = { runId: 'r1', tab: t.tab, signal: new AbortController().signal, report: () => ({ text: 'ran' }) }
  return { p, ctx }
}
const change = { commands: ['interface GigabitEthernet1/0/2', 'description x'], rationale: 'r', rollback: ['interface GigabitEthernet1/0/2', 'no description'], verify: [{ command: 'show clock', expect: 'x' }] }

describe('approved for one device, never run on another with its hostname', () => {
  it("Aira's change is refused once the tab is on another address, and says why", async () => {
    const t = await setup()
    const { p, ctx } = proposals(t, () => t.edit({ host: '10.9.9.9' }))
    const r = await p.proposeConfig(ctx, change)
    expect(r.text).toMatch(/^REFUSED: the connection is to another address or login than when this was proposed/)
    // Outside agents read this text: the new address is not in it.
    expect(r.text).not.toContain('10.9.9.9')
    expect(t.changes()).toEqual([])
    expect(t.audit.list().filter((x) => x.decision === 'refused')).toHaveLength(2)
    t.end()
  })
  it('a disruptive command too, though the typed hostname matches', async () => {
    const t = await setup()
    const { p, ctx } = proposals(t, () => t.edit({ port: 2222 }))
    const r = await p.proposeDisruptive(ctx, 'clear ip bgp *', 'resets BGP', {})
    expect(r.text).toMatch(/another address/)
    expect(t.changes()).toEqual([])
    t.end()
  })
  it('a jump host that is somewhere else now: refused', async () => {
    const t = await setup()
    const { p, ctx } = proposals(t, () => t.edit({}, '10.8.8.8:22'))
    expect((await p.proposeConfig(ctx, change)).text).toMatch(/^REFUSED: .*another address/)
    expect(t.changes()).toEqual([])
    t.end()
  })
  it('a shared credential that now signs in as another user: refused, a gateway can pick the device by it', async () => {
    const t = await setup()
    const tab: AgentTab = t.tab
    tab.login = 'admin@core-1'
    const { p, ctx } = proposals(t, () => { t.edit({}); t.term.get('')!.login = 'admin@core-2' })
    expect((await p.proposeConfig(ctx, change)).text).toMatch(/^REFUSED: .*another address or login/)
    expect(t.changes()).toEqual([])
    t.end()
  })
  it('a rename or a platform is the same device: the change goes in', async () => {
    const t = await setup()
    const { p, ctx } = proposals(t, () => t.edit({ name: 'renamed', notes: 'x' }))
    const r = await p.proposeConfig(ctx, change)
    expect(r.text).not.toMatch(/REFUSED/)
    expect(t.changes().length).toBeGreaterThan(0)
    t.end()
  })
  it('a snippet or a capture: the preview is for the address it was made at', async () => {
    const t = await setup()
    const runner = new GuardedRunner({ term: t.term, settings, audit: t.audit } as never)
    const a = analyze('iosxe', ['interface GigabitEthernet1/0/2', 'description x'])
    const at = deviceAt(t.tab)
    t.edit({ host: '10.9.9.9' })
    expect(await runner.run('t', a, { source: 'snippet', approved: true, hostname: 'core-sw1', at })).toMatchObject({ status: 'refused', reason: expect.stringMatching(/another address or login \(10\.9\.9\.9\) than at the preview/) })
    expect(t.changes()).toEqual([])
    t.edit({})
    expect(await runner.run('t', a, { source: 'snippet', approved: true, hostname: 'core-sw1', at })).toMatchObject({ status: 'ok' })
    t.end()
  })
})
