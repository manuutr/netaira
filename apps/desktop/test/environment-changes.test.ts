import { describe, expect, it } from 'vitest'
import type { AgentEvent, Session } from '@shared/types'
import type { ExecResultMsg, PromptInfo } from '@shared/host-protocol'
import { Agent } from '../src/main/agent/agent'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import { Repo } from '../src/main/db/repo'
import { applyPayload, buildPayload, parsePayload } from '../src/main/backup/transfer'
import type { AgentTab, ExecKind, TabControl } from '../src/main/host/client'
import type { LlmProvider, TurnRequest, TurnResult } from '../src/main/llm/types'
import type { SettingsService } from '../src/main/settings'

/**
 * Production on a session with a change in flight: it behaves like read-only mode for that
 * session (Confirm and Roll back are refused with a clear message, whatever the platform), and a
 * tag set while the approval card waits wins over the approval. And the tag survives export/import.
 */

type Call = { name: string; input: unknown }
class Scripted implements LlmProvider {
  readonly id = 'scripted'
  results: string[] = []
  constructor(private script: Call[][]) {}
  async turn(req: TurnRequest): Promise<TurnResult> {
    const last = req.messages.at(-1)
    for (const p of last?.role === 'user' ? last.parts : []) if (p.type === 'tool_result') this.results.push(p.content)
    const step = this.script.shift()
    if (!step) return { message: { role: 'assistant', parts: [{ type: 'text', text: 'Done.' }] }, stop: 'end' }
    return { message: { role: 'assistant', parts: step.map((c, i) => ({ type: 'tool_call' as const, id: `c${i}${this.results.length}`, name: c.name, input: c.input })) }, stop: 'tool_use' }
  }
}

function control(platform: Session['platform'], hostname: string) {
  const session = { id: 's1', name: 'dev', host: '10.0.0.1', platform, options: {} } as unknown as Session
  const sent: { command: string; kind: ExecKind }[] = []
  let inConfig = false
  const current = (): PromptInfo => ({ mode: inConfig ? 'config' : 'exec', prompt: inConfig ? `${hostname}(config)#` : `${hostname}#`, hostname })
  const ctl: TabControl = {
    get: (id) => (id === 't1' ? ({ tabId: 't1', session } as AgentTab) : undefined),
    exec: async (_t, command, kind): Promise<ExecResultMsg> => {
      sent.push({ command, kind })
      if (command === 'configure terminal') inConfig = true
      else if (command === 'end') inConfig = false
      return { status: 'ok', output: '', durationMs: 1, bytes: 0 }
    },
    mode: async () => current().mode,
    prompt: async () => current()
  }
  return { ctl, sent, session }
}

function run(script: Call[][], ctl: TabControl, onEvent?: (e: AgentEvent, agent: Agent) => void) {
  const provider = new Scripted(script)
  const audit = new AuditLog(openDb(':memory:'))
  const events: AgentEvent[] = []
  const settings = { get: () => ({ aiReadOnly: false, commandTimeoutMs: 5000, outputCapBytes: 512 * 1024 }) } as unknown as SettingsService
  let agent!: Agent
  const done = new Promise<void>((resolve) => {
    agent = new Agent({ term: ctl, settings, audit, provider: async () => provider, emit: (e) => (events.push(e), onEvent?.(e, agent), e.type === 'done' && resolve()) })
  })
  agent.start({ tabId: 't1', prompt: 'go' })
  return { agent, provider, events, done, audit }
}

const proposalOf = (events: AgentEvent[]) => events.find((e): e is Extract<AgentEvent, { type: 'proposal' }> => e.type === 'proposal')!

describe('Production after the change was applied: Confirm and Roll back are refused, as in read-only mode', () => {
  it.each([
    ['IOS (rollback lines, no device net)', 'ios' as const, 'interface Gi0/1', ['interface Gi0/1', 'shutdown']],
    ['NX-OS (checkpoint net)', 'nxos' as const, 'interface Ethernet1/1', ['interface Ethernet1/1', 'shutdown']]
  ])('%s', async (_n, platform, intf, rollback) => {
    const { ctl, sent, session } = control(platform, 'r1')
    const r = run(
      [[{ name: 'propose_config_change', input: { commands: [intf, 'no shutdown'], rationale: 'x', rollback, verify: [{ command: 'show ip interface brief', expect: 'up' }] } }]],
      ctl,
      (e, agent) => {
        if (e.type === 'proposal') setTimeout(() => agent.decide(e.proposalId, true, 'user', 'r1'), 5)
      }
    )
    await r.done
    expect(sent.some((s) => s.command === 'no shutdown')).toBe(true)
    // Tagged Production now.
    session.options = { environment: 'production' }
    const before = sent.length
    const id = proposalOf(r.events).proposalId
    await expect(r.agent.changeAction(id, 'rollback')).rejects.toThrow(/tagged Production: Netaira sends nothing but show commands there, so it cannot roll back this change\. Remove the tag/)
    await expect(r.agent.changeAction(id, 'confirm')).rejects.toThrow(/cannot confirm this change/)
    expect(sent.slice(before)).toEqual([])
    expect(r.audit.list().some((a) => /tagged Production, so the roll back was not sent/.test(a.reason ?? ''))).toBe(true)
    // Untagged: the rollback goes.
    session.options = {}
    await r.agent.changeAction(id, 'rollback')
    // IOS types its rollback lines; NX-OS restores the checkpoint.
    expect(sent.slice(before).some((s) => s.kind !== 'read' && /shutdown|rollback running-config checkpoint/.test(s.command))).toBe(true)
  })
})

describe('tagged while the approval card waits', () => {
  it('the tag wins over the approval: nothing is applied', async () => {
    const { ctl, sent, session } = control('ios', 'r1')
    const r = run(
      [[{ name: 'propose_config_change', input: { commands: ['interface Gi0/1', 'no shutdown'], rationale: 'x', rollback: ['interface Gi0/1', 'shutdown'], verify: [{ command: 'show ip interface brief', expect: 'up' }] } }]],
      ctl,
      (e, agent) => {
        if (e.type === 'proposal') {
          session.options = { environment: 'production' }
          setTimeout(() => agent.decide(e.proposalId, true, 'user', 'r1'), 5)
        }
      }
    )
    await r.done
    expect(r.provider.results[0]).toMatch(/^REFUSED: the session was tagged Production before the approval/)
    expect(sent.filter((s) => s.kind !== 'read')).toEqual([])
  })
})

describe('the tag survives export and import', () => {
  it('an encrypted-export payload round trip keeps Production', async () => {
    const a = new Repo(openDb(':memory:'))
    a.saveSession({ name: 'edge', folderId: null, host: '10.0.0.9', port: 22, protocol: 'ssh', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '', options: { environment: 'production', ssh: { useAgent: true } } })
    const payload = parsePayload(JSON.parse(JSON.stringify(await buildPayload(a, false))))
    const b = new Repo(openDb(':memory:'))
    await applyPayload(b, payload, 'merge')
    const s = b.listSessions()
    expect(s.find((x) => x.name === 'edge')!.options).toEqual({ environment: 'production', ssh: { useAgent: true } })
  })
})
