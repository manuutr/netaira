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

export type Target = { kind: 'ip'; ip: string } | { kind: 'ip6'; ip: string } | { kind: 'mac'; mac: string }

const OCTET = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/

/** `aabbcc000230` → `aabb.cc00.0230`. */
export const dotted = (hex: string): string => `${hex.slice(0, 4)}.${hex.slice(4, 8)}.${hex.slice(8, 12)}`

/** A MAC in any common notation (`aabb.cc00.0230`, `aa:bb:cc:00:02:30`, `aa-bb-…`, `aabb-cc00-0230`, bare hex) as 12 lower-case hex digits, or null. */
export function macHex(s: string): string | null {
  const t = s.trim()
  if (!/^(?:[0-9a-f]{4}([.-])[0-9a-f]{4}\1[0-9a-f]{4}|[0-9a-f]{2}([:-])(?:[0-9a-f]{2}\2){4}[0-9a-f]{2}|[0-9a-f]{12})$/i.test(t)) return null
  return t.replace(/[.:-]/g, '').toLowerCase()
}

/** An IPv6 address in its compressed lower-case form (RFC 5952), or null. Hex, colons and a dotted tail only. */
export function ipv6(s: string): string | null {
  const t = s.trim()
  if (!t.includes(':') || !/^[0-9a-f:.]{2,45}$/i.test(t)) return null
  try {
    return new URL(`http://[${t}]/`).hostname.slice(1, -1)
  } catch {
    return null
  }
}

/** The IPv4, IPv6 or MAC address to look up, or an error the engineer can act on. */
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
  const six = ipv6(q)
  if (six) {
    const first = parseInt(six.split(':')[0] || '0', 16)
    if (six === '::' || six === '::1') throw new Error(`${six} is not a host address`)
    if (first >= 0xff00) throw new Error(`${six} is a multicast address, which is never learned on one port`)
    // The same link-local address is on every link of a host and of the switches.
    if ((first & 0xffc0) === 0xfe80) throw new Error(`${six} is a link-local address, which repeats on every link. Enter the host's global address or its MAC address`)
    if (six.startsWith('::ffff:')) throw new Error('Enter an IPv4-mapped address in its IPv4 form (10.10.30.57)')
    return { kind: 'ip6', ip: six }
  }
  throw new Error('Enter an IPv4 address (10.10.30.57), an IPv6 address (2001:db8:30::57) or a MAC address (aabb.cc00.0230)')
}

interface FindCommands {
  /** The default VRF's ARP entry for an address (or the whole default table). */
  arp: (ip: string) => string
  /**
   * Other VRFs, read only when the default VRF has no entry: the command that lists them, and the
   * ARP read of one of them (named in the command, so the answer says which VRF it came from).
   */
  vrfs?: { list: string; arp: (ip: string, vrf: string) => string }
  /** One read of every VRF's ARP table with the VRF in the last column (AOS-CX), instead of `vrfs`. */
  arpAll?: string
  /** The default VRF's IPv6 neighbour (ND) entry for an address (or the whole default table). */
  nd: (ip: string) => string
  mac: (hex: string) => string
  /** The port-channel summary, to resolve a channel to its member ports. */
  lag?: string
}

/**
 * VRF reads, as each vendor documents them. IOS and IOS-XE: `show ip arp vrf NAME` (the IOS-XE VRF-lite
 * guide gives no address argument, so the VRF's table is read whole and searched here). NX-OS:
 * `show ip arp ADDRESS vrf NAME` (Nexus 9000 show commands: the VRF goes last). EOS: `show ip arp vrf
 * NAME ADDRESS` (EOS manual: the VRF goes first). None of these document an all-VRF ARP form that
 * names the VRF per entry, so each VRF from `show vrf` is read in turn.
 */
const CISCO: FindCommands = { arp: (ip) => `show ip arp ${ip}`, nd: (ip) => `show ipv6 neighbors ${ip}`, vrfs: { list: 'show vrf', arp: (_ip, vrf) => `show ip arp vrf ${vrf}` }, mac: (hex) => `show mac address-table address ${dotted(hex)}`, lag: 'show etherchannel summary' }

/**
 * The reads per platform. IOS, IOS-XE, NX-OS and EOS filter by address on the device; AOS-CX
 * prints its (access-sized) tables whole and they are filtered here.
 */
export const FIND_COMMANDS: Partial<Record<SessionPlatform, FindCommands>> = {
  ios: CISCO,
  iosxe: CISCO,
  // `show ipv6 neighbor` (singular, Nexus 9000 NX-API reference) with no documented address argument: read whole.
  nxos: { ...CISCO, nd: () => 'show ipv6 neighbor', vrfs: { list: 'show vrf', arp: (ip, vrf) => `show ip arp ${ip} vrf ${vrf}` }, lag: 'show port-channel summary' },
  eos: { ...CISCO, vrfs: { list: 'show vrf', arp: (ip, vrf) => `show ip arp vrf ${vrf} ${ip}` }, lag: 'show port-channel summary' },
  aoscx: { arp: () => 'show arp', arpAll: 'show arp all-vrfs', nd: () => 'show ipv6 neighbors', mac: () => 'show mac-address-table', lag: 'show lacp aggregates' }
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
const NOT_IFACE = /^(?:arpa|dynamic|static|secure|igmp|learned|icmpv6)$/i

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

/**
 * The IPv6 neighbour (ND) entries for `ip` (compressed form): IOS and IOS-XE `show ipv6 neighbors`,
 * NX-OS `show ipv6 neighbor` (a long address on a line of its own, the row on the next), EOS and
 * AOS-CX `show ipv6 neighbors`. Addresses are compared in canonical form (devices print them in
 * other cases and compressions). One hit per interface; several only for an address on several links.
 */
export function findNeighbors(output: string, command: string, ip: string): ArpHit[] {
  const lines = output.split(/\r?\n/)
  // NX-OS wraps: an address alone on a line, the rest of its row indented on the next.
  const joined: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const next = lines[i + 1]
    if (next !== undefined && /^\s*\S+\s*$/.test(l) && ipv6(l) && /^\s+\S/.test(next)) {
      joined.push(`${l.trim()} ${next.trim()}`)
      i++
    } else joined.push(l)
  }
  const out: ArpHit[] = []
  for (const t of rows(joined.join('\n'), command)) {
    const at = t.findIndex((x) => ipv6(x) === ip)
    if (at < 0) continue
    const m = t.findIndex((x, i) => i > at && MAC_TOKEN.test(x))
    if (m < 0) {
      if (t.some((x) => /^(?:incmp|incomplete)$/i.test(x))) out.push({ mac: '', incomplete: true, line: lineOf(t) })
      continue
    }
    const iface = t.slice(m + 1).find((x) => IFACE.test(x) && !NOT_IFACE.test(x))
    const port = cleanPort(iface)
    out.push({ mac: dotted(macHex(t[m]!)!), ...(port ? { iface: port } : {}), line: lineOf(t) })
  }
  return out
}

/** At most this many non-default VRFs are read for one address. */
export const MAX_VRFS = 16

/** A VRF name that may go into a command: device output is untrusted, so nothing but a plain name. */
const VRF_NAME = /^[A-Za-z0-9][\w.:-]{0,31}$/
const NOT_VRF = /^(?:default|all|name|vrf|vrf-name)$/i

/**
 * The non-default VRFs in a `show vrf` table (IOS and IOS-XE `Name  Default RD ...`, NX-OS
 * `VRF-Name  VRF-ID State Reason`, EOS `Vrf  RD  Protocols ...`, whose column widths vary): the
 * first word of each row that starts in the header's first column. Wrapped interface lines (IOS)
 * start further right and are skipped.
 */
export function vrfNames(output: string): string[] {
  const lines = output.split(/\r?\n/)
  const h = lines.findIndex((l) => /^\s*(?:Name|VRF-Name|VRF)\s{2,}\S/i.test(l))
  if (h < 0) return []
  const col = lines[h]!.search(/\S/)
  const out: string[] = []
  for (const l of lines.slice(h + 1)) {
    if (l.search(/\S/) !== col || /^\s*-{3,}/.test(l)) continue
    const name = l.trim().split(/\s+/)[0]!
    if (VRF_NAME.test(name) && !NOT_VRF.test(name) && !out.includes(name)) out.push(name)
  }
  return out
}

/**
 * The ARP entries for `ip` in an all-VRF table whose last column is the VRF (AOS-CX `show arp
 * all-vrfs`, AOS-CX 10.15 CLI Guide): one per VRF that has it.
 */
export function findArpVrfs(output: string, command: string, ip: string): (ArpHit & { vrf: string })[] {
  const header = output.split(/\r?\n/).find((l) => /IPv4 Address/i.test(l))
  if (!header || !/\bVRF\s*$/i.test(header)) return []
  const out: (ArpHit & { vrf: string })[] = []
  for (const t of rows(output, command)) {
    const vrf = t.at(-1) ?? ''
    if (!t.includes(ip) || !VRF_NAME.test(vrf) || out.some((x) => x.vrf === vrf)) continue
    const a = findArp(t.join(' '), command, ip)
    if (a) out.push({ ...a, vrf })
  }
  return out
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
