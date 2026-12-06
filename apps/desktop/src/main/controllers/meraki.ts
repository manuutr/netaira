import { z } from 'zod'
import type { MerakiScope } from '@shared/controllers'
import { ControllerError, type Shaped } from './clients'

/**
 * Meraki Dashboard API: a few read-only point questions about one device or client, inside the one
 * organization and network the user picked in Settings.
 *
 * - The key is org-wide (often several orgs). The model never gives an org or network id and has
 *   no listing query: every path is built here from the saved scope and a validated serial, MAC or
 *   IP. A device answer whose `networkId` is not the saved network is refused before it is shaped.
 * - GET only. Live Tools (ping, cable test, ARP) are create-then-poll POSTs and are left out.
 * - Answers are shaped from named fields; device, client and neighbour names are reported for
 *   masking; street address, coordinates and notes are never passed on.
 *
 * Preview: paths, parameters and fields were checked against Cisco's API v1 reference pages
 * (v1.77.0) on 2026-12-05, not against a live dashboard: the published DevNet demo key answered
 * 401 "Invalid API key" that day (docs/BACKLOG.md). Array filters are sent as `serials[]=`, the
 * form Meraki's own Python SDK uses; the reference names the parameter `serials`.
 */

export interface MerakiAnswer {
  status: number
  body: string
}
/** One GET to the saved Meraki host, audited (and 429-handled) by the caller. */
export type MerakiSend = (path: string, label: string) => Promise<MerakiAnswer>

/** Q2XX-ABCD-1234: Meraki serials are three groups of four. */
const Serial = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/, 'must be a Meraki serial such as Q2XX-ABCD-1234')
const ipv4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/
const IPv4 = z.string().trim().regex(ipv4, 'must be an IPv4 address')
/** aa:bb:cc:dd:ee:ff, aa-bb-…, or aabb.ccdd.eeff: normalised to lower-case colon form (Meraki's). */
const MAC = z
  .string()
  .trim()
  .transform((s) => s.replace(/[.:-]/g, '').toLowerCase())
  .pipe(z.string().regex(/^[0-9a-f]{12}$/, 'must be a MAC address'))
  .transform((h) => h.match(/../g)!.join(':'))
/** Switch port ids: "1", "24", or a module port "1_C3850-NM-4-10G_1". */
const PortId = z.string().trim().max(40).regex(/^[A-Za-z0-9_-]+$/, 'must be a switch port id such as "12"')

export const MerakiParams = {
  device: z.strictObject({ serial: Serial }),
  neighbors: z.strictObject({ serial: Serial }),
  switch_ports: z.strictObject({ serial: Serial, port: z.union([PortId, z.number().int().min(1).max(999).transform(String)]).optional() }),
  appliance_uplinks: z.strictObject({ serial: Serial }),
  loss_latency: z.strictObject({ serial: Serial, ip: IPv4.default('8.8.8.8'), uplink: z.enum(['wan1', 'wan2', 'wan3', 'wan4', 'cellular']).optional() }),
  client: z.union([z.strictObject({ mac: MAC }), z.strictObject({ ip: IPv4 })])
} as const
export type MerakiQuery = keyof typeof MerakiParams

export const MAX_PORT_ROWS = 60
const MAX_CLIENTS = 10

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined)
const enc = encodeURIComponent

function json(a: MerakiAnswer, what: string): unknown {
  try {
    return JSON.parse(a.body)
  } catch {
    throw new ControllerError(`${what}: the answer is not JSON (HTTP ${a.status})`)
  }
}

/** Meraki's own error text: {"errors": ["…"]}. */
const errText = (a: MerakiAnswer): string => {
  try {
    return arr(obj(JSON.parse(a.body)).errors).map(String).join('; ').slice(0, 200)
  } catch {
    return ''
  }
}

/** A Meraki refusal: Netaira's own words, and Meraki's error text apart (`detail`), framed as untrusted. */
export class MerakiError extends ControllerError {
  constructor(
    message: string,
    readonly detail?: string
  ) {
    super(message)
  }
}

export function merakiOk(a: MerakiAnswer, what: string): void {
  if (a.status >= 200 && a.status < 300) return
  const e = errText(a) || undefined
  if (a.status === 401) throw new MerakiError(`${what}: Meraki refused the API key (HTTP 401); check the key in the credential profile`, e)
  if (a.status === 403) throw new MerakiError(`${what}: the key's admin has no access to this (HTTP 403)`, e)
  if (a.status === 429) throw new MerakiError(`${what}: the organization's API rate limit was hit (HTTP 429); try again in a few seconds`, e)
  throw new MerakiError(`${what}: HTTP ${a.status}`, e)
}

/**
 * Meraki API keys are 40 hexadecimal characters. A profile password of any other shape (an SSH or
 * enable password) is never sent to Meraki's cloud, whichever profile the renderer names.
 */
export function merakiKey(password: string): string {
  const k = password.trim()
  if (!/^[0-9a-f]{40}$/i.test(k)) throw new ControllerError('The credential profile\'s password is not a Meraki API key (40 hexadecimal characters); nothing was sent')
  return k
}

function lines(fields: [string, unknown][]): string {
  return fields
    .map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean).join(', ') : (str(v) ?? '')] as const)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
}

/** The device record, refused unless it is in the saved network. Null when the key sees no such serial. */
async function deviceIn(send: MerakiSend, scope: MerakiScope, serial: string): Promise<Record<string, unknown> | null> {
  const a = await send(`/api/v1/devices/${enc(serial)}`, `device ${serial}`)
  if (a.status === 404) return null
  merakiOk(a, 'Device lookup')
  const d = obj(json(a, 'Device lookup'))
  if (str(d.networkId) !== scope.networkId) throw new ControllerError(`Device ${serial} is not in the network this Meraki entry is scoped to; nothing about it is shown`)
  return d
}

const notFound = (serial: string): Shaped => ({ text: `No device with serial ${serial} in this network (or the key cannot see it).`, hosts: [], labels: [], note: 'not found' })

export async function merakiQuery(send: MerakiSend, scope: MerakiScope, q: MerakiQuery, p: Record<string, unknown>): Promise<Shaped> {
  const org = enc(scope.orgId)
  if (q === 'client') {
    const filter: Record<string, string> = p.mac ? { mac: String(p.mac) } : { ip: String(p.ip) }
    const qs = new URLSearchParams({ ...filter, timespan: '86400', perPage: String(MAX_CLIENTS) }).toString()
    const a = await send(`/api/v1/networks/${enc(scope.networkId)}/clients?${qs}`, `client ${Object.values(filter)[0]}`)
    merakiOk(a, 'Client lookup')
    const rows = arr(json(a, 'Client lookup')).map(obj)
    const what = p.mac ? `MAC ${String(p.mac)}` : `IP ${String(p.ip)}`
    if (!rows.length) return { text: `No client with ${what} seen in this network in the last 24 hours.`, hosts: [], labels: [], note: 'not found' }
    const hosts: string[] = []
    const labels: string[] = []
    const out = rows.slice(0, MAX_CLIENTS).map((c) => {
      for (const h of [c.recentDeviceName, c.description]) if (str(h)) hosts.push(str(h)!)
      for (const l of [c.user, c.ssid, c.namedVlan]) if (str(l)) labels.push(str(l)!)
      return lines([
        ['MAC', c.mac], ['IP', c.ip], ['IPv6', c.ip6], ['description', c.description], ['user', c.user], ['status', c.status],
        ['connected to', c.recentDeviceName], ['device serial', c.recentDeviceSerial], ['connection', c.recentDeviceConnection], ['switch port', c.switchport],
        ['VLAN', c.vlan], ['named VLAN', c.namedVlan], ['SSID', c.ssid], ['manufacturer', c.manufacturer], ['OS', c.os], ['first seen', c.firstSeen], ['last seen', c.lastSeen]
      ])
    })
    return { text: out.join('\n\n'), hosts, labels, note: `${rows.length} client${rows.length === 1 ? '' : 's'}` }
  }

  const serial = String(p.serial)
  const d = await deviceIn(send, scope, serial)
  if (!d) return notFound(serial)
  const name = str(d.name)
  const hosts = name ? [name] : []

  if (q === 'device') {
    const a = await send(`/api/v1/organizations/${org}/devices/availabilities?${new URLSearchParams({ 'serials[]': serial }).toString()}`, `availability ${serial}`)
    merakiOk(a, 'Device status')
    const st = obj(arr(json(a, 'Device status')).map(obj).find((x) => str(x.serial) === serial))
    const tags = arr(d.tags).map((t) => str(t)).filter((x): x is string => !!x)
    return {
      text: lines([
        ['name', d.name], ['serial', d.serial], ['model', d.model], ['type', st.productType], ['status', st.status], ['MAC', d.mac], ['LAN IP', d.lanIp],
        ['firmware', d.firmware], ['tags', tags]
      ]),
      hosts,
      labels: tags,
      note: `device${str(st.status) ? ` ${str(st.status)}` : ''}`
    }
  }

  if (q === 'neighbors') {
    const a = await send(`/api/v1/devices/${enc(serial)}/lldpCdp`, `lldp/cdp ${serial}`)
    merakiOk(a, 'Neighbours')
    const ports = Object.entries(obj(obj(json(a, 'Neighbours')).ports))
    if (!ports.length) return { text: `${name ?? serial}: no LLDP or CDP neighbours.`, hosts, labels: [], note: '0 neighbours' }
    const out = ports.slice(0, MAX_PORT_ROWS).map(([port, v]) => {
      const cdp = obj(obj(v).cdp)
      const lldp = obj(obj(v).lldp)
      for (const h of [cdp.deviceId, lldp.systemName]) if (str(h)) hosts.push(str(h)!)
      const parts = [
        `port ${port}`,
        str(lldp.systemName) ? `LLDP ${str(lldp.systemName)}${str(lldp.portId) ? ` ${str(lldp.portId)}` : ''}${str(lldp.managementAddress) ? ` (${str(lldp.managementAddress)})` : ''}` : '',
        str(cdp.deviceId) ? `CDP ${str(cdp.deviceId)}${str(cdp.portId) ? ` ${str(cdp.portId)}` : ''}${str(cdp.address) ? ` (${str(cdp.address)})` : ''}` : ''
      ]
      return parts.filter(Boolean).join(' · ')
    })
    return { text: out.join('\n'), hosts, labels: [], note: `${ports.length} port${ports.length === 1 ? '' : 's'} with neighbours` }
  }

  if (q === 'switch_ports') {
    const a = await send(`/api/v1/devices/${enc(serial)}/switch/ports/statuses`, `switch ports ${serial}`)
    merakiOk(a, 'Switch ports')
    let rows = arr(json(a, 'Switch ports')).map(obj)
    if (p.port !== undefined) rows = rows.filter((r) => str(r.portId) === String(p.port))
    if (!rows.length) return { text: p.port !== undefined ? `${name ?? serial} has no port ${String(p.port)}.` : `${name ?? serial} reports no switch ports (is it a switch?).`, hosts, labels: [], note: 'no ports' }
    const out = rows.slice(0, MAX_PORT_ROWS).map((r) => {
      const lldp = obj(r.lldp)
      const cdp = obj(r.cdp)
      for (const h of [lldp.systemName, cdp.deviceId]) if (str(h)) hosts.push(str(h)!)
      return [
        `port ${str(r.portId) ?? '?'}`,
        str(r.enabled) === 'false' ? 'disabled' : str(r.status),
        str(r.speed),
        str(r.duplex) ? `${str(r.duplex)} duplex` : '',
        r.isUplink === true ? 'uplink' : '',
        str(r.clientCount) ? `${str(r.clientCount)} clients` : '',
        arr(r.errors).length ? `errors: ${arr(r.errors).map(String).join(', ')}` : '',
        arr(r.warnings).length ? `warnings: ${arr(r.warnings).map(String).join(', ')}` : '',
        str(obj(r.trafficInKbps).total) ? `${str(obj(r.trafficInKbps).total)} kbps` : '',
        str(lldp.systemName) ? `LLDP ${str(lldp.systemName)}${str(lldp.portId) ? ` ${str(lldp.portId)}` : ''}` : '',
        str(cdp.deviceId) ? `CDP ${str(cdp.deviceId)}${str(cdp.portId) ? ` ${str(cdp.portId)}` : ''}` : ''
      ]
        .filter(Boolean)
        .join(' · ')
    })
    if (rows.length > MAX_PORT_ROWS) out.push(`(${rows.length - MAX_PORT_ROWS} more ports)`)
    return { text: out.join('\n'), hosts, labels: [], note: `${rows.length} port${rows.length === 1 ? '' : 's'}` }
  }

  if (q === 'appliance_uplinks') {
    const a = await send(`/api/v1/organizations/${org}/appliance/uplink/statuses?${new URLSearchParams({ 'serials[]': serial }).toString()}`, `uplinks ${serial}`)
    merakiOk(a, 'Uplinks')
    const u = arr(json(a, 'Uplinks')).map(obj).find((x) => str(x.serial) === serial)
    if (!u) return { text: `${name ?? serial} reports no appliance uplinks (is it an MX or Z?).`, hosts, labels: [], note: 'no uplinks' }
    const ha = obj(u.highAvailability)
    const out = [lines([['appliance', name ?? serial], ['model', u.model], ['last reported', u.lastReportedAt], ['HA', ha.enabled === true ? `enabled, ${str(ha.role) ?? '?'}` : undefined]])]
    for (const l of arr(u.uplinks).map(obj))
      out.push([str(l.interface) ?? '?', str(l.status), str(l.ip) ? `IP ${str(l.ip)}` : '', str(l.gateway) ? `gateway ${str(l.gateway)}` : '', str(l.publicIp) ? `public ${str(l.publicIp)}` : '', str(l.ipAssignedBy) ? `by ${str(l.ipAssignedBy)}` : ''].filter(Boolean).join(' · '))
    return { text: out.join('\n'), hosts, labels: [], note: `${arr(u.uplinks).length} uplinks` }
  }

  // loss_latency: the last five minutes to one address, summarised.
  const qs = new URLSearchParams({ ip: String(p.ip), timespan: '300', resolution: '60', ...(p.uplink ? { uplink: String(p.uplink) } : {}) }).toString()
  const a = await send(`/api/v1/devices/${enc(serial)}/lossAndLatencyHistory?${qs}`, `loss and latency ${serial}`)
  merakiOk(a, 'Loss and latency')
  const s = arr(json(a, 'Loss and latency')).map(obj)
  const num = (k: string) => s.map((x) => x[k]).filter((v): v is number => typeof v === 'number')
  if (!s.length) return { text: `${name ?? serial}: no loss and latency samples to ${String(p.ip)} in the last five minutes.`, hosts, labels: [], note: '0 samples' }
  const loss = num('lossPercent')
  const lat = num('latencyMs')
  const avg = (v: number[]) => (v.length ? Math.round((v.reduce((x, y) => x + y, 0) / v.length) * 10) / 10 : undefined)
  const out = [
    lines([['device', name ?? serial], ['target', p.ip], ['uplink', p.uplink ?? 'default'], ['samples', s.length], ['loss % avg', avg(loss)], ['loss % max', loss.length ? Math.max(...loss) : undefined], ['latency ms avg', avg(lat)], ['latency ms max', lat.length ? Math.max(...lat) : undefined]]),
    ...s.slice(-10).map((x) => `${str(x.startTime) ?? '?'}: loss ${str(x.lossPercent) ?? '?'}% latency ${str(x.latencyMs) ?? '?'} ms${str(x.jitter) ? ` jitter ${str(x.jitter)} ms` : ''}`)
  ]
  return { text: out.join('\n'), hosts, labels: [], note: `${s.length} samples` }
}

/** Settings only (never a model tool): the organizations the key can see, for the user to pick. */
export async function merakiOrganizations(send: MerakiSend): Promise<{ id: string; name: string }[]> {
  const a = await send('/api/v1/organizations', 'organizations')
  merakiOk(a, 'Organizations')
  return arr(json(a, 'Organizations'))
    .map(obj)
    .map((o) => ({ id: str(o.id) ?? '', name: str(o.name) ?? '' }))
    .filter((o) => /^[\w-]{1,40}$/.test(o.id))
}

/** Settings only: the organization's networks, for the user to pick one. */
export async function merakiNetworks(send: MerakiSend, orgId: string): Promise<{ id: string; name: string }[]> {
  const a = await send(`/api/v1/organizations/${enc(orgId)}/networks?perPage=1000`, 'networks')
  merakiOk(a, 'Networks')
  return arr(json(a, 'Networks'))
    .map(obj)
    .map((n) => ({ id: str(n.id) ?? '', name: str(n.name) ?? '' }))
    .filter((n) => /^[\w-]{1,40}$/.test(n.id))
}

/** Save check: the network exists, the key reads it, and it belongs to the chosen organization. */
export async function merakiCheckScope(send: MerakiSend, scope: Pick<MerakiScope, 'orgId' | 'networkId'>): Promise<string> {
  const a = await send(`/api/v1/networks/${enc(scope.networkId)}`, 'network')
  merakiOk(a, 'Network check')
  const n = obj(json(a, 'Network check'))
  if (str(n.organizationId) !== scope.orgId) throw new ControllerError('Network check: the network is not in the chosen organization')
  return str(n.name) ?? scope.networkId
}
