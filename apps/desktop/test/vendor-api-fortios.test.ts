import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { randomBytes } from 'node:crypto'
import type { AgentEvent, AgentEventBody, Session } from '@shared/types'
import { selfSigned } from './helpers/self-signed'
import { pinnedGet, probeCert, PinnedHttpsError } from '../src/main/controllers/pinned-https'
import { buildFortiPath, FORTIOS_ACTION_PATHS, FORTIOS_QUERIES, FORTIOS_QUERY_NAMES, MAX_ROWS, shapeAnswer, type FortiQuery } from '../src/main/vendor-api/fortios'
import { FortiApiStore } from '../src/main/vendor-api/store'
import { FortiApiService } from '../src/main/vendor-api/service'
import { combineTools } from '../src/main/controllers/tools'
import { discoverJson, FORTIOS_API_SPEC, FortiApiTools, MAX_API_CALLS_PER_RUN } from '../src/main/vendor-api/tools'
import { geminiSchema } from '../src/main/llm/gemini'
import { NetworkPrivacy } from '../src/main/llm/network-privacy'
import { vendorApiHandlers } from '../src/main/ipc/vendor-api'
import { DataKey } from '../src/main/vault/datakey'
import { Agent } from '../src/main/agent/agent'
import type { AuditLog } from '../src/main/db/audit'
import type { TabControl } from '../src/main/host/client'
import type { LlmProvider, TurnRequest, TurnResult } from '../src/main/llm/types'
import type { SettingsService } from '../src/main/settings'

/** A FortiGate stand-in: HTTPS with a throwaway certificate; records every request it got. */
interface FakeFgt {
  server: Server
  port: number
  requests: { path: string; auth?: string }[]
  pin: string
}

const TOKEN = 'fgt-test-token-' + randomBytes(8).toString('hex')

async function fakeFortigate(cn: string, answer: (path: string) => { status: number; body: unknown }): Promise<FakeFgt> {
  const { key, cert } = selfSigned(cn)
  const requests: FakeFgt['requests'] = []
  const server = createServer({ key, cert }, (req, res) => {
    requests.push({ path: req.url ?? '', auth: req.headers.authorization })
    const a = req.headers.authorization === `Bearer ${TOKEN}` ? answer(req.url ?? '') : { status: 401, body: { status: 'error', http_status: 401 } }
    res.writeHead(a.status, { 'content-type': 'application/json' })
    res.end(typeof a.body === 'string' ? a.body : JSON.stringify(a.body))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const pin = (await probeCert({ host: '127.0.0.1', port, timeoutMs: 5000 })).pin
  requests.length = 0
  return { server, port, requests, pin }
}

const fgtAnswer = (path: string) => {
  if (path.startsWith('/api/v2/monitor/system/status')) return { status: 200, body: { status: 'success', http_status: 200, version: 'v7.4.5', build: 2702, serial: 'FGVMTEST', results: { hostname: 'FGT-LAB', model_name: 'FortiGate-VM64' } } }
  if (path.startsWith('/api/v2/monitor/firewall/policy-lookup')) return { status: 200, body: { status: 'success', http_status: 200, vdom: 'root', results: { success: true, policy_id: 7, policy_action: 'deny' } } }
  if (path.startsWith('/api/v2/monitor/router/ipv4')) return { status: 200, body: { status: 'success', vdom: 'root', results: Array.from({ length: 450 }, (_, i) => ({ ip_mask: `10.${i >> 8}.${i & 255}.0/24`, gateway: '0.0.0.0', interface: 'port2' })) } }
  if (path.startsWith('/api/v2/monitor/system/interface')) return { status: 200, body: { status: 'success', results: { port1: { name: 'port1', alias: 'Acme payroll uplink', link: true, speed: 1000 } } } }
  return { status: 404, body: { status: 'error', http_status: 404 } }
}

let fgt: FakeFgt
let other: FakeFgt
beforeAll(async () => {
  fgt = await fakeFortigate('FGT-A', fgtAnswer)
  other = await fakeFortigate('FGT-B', fgtAnswer)
})
afterAll(() => {
  fgt.server.close()
  other.server.close()
})

describe('pinned HTTPS', () => {
  it('reads the certificate without sending a request', async () => {
    const c = await probeCert({ host: '127.0.0.1', port: fgt.port, timeoutMs: 5000 })
    expect(c.pin).toBe(fgt.pin)
    expect(c.pin).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    expect(c.selfSigned).toBe(true)
    expect(c.subject).toContain('FGT-A')
    expect(fgt.requests).toHaveLength(0)
  })

  it('a matching pin gets the answer', async () => {
    const r = await pinnedGet({ host: '127.0.0.1', port: fgt.port, pin: fgt.pin, path: '/api/v2/monitor/system/status', headers: { Authorization: `Bearer ${TOKEN}` }, maxBytes: 65536, timeoutMs: 5000 })
    expect(r.status).toBe(200)
    expect(JSON.parse(r.body).results.hostname).toBe('FGT-LAB')
  })

  it('another certificate never sees the token: nothing is sent', async () => {
    const before = other.requests.length
    const e = await pinnedGet({ host: '127.0.0.1', port: other.port, pin: fgt.pin, path: '/api/v2/monitor/system/status', headers: { Authorization: `Bearer ${TOKEN}` }, maxBytes: 65536, timeoutMs: 5000 }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(PinnedHttpsError)
    expect((e as PinnedHttpsError).kind).toBe('pin')
    expect((e as Error).message).toMatch(/certificate .* changed/)
    // Give a stray write time to arrive: there must be none.
    await new Promise((r) => setTimeout(r, 100))
    expect(other.requests.length).toBe(before)
  })

  it('refuses without a pin, and a path that could name another host', async () => {
    await expect(pinnedGet({ host: '127.0.0.1', port: fgt.port, pin: '', path: '/x', headers: {}, maxBytes: 1, timeoutMs: 1000 })).rejects.toThrow(/trust its certificate/)
    await expect(pinnedGet({ host: '127.0.0.1', port: fgt.port, pin: fgt.pin, path: '//evil.example/x', headers: {}, maxBytes: 1, timeoutMs: 1000 })).rejects.toThrow(/Invalid request path/)
  })

  it('cuts an answer larger than the cap', async () => {
    await expect(
      pinnedGet({ host: '127.0.0.1', port: fgt.port, pin: fgt.pin, path: '/api/v2/monitor/router/ipv4', headers: { Authorization: `Bearer ${TOKEN}` }, maxBytes: 1024, timeoutMs: 5000 })
    ).rejects.toMatchObject({ kind: 'size' })
  })
})

describe('FortiOS query catalog', () => {
  it('builds policy lookup with encoded parameters and the vdom', () => {
    const { path } = buildFortiPath('policy_lookup', { srcintf: 'port1', sourceip: '10.1.1.5', dest: '10.9.9.9', protocol: 'tcp', destport: 443, vdom: 'root' })
    expect(path).toBe('/api/v2/monitor/firewall/policy-lookup?srcintf=port1&sourceip=10.1.1.5&dest=10.9.9.9&protocol=tcp&destport=443&vdom=root')
  })

  it('adds ipv6=true for an IPv6 destination', () => {
    expect(buildFortiPath('route_lookup', { destination: '2001:db8::1' }).path).toBe('/api/v2/monitor/router/lookup?destination=2001%3Adb8%3A%3A1&ipv6=true')
  })

  it('turns traffic log filters into repeated filter parameters', () => {
    const { path } = buildFortiPath('traffic_log', { srcip: '10.1.1.5', action: 'deny', rows: 5 })
    expect(path).toBe('/api/v2/log/memory/traffic/forward?rows=5&filter=srcip%3D%3D10.1.1.5&filter=action%3D%3Ddeny')
  })

  it.each([
    ['policy_lookup', { srcintf: '../system/config/backup', sourceip: '10.0.0.1', dest: '10.0.0.2', protocol: 'tcp' }],
    ['policy_lookup', { srcintf: 'port1', sourceip: '10.0.0.1?x=1', dest: '10.0.0.2', protocol: 'tcp' }],
    ['interfaces', { interface_name: 'port1&scope=global' }],
    ['ipsec', { tunnel: 'a/../../tunnel_up' }],
    ['routes', { path: '/api/v2/monitor/system/os/reboot' }],
    ['routes', { vdom: 'root/../..' }],
    ['traffic_log', { source: 'fortianalyzer' }],
    ['traffic_log', { rows: 100000 }]
  ] as [FortiQuery, unknown][])('refuses %s with %j', (q, p) => {
    expect(() => buildFortiPath(q, p)).toThrow()
  })

  it('no query, with any accepted parameters, reaches an action endpoint or leaves the read trees', () => {
    const samples: Record<FortiQuery, Record<string, unknown>> = {
      policy_lookup: { srcintf: 'port1', sourceip: '10.0.0.1', dest: '10.0.0.2', protocol: 6 },
      route_lookup: { destination: '10.0.0.2' },
      routes: {},
      interfaces: { interface_name: 'port1' },
      arp: {},
      ipsec: { tunnel: 'hq' },
      sdwan_health: {},
      ha_peers: {},
      status: {},
      traffic_log: { source: 'disk' }
    }
    expect(Object.keys(samples).sort()).toEqual([...FORTIOS_QUERY_NAMES].sort())
    for (const q of FORTIOS_QUERY_NAMES) {
      const { path } = buildFortiPath(q, samples[q])
      const bare = path.split('?')[0]!
      expect(bare).toMatch(/^\/api\/v2\/(monitor|log\/(memory|disk))\//)
      expect(bare).not.toMatch(/cmdb/)
      for (const a of FORTIOS_ACTION_PATHS) expect(bare.startsWith(a)).toBe(false)
      expect(FORTIOS_QUERIES[q].summary.length).toBeGreaterThan(10)
    }
  })

  it('caps list answers and keeps the envelope facts', () => {
    const body = JSON.stringify({ status: 'success', vdom: 'root', version: 'v7.4.5', results: Array.from({ length: MAX_ROWS + 50 }, (_, i) => ({ i })) })
    const s = shapeAnswer(200, body)
    expect(s.ok).toBe(true)
    expect(s.text.split('\n')).toHaveLength(MAX_ROWS)
    expect(s.note).toContain(`first ${MAX_ROWS} of ${MAX_ROWS + 50}`)
    expect(s.note).toContain('FortiOS v7.4.5')
    expect(shapeAnswer(500, '<html>oops</html>').ok).toBe(false)
    expect(shapeAnswer(200, JSON.stringify({ status: 'error', results: [] })).ok).toBe(false)
  })
})

/** A settings repo in memory and a real data key. */
function stores() {
  const rows = new Map<string, string>()
  const repo = { getSetting: (k: string) => rows.get(k), setSetting: (k: string, v: string | null) => (v === null ? rows.delete(k) : rows.set(k, v)) }
  const key = new DataKey()
  key.setKey(randomBytes(32))
  return { rows, repo, store: new FortiApiStore(repo, key) }
}

describe('FortiOS API store', () => {
  it('seals the token, bound to its session', async () => {
    const { rows, store } = stores()
    await store.save('s1', { port: 443, pin: fgt.pin, token: TOKEN })
    expect([...rows.values()].join('')).not.toContain(TOKEN)
    expect(await store.token('s1')).toBe(TOKEN)
    expect(store.info('s1')).toMatchObject({ port: 443, pin: fgt.pin, hasToken: true })
    // A sealed token copied to another session's entry does not decrypt.
    const all = JSON.parse(rows.get('vendor_api_fortios')!)
    all.s2 = { ...all.s1 }
    rows.set('vendor_api_fortios', JSON.stringify(all))
    await expect(store.token('s2')).rejects.toThrow()
  })

  it('keeps the token when only the pin changes; drops tokens for a session-only vault; prunes deleted sessions', async () => {
    const { store } = stores()
    await store.save('s1', { port: 443, pin: fgt.pin, token: TOKEN })
    await store.save('s1', { port: 8443, pin: other.pin })
    expect(await store.token('s1')).toBe(TOKEN)
    await store.save('s2', { port: 443, pin: fgt.pin, token: TOKEN })
    store.dropEphemeralTokens()
    expect(store.info('s1')?.hasToken).toBe(false)
    store.prune((id) => id === 's1')
    expect(store.info('s2')).toBeNull()
    expect(store.info('s1')).not.toBeNull()
  })
})

describe('FortiOS API setup (service and IPC)', () => {
  const sessions = { getSession: (id: string) => (id === 'fgt' ? { id, host: '127.0.0.1', platform: 'fortios' } : id === 'ios' ? { id, host: '127.0.0.1', platform: 'iosxe' } : undefined) }

  it('probe, then save: the token is checked against system status before it is stored', async () => {
    const { store } = stores()
    const svc = new FortiApiService(store, sessions)
    const c = await svc.probe('fgt', fgt.port)
    expect(c).toMatchObject({ pin: fgt.pin, matchesSaved: null, selfSigned: true })
    await expect(svc.save({ sessionId: 'fgt', port: fgt.port, pin: c.pin, token: 'wrong' })).rejects.toThrow(/HTTP 401/)
    expect(store.info('fgt')).toBeNull()
    const { info, check } = await svc.save({ sessionId: 'fgt', port: fgt.port, pin: c.pin, token: TOKEN })
    expect(info).toMatchObject({ hasToken: true, pin: fgt.pin })
    expect(check).toMatchObject({ ok: true, hostname: 'FGT-LAB', version: 'v7.4.5', model: 'FortiGate-VM64' })
    // The renderer-facing info never carries the token.
    expect(JSON.stringify(svc.info('fgt'))).not.toContain(TOKEN)
  })

  it('a new certificate needs the token typed again: the saved one is never sent to it', async () => {
    const { store } = stores()
    // Trusted before: the other certificate, with a token.
    await store.save('fgt', { port: fgt.port, pin: other.pin, token: TOKEN })
    const svc = new FortiApiService(store, sessions)
    const c = await svc.probe('fgt', fgt.port)
    expect(c.matchesSaved).toBe(false)
    const before = fgt.requests.length
    await expect(svc.save({ sessionId: 'fgt', port: fgt.port, pin: c.pin })).rejects.toThrow(/enter the API token again/)
    expect(fgt.requests.length).toBe(before)
    expect(store.info('fgt')?.pin).toBe(other.pin)
    await svc.save({ sessionId: 'fgt', port: fgt.port, pin: c.pin, token: TOKEN })
    expect(store.info('fgt')?.pin).toBe(fgt.pin)
  })

  it('refuses a pin it did not show, a session that is not a FortiGate, and an unknown session', async () => {
    const { store } = stores()
    const svc = new FortiApiService(store, sessions)
    await expect(svc.save({ sessionId: 'fgt', port: fgt.port, pin: other.pin, token: TOKEN })).rejects.toThrow(/compare it before trusting/)
    await svc.probe('fgt', fgt.port)
    await expect(svc.save({ sessionId: 'fgt', port: fgt.port, pin: other.pin, token: TOKEN })).rejects.toThrow(/compare it before trusting/)
    await expect(svc.probe('ios', fgt.port)).rejects.toThrow(/FortiGate sessions/)
    await expect(svc.probe('nope', fgt.port)).rejects.toThrow(/No such session/)
  })

  it('IPC validates shapes: a malformed pin or a host is refused before the service', () => {
    const calls: unknown[] = []
    const map = vendorApiHandlers({ info: (x) => (calls.push(x), null), probe: async () => ({}) as never, save: async () => ({}) as never, forget: () => undefined })
    expect(() => map['fortiApi:save']!.schema.parse({ sessionId: 'fgt', port: 443, pin: 'nope' })).toThrow()
    expect(() => map['fortiApi:probe']!.schema.parse({ sessionId: 'fgt', port: 443, host: 'evil.example' })).toThrow()
    expect(() => map['fortiApi:probe']!.schema.parse({ sessionId: 'fgt', port: 70000 })).toThrow()
    expect(map['fortiApi:info']!.schema.parse({ sessionId: 'fgt' })).toEqual({ sessionId: 'fgt' })
  })
})

describe('fortios_api tool', () => {
  const session = { id: 'fgt', name: 'fgt-edge-01', host: '127.0.0.1', platform: 'fortios' } as unknown as Session
  const tab = { tabId: 't1', session }

  async function tools(opts: { configured?: boolean; pin?: string; moved?: boolean } = {}) {
    const { store } = stores()
    if (opts.configured !== false) await store.save('fgt', { port: fgt.port, pin: opts.pin ?? fgt.pin, token: TOKEN })
    const audit: Record<string, unknown>[] = []
    const events: AgentEventBody[] = []
    const t = new FortiApiTools(tab, {
      store,
      term: { get: () => (opts.moved ? { ...tab, moved: true } : tab) },
      audit: { append: (e) => void audit.push(e as unknown as Record<string, unknown>) },
      emit: (e) => void events.push(e),
      settings: { get: () => ({ commandTimeoutMs: 5000 }) },
      sleep: async () => {}
    })
    return { t, audit, events, store }
  }
  const ctx = (runId = 'r1') => ({ runId, signal: new AbortController().signal })

  it('answers policy lookup as framed, untrusted JSON, audited as a read-only API call', async () => {
    const { t, audit, events } = await tools()
    const r = await t.call('fortios_api', { query: 'policy_lookup', params: { srcintf: 'port1', sourceip: '10.1.1.5', dest: '10.9.9.9', protocol: 'tcp', destport: 443 }, reason: 'why is it dropped' }, ctx())
    expect(r.isError).toBeFalsy()
    expect(r.text).toContain('<device_output')
    expect(r.text).toContain('source="api"')
    expect(r.text).toContain('"policy_id":7')
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ kind: 'read', decision: 'executed', command: expect.stringMatching(/^API GET \/api\/v2\/monitor\/firewall\/policy-lookup\?/) })
    expect(JSON.stringify(audit)).not.toContain(TOKEN)
    expect(JSON.stringify(events)).not.toContain(TOKEN)
    expect(events.map((e) => (e as { status?: string }).status)).toEqual(['running', 'ok'])
    expect(fgt.requests.at(-1)?.auth).toBe(`Bearer ${TOKEN}`)
  })

  it('asks nothing for a tab on the address from before the session was edited', async () => {
    const { t, audit } = await tools({ moved: true })
    const before = fgt.requests.length
    const r = await t.call('fortios_api', { query: 'routes' }, ctx())
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/edited since this tab connected/)
    expect(fgt.requests).toHaveLength(before)
    expect(audit).toEqual([expect.objectContaining({ decision: 'refused' })])
  })

  it('caps a large table for the model and says so', async () => {
    const { t } = await tools()
    const r = await t.call('fortios_api', { query: 'routes' }, ctx())
    expect(r.text).toContain(`first ${MAX_ROWS} of 450 rows`)
  })

  it('refuses without API access, for a free path, for bad params; nothing is sent', async () => {
    const before = fgt.requests.length
    const off = await tools({ configured: false })
    expect((await off.t.call('fortios_api', { query: 'status' }, ctx())).text).toMatch(/REFUSED: API access is not set up/)
    const { t, audit } = await tools()
    expect((await t.call('fortios_api', { query: 'raw', params: { path: '/api/v2/monitor/system/os/reboot' } }, ctx())).text).toMatch(/REFUSED: invalid arguments/)
    expect((await t.call('fortios_api', { query: 'interfaces', params: { interface_name: '../../system/os/reboot' } }, ctx())).text).toMatch(/REFUSED: invalid params/)
    expect((await t.call('fortios_api', { query: 'status', path: '/x' }, ctx())).text).toMatch(/REFUSED: invalid arguments/)
    expect(audit.every((a) => a.decision === 'refused')).toBe(true)
    expect(fgt.requests.length).toBe(before)
  })

  it('a changed certificate is an error and the token is not sent', async () => {
    const { t, audit } = await tools({ pin: other.pin })
    const r = await t.call('fortios_api', { query: 'status' }, ctx())
    expect(r.isError).toBe(true)
    expect(r.text).toMatch(/certificate .* changed/)
    expect(audit[0]).toMatchObject({ decision: 'error' })
  })

  it(`stops a run after ${MAX_API_CALLS_PER_RUN} calls`, async () => {
    const { t } = await tools()
    for (let i = 0; i < MAX_API_CALLS_PER_RUN; i++) expect((await t.call('fortios_api', { query: 'status' }, ctx('busy'))).isError).toBeFalsy()
    expect((await t.call('fortios_api', { query: 'status' }, ctx('busy'))).text).toMatch(/REFUSED: the run already made/)
    expect((await t.call('fortios_api', { query: 'status' }, ctx('next'))).isError).toBeFalsy()
  })

  it('is offered only for a FortiOS session with a pin and a token', async () => {
    const { store } = await tools()
    expect(FortiApiTools.available(tab, store)).toBe(true)
    expect(FortiApiTools.available({ tabId: 't2', session: { ...session, platform: 'iosxe' } as Session }, store)).toBe(false)
    expect(FortiApiTools.available({ tabId: 't3', session: { ...session, id: 'other' } as Session }, store)).toBe(false)
  })

  it('the tool schema is one providers accept: every object closed and with properties (Anthropic strict, Gemini)', () => {
    const objects: Record<string, unknown>[] = []
    const walk = (v: unknown) => {
      if (!v || typeof v !== 'object') return
      const o = v as Record<string, unknown>
      if (o.type === 'object') objects.push(o)
      for (const x of Object.values(o)) walk(x)
    }
    walk(FORTIOS_API_SPEC.inputSchema)
    expect(objects).toHaveLength(2)
    for (const o of objects) {
      expect(o.additionalProperties).toBe(false)
      expect(Object.keys(o.properties as object).length).toBeGreaterThan(0)
    }
    const g = geminiSchema(FORTIOS_API_SPEC.inputSchema) as { properties: { params: { properties: object } } }
    expect(Object.keys(g.properties.params.properties).length).toBeGreaterThan(10)
    // Every declared parameter is one some query takes (and vice versa).
    const declared = Object.keys((FORTIOS_API_SPEC.inputSchema as { properties: { params: { properties: object } } }).properties.params.properties).sort()
    const taken = [...new Set(FORTIOS_QUERY_NAMES.flatMap((q) => Object.keys((FORTIOS_QUERIES[q].params as unknown as { shape: object }).shape)))].sort()
    expect(declared).toEqual(taken)
    // A protocol number given as text, as the schema says.
    expect(buildFortiPath('policy_lookup', { srcintf: 'port1', sourceip: '10.0.0.1', dest: '10.0.0.2', protocol: '47' }).path).toContain('protocol=47')
  })

  it('masks log users, policy names and labels that JSON escapes', () => {
    const privacy = new NetworkPrivacy()
    const body = JSON.stringify({ results: [{ srcip: '10.1.1.5', user: 'jane.doe', policyname: 'Allow-Payroll-SaaS', srcname: 'LAPTOP-JD01', action: 'deny' }], extra: { port2: { alias: 'Acme "core" link' } } })
    discoverJson(privacy, body)
    const masked = privacy.mask(body)
    for (const secret of ['jane.doe', 'Allow-Payroll-SaaS', 'LAPTOP-JD01', 'Acme \\"core\\" link']) expect(masked).not.toContain(secret)
    expect(masked).toContain('10.1.1.5')
    expect(masked).toContain('"action":"deny"')
  })

  it('combineTools routes by name and lists both', async () => {
    const { t } = await tools()
    const first = { specs: [{ name: 'run_show_command', description: '', inputSchema: {} }], call: async () => ({ text: 'cli' }), reject: () => ({ text: 'cli-reject', isError: true }) }
    const both = combineTools(first, t)
    expect(both.specs.map((s) => s.name)).toEqual(['run_show_command', 'fortios_api'])
    expect((await both.call('run_show_command', {}, ctx())).text).toBe('cli')
    expect((await both.call('fortios_api', { query: 'status' }, ctx())).text).toContain('FGT-LAB')
    expect(combineTools(first, null)).toBe(first)
  })
})

describe('agent with FortiOS API access', () => {
  it('offers fortios_api to the model on a set-up FortiGate and masks labels in the answer', async () => {
    const { store } = stores()
    await store.save('fgt', { port: fgt.port, pin: fgt.pin, token: TOKEN })
    const session = { id: 'fgt', name: 'fgt-edge-01', host: '127.0.0.1', platform: 'fortios', port: 22, protocol: 'ssh' } as unknown as Session
    const term = {
      get: (id: string) => (id === 't1' ? { tabId: 't1', session } : undefined),
      exec: async () => ({ status: 'ok', output: '', durationMs: 1, bytes: 0 }),
      mode: async () => 'exec',
      prompt: async () => ({ mode: 'exec', prompt: 'fgt #', hostname: 'fgt' })
    } as unknown as TabControl
    const seen: TurnRequest[] = []
    const script: TurnResult[] = [
      { message: { role: 'assistant', parts: [{ type: 'tool_call', id: 'c1', name: 'fortios_api', input: { query: 'interfaces', params: {} } }] }, stop: 'tool_use' },
      { message: { role: 'assistant', parts: [{ type: 'text', text: 'port1 is up.' }] }, stop: 'end' }
    ]
    const provider: LlmProvider = {
      id: 'scripted',
      async turn(req: TurnRequest): Promise<TurnResult> {
        seen.push(JSON.parse(JSON.stringify({ tools: req.tools, messages: req.messages, system: req.system })) as TurnRequest)
        return script.shift()!
      }
    }
    const audit = { append: () => {} } as unknown as AuditLog
    const settings = { get: () => ({ aiReadOnly: true, commandTimeoutMs: 5000, outputCapBytes: 512 * 1024, aiRunTokenBudget: 0, aiProvider: 'ollama' }) } as unknown as SettingsService
    const done = new Promise<AgentEvent>((resolve) => {
      const agent = new Agent({ term, settings, audit, fortiApi: store, provider: async () => provider, emit: (e) => e.type === 'done' && resolve(e) })
      agent.start({ tabId: 't1', prompt: 'is port1 up?' })
    })
    const end = await done
    expect(end).toMatchObject({ type: 'done' })
    expect((end as { error?: string }).error).toBeUndefined()
    expect(seen[0]!.tools.map((t) => t.name)).toContain('fortios_api')
    expect(seen[0]!.system).toContain('fortios_api tool')
    const toolResult = JSON.stringify(seen[1]!.messages.at(-1))
    expect(toolResult).toContain('"link\\":true')
    // The interface description is a label: it reaches the model as an alias.
    expect(toolResult).not.toContain('Acme payroll uplink')
  })
})
