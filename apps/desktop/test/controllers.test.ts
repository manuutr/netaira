import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import type { AgentEventBody } from '@shared/types'
import type { ControllerInfo } from '@shared/controllers'
import { selfSigned } from './helpers/self-signed'
import { probeCert } from '../src/main/controllers/pinned-https'
import { apicQuery, catalystQuery, dnWords, pathText, shapeTrace } from '../src/main/controllers/clients'
import { ControllerTools, MAX_CONTROLLER_CALLS_PER_RUN, MAX_TRACES_PER_RUN, combineTools } from '../src/main/controllers/tools'
import { ControllerService, parseTarget } from '../src/main/controllers/service'
import { ControllerStore } from '../src/main/controllers/store'
import { controllerHandlers } from '../src/main/ipc/controllers'
import { NetworkPrivacy } from '../src/main/llm/network-privacy'
import { geminiSchema } from '../src/main/llm/gemini'

const fx = (name: string) => readFileSync(join(__dirname, 'fixtures/controllers', name), 'utf8')
const PASSWORD = 'pw-' + randomBytes(6).toString('hex')
const CAT_TOKEN = 'cat-' + randomBytes(8).toString('hex')
const APIC_TOKEN = 'apic-' + randomBytes(8).toString('hex')

interface Req {
  method: string
  path: string
  body: string
  headers: Record<string, string | string[] | undefined>
}
interface Fake {
  server: Server
  port: number
  pin: string
  requests: Req[]
}

async function fake(route: (r: Req) => { status: number; body: string }): Promise<Fake> {
  const { key, cert } = selfSigned('controller')
  const requests: Req[] = []
  const server = createServer({ key, cert }, (req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const r = { method: req.method ?? '', path: req.url ?? '', body, headers: req.headers }
      requests.push(r)
      const a = route(r)
      res.writeHead(a.status, { 'content-type': 'application/json' })
      res.end(a.body)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const pin = (await probeCert({ host: '127.0.0.1', port, timeoutMs: 5000 })).pin
  return { server, port, pin, requests }
}

/** Catalyst Center: the sandbox answers, a path trace that runs one poll before it fails. */
let polls = 0
function catalystRoute(r: Req): { status: number; body: string } {
  if (r.method === 'POST' && r.path === '/dna/system/api/v1/auth/token')
    return r.headers.authorization === `Basic ${Buffer.from(`devnet:${PASSWORD}`).toString('base64')}` ? { status: 200, body: JSON.stringify({ Token: CAT_TOKEN }) } : { status: 401, body: '{}' }
  if (r.headers['x-auth-token'] !== CAT_TOKEN) return { status: 401, body: '{}' }
  if (r.path === '/dna/intent/api/v1/network-device/ip-address/10.10.20.175') return { status: 200, body: fx('catalyst-device-by-ip.json') }
  // The sandbox's own answers (2026-12-05).
  if (r.path.startsWith('/dna/intent/api/v1/network-device/ip-address/')) return { status: 404, body: JSON.stringify({ response: { errorCode: 'Not found', message: 'Request data not found', detail: 'No Device found with IP Address : 10.9.9.9' }, version: '1.0' }) }
  if (r.path.startsWith('/dna/intent/api/v1/client-detail')) return { status: 404, body: JSON.stringify({ response: { errorCode: 1005, message: 'Entity not found', detail: 'Entity not found' } }) }
  if (r.method === 'POST' && r.path === '/dna/intent/api/v1/flow-analysis') return { status: 202, body: JSON.stringify({ response: { flowAnalysisId: '83e67add-5fa4-483a-8cdd-c39a91a23bfe', taskId: 'x' } }) }
  if (r.method === 'GET' && r.path === '/dna/intent/api/v1/flow-analysis/83e67add-5fa4-483a-8cdd-c39a91a23bfe') {
    if (polls++ === 0) return { status: 200, body: JSON.stringify({ response: { request: { status: 'INPROGRESS' } } }) }
    return { status: 200, body: fx('catalyst-path-trace-failed.json') }
  }
  if (r.method === 'DELETE') return { status: 202, body: '{}' }
  return { status: 404, body: '{}' }
}

/** APIC 6.1 sandbox answers. */
function apicRoute(r: Req): { status: number; body: string } {
  if (r.method === 'POST' && r.path === '/api/aaaLogin.json') {
    const b = JSON.parse(r.body || '{}')
    return b?.aaaUser?.attributes?.pwd === PASSWORD ? { status: 200, body: JSON.stringify({ imdata: [{ aaaLogin: { attributes: { token: APIC_TOKEN } } }] }) } : { status: 401, body: JSON.stringify({ imdata: [{ error: { attributes: { text: 'bad' } } }] }) }
  }
  if (r.headers.cookie !== `APIC-cookie=${APIC_TOKEN}`) return { status: 403, body: '{}' }
  const u = new URL(r.path, 'https://x')
  const filter = u.searchParams.get('query-target-filter') ?? ''
  if (u.pathname === '/api/class/fvIp.json') return { status: 200, body: filter.includes('"10.193.101.36"') ? fx('apic-ip.json') : JSON.stringify({ totalCount: '0', imdata: [] }) }
  if (u.pathname === '/api/class/fvCEp.json') return { status: 200, body: filter.includes('"42:FD:BD:C4:00:00"') ? fx('apic-cep-by-mac.json') : JSON.stringify({ totalCount: '0', imdata: [] }) }
  if (u.pathname === '/api/class/faultInst.json') return { status: 200, body: filter.includes('"/tn-LAB-IAC-RTCTL/"') ? fx('apic-faults-tenant.json') : JSON.stringify({ totalCount: '0', imdata: [] }) }
  return { status: 400, body: JSON.stringify({ imdata: [{ error: { attributes: { text: 'unexpected' } } }] }) }
}

let cat: Fake
let apic: Fake
beforeAll(async () => {
  cat = await fake(catalystRoute)
  apic = await fake(apicRoute)
}, 30_000)
afterAll(() => {
  cat.server.close()
  apic.server.close()
})

const controllers = (): ControllerInfo[] => [
  { id: 'c1', kind: 'catalyst-center', name: 'dnac-lab', host: '127.0.0.1', port: cat.port, credentialId: 'cred', pin: cat.pin, pinnedAt: 1 },
  { id: 'a1', kind: 'apic', name: 'apic-lab', host: '127.0.0.1', port: apic.port, credentialId: 'cred', pin: apic.pin, pinnedAt: 1 }
]

function tools(opts: { list?: () => ControllerInfo[]; privacy?: NetworkPrivacy } = {}) {
  const audit: Record<string, unknown>[] = []
  const events: AgentEventBody[] = []
  const t = new ControllerTools({
    controllers: opts.list ?? controllers,
    credential: async () => ({ username: 'devnet', password: PASSWORD }),
    audit: { append: (e) => void audit.push(e as unknown as Record<string, unknown>) },
    emit: (e) => void events.push(e),
    privacy: opts.privacy,
    timeoutMs: () => 5000,
    sleep: async () => {}
  })
  return { t, audit, events }
}
const ctx = (runId = 'r1') => ({ runId, signal: new AbortController().signal })

describe('Catalyst Center', () => {
  it('device by IP: the managed device, shaped from named fields', async () => {
    const { t, audit } = tools()
    const r = await t.call('catalyst_center', { query: 'device_by_ip', params: { ip: '10.10.20.175' } }, ctx())
    expect(r.isError).toBeFalsy()
    expect(r.text).toContain('platform: C9KV-UADP-8P')
    expect(r.text).toContain('software: IOS-XE 17.12.1prd9')
    expect(r.text).toContain('reachability: Reachable')
    // Login once, then the lookup; both audited without the password or the token.
    expect(audit.map((a) => a.command)).toEqual(['API POST /dna/system/api/v1/auth/token (login)', 'API GET /dna/intent/api/v1/network-device/ip-address/10.10.20.175 (device 10.10.20.175)'])
    expect(JSON.stringify(audit)).not.toContain(PASSWORD)
    expect(JSON.stringify(audit)).not.toContain(CAT_TOKEN)
    expect(r.text).not.toContain(CAT_TOKEN)
    const r2 = await t.call('catalyst_center', { query: 'device_by_ip', params: { ip: '10.9.9.9' } }, ctx())
    expect(r2.text).toContain('No managed device has management address 10.9.9.9')
    // Logged in once per run object.
    expect(cat.requests.filter((q) => q.path === '/dna/system/api/v1/auth/token')).toHaveLength(1)
  })

  it('path trace: POST, poll until done, report the failure reason and hops, then DELETE', async () => {
    polls = 0
    const before = cat.requests.length
    const { t } = tools()
    const r = await t.call('catalyst_center', { query: 'path_trace', params: { source_ip: '10.10.20.175', dest_ip: '10.10.20.178', protocol: 'tcp', dest_port: 443 } }, ctx())
    expect(r.isError).toBeFalsy()
    expect(r.text).toContain('status: FAILED (Loop detected at device sw1)')
    expect(r.text).toMatch(/hop 1: sw1 \(10\.10\.20\.175\) role ACCESS out GigabitEthernet0\/0 vrf Mgmt-vrf/)
    const mine = cat.requests.slice(before)
    const post = mine.find((q) => q.method === 'POST' && q.path === '/dna/intent/api/v1/flow-analysis')!
    expect(JSON.parse(post.body)).toEqual({ sourceIP: '10.10.20.175', destIP: '10.10.20.178', inclusions: ['INTERFACE-STATS', 'ACL-TRACE'], protocol: 'TCP', destPort: '443' })
    expect(mine.filter((q) => q.method === 'GET' && q.path.includes('/flow-analysis/'))).toHaveLength(2)
    expect(mine.at(-1)).toMatchObject({ method: 'DELETE', path: '/dna/intent/api/v1/flow-analysis/83e67add-5fa4-483a-8cdd-c39a91a23bfe' })
  })

  it('a path trace still running at the deadline is deleted too', async () => {
    let t0 = 0
    const sends: string[] = []
    const send = async (method: string, path: string) => {
      sends.push(`${method} ${path}`)
      if (method === 'POST') return { status: 202, body: JSON.stringify({ response: { flowAnalysisId: '00000000-0000-0000-0000-000000000001' } }) }
      if (method === 'GET') return { status: 200, body: JSON.stringify({ response: { request: { status: 'INPROGRESS' } } }) }
      return { status: 202, body: '{}' }
    }
    await expect(catalystQuery(send, {}, 'path_trace', { source_ip: '10.0.0.1', dest_ip: '10.0.0.2' }, { sleep: async () => void (t0 += 2000), now: () => t0 })).rejects.toThrow(/still running/)
    expect(sends.at(-1)).toBe('DELETE /dna/intent/api/v1/flow-analysis/00000000-0000-0000-0000-000000000001')
  })

  it('client lookup: an unknown MAC is a plain not-found (the found shape is unverified: the sandbox has no clients)', async () => {
    const { t } = tools()
    const r = await t.call('catalyst_center', { query: 'client', params: { mac: '0011.2233.4455' } }, ctx())
    expect(r.text).toContain('knows no client with MAC 00:11:22:33:44:55')
  })

  it('shapeTrace names ACL results', () => {
    const s = shapeTrace({ request: { status: 'COMPLETED', sourceIP: '1.1.1.1', destIP: '2.2.2.2' }, networkElementsInfo: [{ name: 'edge1', ip: '10.0.0.1', ingressInterface: { physicalInterface: { name: 'Gi1/0/1', aclAnalysis: { aclName: 'BLOCK-WEB', result: 'DENY' } } } }] })
    expect(s.text).toContain('hop 1: edge1 (10.0.0.1) in Gi1/0/1 ingress ACL BLOCK-WEB DENY')
    expect(s.hosts).toEqual(['edge1'])
  })
})

describe('APIC', () => {
  it('endpoint by IP: every match, as words (no DN), with leaf and port', async () => {
    const { t, audit } = tools()
    const r = await t.call('apic', { query: 'endpoint', params: { ip: '10.193.101.36' } }, ctx())
    expect(r.isError).toBeFalsy()
    expect(r.text).toContain('MAC 42:FD:BD:C4:00:00 · IP 10.193.101.36 · tenant LAB-IAC-RTCTL · app AP-RTCTL · epg EPG-PROV')
    expect(r.text).toContain('epg EPG-CONS')
    expect(r.text).toContain('on pod 1 node 101 eth1/36')
    expect(r.text).not.toContain('uni/tn-')
    expect(audit[0]).toMatchObject({ command: 'API POST /api/aaaLogin.json (login)', decision: 'executed', sessionName: 'apic-lab' })
    expect(JSON.stringify(audit)).not.toContain(PASSWORD)
    // The password went in the login body only.
    expect(apic.requests.filter((q) => q.body.includes(PASSWORD)).map((q) => q.path)).toEqual(['/api/aaaLogin.json'])
  })

  it('endpoint by MAC in any notation; filters are built from validated values only', async () => {
    const { t } = tools()
    const r = await t.call('apic', { query: 'endpoint', params: { mac: '42fd.bdc4.0000' } }, ctx())
    expect(r.text).toContain('encap vlan-3661')
    expect(r.text).toContain('learned learned')
    for (const bad of [{ ip: '10.0.0.1") or eq(fvIp.addr,"' }, { mac: '42:FD:BD:C4:00:00"),eq(' }, { tenant: 'x' }, {}]) {
      const x = await t.call('apic', { query: 'endpoint', params: bad }, ctx())
      expect(x.text).toMatch(/REFUSED: invalid params/)
    }
  })

  it('faults: scoped by tenant, EPG (with its app profile) or node; never fabric-wide; names validated', async () => {
    const { t } = tools()
    const r = await t.call('apic', { query: 'faults', params: { tenant: 'LAB-IAC-RTCTL' } }, ctx())
    expect(r.text).toContain('warning F110344')
    expect(r.text).toContain('active faults under tenant LAB-IAC-RTCTL')
    const before = apic.requests.length
    await t.call('apic', { query: 'faults', params: { tenant: 'T1', app_profile: 'AP1', epg: 'WEB' } }, ctx())
    await t.call('apic', { query: 'faults', params: { node: 101 } }, ctx())
    const filters = apic.requests.slice(before).map((q) => new URL(q.path, 'https://x').searchParams.get('query-target-filter'))
    expect(filters).toEqual([
      'and(ne(faultInst.severity,"cleared"),or(wcard(faultInst.dn,"/tn-T1/ap-AP1/epg-WEB/"),wcard(faultInst.dn,"/tn-T1/ap-AP1/epg-WEB]")))',
      'and(ne(faultInst.severity,"cleared"),or(wcard(faultInst.dn,"/node-101/"),wcard(faultInst.dn,"/node-101]")))'
    ])
    for (const bad of [{}, { tenant: 'a"b' }, { tenant: 'a/b' }, { tenant: 'T', epg: 'WEB' }, { node: 0 }, { tenant: 'T', node: 1 }]) expect((await t.call('apic', { query: 'faults', params: bad }, ctx('bad'))).text).toMatch(/REFUSED/)
  })

  it('dnWords and pathText', () => {
    expect(dnWords('uni/tn-ACME/ap-Shop/epg-Web/cep-00:11:22:33:44:55')).toBe('tenant ACME · app Shop · epg Web')
    expect(dnWords('topology/pod-1/node-101/sys/phys-[eth1/1]/fault-F0532')).toBe('node 101')
    expect(dnWords('uni/epp/fv-[uni/tn-SnV/ap-Rescue/epg-Database]/node-101/polDelSt/fault-F1298')).toBe('tenant SnV · app Rescue · epg Database · node 101')
    expect(pathText('topology/pod-2/protpaths-101-102/pathep-[vpc-web]')).toBe('pod 2 nodes 101-102 vpc-web')
    expect(pathText(undefined)).toBeUndefined()
  })
})

describe('controller tools: privacy, caps, choice', () => {
  it('tenant and EPG names reach the model as aliases; a follow-up by alias queries the real name', async () => {
    const privacy = new NetworkPrivacy()
    const { t } = tools({ privacy })
    const r = await t.call('apic', { query: 'endpoint', params: { ip: '10.193.101.36' } }, ctx())
    expect(r.text).not.toContain('LAB-IAC-RTCTL')
    expect(r.text).not.toContain('EPG-CONS')
    expect(r.text).toContain('10.193.101.36')
    const alias = /tenant (label-\d+-[a-f0-9]{6})/.exec(r.text)![1]!
    const before = apic.requests.length
    const f = await t.call('apic', { query: 'faults', params: { tenant: alias } }, ctx())
    expect(f.isError).toBeFalsy()
    expect(new URL(apic.requests[before]!.path, 'https://x').searchParams.get('query-target-filter')).toContain('"/tn-LAB-IAC-RTCTL/"')
    expect(f.text).not.toContain('LAB-IAC-RTCTL')
    // Device names from a path trace are aliases too.
    polls = 1
    const p = await t.call('catalyst_center', { query: 'path_trace', params: { source_ip: '10.10.20.175', dest_ip: '10.10.20.178' } }, ctx())
    expect(p.text).not.toMatch(/\bsw1\b/)
    expect(p.text).toContain('Loop detected at device device-')
  })

  it('caps: questions per run and path traces per run', async () => {
    const { t } = tools()
    for (let i = 0; i < MAX_TRACES_PER_RUN; i++) {
      polls = 1
      expect((await t.call('catalyst_center', { query: 'path_trace', params: { source_ip: '10.10.20.175', dest_ip: '10.10.20.178' } }, ctx('cap'))).isError).toBeFalsy()
    }
    expect((await t.call('catalyst_center', { query: 'path_trace', params: { source_ip: '10.10.20.175', dest_ip: '10.10.20.178' } }, ctx('cap'))).text).toMatch(/already started 3 path traces/)
    for (let i = MAX_TRACES_PER_RUN; i < MAX_CONTROLLER_CALLS_PER_RUN; i++) await t.call('catalyst_center', { query: 'device_by_ip', params: { ip: '10.10.20.175' } }, ctx('cap'))
    expect((await t.call('catalyst_center', { query: 'device_by_ip', params: { ip: '10.10.20.175' } }, ctx('cap'))).text).toMatch(/already asked 8 controller questions/)
  })

  it('specs list only the kinds saved; with two of a kind the model must name one; schemas fit strict providers', async () => {
    const two = () => [...controllers(), { ...controllers()[0]!, id: 'c2', name: 'dnac-dc2' }]
    const { t } = tools({ list: two })
    expect(t.specs.map((s) => s.name)).toEqual(['catalyst_center', 'apic'])
    expect((await t.call('catalyst_center', { query: 'device_by_ip', params: { ip: '10.10.20.175' } }, ctx())).text).toMatch(/name the controller: dnac-lab, dnac-dc2/)
    expect((await t.call('catalyst_center', { controller: 'dnac-lab', query: 'device_by_ip', params: { ip: '10.10.20.175' } }, ctx())).isError).toBeFalsy()
    const only = tools({ list: () => controllers().filter((c) => c.kind === 'apic') }).t
    expect(only.specs.map((s) => s.name)).toEqual(['apic'])
    for (const s of t.specs) {
      const walk = (v: unknown): void => {
        if (!v || typeof v !== 'object') return
        const o = v as Record<string, unknown>
        if (o.type === 'object') {
          expect(o.additionalProperties).toBe(false)
          expect(Object.keys(o.properties as object).length).toBeGreaterThan(0)
        }
        Object.values(o).forEach(walk)
      }
      walk(s.inputSchema)
      expect(JSON.stringify(geminiSchema(s.inputSchema))).toContain('params')
    }
  })

  it('a certificate that changed sends nothing (not even the login)', async () => {
    const before = cat.requests.length
    const { t, audit } = tools({ list: () => [{ ...controllers()[0]!, pin: apic.pin }] })
    const r = await t.call('catalyst_center', { query: 'device_by_ip', params: { ip: '10.10.20.175' } }, ctx())
    expect(r.text).toMatch(/ERROR: The certificate of .* changed/)
    await new Promise((res) => setTimeout(res, 50))
    expect(cat.requests.length).toBe(before)
    expect(audit[0]).toMatchObject({ decision: 'error' })
  })

  it('combineTools offers the controller tools beside the device tools', async () => {
    const { t } = tools()
    const first = { specs: [{ name: 'run_show_command', description: '', inputSchema: {} }], call: async () => ({ text: 'cli' }), reject: () => ({ text: 'r', isError: true }) }
    const both = combineTools(first, t)
    expect(both.specs.map((s) => s.name)).toEqual(['run_show_command', 'catalyst_center', 'apic'])
    expect((await both.call('run_show_command', {}, ctx())).text).toBe('cli')
  })
})

describe('controller setup', () => {
  const rows = new Map<string, string>()
  const repo = { getSetting: (k: string) => rows.get(k), setSetting: (k: string, v: string | null) => (v === null ? rows.delete(k) : rows.set(k, v)) }

  it('probe, compare, save: the login is checked first; a pin it did not show is refused; no secret stored', async () => {
    const store = new ControllerStore(repo)
    const svc = new ControllerService({ store, credential: async () => ({ username: 'devnet', password: PASSWORD }) })
    await expect(svc.save({ kind: 'apic', name: 'apic-lab', host: '127.0.0.1', port: apic.port, credentialId: 'cred', pin: apic.pin })).rejects.toThrow(/compare it before trusting/)
    const c = await svc.probe(`https://127.0.0.1:${apic.port}`, 443)
    expect(c.pin).toBe(apic.pin)
    const wrong = new ControllerService({ store, credential: async () => ({ username: 'devnet', password: 'nope' }) })
    await wrong.probe('127.0.0.1', apic.port)
    await expect(wrong.save({ kind: 'apic', name: 'apic-lab', host: '127.0.0.1', port: apic.port, credentialId: 'cred', pin: apic.pin })).rejects.toThrow(/HTTP 401/)
    expect(store.list()).toEqual([])
    const { info } = await svc.save({ kind: 'apic', name: 'apic-lab', host: '127.0.0.1', port: apic.port, credentialId: 'cred', pin: apic.pin })
    expect(info).toMatchObject({ kind: 'apic', host: '127.0.0.1', port: apic.port, pin: apic.pin })
    expect([...rows.values()].join('')).not.toContain(PASSWORD)
    expect([...rows.values()].join('')).not.toContain(APIC_TOKEN)
    await expect(svc.save({ kind: 'apic', name: 'apic-lab', host: '127.0.0.1', port: apic.port, credentialId: 'cred', pin: apic.pin })).rejects.toThrow(/already exists/)
    svc.remove(info.id)
    expect(store.list()).toEqual([])
  })

  it('parseTarget and IPC shapes', () => {
    expect(parseTarget('https://apic.example.net:8443/', 443)).toEqual({ host: 'apic.example.net', port: 8443 })
    expect(parseTarget('dnac.example.net', 443)).toEqual({ host: 'dnac.example.net', port: 443 })
    expect(() => parseTarget('http://dnac.example.net', 443)).toThrow(/HTTPS/)
    expect(() => parseTarget('a b', 443)).toThrow()
    const map = controllerHandlers({ list: () => [], probe: async () => ({}) as never, save: async () => ({}) as never, remove: () => undefined, merakiOrgs: async () => [], merakiNetworks: async () => [] })
    expect(() => map['controllers:save']!.schema.parse({ kind: 'apic', name: 'x', host: 'h', port: 443, credentialId: 'c', pin: 'bad' })).toThrow()
    expect(() => map['controllers:save']!.schema.parse({ kind: 'meraki', name: 'x', host: 'h', port: 443, credentialId: 'c', pin: 'SHA256:' + 'a'.repeat(43) })).toThrow()
    expect(() => map['controllers:probe']!.schema.parse({ host: 'h', port: 443, password: 'x' })).toThrow()
  })
})

describe('APIC masking edge cases (seen on the sandbox)', () => {
  it('an object named like an answer word does not mask that word; hostnames in fault text are masked', async () => {
    const fault = (dn: string, descr: string) => ({ faultInst: { attributes: { dn, severity: 'critical', code: 'F1', cause: 'c', descr } } })
    const send = async () => ({ status: 200, body: JSON.stringify({ imdata: [fault('uni/tn-ACME/ap-app/epg-Web/fault-F1', 'x'), fault('topology/pod-1/node-101/fault-F1543', 'Node 101 with hostname leaf-1 is inactive')] }) })
    const r = await apicQuery(send, {}, 'faults', { node: 101 })
    expect(r.labels).toEqual(['ACME', 'Web'])
    expect(r.hosts).toEqual(['leaf-1'])
    const privacy = new NetworkPrivacy()
    r.hosts.forEach((h) => privacy.discoverField('HOSTNAME', h))
    r.labels.forEach((l) => privacy.discoverField('DESCRIPTION', l))
    const masked = privacy.mask(r.text)
    expect(masked).toContain('· app app ·')
    expect(masked).not.toContain('leaf-1')
    expect(masked).not.toContain('ACME')
  })
})

describe('review: errors, cancel, not-found, labels', () => {
  it('a route the release lacks is an error, not "no such client"; a 400 is an error', async () => {
    const bapi = async () => ({ status: 404, body: '{ "error" : "BAPI not found with technicalName /v1/client-detail and restMethod GET" }' })
    await expect(catalystQuery(bapi, {}, 'client', { mac: '00:11:22:33:44:55' })).rejects.toThrow(/does not offer the API/)
    const bad = async () => ({ status: 400, body: '{"errorMessage":"Timestamp value cannot be in the future."}' })
    await expect(catalystQuery(bad, {}, 'client', { mac: '00:11:22:33:44:55' })).rejects.toThrow(/HTTP 400/)
  })

  it('a run stopped during a path trace still deletes it', async () => {
    const ac = new AbortController()
    const sends: string[] = []
    const send = async (method: string, path: string) => {
      sends.push(`${method} ${path}`)
      if (method === 'POST') return { status: 202, body: JSON.stringify({ response: { flowAnalysisId: '00000000-0000-0000-0000-000000000002' } }) }
      if (method === 'GET') return { status: 200, body: JSON.stringify({ response: { request: { status: 'INPROGRESS' } } }) }
      return { status: 202, body: '{}' }
    }
    await expect(catalystQuery(send, {}, 'path_trace', { source_ip: '10.0.0.1', dest_ip: '10.0.0.2' }, { signal: ac.signal, sleep: async () => ac.abort() })).rejects.toThrow(/Cancelled/)
    expect(sends.at(-1)).toBe('DELETE /dna/intent/api/v1/flow-analysis/00000000-0000-0000-0000-000000000002')
  })

  it('an error the controller writes is redacted and masked before the model sees it', async () => {
    const privacy = new NetworkPrivacy()
    privacy.discoverField('DESCRIPTION', 'PayrollCorp')
    const alias = privacy.mask('PayrollCorp')
    const audit: unknown[] = []
    const t = new ControllerTools({
      controllers: () => [{ id: 'a', kind: 'apic', name: 'apic-x', host: 'apic.corp.example', port: 443, credentialId: 'c', pin: 'SHA256:x', pinnedAt: 1 }],
      credential: async () => ({ username: 'u', password: 'p' }),
      audit: { append: (e) => void audit.push(e) },
      emit: () => {},
      privacy,
      timeoutMs: () => 1000,
      request: async (o) => {
        if (o.path === '/api/aaaLogin.json') return { status: 200, body: JSON.stringify({ imdata: [{ aaaLogin: { attributes: { token: 't' } } }] }), bytes: 1, durationMs: 1 }
        return { status: 200, body: JSON.stringify({ imdata: [{ error: { attributes: { code: '400', text: 'Unable to process the query, result dataset is too big: tn-PayrollCorp at apic.corp.example' } } }] }), bytes: 1, durationMs: 1 }
      }
    })
    const r = await t.call('apic', { query: 'faults', params: { tenant: alias } }, ctx())
    expect(r.isError).toBe(true)
    expect(r.text).not.toContain('PayrollCorp')
    expect(r.text).not.toContain('apic.corp.example')
    expect(r.text).toContain('dataset is too big')
  })

  it('only ACI names are revealed: an address that looks like a placeholder is sent as typed', async () => {
    const privacy = new NetworkPrivacy()
    privacy.discoverField('DESCRIPTION', 'ACME')
    const { t } = tools({ privacy })
    const r = await t.call('apic', { query: 'endpoint', params: { ip: privacy.mask('ACME') } }, ctx())
    expect(r.text).toMatch(/REFUSED: invalid params/)
  })

  it('path trace VRF and ACL names and vPC names in an endpoint path are masked', async () => {
    const s = shapeTrace({ request: { status: 'COMPLETED' }, networkElementsInfo: [{ name: 'edge1', ingressInterface: { physicalInterface: { name: 'Gi1', vrfName: 'PAYROLL', aclAnalysis: { aclName: 'HR-ONLY', result: 'DENY' } } } }] })
    expect(s.labels).toEqual(['PAYROLL', 'HR-ONLY'])
    const send = async () => ({ status: 200, body: JSON.stringify({ imdata: [{ fvIp: { attributes: { addr: '10.0.0.1', dn: 'uni/tn-T/ap-A/epg-E/cep-00:50:56:AA:BB:CC/ip-[10.0.0.1]', fabricPathDn: 'topology/pod-1/protpaths-101-102/pathep-[vpc-payroll-db]' } } }] }) })
    const e = await apicQuery(send, {}, 'endpoint', { ip: '10.0.0.1' })
    expect(e.labels).toContain('vpc-payroll-db')
    const f = await apicQuery(async () => ({ status: 200, body: JSON.stringify({ imdata: [{ faultInst: { attributes: { dn: 'uni/tn-T/fault-F1', severity: 'critical', descr: 'Port is part of a port-channel with name SnV_FI-1B;' } } }] }) }), {}, 'faults', { tenant: 'T' })
    expect(f.labels).toContain('SnV_FI-1B')
  })
})

describe('apicQuery error answers', () => {
  it('an APIC error object is reported, not shown as an empty answer', async () => {
    const send = async () => ({ status: 200, body: JSON.stringify({ imdata: [{ error: { attributes: { code: '400', text: 'Invalid filter' } } }] }) })
    await expect(apicQuery(send, {}, 'endpoint', { ip: '10.0.0.1' })).rejects.toThrow(/Invalid filter/)
  })
})
