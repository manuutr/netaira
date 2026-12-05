import { z } from 'zod'

/**
 * FortiOS REST API: the read-only questions Netaira may ask a FortiGate.
 *
 * The model never sends a path. It names a query from this catalog and gives typed parameters;
 * main builds the GET path from a fixed template. Monitor action endpoints (`vpn/ipsec/tunnel_up`,
 * `system/config/backup`, `system/os/reboot`…) sit next to the reads in the same tree, so a free
 * path, even "GET only", could not be proven read-only. Research and sources:
 * docs/research/vendor-apis.md §3.
 */

const ipv4 = z.string().trim().regex(/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/, 'must be an IPv4 address')
const ipv6 = z.string().trim().regex(/^[0-9a-fA-F:]+(?:%\w+)?$/, 'must be an IPv6 address').refine((s) => s.includes(':'), 'must be an IPv6 address')
const ip = z.union([ipv4, ipv6])
/** Interface, VDOM and tunnel names: FortiOS allows letters, digits and a few separators, at most 35 characters. */
const name = (what: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(35)
    .regex(/^[\w.\-:]+$/, `must be a FortiOS ${what} name`)
const port = z.number().int().min(1).max(65535)

/** FortiOS "vdom" query parameter: every query takes it; without it the API uses the admin's default (root). */
const vdom = name('VDOM').optional().describe('VDOM name; omit on a FortiGate without VDOMs')

export const FORTIOS_QUERIES = {
  policy_lookup: {
    summary: 'Which firewall policy would match this flow (FortiOS builds a test packet and asks the kernel).',
    params: z.strictObject({
      vdom,
      srcintf: name('interface').describe('Ingress interface, e.g. "port1" or "internal"'),
      sourceip: ip.describe('Source IP address'),
      dest: ip.describe('Destination IP address'),
      protocol: z
        .union([z.enum(['tcp', 'udp', 'icmp']), z.number().int().min(0).max(255), z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().int().max(255))])
        .describe('tcp, udp, icmp or an IP protocol number'),
      destport: port.optional().describe('Destination port (tcp/udp)'),
      sourceport: port.optional().describe('Source port (tcp/udp)'),
      icmptype: z.number().int().min(0).max(255).optional(),
      icmpcode: z.number().int().min(0).max(255).optional()
    }),
    path: (p: Record<string, unknown>) => ['/api/v2/monitor/firewall/policy-lookup', pick(p, ['srcintf', 'sourceip', 'dest', 'protocol', 'destport', 'sourceport', 'icmptype', 'icmpcode']), p.dest && String(p.dest).includes(':') ? { ipv6: 'true' } : {}] as const
  },
  route_lookup: {
    summary: 'The route FortiOS uses for one destination (best match in the routing table).',
    params: z.strictObject({ vdom, destination: ip.describe('Destination IP address') }),
    path: (p: Record<string, unknown>) => ['/api/v2/monitor/router/lookup', pick(p, ['destination']), String(p.destination).includes(':') ? { ipv6: 'true' } : {}] as const
  },
  routes: {
    summary: 'The IPv4 routing table (RIB): prefixes, gateway, interface, type and distance.',
    params: z.strictObject({ vdom }),
    path: () => ['/api/v2/monitor/router/ipv4', {}, {}] as const
  },
  interfaces: {
    summary: 'Interface link state, speed, duplex, addresses and counters.',
    params: z.strictObject({ vdom, interface_name: name('interface').optional().describe('One interface; omit for all') }),
    path: (p: Record<string, unknown>) => ['/api/v2/monitor/system/interface', pick(p, ['interface_name']), {}] as const
  },
  arp: {
    summary: 'The ARP table.',
    params: z.strictObject({ vdom }),
    path: () => ['/api/v2/monitor/network/arp', {}, {}] as const
  },
  ipsec: {
    summary: 'IPsec VPN tunnels: phase 1 and phase 2 state, selectors, counters, incoming and outgoing bytes.',
    params: z.strictObject({ vdom, tunnel: name('tunnel').optional().describe('One tunnel (phase 1 name); omit for all') }),
    path: (p: Record<string, unknown>) => ['/api/v2/monitor/vpn/ipsec', pick(p, ['tunnel']), {}] as const
  },
  sdwan_health: {
    summary: 'SD-WAN performance SLA probes: latency, jitter, packet loss and state per member.',
    params: z.strictObject({ vdom }),
    path: () => ['/api/v2/monitor/virtual-wan/health-check', {}, {}] as const
  },
  ha_peers: {
    summary: 'HA cluster members: serial, hostname, priority and role.',
    params: z.strictObject({ vdom }),
    path: () => ['/api/v2/monitor/system/ha-peer', {}, {}] as const
  },
  status: {
    summary: 'Model, firmware version and build, serial number and hostname.',
    params: z.strictObject({ vdom }),
    path: () => ['/api/v2/monitor/system/status', {}, {}] as const
  },
  traffic_log: {
    summary: 'Recent forward-traffic log entries matching a flow: action (accept/deny), policy id, interfaces, NAT. Newest first.',
    params: z.strictObject({
      vdom,
      source: z.enum(['memory', 'disk']).default('memory').describe('Where the FortiGate keeps logs; memory on most small units, disk on units with a log disk'),
      srcip: ip.optional(),
      dstip: ip.optional(),
      dstport: port.optional(),
      action: z.enum(['accept', 'deny', 'close', 'timeout', 'server-rst', 'client-rst']).optional(),
      policyid: z.number().int().min(0).max(4294967295).optional(),
      rows: z.number().int().min(1).max(100).default(20).describe('Entries to return (1 to 100)')
    }),
    path: (p: Record<string, unknown>) => {
      const filters = (['srcip', 'dstip', 'dstport', 'action', 'policyid'] as const).filter((k) => p[k] !== undefined).map((k) => `${k}==${String(p[k])}`)
      return [`/api/v2/log/${String(p.source)}/traffic/forward`, { rows: p.rows, filter: filters }, {}] as const
    }
  }
} as const

export type FortiQuery = keyof typeof FORTIOS_QUERIES
export const FORTIOS_QUERY_NAMES = Object.keys(FORTIOS_QUERIES) as FortiQuery[]

function pick(p: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (p[k] !== undefined) out[k] = p[k]
  return out
}

/** The tool's input: one query and its parameters. */
export const FortiApiInput = z.strictObject({
  query: z.enum(FORTIOS_QUERY_NAMES as [FortiQuery, ...FortiQuery[]]),
  params: z.record(z.string(), z.unknown()).default({}),
  reason: z.string().max(1000).optional()
})

/**
 * The GET path for a validated query. Throws a readable error for parameters the query does not
 * take or values that fail its schema. Every value is percent-encoded; repeated keys (log filters)
 * become repeated parameters.
 */
export function buildFortiPath(query: FortiQuery, raw: unknown): { path: string; params: Record<string, unknown> } {
  const q = FORTIOS_QUERIES[query]
  const parsed = (q.params as z.ZodType<Record<string, unknown>>).safeParse(raw ?? {})
  if (!parsed.success) throw new Error(parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.') || 'params'}: ${i.message}`).join('; '))
  const p = parsed.data
  const [path, qs, extra] = q.path(p) as readonly [string, Record<string, unknown>, Record<string, string>]
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries({ ...qs, ...extra })) {
    if (v === undefined || v === null) continue
    for (const x of Array.isArray(v) ? v : [v]) sp.append(k, String(x))
  }
  if (p.vdom) sp.append('vdom', String(p.vdom))
  const s = sp.toString()
  return { path: s ? `${path}?${s}` : path, params: p }
}

/** Monitor endpoints that act instead of read. Not reachable from the catalog; kept as a test oracle. */
export const FORTIOS_ACTION_PATHS = [
  '/api/v2/monitor/vpn/ipsec/tunnel_up',
  '/api/v2/monitor/vpn/ipsec/tunnel_down',
  '/api/v2/monitor/vpn/ipsec/tunnel_reset_stats',
  '/api/v2/monitor/system/config/backup',
  '/api/v2/monitor/system/config/restore',
  '/api/v2/monitor/system/os/reboot',
  '/api/v2/monitor/system/os/shutdown',
  '/api/v2/monitor/firewall/session/close',
  '/api/v2/monitor/firewall/session/clear_all',
  '/api/v2/monitor/system/ha-peer/disconnect'
]

/** Rows of a list answer the model sees; the rest is counted. */
export const MAX_ROWS = 200

/**
 * The FortiOS JSON envelope reduced to what helps: the results (rows capped) and the facts around
 * them. Never throws: a body that is not the expected envelope is returned as text with a note.
 */
export function shapeAnswer(status: number, body: string): { ok: boolean; text: string; note: string; rows?: number } {
  let j: unknown
  try {
    j = JSON.parse(body)
  } catch {
    return { ok: status >= 200 && status < 300, text: body.slice(0, 4000), note: `HTTP ${status}; the answer is not JSON` }
  }
  const env = j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : null
  const okStatus = status >= 200 && status < 300 && (env?.status === undefined || env.status === 'success')
  if (!env || !('results' in env)) return { ok: okStatus, text: JSON.stringify(j, null, 1), note: `HTTP ${status}` }
  const results = env.results
  const facts = [`HTTP ${status}`, env.vdom ? `vdom ${String(env.vdom)}` : '', env.version ? `FortiOS ${String(env.version)}` : '', env.build !== undefined ? `build ${String(env.build)}` : ''].filter(Boolean)
  if (Array.isArray(results)) {
    const total = results.length
    const shown = results.slice(0, MAX_ROWS)
    if (total > MAX_ROWS) facts.push(`first ${MAX_ROWS} of ${total} rows: narrow the question`)
    else facts.push(`${total} rows`)
    return { ok: okStatus, text: shown.map((r) => JSON.stringify(r)).join('\n'), note: facts.join(', '), rows: total }
  }
  // A map of objects (interfaces by name): one entry per line, like a list.
  if (results && typeof results === 'object') {
    const entries = Object.entries(results as Record<string, unknown>)
    if (entries.length > 1 && entries.every(([, v]) => v && typeof v === 'object')) {
      if (entries.length > MAX_ROWS) facts.push(`first ${MAX_ROWS} of ${entries.length} entries: narrow the question`)
      return { ok: okStatus, text: entries.slice(0, MAX_ROWS).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n'), note: facts.join(', '), rows: entries.length }
    }
  }
  return { ok: okStatus, text: JSON.stringify(results), note: facts.join(', ') }
}
