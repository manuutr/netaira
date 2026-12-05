import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { makeIosDevice, startSim, type RunningSim } from '../../../packages/simulator/src/index.ts'
import type { AgentEvent, Session, Settings } from '@shared/types'
import { environmentOf, isProduction, PRODUCTION_REASON } from '@shared/environment'
import { Agent } from '../src/main/agent/agent'
import { systemPrompt } from '../src/main/agent/system-prompt'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import { Repo } from '../src/main/db/repo'
import { SessionInput, SessionPatch } from '../src/main/ipc/schemas'
import { analyze } from '../src/main/productivity/runner'
import type { LlmProvider, TurnRequest, TurnResult, ChatMessage } from '../src/main/llm/types'
import type { SettingsService } from '../src/main/settings'
import { fakeTab, localControl } from './helpers'

vi.mock('electron', () => ({ MessageChannelMain: class {}, utilityProcess: {}, app: { getPath: () => '/tmp' }, BrowserWindow: {}, dialog: {}, ipcMain: {}, shell: {}, nativeImage: {}, protocol: {} }))

/**
 * Per-session environment (Production / Staging / Lab). Tags only tighten: Production makes every
 * automated send to the session read-only, whatever global read-only mode says.
 */

const RB = ['interface Gi1/0/2', 'shutdown']
const VF = [{ command: 'show interfaces status', expect: 'Gi1/0/2 connected' }]

class Scripted implements LlmProvider {
  readonly id = 'scripted'
  seen: ChatMessage[][] = []
  system = ''
  constructor(private script: { name: string; input: unknown }[][]) {}
  async turn(req: TurnRequest): Promise<TurnResult> {
    this.seen.push(structuredClone(req.messages))
    this.system = req.system ?? ''
    const step = this.script.shift()
    if (!step) {
      req.onText('Done.')
      return { message: { role: 'assistant', parts: [{ type: 'text', text: 'Done.' }] }, stop: 'end' }
    }
    return { message: { role: 'assistant', parts: step.map((c, i) => ({ type: 'tool_call' as const, id: `c${this.seen.length}_${i}`, name: c.name, input: c.input })) }, stop: 'tool_use' }
  }
  resultAfter(n: number): string {
    const p = this.seen[n]!.at(-1)!.parts[0]!
    return p.type === 'tool_result' ? p.content : ''
  }
}

let sim: RunningSim
beforeAll(async () => {
  sim = await startSim({ device: makeIosDevice(), port: 0 })
})
afterAll(() => sim.close())

async function run(script: { name: string; input: unknown }[][], session: Partial<Session>, prefs: Partial<Settings> = {}) {
  const { tab, client } = await fakeTab(sim.port, 24, session)
  const audit = new AuditLog(openDb(':memory:'))
  const provider = new Scripted(script)
  const settings = { get: () => ({ aiReadOnly: false, commandTimeoutMs: 5000, outputCapBytes: 512 * 1024, ...prefs }) } as unknown as SettingsService
  const done = new Promise<void>((resolve) => {
    const agent = new Agent({ term: localControl(tab), settings, audit, provider: async () => provider, emit: (e: AgentEvent) => e.type === 'done' && resolve() })
    agent.start({ tabId: 'tab-1', prompt: 'fix the uplink' })
  })
  await done
  client.end()
  return { provider, audit }
}

describe('Production: the assistant only reads', () => {
  it('a config proposal is refused before any card, with read-only mode off', async () => {
    const { provider, audit } = await run([[{ name: 'propose_config_change', input: { commands: ['interface Gi1/0/2', 'no shutdown'], rationale: 'bring uplink up', rollback: RB, verify: VF } }]], { options: { environment: 'production' } } as Partial<Session>)
    expect(provider.resultAfter(1)).toMatch(/^REFUSED: this session is tagged Production, so the assistant only reads there/)
    expect(audit.list().every((r) => r.decision === 'refused')).toBe(true)
    // The model is told up front.
    expect(provider.system).toMatch(/It is tagged Production: you only read here/)
  })

  it('a disruptive exec command is refused; reads still run', async () => {
    const { provider } = await run(
      [[{ name: 'run_show_command', input: { command: 'show clock', reason: 'time' } }], [{ name: 'run_show_command', input: { command: 'clear ip bgp *', reason: 'reset peers' } }]],
      { options: { environment: 'production' } } as Partial<Session>
    )
    expect(provider.resultAfter(1)).not.toMatch(/REFUSED|BLOCKED/)
    expect(provider.resultAfter(2)).toMatch(/^REFUSED: .*not run on a session tagged Production/)
  })

  it('Lab and Staging change nothing: the same proposal reaches the approval card', async () => {
    let proposed = false
    const { tab, client } = await fakeTab(sim.port, 24, { options: { environment: 'lab' } } as Partial<Session>)
    const provider = new Scripted([[{ name: 'propose_config_change', input: { commands: ['interface Gi1/0/2', 'no shutdown'], rationale: 'up', rollback: RB, verify: VF } }]])
    const settings = { get: () => ({ aiReadOnly: false, commandTimeoutMs: 5000, outputCapBytes: 512 * 1024 }) } as unknown as SettingsService
    await new Promise<void>((resolve) => {
      const agent: Agent = new Agent({
        term: localControl(tab),
        settings,
        audit: new AuditLog(openDb(':memory:')),
        provider: async () => provider,
        emit: (e: AgentEvent) => {
          if (e.type === 'proposal') {
            proposed = true
            agent.decide(e.proposalId, false)
          }
          if (e.type === 'done') resolve()
        }
      })
      agent.start({ tabId: 'tab-1', prompt: 'fix it' })
    })
    client.end()
    expect(proposed).toBe(true)
    expect(provider.system).toMatch(/It is tagged Lab\./)
  })

  it('global read-only stays the floor: a Lab tag never unlocks it', async () => {
    const { provider } = await run([[{ name: 'propose_config_change', input: { commands: ['interface Gi1/0/2', 'no shutdown'], rationale: 'up', rollback: RB, verify: VF } }]], { options: { environment: 'lab' } } as Partial<Session>, { aiReadOnly: true })
    expect(provider.resultAfter(1)).toMatch(/^REFUSED: the assistant is in read-only mode/)
  })
})

describe('the session host client refuses automated changes to a Production session, for every caller', () => {
  const session = (o: Partial<Session> = {}): Session => ({ id: 's', name: 'core', folderId: null, host: 'h', port: 22, protocol: 'ssh', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '', options: {}, tags: [], color: null, favorite: false, lastConnectedAt: null, ...o })

  it('config, disruptive and safety-net lines refused, reads go through; the tag is read as it is now', async () => {
    const { SessionHostClient } = await import('../src/main/host/client')
    let stored = session({ options: { environment: 'production' } })
    const repo = { getSession: () => stored }
    const c = new SessionHostClient(repo as never, { get: () => ({ aiReadOnly: false }) } as never, {} as never)
    const sent: string[] = []
    Object.assign(c as unknown as Record<string, unknown>, { key: 'k'.repeat(64), rpc: async (f: (id: number) => { spec: { command: string } }) => (sent.push(f(1).spec.command), { status: 'ok', output: '', durationMs: 0, bytes: 0 }) })
    ;(c as unknown as { tabs: Map<string, unknown> }).tabs.set('t', { tabId: 't', session: session(), wc: null })
    const tab = { tabId: 't', session: session() }
    const opts = { timeoutMs: 1000, capBytes: 1000 }
    expect((await c.exec(tab, 'interface Gi1/0/1', 'config', opts)).error).toBe(`refused: "interface Gi1/0/1" is a config command and ${PRODUCTION_REASON}`)
    expect((await c.exec(tab, 'reload', 'disruptive', opts)).error).toMatch(/tagged Production/)
    expect((await c.exec(tab, 'show clock', 'read', opts)).status).toBe('ok')
    // Like read-only mode: the safety net's own lines are refused too (Changes.act says why first).
    expect((await c.exec(tab, 'configure replace flash:archive-1 force', 'config', { ...opts, net: true })).error).toMatch(/tagged Production/)
    expect(sent).toEqual(['show clock'])
    // Untagged since: the next change goes.
    stored = session()
    expect((await c.exec(tab, 'interface Gi1/0/1', 'config', opts)).status).toBe('ok')
  })
})

describe('storage, schema, bulk edit, send-to-many preflight', () => {
  it('the editor and bulk edit set and clear it; unknown values are refused', () => {
    const repo = new Repo(openDb(':memory:'))
    const a = repo.saveSession({ name: 'a', folderId: null, host: 'h', port: 22, protocol: 'ssh', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '', options: { environment: 'staging', ssh: { useAgent: true } } })
    expect(environmentOf(repo.getSession(a.id))).toBe('staging')
    const b = repo.saveSession({ name: 'b', folderId: null, host: 'h2', port: 22, protocol: 'ssh', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '', options: {} })
    repo.bulkUpdate([a.id, b.id], { environment: 'production' })
    expect([a.id, b.id].map((id) => isProduction(repo.getSession(id)))).toEqual([true, true])
    // Other options are kept.
    expect(repo.getSession(a.id)!.options.ssh).toEqual({ useAgent: true })
    repo.bulkUpdate([a.id], { environment: null })
    expect(repo.getSession(a.id)!.options).toEqual({ ssh: { useAgent: true } })
    repo.bulkUpdate([b.id], { color: 'red' })
    expect(isProduction(repo.getSession(b.id))).toBe(true)

    const base = { name: 'x', folderId: null, host: 'h', port: 22, protocol: 'ssh', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '' }
    expect(SessionInput.parse({ ...base, options: { environment: 'lab' } }).options).toEqual({ environment: 'lab' })
    expect(() => SessionInput.parse({ ...base, options: { environment: 'prod' } })).toThrow()
    expect(SessionPatch.parse({ environment: null })).toEqual({ environment: null })
    expect(() => SessionPatch.parse({ environment: 'dev' })).toThrow()
  })

  it('a snippet or send-to-many preview says why a change is refused on Production', () => {
    const a = analyze('iosxe', ['interface Gi1/0/1', 'shutdown'], { readOnlyMode: PRODUCTION_REASON })
    expect(a.kind).toBe('refused')
    expect(a.reason).toContain('tagged Production')
    expect(analyze('iosxe', ['show clock'], { readOnlyMode: PRODUCTION_REASON }).kind).toBe('read')
  })

  it('the system prompt names the environment', () => {
    const s = (env?: string) => systemPrompt({ id: 's', name: 'core-sw1', host: 'h', platform: 'iosxe', options: env ? { environment: env } : {} } as unknown as Session)
    expect(s('production')).toMatch(/tagged Production/)
    expect(s('staging')).toMatch(/tagged Staging\./)
    expect(s()).not.toMatch(/tagged/)
  })
})
