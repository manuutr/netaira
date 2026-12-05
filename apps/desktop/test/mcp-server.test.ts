import { afterEach, describe, expect, it } from 'vitest'
import { request } from 'node:http'
import type { AgentEvent, Session, Settings } from '@shared/types'
import type { ExecResultMsg, PromptInfo } from '@shared/host-protocol'
import { NO_LOCKS, type PolicyLocks } from '@shared/policy'
import { Agent } from '../src/main/agent/agent'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import type { AgentTab, ExecKind, TabControl } from '../src/main/host/client'
import type { LlmProvider } from '../src/main/llm/types'
import type { SettingsService } from '../src/main/settings'
import { McpService, CALLS_PER_MINUTE } from '../src/main/mcp/service'
import { gate } from '../src/main/mcp/server'
import { locksOf, FAIL_CLOSED } from '../src/main/policy/policy'

/**
 * Agent access (G3): the local MCP server, over real HTTP on 127.0.0.1. Outside agents reach only
 * open tabs, through the same guard, policy, cards and audit as Aira; nothing reaches it without the
 * token, from a web page, or under a policy that limits where assistant data goes.
 */

const noModel: LlmProvider = { id: 'none', turn: () => Promise.reject(new Error('the model was called')) }

function world(opts: { platform?: Session['platform']; options?: Session['options']; prefs?: Partial<Settings>; locks?: PolicyLocks } = {}) {
  const session = { id: 's1', name: 'core-sw1', host: '10.0.0.1', platform: opts.platform ?? 'iosxe', options: opts.options ?? {} } as unknown as Session
  const sent: { command: string; kind: ExecKind }[] = []
  let inConfig = false
  const current = (): PromptInfo => ({ mode: inConfig ? 'config' : 'exec', prompt: inConfig ? 'core-sw1(config)#' : 'core-sw1#', hostname: 'core-sw1' })
  const ctl: TabControl = {
    get: (id) => (id === 't1' ? ({ tabId: 't1', session } as AgentTab) : undefined),
    exec: async (_t, command, kind): Promise<ExecResultMsg> => {
      sent.push({ command, kind })
      if (command === 'configure terminal') inConfig = true
      else if (command === 'end') inConfig = false
      const out = command === 'show clock' ? '*10:00:00.000 UTC Sat Dec 5 2026' : command.startsWith('show archive') ? 'The next archive file will be named flash:archive/core-sw1-2\n 1   flash:archive/core-sw1-1 <- Most Recent' : ''
      return { status: 'ok', output: out, durationMs: 1, bytes: out.length }
    },
    mode: async () => current().mode,
    prompt: async () => current()
  }
  const prefs: Settings = { aiReadOnly: false, commandTimeoutMs: 5000, outputCapBytes: 512 * 1024, mcpServer: true, mcpPort: 0, ...opts.prefs } as Settings
  const settings = { get: () => prefs } as unknown as SettingsService
  const audit = new AuditLog(openDb(':memory:'))
  const events: AgentEvent[] = []
  const agent: Agent = new Agent({ term: ctl, settings, audit, provider: async () => noModel, emit: (e) => events.push(e) })
  const kv = new Map<string, string>()
  let copied = ''
  let locks = opts.locks ?? NO_LOCKS
  const mcp = new McpService({
    repo: { getSetting: (k) => kv.get(k), setSetting: (k, v) => void (v === null ? kv.delete(k) : kv.set(k, v)) },
    settings,
    locks: () => locks,
    tabs: () => [{ tabId: 't1', session }],
    call: (tabId, name, input, signal) => agent.mcpCall(tabId, name, input, signal),
    maskedName: (tabId) => agent.maskedName(tabId),
    version: '1.8.5',
    copy: (t) => (copied = t)
  })
  const token = () => /Bearer ([A-Za-z0-9_-]+)/.exec(copied)![1]!
  return { mcp, agent, sent, events, audit, session, prefs, token, kv, setLocks: (l: PolicyLocks) => (locks = l) }
}

let open: McpService[] = []
afterEach(async () => {
  for (const m of open) await m.stop()
  open = []
})

async function started(w: ReturnType<typeof world>) {
  w.mcp.newToken('claude')
  await w.mcp.sync()
  open.push(w.mcp)
  const st = w.mcp.status()
  expect(st.listening, st.error ?? '').toBe(true)
  return st.port
}

function post(port: number, body: unknown, headers: Record<string, string> = {}, onReq?: (r: ReturnType<typeof request>) => void): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const data = typeof body === 'string' ? body : JSON.stringify(body)
    const r = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } }, (res) => {
      let t = ''
      res.on('data', (c) => (t += c))
      res.on('end', () => resolve({ status: res.statusCode!, json: t ? JSON.parse(t) : null }))
    })
    r.on('error', reject)
    onReq?.(r)
    r.end(data)
  })
}

const rpc = (method: string, params: unknown = {}, id = 1) => ({ jsonrpc: '2.0', id, method, params })
const call = (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args })
const text = (r: { json: any }) => r.json.result.content[0].text as string

describe('the listener lets nothing in without the token, from a web page, or off loopback', () => {
  it('token, Host, Origin, method, content type, protocol version, batches', async () => {
    const w = world()
    const port = await started(w)
    const auth = { Authorization: `Bearer ${w.token()}` }
    expect((await post(port, rpc('ping'))).status).toBe(401)
    expect((await post(port, rpc('ping'), { Authorization: 'Bearer ' + 'x'.repeat(43) })).status).toBe(401)
    expect((await post(port, rpc('ping'), { ...auth, Origin: 'https://evil.example' })).status).toBe(403)
    expect((await post(port, rpc('ping'), { ...auth, Host: 'evil.example:' + port })).status).toBe(403)
    expect((await post(port, rpc('ping'), { ...auth, 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await post(port, rpc('ping'), { ...auth, 'MCP-Protocol-Version': '1999-01-01' })).status).toBe(400)
    expect((await post(port, [rpc('ping')], auth)).status).toBe(400)
    expect((await post(port, '{not json', auth)).status).toBe(400)
    const ok = await post(port, rpc('ping'), { ...auth, 'MCP-Protocol-Version': '2025-06-18' })
    expect(ok).toMatchObject({ status: 200, json: { jsonrpc: '2.0', id: 1, result: {} } })
    // A notification: 202, no body.
    expect((await post(port, { jsonrpc: '2.0', method: 'notifications/initialized' }, auth)).status).toBe(202)
    // A new token cuts the old one off at once.
    const old = w.token()
    w.mcp.newToken('json')
    expect((await post(port, rpc('ping'), { Authorization: `Bearer ${old}` })).status).toBe(401)
    expect((await post(port, rpc('ping'), { Authorization: `Bearer ${w.token()}` })).status).toBe(200)
    // Only the digest is stored.
    expect([...w.kv.values()].join()).not.toContain(w.token())
  })

  it('gate(): GET is 405, another path is 404', () => {
    expect(gate({ method: 'GET', url: '/mcp', headers: { host: '127.0.0.1:1', authorization: 'Bearer ' + 'a'.repeat(43) } }, null)).toMatchObject({ ok: false, status: 401 })
    expect(gate({ method: 'POST', url: '/other', headers: { host: '127.0.0.1:1' } }, null)).toMatchObject({ ok: false, status: 404 })
  })
})

describe('the protocol', () => {
  it('initialize, tools/list (no approve, confirm or rollback tool), list_sessions', async () => {
    const w = world({ options: { environment: 'staging' } })
    const port = await started(w)
    const h = { Authorization: `Bearer ${w.token()}` }
    const init = await post(port, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '2' } }), h)
    expect(init.json.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'netaira', version: '1.8.5' } })
    expect((await post(port, rpc('initialize', { protocolVersion: '2030-01-01' }), h)).json.result.protocolVersion).toBe('2025-11-25')
    const tools = (await post(port, rpc('tools/list'), h)).json.result.tools as { name: string; inputSchema: { required: string[] } }[]
    expect(tools.map((t) => t.name)).toEqual(['list_sessions', 'run_show_command', 'propose_config_change'])
    expect(tools[1]!.inputSchema.required).toContain('session')
    const list = JSON.parse(text(await post(port, call('list_sessions', {}), h)))
    // Device names reach the outside agent masked, as they reach Aira's model.
    expect(list).toEqual([{ session: 't1', name: expect.stringMatching(/^device-/), platform: 'iosxe', environment: 'staging' }])
    expect((await post(port, rpc('resources/list'), h)).json.error.code).toBe(-32601)
  })
})

describe('calls go through the guard, policy, cards and audit', () => {
  it('a read runs and is audited as mcp; a config line through the read tool is refused', async () => {
    const w = world()
    const port = await started(w)
    const h = { Authorization: `Bearer ${w.token()}` }
    const r = await post(port, call('run_show_command', { session: 't1', command: 'show clock', reason: 'time' }), h)
    expect(r.json.result.isError, text(r)).toBe(false)
    expect(text(r)).toContain('10:00:00')
    expect(text(r)).toMatch(/<device_output|untrusted/i)
    const bad = await post(port, call('run_show_command', { session: 't1', command: 'configure terminal', reason: 'x' }), h)
    expect(bad.json.result.isError).toBe(true)
    expect(w.sent.map((s) => s.command)).toEqual(['show clock'])
    const rows = w.audit.list()
    expect(rows.length).toBeGreaterThan(1)
    expect(rows.map((a) => `${a.source}:${a.command}`).filter((x) => !x.startsWith('mcp:'))).toEqual([])
    // Steps show in the tab's thread.
    expect(w.events.some((e) => e.type === 'step' && e.command === 'show clock')).toBe(true)
    // An unknown session.
    expect(text(await post(port, call('run_show_command', { session: 'nope', command: 'show clock', reason: 'x' }), h))).toMatch(/no open session/)
  })

  it('a change proposal waits on the card; the engineer approves; the user-decides path follows (no report_verification)', async () => {
    // IOS: the rollback lines are the undo (the fake device does not model an IOS-XE archive).
    const w = world({ platform: 'ios' })
    const port = await started(w)
    const h = { Authorization: `Bearer ${w.token()}` }
    const pending = post(port, call('propose_config_change', { session: 't1', commands: ['interface Gi1/0/2', 'description MCP'], rationale: 'label', rollback: ['interface Gi1/0/2', 'no description'], verify: [{ command: 'show clock', expect: 'a time' }] }), h)
    let card: Extract<AgentEvent, { type: 'proposal' }> | undefined
    for (let i = 0; i < 100 && !card; i++) {
      await new Promise((r) => setTimeout(r, 20))
      card = w.events.find((e): e is Extract<AgentEvent, { type: 'proposal' }> => e.type === 'proposal')
    }
    expect(card).toBeTruthy()
    expect(w.sent.some((s) => s.command === 'description MCP')).toBe(false)
    w.agent.decide(card!.proposalId, true)
    const r = await pending
    expect(text(r)).toMatch(/^APPLIED/)
    expect(text(r)).not.toMatch(/call report_verification/)
    expect(w.sent.some((s) => s.command === 'description MCP')).toBe(true)
    const ch = w.events.filter((e): e is Extract<AgentEvent, { type: 'change' }> => e.type === 'change').at(-1)!
    expect(ch).toMatchObject({ phase: 'awaiting', message: expect.stringMatching(/^An outside agent proposed this change/) })
    expect(w.audit.list().find((a) => a.command === 'description MCP')).toMatchObject({ source: 'mcp', decision: 'executed' })
  })

  it('the client going away closes the card; nothing is applied', async () => {
    const w = world()
    const port = await started(w)
    let req!: ReturnType<typeof request>
    const pending = post(port, call('propose_config_change', { session: 't1', commands: ['interface Gi1/0/2', 'description GONE'], rationale: 'x', rollback: ['interface Gi1/0/2', 'no description'], verify: [{ command: 'show clock', expect: 'x' }] }), { Authorization: `Bearer ${w.token()}` }, (r) => (req = r)).catch(() => null)
    for (let i = 0; i < 100 && !w.events.some((e) => e.type === 'proposal'); i++) await new Promise((r) => setTimeout(r, 20))
    req.destroy()
    await pending
    for (let i = 0; i < 100 && !w.events.some((e) => e.type === 'proposal-closed'); i++) await new Promise((r) => setTimeout(r, 20))
    expect(w.events.find((e) => e.type === 'proposal-closed')).toMatchObject({ reason: 'cancelled' })
    expect(w.sent.some((s) => s.command === 'description GONE')).toBe(false)
  })

  it('Production and read-only refuse a proposal before any card; a busy tab is refused', async () => {
    for (const o of [{ options: { environment: 'production' as const } }, { prefs: { aiReadOnly: true } }]) {
      const w = world(o)
      const port = await started(w)
      const r = await post(port, call('propose_config_change', { session: 't1', commands: ['interface Gi1/0/2', 'description X'], rationale: 'x', rollback: ['interface Gi1/0/2', 'no description'], verify: [{ command: 'show clock', expect: 'x' }] }), { Authorization: `Bearer ${w.token()}` })
      expect(text(r)).toMatch(/^REFUSED: (this session is tagged Production|the assistant is in read-only mode)/)
      expect(w.events.some((e) => e.type === 'proposal')).toBe(false)
    }
    const w = world()
    const port = await started(w)
    ;(w.agent as unknown as { runByTab: Map<string, string> }).runByTab.set('t1', 'busy')
    expect(text(await post(port, call('run_show_command', { session: 't1', command: 'show clock', reason: 'x' }), { Authorization: `Bearer ${w.token()}` }))).toMatch(/^BUSY/)
  })

  it(`at most ${CALLS_PER_MINUTE} calls a minute`, async () => {
    const w = world()
    const port = await started(w)
    const h = { Authorization: `Bearer ${w.token()}` }
    for (let i = 0; i < CALLS_PER_MINUTE; i++) expect((await post(port, call('list_sessions', {}), h)).status).toBe(200)
    expect((await post(port, call('list_sessions', {}), h)).status).toBe(429)
    // Other methods are not counted.
    expect((await post(port, rpc('ping'), h)).status).toBe(200)
  })
})

describe('off unless turned on, and never under a limiting policy', () => {
  it('no token or switched off: not listening', async () => {
    const w = world()
    await w.mcp.sync()
    expect(w.mcp.status()).toMatchObject({ listening: false, hasToken: false })
    w.prefs.mcpServer = false
    w.mcp.newToken('claude')
    await w.mcp.sync()
    expect(w.mcp.status().listening).toBe(false)
  })

  it.each([
    ['disableMcpServer', locksOf({ version: 1, disableMcpServer: true })],
    ['an invalid policy', FAIL_CLOSED],
    ['assistantLocalOnly', locksOf({ version: 1, assistantLocalOnly: true })],
    ['allowedProviders', locksOf({ version: 1, allowedProviders: ['anthropic'] })],
    ['requireEgressLog', locksOf({ version: 1, requireEgressLog: true })]
  ])('%s stops it', async (_n, locks) => {
    const w = world()
    await started(w)
    w.setLocks(locks)
    await w.mcp.sync()
    expect(w.mcp.status()).toMatchObject({ listening: false, blocked: expect.any(String) })
    expect(() => w.mcp.newToken('claude')).toThrow()
  })

  it('a port in use is reported, not thrown', async () => {
    const a = world()
    const port = await started(a)
    const b = world({ prefs: { mcpPort: port } })
    b.mcp.newToken('claude')
    await b.mcp.sync()
    open.push(b.mcp)
    expect(b.mcp.status()).toMatchObject({ listening: false, error: expect.stringMatching(/in use/) })
  })
})
