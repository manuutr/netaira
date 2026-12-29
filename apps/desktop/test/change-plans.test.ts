import { describe, expect, it } from 'vitest'
import type { AgentEvent, Session } from '@shared/types'
import type { ExecResultMsg, PromptInfo } from '@shared/host-protocol'
import { Agent } from '../src/main/agent/agent'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import type { AgentTab, ExecKind, TabControl } from '../src/main/host/client'
import type { LlmProvider } from '../src/main/llm/types'
import type { SettingsService } from '../src/main/settings'
import { agentHandlers } from '../src/main/ipc/agent'
import { PlanRequest } from '../src/main/ipc/schemas'

/**
 * Plan a change (competitor gap G6): the user's own lines, rollback and verify run through the
 * same guard, policy, card, safety net and confirm/rollback as the assistant's changes, with no
 * model at all, audited as source "plan".
 */

/** A provider that must never be asked. */
const noModel: LlmProvider = {
  id: 'none',
  turn: () => {
    throw new Error('the model was called')
  }
}

function control(platform: Session['platform'], hostname = 'r1', extra: Partial<TabControl> = {}, options: Session['options'] = {}, fail?: string) {
  const session = { id: 's1', name: 'edge', host: '10.0.0.1', platform, options } as unknown as Session
  const sent: { command: string; kind: ExecKind }[] = []
  let inConfig = false
  const current = (): PromptInfo => ({ mode: inConfig ? 'config' : 'exec', prompt: inConfig ? `${hostname}(config)#` : `${hostname}#`, hostname })
  const ctl: TabControl = {
    get: (id) => (id === 't1' ? ({ tabId: 't1', session } as AgentTab) : undefined),
    exec: async (_t, command, kind): Promise<ExecResultMsg> => {
      sent.push({ command, kind })
      if (command === fail) return { status: 'error', output: '% Invalid input detected', durationMs: 1, bytes: 0, error: '% Invalid input detected' }
      if (/^configure terminal$/.test(command)) inConfig = true
      else if (command === 'end') inConfig = false
      const out = command === 'show interfaces description' ? 'Gi0/1  up  up  uplink-to-core' : ''
      return { status: 'ok', output: out, durationMs: 1, bytes: out.length }
    },
    mode: async () => current().mode,
    prompt: async () => current(),
    ...extra
  }
  return { ctl, sent, session }
}

function setup(ctl: TabControl, prefs: { aiReadOnly?: boolean } = {}, onEvent?: (e: AgentEvent, agent: Agent) => void) {
  const audit = new AuditLog(openDb(':memory:'))
  const events: AgentEvent[] = []
  const settings = { get: () => ({ aiReadOnly: false, commandTimeoutMs: 5000, outputCapBytes: 512 * 1024, ...prefs }) } as unknown as SettingsService
  let agent!: Agent
  let resolveDone!: () => void
  const done = new Promise<void>((r) => (resolveDone = r))
  agent = new Agent({
    term: ctl,
    settings,
    audit,
    provider: async () => noModel,
    emit: (e) => {
      events.push(e)
      onEvent?.(e, agent)
      if (e.type === 'done') resolveDone()
    }
  })
  return { agent, events, audit, done }
}

const approveOn = (ack?: string) => (e: AgentEvent, agent: Agent) => {
  if (e.type === 'proposal') setTimeout(() => agent.decide(e.proposalId, true, 'user', ack), 5)
}
const doneOf = (events: AgentEvent[]) => events.find((e): e is Extract<AgentEvent, { type: 'done' }> => e.type === 'done')
const proposalOf = (events: AgentEvent[]) => events.find((e): e is Extract<AgentEvent, { type: 'proposal' }> => e.type === 'proposal')
const lastChange = (events: AgentEvent[]) => events.filter((e): e is Extract<AgentEvent, { type: 'change' }> => e.type === 'change').at(-1)

const PLAN = {
  commands: ['interface Gi0/1', 'description uplink-to-core'],
  rollback: ['interface Gi0/1', 'no description'],
  verify: [{ command: 'show interfaces description', expect: 'Gi0/1 uplink-to-core' }],
  rationale: 'CHG-1042: label the uplink'
}

describe('a plan runs through the card and the safety net, with no model', () => {
  it('IOS: card marked as the user’s plan, applied, verify shown for the user, then rolled back by the rollback lines', async () => {
    const { ctl, sent } = control('ios')
    const r = setup(ctl, {}, approveOn())
    r.agent.runPlan('t1', PLAN)
    await r.done
    const card = proposalOf(r.events)!
    expect(card).toMatchObject({ authored: true, commands: PLAN.commands, rollback: PLAN.rollback, rationale: PLAN.rationale })
    expect(doneOf(r.events)!.error).toBeUndefined()
    expect(sent.map((s) => s.command)).toEqual(expect.arrayContaining(['configure terminal', 'interface Gi0/1', 'description uplink-to-core', 'end', 'show interfaces description']))
    const ch = lastChange(r.events)!
    expect(ch).toMatchObject({ phase: 'awaiting', actions: ['confirm', 'rollback'], message: expect.stringMatching(/^Your plan is applied\. Compare each check with what you expected/) })
    expect(ch.verify?.[0]).toMatchObject({ command: 'show interfaces description', status: 'ok', output: expect.stringContaining('uplink-to-core') })
    // Every row is the plan's, approved by the user; none says "agent".
    const rows = r.audit.list()
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.filter((a) => a.source !== 'safety-net').every((a) => a.source === 'plan')).toBe(true)
    // Nothing reached the assistant's conversation.
    expect((r.agent as unknown as { conversations: Map<string, unknown> }).conversations.get('t1')).toBeUndefined()

    const before = sent.length
    await r.agent.changeAction(card.proposalId, 'rollback')
    expect(sent.slice(before).map((s) => s.command)).toContain('no description')
    expect(lastChange(r.events)).toMatchObject({ phase: 'rolled-back' })
    expect((r.agent as unknown as { conversations: Map<string, unknown> }).conversations.get('t1')).toBeUndefined()
  })

  it('rollback lines are not typed on another address with the same hostname; back on its own, they are', async () => {
    const { ctl, sent, session } = control('ios')
    let host = '10.0.0.1'
    let login = 'svc-net'
    ctl.get = (id) => (id === 't1' ? ({ tabId: 't1', session: { ...session, host }, login } as AgentTab) : undefined)
    const r = setup(ctl, {}, approveOn())
    r.agent.runPlan('t1', PLAN)
    await r.done
    const id = proposalOf(r.events)!.proposalId
    const before = sent.length
    // The same address as another user: refused as well, but not said to be another device.
    login = 'svc-net2'
    await expect(r.agent.changeAction(id, 'rollback')).rejects.toThrow(/signs in as another user.*Check that it is the same device/)
    login = 'svc-net'
    host = '10.9.9.9'
    await expect(r.agent.changeAction(id, 'rollback')).rejects.toThrow(/on another address than when the change was approved/)
    expect(sent.length).toBe(before)
    expect(lastChange(r.events)).toMatchObject({ phase: 'awaiting', actions: ['confirm', 'rollback', 'by-hand'], message: expect.stringMatching(/by hand/) })
    host = '10.0.0.1'
    await r.agent.changeAction(id, 'rollback')
    expect(lastChange(r.events)).toMatchObject({ phase: 'rolled-back' })
  })

  it('rolled back by hand: offered once a rollback did not go through; sends nothing and is recorded as the user\u2019s word', async () => {
    const { ctl, sent, session } = control('ios')
    let host = '10.0.0.1'
    ctl.get = (id) => (id === 't1' ? ({ tabId: 't1', session: { ...session, host } } as AgentTab) : undefined)
    const r = setup(ctl, {}, approveOn())
    r.agent.runPlan('t1', PLAN)
    await r.done
    const id = proposalOf(r.events)!.proposalId
    const before = sent.length
    // Not a way around Roll back: refused until one was tried.
    await expect(r.agent.changeAction(id, 'by-hand')).rejects.toThrow(/Use Roll back first/)
    expect(lastChange(r.events)!.actions).toEqual(['confirm', 'rollback'])
    host = '10.9.9.9'
    await expect(r.agent.changeAction(id, 'rollback')).rejects.toThrow()
    await r.agent.changeAction(id, 'by-hand')
    expect(sent.length).toBe(before)
    expect(lastChange(r.events)).toMatchObject({ phase: 'rolled-back', actions: [], message: expect.stringMatching(/^Rolled back by hand, as .* reports\. Netaira sent nothing and did not check the device\.$/) })
    expect(r.audit.list().find((a) => a.decision === 'rolled-back')).toMatchObject({ reason: expect.stringMatching(/by hand/) })
    // Decided once.
    await expect(r.agent.changeAction(id, 'confirm')).rejects.toThrow(/no longer waiting/)
  })

  it('a line fails part way: the card says so; the run ends without a message written for a model', async () => {
    const { ctl, sent } = control('ios', 'r1', {}, {}, 'description b')
    const r = setup(ctl, {}, approveOn())
    r.agent.runPlan('t1', { commands: ['interface Gi0/1', 'description a', 'interface Gi0/2', 'description b'], rollback: ['interface Gi0/1', 'no description', 'interface Gi0/2', 'no description'], verify: [], rationale: '' })
    await r.done
    expect(doneOf(r.events)!.error).toBeUndefined()
    expect(lastChange(r.events)).toMatchObject({ partial: true, actions: expect.arrayContaining(['rollback']) })
    expect(JSON.stringify(r.events)).not.toMatch(/Do not tell the user|report_verification/)
    await r.agent.changeAction(proposalOf(r.events)!.proposalId, 'confirm')
    expect(sent.some((s) => s.command === 'description a')).toBe(true)
    expect((r.agent as unknown as { conversations: Map<string, unknown> }).conversations.get('t1')).toBeUndefined()
  })

  it('NX-OS: no rollback lines needed, the checkpoint net is armed; confirm keeps it', async () => {
    const { ctl, sent } = control('nxos', 'leaf1')
    const r = setup(ctl, {}, approveOn())
    r.agent.runPlan('t1', { commands: ['interface Ethernet1/1', 'description to-spine'], rollback: [], verify: [], rationale: '' })
    await r.done
    expect(doneOf(r.events)!.error).toBeUndefined()
    expect(proposalOf(r.events)!.net).toMatchObject({ kind: 'checkpoint' })
    expect(sent.some((s) => /^checkpoint netaira-/.test(s.command))).toBe(true)
    expect(lastChange(r.events)).toMatchObject({ phase: 'awaiting', message: 'Your plan is applied. Check the device, then confirm or roll back.' })
    await r.agent.changeAction(proposalOf(r.events)!.proposalId, 'confirm')
    expect(lastChange(r.events)).toMatchObject({ phase: 'confirmed' })
    expect((r.agent as unknown as { conversations: Map<string, unknown> }).conversations.get('t1')).toBeUndefined()
  })

  it('a disruptive line needs the typed hostname, as for the assistant', async () => {
    const { ctl, sent } = control('ios')
    const r = setup(ctl, {}, approveOn('r1'))
    r.agent.runPlan('t1', { commands: ['interface Gi0/1', 'shutdown'], rollback: ['interface Gi0/1', 'no shutdown'], verify: [], rationale: '' })
    await r.done
    expect(proposalOf(r.events)!.disruptive?.confirm).toBe('r1')
    expect(sent.some((s) => s.command === 'shutdown')).toBe(true)
  })
})

describe('a plan meets every gate an assistant change meets', () => {
  const refusedWith = async (ctl: TabControl, plan: typeof PLAN, prefs: { aiReadOnly?: boolean } = {}) => {
    const r = setup(ctl, prefs, approveOn())
    r.agent.runPlan('t1', plan)
    await r.done
    expect(proposalOf(r.events), doneOf(r.events)!.error).toBeUndefined()
    return { error: doneOf(r.events)!.error ?? '', audit: r.audit }
  }

  it('IOS without rollback lines: refused (no safety net, no undo)', async () => {
    const { ctl, sent } = control('ios')
    const { error } = await refusedWith(ctl, { ...PLAN, rollback: [] })
    expect(error).toMatch(/no safety net Netaira can arm, so the plan needs rollback lines/)
    expect(sent.filter((s) => s.kind !== 'read')).toEqual([])
  })

  it('read-only mode: refused, in words for the user', async () => {
    const { ctl, sent } = control('ios')
    const { error, audit } = await refusedWith(ctl, PLAN, { aiReadOnly: true })
    expect(error).toMatch(/^read-only mode is on, so Netaira sends no changes/)
    expect(error).not.toMatch(/assistant/)
    expect(sent).toEqual([])
    expect(audit.list().every((a) => a.source === 'plan' && a.decision === 'refused')).toBe(true)
  })

  it('a Production session: refused', async () => {
    const { ctl, sent } = control('ios', 'r1', {}, { environment: 'production' })
    const { error } = await refusedWith(ctl, PLAN)
    expect(error).toMatch(/tagged Production, so Netaira sends only show commands there\. Remove the tag/)
    expect(sent.filter((s) => s.kind !== 'read')).toEqual([])
  })

  it('a team-policy blocked line: blocked', async () => {
    const { ctl, sent } = control('ios', 'r1', { policyRules: { ios: ['description'] } } as Partial<TabControl>)
    const { error } = await refusedWith(ctl, PLAN)
    expect(error).toMatch(/"description uplink-to-core"/)
    expect(sent.filter((s) => s.kind !== 'read')).toEqual([])
  })

  it('a deny-listed or non-config line, and a verify command that is not a read: refused', async () => {
    const { ctl } = control('ios')
    expect((await refusedWith(ctl, { ...PLAN, verify: [{ command: 'clear counters', expect: 'x' }] })).error).toMatch(/verify command "clear counters" is not read-only/)
    expect((await refusedWith(ctl, { ...PLAN, rollback: ['reload'] })).error).toMatch(/rollback plan/)
  })

  it('unknown platform: refused', async () => {
    const { ctl } = control('' as Session['platform'])
    expect((await refusedWith(ctl, PLAN)).error).toMatch(/platform is unknown/)
  })

  it('one open change per device: a second plan waits for the first card', async () => {
    const { ctl } = control('ios')
    const r = setup(ctl, {}, approveOn())
    r.agent.runPlan('t1', PLAN)
    await r.done
    let done2!: () => void
    const p2 = new Promise<void>((res) => (done2 = res))
    const errors: string[] = []
    const off = r.events.length
    r.agent.runPlan('t1', { ...PLAN, commands: ['interface Gi0/2', 'description x'], rollback: ['interface Gi0/2', 'no description'] })
    await new Promise((res) => setTimeout(res, 50))
    for (const e of r.events.slice(off)) if (e.type === 'done') (errors.push(e.error ?? ''), done2())
    await p2
    expect(errors[0]).toMatch(/another change is still open on this device .*confirm or roll it back on its card first$/)
  })

  it('a running assistant on the tab: refused with a clear message', async () => {
    const { ctl } = control('ios')
    const r = setup(ctl)
    ;(r.agent as unknown as { runByTab: Map<string, string> }).runByTab.set('t1', 'busy')
    expect(() => r.agent.runPlan('t1', PLAN)).toThrow(/Aira is working on this session; wait for it to finish or stop it first/)
  })
})

describe('IPC', () => {
  it('checks the window owns the tab and the shape', async () => {
    const calls: unknown[] = []
    const handlers = agentHandlers({ runPlan: (tabId: string, plan: unknown) => (calls.push([tabId, plan]), { runId: 'r' }) } as never, (tabId) => tabId === 'mine')
    const ev = { sender: {} } as never
    const { schema, fn } = handlers['agent:plan']! as unknown as { schema: { parse: (x: unknown) => unknown }; fn: (a: unknown, e: unknown) => unknown }
    expect(() => fn(schema.parse({ tabId: 'other', ...PLAN }), ev)).toThrow(/not open in this window/)
    fn(schema.parse({ tabId: 'mine', ...PLAN }), ev)
    expect(calls).toEqual([['mine', PLAN]])
    expect(() => PlanRequest.parse({ tabId: 'mine', ...PLAN, extra: 1 })).toThrow()
  })
})
