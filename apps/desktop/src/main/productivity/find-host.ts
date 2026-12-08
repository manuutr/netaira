import type { SessionPlatform } from '@shared/types'
import { stripInvisible } from '../agent/untrusted'
import { parseSafe } from '../parse/safe'
import { portKey, shortPort } from '../fleet/topology'

/**
 * Find host, the pure part: what to look up, the read-only commands per platform, and the lines
 * of their (redacted) output that answer. The walk itself is in device-reads.ts.
 *
 * Device output is untrusted: ports, VLANs and lines taken from it are cleaned of control and
 * invisible characters and capped, and they are only ever shown as plain text or compared.
 */

export type Target = { kind: 'ip'; ip: string } | { kind: 'mac'; mac: string }

const OCTET = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/

/** `aabbcc000230` → `aabb.cc00.0230`. */
export const dotted = (hex: string): string => `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8, 12)}`

/** A MAC in any common notation (`aabb.cc00.0230`, `aa:bb:cc:00:02:30`, `aa-bb-…`, `aabb-cc00-0230`, bare hex) as 12 lower-case hex digits, or null. */
export function macHex(s: string): string | null {
  const t = s.trim()
  if (!/^(?:[0-9a-f]{4}([.-])[0-9a-f]{4}\1[0-9a-f]{4}|[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\2){4}[0-9a-f]{2}|[0-9a-f]{12})$/i.test(t)) return null
  return t.replace(/[.:-]/g, '').toLowerCase()
}

/** The IPv4 or MAC address to look up, or an error the engineer can act on. */
export function parseTarget(query: string): Target {
  const q = query.trim()
  const parts = q.split('.')
  if (parts.length === 4 && parts.every((p) => OCTET.test(p))) {
    if (q === '0.0.0.0' || q === '255.255.255.255') throw new Error(`${q} is not a host address`)
    return { kind: 'ip', ip: q }
  }
  const hex = macHex(q)
  if (hex) {
    if (/^0+$/.test(hex) || /^f+$/.test(hex)) throw new Error(`${dotted(hex)} is not a host's MAC address`)
    // The group bit: multicast addresses are never learned on one port.
    if (parseInt(hex.slice(0, 2), 16) & 1) throw new Error(`${dotted(hex)} is a multicast address, which is never learned on one port`)
    return { kind: 'mac', mac: dotted(hex) }
  }
  if (q.includes(':') && /^[0-9a-f:]+$/i.test(q)) throw new Error('Find host takes an IPv4 address or a MAC address; IPv6 is not supported yet')
  throw new Error('Enter an IPv4 address (10.10.30.57) or a MAC address (aabb.cc00.0230)')
}

interface FindCommands {
  arp: (ip: string) => string
  mac: (hex: string) => string
  /** The port-channel summary, to resolve a channel to its member ports. */
  lag?: string
}

const CISCO: FindCommands = { arp: (ip) => `show ip arp ${ip}`, mac: (hex) => `show mac address-table address ${dotted(hex)}`, lag: 'show etherchannel summary' }

/**
 * The reads per platform. IOS, IOS-XE, NX-OS and EOS filter by address on the device; AOS-CX
 * prints its (access-sized) tables whole and they are filtered here.
 */
export const FIND_COMMANDS: Partial<Record<SessionPlatform, FindCommands>> = {
  ios: CISCO,
  iosxe: CISCO,
  nxos: { ...CISCO, lag: 'show port-channel summary' },
  eos: { ...CISCO, lag: 'show port-channel summary' },
  aoscx: { arp: () => 'show arp', mac: () => 'show mac-address-table', lag: 'show lacp aggregates' }
}

/** Mentioned in the error for any other platform. */
export const FIND_PLATFORMS = 'IOS, IOS-XE, NX-OS, EOS and AOS-CX'

const MAX_LINE = 200
const MAX_PORT = 40

/** A line of device output as evidence: no control or invisible characters, one line, capped. */
export function cleanLine(s: string): string {
  // eslint-disable-next-line no-control-regex
  return stripInvisible(s).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE)
}

/** A port name from device output, in its usual short form, or undefined. */
export function cleanPort(s: string | undefined): string | undefined {
  // eslint-disable-next-line no-control-regex
  const v = shortPort(stripInvisible(s ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim()).slice(0, MAX_PORT)
  return v && v !== '-' ? v : undefined
}

/** An interface name: letters then a number (`Gi1/0/48`, `Vlan30`, `Ethernet1/49`, `vlan10`) or slot/port (`1/1/49`). */
const IFACE = /^(?:[A-Za-z][A-Za-z-]{0,30}\d[\w/.:-]{0,30}|\d{1,3}\/\d{1,3}(?:\/\d{1,3}){0,2})$/
const MAC_TOKEN = /^(?:[0-9a-f]{4}([.-])[0-9a-f]{4}\1[0-9a-f]{4}|[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\2){4}[0-9a-f]{2})$/i
const NOT_IFACE = /^(?:arpa|dynamic|static|secure|igmp|learned)$/i

/** Lines of a read: the echoed command and the prompt are left out (they may repeat the address). */
function rows(output: string, command: string): string[][] {
  const echo = command.trim().toLowerCase()
  return output
    .split(/\r?\n/)
    .filter((l) => !l.toLowerCase().includes(echo) && !/^\S{1,64}[#>]\s*$/.test(l.trim()))
    .map((l) => l.trim().split(/[\s,]+/).filter(Boolean))
}

const lineOf = (tokens: string[]): string => cleanLine(tokens.join(' '))

export interface ArpHit {
  mac: string
  /** The interface the entry is on (`Vlan30`, a routed port). */
  iface?: string
  incomplete?: boolean
  line: string
}

/** The ARP entry for `ip` in an ARP table (any of the supported platforms), or null. */
export function findArp(output: string, command: string, ip: string): ArpHit | null {
  for (const t of rows(output, command)) {
    const at = t.indexOf(ip)
    if (at < 0) continue
    const m = t.findIndex((x, i) => i > at && MAC_TOKEN.test(x))
    if (m < 0) {
      if (t.some((x) => /^incomplete$/i.test(x))) return { mac: '', incomplete: true, line: lineOf(t) }
      continue
    }
    const iface = t.slice(m + 1).find((x) => IFACE.test(x) && !NOT_IFACE.test(x))
    const port = cleanPort(iface)
    return { mac: dotted(macHex(t[m]!)!), ...(port ? { iface: port } : {}), line: lineOf(t) }
  }
  return null
}

export interface MacHit {
  vlan?: string
  port: string
  /** The entry is the device's own (CPU, router, supervisor, an SVI): the host is the switch itself. */
  own: boolean
  line: string
}

const OWN_PORT = /^(?:cpu|router|switch|sup-eth\d*(?:\(r\))?|vl(?:an)?\d+)$/i

/**
 * The MAC table entries for `hex` (12 hex digits), the one in `vlan` first when several VLANs
 * have it. Template rows when a bundled template parses the output; otherwise its lines.
 */
export function findMac(platform: string, output: string, command: string, hex: string, vlan?: string): MacHit | null {
  const hits: MacHit[] = []
  for (const t of rows(output, command)) {
    const m = t.findIndex((x) => MAC_TOKEN.test(x) && macHex(x) === hex)
    if (m < 0) continue
    const v = t.find((x) => /^\d{1,4}$/.test(x) && Number(x) >= 1 && Number(x) <= 4094)
    const after = t.slice(m + 1)
    const iface = after.find((x) => IFACE.test(x) && !NOT_IFACE.test(x) && x !== v)
    const raw = iface ?? after.at(-1) ?? ''
    const port = cleanPort(raw)
    if (!port) continue
    hits.push({ ...(v ? { vlan: v } : {}), port, own: OWN_PORT.test(raw) || OWN_PORT.test(port), line: lineOf(t) })
  }
  // NX-OS and AOS-CX templates parse the filtered forms; they agree with the lines, so lines win.
  if (!hits.length) {
    const p = parseSafe(platform, command, output)
    const col = (names: string[]) => names.map((n) => p?.headers.indexOf(n) ?? -1).find((i) => i >= 0) ?? -1
    const iMac = col(['MAC_ADDRESS', 'DESTINATION_ADDRESS'])
    const iVlan = col(['VLAN_ID'])
    const iPort = col(['PORTS', 'DESTINATION_PORT', 'PORT'])
    for (const r of p?.rows ?? []) {
      const cell = (i: number) => (i < 0 ? '' : Array.isArray(r[i]) ? (r[i] as string[])[0] ?? '' : (r[i] as string))
      if (macHex(cell(iMac)) !== hex) continue
      const port = cleanPort(cell(iPort))
      const v = /^\d{1,4}$/.test(cell(iVlan)) ? cell(iVlan) : undefined
      if (port) hits.push({ ...(v ? { vlan: v } : {}), port, own: OWN_PORT.test(port), line: cleanLine(r.map((c) => (Array.isArray(c) ? c.join(' ') : c)).join(' ')) })
    }
  }
  return hits.find((h) => vlan && h.vlan === vlan && !h.own) ?? hits.find((h) => !h.own) ?? hits[0] ?? null
}

/** The VLAN of an SVI (`Vlan30`, `vlan30`, `Vl30`), or undefined for any other interface. */
export function sviVlan(iface: string | undefined): string | undefined {
  const m = /^(?:vlan|vl)\s*(\d{1,4})$/i.exec(iface ?? '')
  return m && Number(m[1]) >= 1 && Number(m[1]) <= 4094 ? m[1] : undefined
}

/** A port-channel, LAG or aggregated interface (its members carry the CDP/LLDP neighbours). */
export const isChannel = (port: string): boolean => /^(?:po|port-channel|lag|ae|bundle-ether|eth-trunk)\s*\d/i.test(port)

/**
 * The member ports of `channel` in a port-channel summary (IOS `show etherchannel summary`,
 * NX-OS and EOS `show port-channel summary`): the channel's line and its continuation lines.
 */
export function channelMembers(output: string, channel: string): { members: string[]; line: string } {
  if (/^\s*Aggregate(?:-name\s*:|\s+\S+\s+is\b)/m.test(output)) return aggregateMembers(output, channel)
  const want = portKey(cleanPort(channel) ?? channel)
  const lines = output.split(/\r?\n/)
  const strip = (x: string) => x.replace(/\(.*\)$/, '')
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim().split(/\s+/)
    const at = t.findIndex((x) => portKey(cleanPort(strip(x)) ?? '') === want)
    if (at < 0) continue
    const members: string[] = []
    const take = (tokens: string[]) => {
      for (const x of tokens) {
        const p = cleanPort(strip(x))
        if (p && IFACE.test(strip(x)) && portKey(p) !== want && !members.includes(p)) members.push(p)
      }
    }
    take(t.slice(at + 1))
    // Members wrap onto lines that start with spaces (IOS, NX-OS).
    for (let j = i + 1; j < lines.length && /^\s+\S/.test(lines[j]!) && !/^\s*\d+\s/.test(lines[j]!); j++) take(lines[j]!.trim().split(/\s+/))
    return { members: members.slice(0, 16), line: cleanLine(lines[i]!) }
  }
  return { members: [], line: '' }
}

/**
 * AOS-CX LAG members, from `show lacp aggregates` (or `show interface lagN`, the same label): a
 * block per LAG, opened by `Aggregate-name : lag1` (or `Aggregate lag1 is up`), with its members
 * on one `Aggregated-interfaces : 1/1/27 1/1/28` line. AOS-CX 10.15 CLI Guide (6000/6100), "show
 * lacp aggregates" and "show interface". A LAG without LACP may not be listed by the former; it
 * then reads as no members, and the walk stops.
 */
function aggregateMembers(output: string, channel: string): { members: string[]; line: string } {
  const want = (cleanPort(channel) ?? channel).toLowerCase()
  let inside = false
  for (const raw of output.split(/\r?\n/)) {
    const open = /^\s*Aggregate(?:-name\s*:\s*(\S+)|\s+(\S+)\s+is\b)/.exec(raw)
    if (open) {
      inside = (open[1] ?? open[2] ?? '').toLowerCase() === want
      continue
    }
    const m = inside && /^\s*Aggregated-interfaces\s*:(.*)$/.exec(raw)
    if (!m) continue
    const members: string[] = []
    for (const x of m[1]!.trim().split(/\s+/)) {
      const p = cleanPort(x)
      if (p && IFACE.test(x) && !members.includes(p)) members.push(p)
    }
    return { members: members.slice(0, 16), line: cleanLine(raw) }
  }
  return { members: [], line: '' }
}
