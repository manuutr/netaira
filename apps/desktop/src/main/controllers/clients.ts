import { z } from 'zod'

/**
 * Catalyst Center and APIC: the few read-only questions Netaira may ask a controller during an
 * investigation, each answered from named fields only.
 *
 * - Method and path are fixed here. The model picks a query and gives typed values; every value is
 *   validated (IP, MAC, a narrow name charset, a node number) before it is placed in a path or an
 *   APIC filter expression, whose quoting percent-encoding alone does not protect.
 * - Answers are shaped into short lines from an allowlist of fields. DNs are never passed through:
 *   names inside them (`tn-ACME/ap-…/epg-…`) would slip past masking, so they are split into
 *   "tenant ACME · app … · epg …" and every name is reported for masking (`names`).
 *
 * Verified against the DevNet always-on sandboxes on 2026-12-05 (Catalyst Center: device by IP,
 * path trace incl. a FAILED trace; APIC 6.1: endpoint by IP and MAC, faults by tenant and node).
 * Client detail by MAC: the sandbox has no clients, so only the not-found answer was seen.
 */

export interface HttpAnswer {
  status: number
  body: string
}
/** One request to the controller, pinned and audited by the caller. */
export type Send = (method: 'GET' | 'POST' | 'DELETE', path: string, opts?: { body?: string; headers?: Record<string, string>; label?: string }) => Promise<HttpAnswer>

/** What a query returns: lines for the model, and the names in them to mask (device names, labels). */
export interface Shaped {
  text: string
  hosts: string[]
  labels: string[]
  note: string
}

export class ControllerError extends Error {}

const ipv4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/
const IPv4 = z.string().trim().regex(ipv4, 'must be an IPv4 address')
const IP = z.union([IPv4, z.string().trim().regex(/^[0-9a-fA-F:]{2,39}$/, 'must be an IP address').refine((s) => s.includes(':'), 'must be an IP address')])
/** aa:bb:cc:dd:ee:ff, aa-bb-…, or aabb.ccdd.eeff: normalised to upper-case colon form. */
const MAC = z
  .string()
  .trim()
  .transform((s) => s.replace(/[.:-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^[0-9A-F]{12}$/, 'must be a MAC address'))
  .transform((h) => h.match(/../g)!.join(':'))
/** ACI object names: letters, digits, _ . : - (no quotes, parentheses, slashes or commas). */
const AciName = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_.:-]+$/, 'must be an ACI object name (letters, digits, _ . : -)')
const Port = z.number().int().min(1).max(65535)

// ---------------------------------------------------------------- Catalyst Center

export const CatalystParams = {
  path_trace: z.strictObject({
    source_ip: IPv4,
    dest_ip: IPv4,
    protocol: z.enum(['tcp', 'udp']).optional(),
    source_port: Port.optional(),
    dest_port: Port.optional()
  }),
  client: z.strictObject({ mac: MAC }),
  device_by_ip: z.strictObject({ ip: IP })
} as const
export type CatalystQuery = keyof typeof CatalystParams

/** Path trace: how long to wait for the controller to finish, and how often to ask. */
export const TRACE_WAIT_MS = 60_000
export const TRACE_POLL_MS = 2_000

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined)
function json(a: HttpAnswer, what: string): Record<string, unknown> {
  try {
    return obj(JSON.parse(a.body))
  } catch {
    throw new ControllerError(`${what}: the answer is not JSON (HTTP ${a.status})`)
  }
}
/** Catalyst Center's own "no such object" (not a route this release lacks, which says "BAPI not found"). */
function notFound(a: HttpAnswer, what: string): boolean {
  if (a.status !== 404) return false
  if (/BAPI not found/i.test(a.body)) throw new ControllerError(`${what}: this Catalyst Center release does not offer the API (HTTP 404)`)
  return /Entity not found|No Device found|not found/i.test(a.body)
}

function ok(a: HttpAnswer, what: string): void {
  if (a.status === 401) throw new ControllerError(`${what}: the controller refused the login (HTTP 401); check the credential profile`)
  if (a.status === 403) throw new ControllerError(`${what}: the account's role does not allow this (HTTP 403)`)
  if (a.status === 429) throw new ControllerError(`${what}: the controller's API rate limit was hit (HTTP 429); try again in a minute`)
  if (a.status < 200 || a.status >= 300) throw new ControllerError(`${what}: HTTP ${a.status}`)
}

export async function catalystLogin(send: Send, username: string, password: string): Promise<Record<string, string>> {
  const a = await send('POST', '/dna/system/api/v1/auth/token', { headers: { Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` }, label: 'login' })
  ok(a, 'Login')
  const token = str(json(a, 'Login').Token)
  if (!token) throw new ControllerError('Login: no token in the answer. Is this a Catalyst Center?')
  return { 'X-Auth-Token': token }
}

export async function catalystQuery(send: Send, auth: Record<string, string>, q: CatalystQuery, p: Record<string, unknown>, opts: { signal?: AbortSignal; sleep?: (ms: number) => Promise<void>; now?: () => number } = {}): Promise<Shaped> {
  const h = { headers: auth }
  if (q === 'device_by_ip') {
    const a = await send('GET', `/dna/intent/api/v1/network-device/ip-address/${encodeURIComponent(String(p.ip))}`, { ...h, label: `device ${String(p.ip)}` })
    if (notFound(a, 'Device lookup')) return { text: `No managed device has management address ${String(p.ip)}.`, hosts: [], labels: [], note: 'not found' }
    ok(a, 'Device lookup')
    const d = obj(json(a, 'Device lookup').response)
    const host = str(d.hostname)
    const fields: [string, unknown][] = [
      ['hostname', d.hostname], ['management IP', d.managementIpAddress], ['platform', d.platformId], ['software', [d.softwareType, d.softwareVersion].filter(Boolean).join(' ')],
      ['family', d.family], ['role', d.role], ['reachability', d.reachabilityStatus], ['reachability reason', d.reachabilityFailureReason], ['uptime', d.upTime],
      ['managed', d.managementState], ['collection', d.collectionStatus], ['location', d.location ?? d.snmpLocation], ['last update', d.lastUpdated]
    ]
    return { text: lines(fields), hosts: host ? [host] : [], labels: [str(d.location), str(d.snmpLocation)].filter((x): x is string => !!x), note: 'device' }
  }
  if (q === 'client') {
    const a = await send('GET', `/dna/intent/api/v1/client-detail?macAddress=${encodeURIComponent(String(p.mac))}`, { ...h, label: `client ${String(p.mac)}` })
    if (notFound(a, 'Client lookup')) return { text: `Catalyst Center knows no client with MAC ${String(p.mac)}.`, hosts: [], labels: [], note: 'not found' }
    ok(a, 'Client lookup')
    const d = obj(json(a, 'Client lookup').detail)
    if (!Object.keys(d).length) return { text: `Catalyst Center knows no client with MAC ${String(p.mac)}.`, hosts: [], labels: [], note: 'not found' }
    const health = Array.isArray(d.healthScore) ? d.healthScore.map(obj).find((s) => s.healthType === 'OVERALL') : undefined
    const fields: [string, unknown][] = [
      ['type', d.hostType], ['status', d.connectionStatus], ['IPv4', d.hostIpV4], ['IPv6', Array.isArray(d.hostIpV6) ? d.hostIpV6.join(', ') : d.hostIpV6],
      ['host name', d.hostName], ['user', d.userId], ['connected to', d.connectedNetworkDeviceName], ['port', d.port], ['VLAN', d.vlanId], ['SSID', d.ssid],
      ['band', d.frequency], ['location', d.location], ['health', health?.score], ['last update', d.lastUpdated]
    ]
    return {
      text: lines(fields),
      hosts: [str(d.connectedNetworkDeviceName), str(d.hostName)].filter((x): x is string => !!x),
      labels: [str(d.userId), str(d.ssid), str(d.location)].filter((x): x is string => !!x),
      note: 'client'
    }
  }
  // Path trace: POST, wait for it, read it, and always delete it (it is the controller's state, not ours to keep).
  const body: Record<string, unknown> = { sourceIP: p.source_ip, destIP: p.dest_ip, inclusions: ['INTERFACE-STATS', 'ACL-TRACE'] }
  if (p.protocol) body.protocol = String(p.protocol).toUpperCase()
  if (p.source_port) body.sourcePort = String(p.source_port)
  if (p.dest_port) body.destPort = String(p.dest_port)
  const started = await send('POST', '/dna/intent/api/v1/flow-analysis', { body: JSON.stringify(body), headers: auth, label: `path trace ${String(p.source_ip)} → ${String(p.dest_ip)}` })
  ok(started, 'Path trace')
  const id = str(obj(json(started, 'Path trace').response).flowAnalysisId)
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) throw new ControllerError('Path trace: the controller returned no trace id')
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const deadline = now() + TRACE_WAIT_MS
  try {
    for (;;) {
      if (opts.signal?.aborted) throw new ControllerError('Cancelled')
      const a = await send('GET', `/dna/intent/api/v1/flow-analysis/${id}`, h)
      ok(a, 'Path trace')
      const r = obj(json(a, 'Path trace').response)
      const status = str(obj(r.request).status) ?? 'UNKNOWN'
      if (status !== 'INPROGRESS') return shapeTrace(r)
      if (now() > deadline) throw new ControllerError(`Path trace: still running after ${TRACE_WAIT_MS / 1000} s`)
      await sleep(TRACE_POLL_MS)
    }
  } finally {
    await send('DELETE', `/dna/intent/api/v1/flow-analysis/${id}`, h).catch(() => undefined)
  }
}

function lines(fields: [string, unknown][]): string {
  return fields
    .map(([k, v]) => [k, typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).trim() : ''] as const)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
}

function iface(side: unknown): { name?: string; vrf?: string; acl?: string; aclName?: string } {
  const p = obj(obj(side).physicalInterface)
  const v = obj(obj(side).virtualInterface)
  const acl = obj(p.aclAnalysis)
  const aclText = str(acl.aclName) ? `${str(acl.aclName)} ${str(acl.result) ?? ''}`.trim() : undefined
  return { name: str(p.name) ?? str(v.name), vrf: str(p.vrfName), acl: aclText, aclName: str(acl.aclName) }
}

export function shapeTrace(r: Record<string, unknown>): Shaped {
  const req = obj(r.request)
  const status = str(req.status) ?? 'UNKNOWN'
  const hops = Array.isArray(r.networkElementsInfo) ? r.networkElementsInfo.map(obj) : []
  const hosts: string[] = []
  const labels: string[] = []
  const out = [`status: ${status}${str(req.failureReason) ? ` (${str(req.failureReason)})` : ''}`, `from ${str(req.sourceIP) ?? '?'} to ${str(req.destIP) ?? '?'}${str(req.protocol) ? ` ${str(req.protocol)}` : ''}${str(req.destPort) ? ` port ${str(req.destPort)}` : ''}`]
  hops.slice(0, 40).forEach((e, i) => {
    const name = str(e.name)
    if (name) hosts.push(name)
    const inn = iface(e.ingressInterface)
    const eg = iface(e.egressInterface)
    for (const x of [inn.vrf, eg.vrf, inn.aclName, eg.aclName]) if (x && !STOCK.test(x)) labels.push(x)
    const parts = [
      `hop ${i + 1}: ${name ?? str(e.ip) ?? '?'}`,
      str(e.ip) && name ? `(${str(e.ip)})` : '',
      str(e.role) ? `role ${str(e.role)}` : '',
      inn.name ? `in ${inn.name}` : '',
      eg.name ? `out ${eg.name}` : '',
      inn.vrf || eg.vrf ? `vrf ${eg.vrf ?? inn.vrf}` : '',
      inn.acl ? `ingress ACL ${inn.acl}` : '',
      eg.acl ? `egress ACL ${eg.acl}` : ''
    ]
    out.push(parts.filter(Boolean).join(' '))
  })
  if (hops.length > 40) out.push(`(${hops.length - 40} more hops)`)
  return { text: out.join('\n'), hosts, labels: [...new Set(labels)], note: `path trace ${status}, ${hops.length} hops` }
}

// ---------------------------------------------------------------- APIC

export const ApicParams = {
  endpoint: z.union([z.strictObject({ ip: IP }), z.strictObject({ mac: MAC })]),
  faults: z.union([
    z.strictObject({ tenant: AciName, app_profile: AciName.optional(), epg: AciName.optional() }).refine((v) => !v.epg || v.app_profile, 'an EPG needs its app_profile'),
    z.strictObject({ node: z.number().int().min(1).max(16000) })
  ])
} as const
export type ApicQuery = keyof typeof ApicParams

/** Rows of a list the model sees. */
export const MAX_FAULTS = 50
const MAX_ENDPOINTS = 20

export async function apicLogin(send: Send, username: string, password: string): Promise<Record<string, string>> {
  const a = await send('POST', '/api/aaaLogin.json', { body: JSON.stringify({ aaaUser: { attributes: { name: username, pwd: password } } }), label: 'login' })
  ok(a, 'Login')
  const imdata = json(a, 'Login').imdata
  const token = Array.isArray(imdata) ? str(obj(obj(obj(imdata[0]).aaaLogin).attributes).token) : undefined
  if (!token) throw new ControllerError('Login: no token in the answer. Is this an APIC?')
  return { Cookie: `APIC-cookie=${token}` }
}

/** "uni/tn-A/ap-B/epg-C/cep-…": the policy names in a DN, by kind. */
export function dnNames(dn: string): { tenant?: string; app?: string; epg?: string; bd?: string; vrf?: string; l3out?: string } {
  const seg = (p: string) => new RegExp(`(?:^|/)${p}-([^/\\]]+)`).exec(dn)?.[1]
  return { tenant: seg('tn'), app: seg('ap'), epg: seg('epg'), bd: seg('BD'), vrf: seg('ctx'), l3out: seg('out') }
}

/** "topology/pod-1/paths-101/pathep-[eth1/36]" → "node 101 eth1/36"; vPC "protpaths-101-102" → "nodes 101-102". */
export function pathText(dn: string | undefined): string | undefined {
  if (!dn) return undefined
  const m = /pod-(\d+)\/(prot)?paths-([\d-]+)(?:\/extpaths-\d+)?\/pathep-\[([^\]]+)\]/.exec(dn)
  return m ? `pod ${m[1]} node${m[2] ? 's' : ''} ${m[3]} ${m[4]}` : undefined
}

/** A DN in words, with every policy name a separate word (so masking sees it). */
export function dnWords(dn: string): string {
  const n = dnNames(dn)
  const node = /\/node-(\d+)\//.exec(dn)?.[1]
  const words = [n.tenant && `tenant ${n.tenant}`, n.app && `app ${n.app}`, n.epg && `epg ${n.epg}`, n.bd && `bd ${n.bd}`, n.vrf && `vrf ${n.vrf}`, n.l3out && `l3out ${n.l3out}`, node && `node ${node}`].filter(Boolean)
  return words.length ? words.join(' · ') : dn.startsWith('topology/') ? 'fabric' : 'policy'
}

/** Stock ACI names: evidence, not labels (masking "common" would rewrite the word everywhere). */
/** Also the words answers are built from: a tenant named "app" must not rewrite every "app". */
export const ACI_STOCK = /^(?:common|infra|mgmt|mgmt-vrf|global|default|uni|tenant|app|epg|bd|vrf|l3out|node|nodes|pod|fabric|policy|on|since|encap|learned|ip|mac)$/i
const STOCK = ACI_STOCK
const labelsOf = (dn: string) => Object.values(dnNames(dn)).filter((x): x is string => !!x && !STOCK.test(x))

/** Text from APIC (fault descriptions): DN-shaped names split so masking can see them. */
export const splitNames = (s: string): string => s.replace(/\b(tn|ap|epg|BD|ctx|out)-([A-Za-z0-9_.:-]+)/g, '$1 $2')

function imdata(a: HttpAnswer, what: string): { cls: string; attr: Record<string, unknown>; children: unknown[] }[] {
  ok(a, what)
  const j = json(a, what)
  const err = Array.isArray(j.imdata) ? obj(obj(obj(j.imdata[0]).error).attributes) : {}
  if (str(err.text)) throw new ControllerError(`${what}: ${str(err.text)}`)
  return (Array.isArray(j.imdata) ? j.imdata : []).map((x) => {
    const [cls, v] = Object.entries(obj(x))[0] ?? ['', {}]
    return { cls, attr: obj(obj(v).attributes), children: Array.isArray(obj(v).children) ? (obj(v).children as unknown[]) : [] }
  })
}

const q = (path: string, params: Record<string, string>) => `${path}?${new URLSearchParams(params).toString()}`

export async function apicQuery(send: Send, auth: Record<string, string>, query: ApicQuery, p: Record<string, unknown>): Promise<Shaped> {
  const h = { headers: auth }
  if (query === 'endpoint') {
    let eps: { mac: string; dn: string; encap?: string; path?: string; ips: string[]; learned?: string }[] = []
    if (p.mac) {
      const rows = imdata(await send('GET', q('/api/class/fvCEp.json', { 'query-target-filter': `eq(fvCEp.mac,"${String(p.mac)}")`, 'rsp-subtree': 'children', 'rsp-subtree-class': 'fvIp' }), { ...h, label: `endpoint mac ${String(p.mac)}` }), 'Endpoint lookup')
      eps = rows.filter((r) => r.cls === 'fvCEp').map((r) => ({
        mac: str(r.attr.mac) ?? String(p.mac), dn: str(r.attr.dn) ?? '', encap: str(r.attr.encap), path: str(r.attr.fabricPathDn), learned: str(r.attr.lcC),
        ips: r.children.map((c) => str(obj(obj(obj(c).fvIp).attributes).addr)).filter((x): x is string => !!x)
      }))
    } else {
      const rows = imdata(await send('GET', q('/api/class/fvIp.json', { 'query-target-filter': `eq(fvIp.addr,"${String(p.ip)}")` }), { ...h, label: `endpoint ip ${String(p.ip)}` }), 'Endpoint lookup')
      eps = rows.filter((r) => r.cls === 'fvIp').map((r) => {
        const dn = str(r.attr.dn) ?? ''
        return { mac: /\/cep-([0-9A-F:]{17})\//i.exec(dn)?.[1] ?? '?', dn: dn.replace(/\/ip-\[[^\]]+\]$/, ''), path: str(r.attr.fabricPathDn), ips: [String(p.ip)] }
      })
    }
    if (!eps.length) return { text: `APIC has no endpoint ${p.mac ? `with MAC ${String(p.mac)}` : `with IP ${String(p.ip)}`}.`, hosts: [], labels: [], note: 'not found' }
    // A vPC or policy-group name in the path ("pathep-[vpc-web]") is a label; "eth1/7" is not.
    const pathNames = eps.map((e) => /pathep-\[([^\]]+)\]/.exec(e.path ?? '')?.[1]).filter((x): x is string => !!x && !/^eth\d/i.test(x))
    const labels = [...new Set([...eps.flatMap((e) => labelsOf(e.dn)), ...pathNames])]
    const out = eps.slice(0, MAX_ENDPOINTS).map((e) =>
      [`MAC ${e.mac}`, e.ips.length ? `IP ${e.ips.join(', ')}` : '', dnWords(e.dn), e.encap ? `encap ${e.encap}` : '', pathText(e.path) ? `on ${pathText(e.path)}` : '', e.learned ? `learned ${e.learned}` : ''].filter(Boolean).join(' · ')
    )
    if (eps.length > MAX_ENDPOINTS) out.push(`(${eps.length - MAX_ENDPOINTS} more)`)
    return { text: out.join('\n'), hosts: [], labels, note: `${eps.length} endpoint${eps.length === 1 ? '' : 's'}` }
  }
  // Faults whose DN names this tenant (EPG) or node, anchored on both sides: "/tn-ACME/" or "/tn-ACME]"
  // (policy faults live under uni/epp/…[uni/tn-ACME/…]). A DN-subtree query misses those, as
  // checked on the APIC 6.1 sandbox. Never the whole fabric.
  const key = p.node ? `node-${Number(p.node)}` : `tn-${String(p.tenant)}${p.app_profile ? `/ap-${String(p.app_profile)}` : ''}${p.epg ? `/epg-${String(p.epg)}` : ''}`
  const filter = `and(ne(faultInst.severity,"cleared"),or(wcard(faultInst.dn,"/${key}/"),wcard(faultInst.dn,"/${key}]")))`
  const rows = imdata(await send('GET', q('/api/class/faultInst.json', { 'query-target-filter': filter, 'order-by': 'faultInst.severity|desc', 'page-size': String(MAX_FAULTS) }), { ...h, label: `faults ${p.node ? `node ${Number(p.node)}` : [`tenant ${String(p.tenant)}`, p.app_profile && `app ${String(p.app_profile)}`, p.epg && `epg ${String(p.epg)}`].filter(Boolean).join(' ')}` }), 'Fault lookup')
  const faults = rows.filter((r) => r.cls === 'faultInst')
  const scope = p.node ? `node ${Number(p.node)}` : dnWords(`uni/tn-${String(p.tenant)}${p.app_profile ? `/ap-${String(p.app_profile)}` : ''}${p.epg ? `/epg-${String(p.epg)}` : ''}`)
  if (!faults.length) return { text: `No active faults under ${scope}.`, hosts: [], labels: labelsOf(`uni/tn-${String(p.tenant ?? '')}`), note: '0 faults' }
  const labels = faults.flatMap((f) => labelsOf(str(f.attr.dn) ?? ''))
  // "Node 101 with hostname leaf-1 is inactive": switch names inside fault text.
  const hosts = [...new Set(faults.flatMap((f) => [...(str(f.attr.descr) ?? '').matchAll(/\bhostname ([A-Za-z0-9_.-]+)/g)].map((m) => m[1]!)))]
  // "…port-channel with name SnV_FI-1B": policy names APIC writes into fault text.
  for (const f of faults) for (const m of (str(f.attr.descr) ?? '').matchAll(/\b(?:with name|policy group|policy-group|interface policy group) ([A-Za-z0-9_.:-]+)/gi)) if (!STOCK.test(m[1]!)) labels.push(m[1]!)
  const out = faults.map((f) =>
    [str(f.attr.severity), str(f.attr.code), str(f.attr.cause), `on ${dnWords(str(f.attr.dn) ?? '')}`, str(f.attr.lastTransition) ? `since ${str(f.attr.lastTransition)}` : '', `: ${splitNames(str(f.attr.descr) ?? '').slice(0, 300)}`].filter(Boolean).join(' ')
  )
  return { text: out.join('\n'), hosts, labels: [...new Set(labels)], note: `${faults.length}${faults.length === MAX_FAULTS ? '+' : ''} active faults under ${scope}` }
}
