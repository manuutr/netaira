import { z } from 'zod'
import { parseXml, xmlEscape, child, XmlError, type XmlNode } from './xml'

/**
 * PAN-OS XML API: the read-only operational questions Netaira may ask a Palo Alto firewall.
 *
 * The XML API's `type=config`, `type=commit`, `type=user-id`, `type=export`/`import` sit on the same
 * `/api/` endpoint as reads, and even `type=op` runs `request …` and `clear …` commands. So the model
 * never sends a command: it names a query from this catalog with typed parameters, and main builds
 * one `type=op` command from fixed element names, every value validated and XML-escaped. The key
 * goes in the `X-PAN-KEY` header, never in the URL.
 *
 * Preview: each command is the CLI command's XML form (what `debug cli on` prints), written from
 * the CLI, not read from a firewall or checked against one (docs/BACKLOG.md lists what to check).
 */

const ipv4 = z.string().trim().regex(/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/, 'must be an IPv4 address')
const ipv6 = z.string().trim().regex(/^[0-9a-fA-F:]{2,39}$/, 'must be an IPv6 address').refine((s) => s.includes(':'), 'must be an IPv6 address')
const ip = z.union([ipv4, ipv6])
const prefix = z
  .string()
  .trim()
  .regex(/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}\/([12]?\d|3[0-2])$/, 'must be an IPv4 prefix such as 10.0.0.0/8')
/** Zone, virtual router, gateway and tunnel names: PAN-OS object names, at most 31 characters. */
const objName = (what: string) => z.string().trim().min(1).max(31).regex(/^[A-Za-z0-9][A-Za-z0-9._ -]*$/, `must be a PAN-OS ${what} name (letters, digits, . _ - and spaces)`)
/** ethernet1/1, ethernet1/1.100, ae1, tunnel.10, loopback.1, vlan.20, or "all". */
const ifName = z
  .string()
  .trim()
  .regex(/^(?:all|(?:ethernet\d{1,2}\/\d{1,3}|ae\d{1,3})(?:\.\d{1,4})?|(?:tunnel|loopback|vlan)(?:\.\d{1,4})?)$/, 'must be an interface such as ethernet1/1, ae1.100, tunnel.10, or "all"')
const port = z.number().int().min(1).max(65535)
/** tcp/udp/icmp or an IP protocol number: PAN-OS takes the number. */
const protocol = z
  .union([z.enum(['tcp', 'udp', 'icmp']), z.number().int().min(0).max(255), z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.number().int().max(255))])
  .transform((p) => (p === 'tcp' ? 6 : p === 'udp' ? 17 : p === 'icmp' ? 1 : p))
const application = z.string().trim().min(1).max(63).regex(/^[a-z0-9][a-z0-9._-]*$/, 'must be an App-ID such as ssl or web-browsing')

/** One element: fixed name, escaped text or child elements. */
type Tree = string | number | [string, Tree][]
function el(name: string, body: Tree | undefined): string {
  if (body === undefined) return ''
  if (Array.isArray(body)) return `<${name}>${body.map(([n, b]) => el(n, b)).join('')}</${name}>`
  return `<${name}>${xmlEscape(String(body))}</${name}>`
}
const opt = (pairs: [string, unknown][]): [string, Tree][] => pairs.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, v as Tree])

export const PANOS_QUERIES = {
  system_info: {
    summary: 'Hostname, model, serial, PAN-OS version, uptime and content versions.',
    params: z.strictObject({}),
    cmd: () => el('show', [['system', [['info', []]]]])
  },
  policy_match: {
    summary: 'Which security rule would match this flow (test security-policy-match).',
    params: z.strictObject({
      from_zone: objName('zone').describe('Source zone'),
      to_zone: objName('zone').describe('Destination zone'),
      source: ip.describe('Source IP address'),
      destination: ip.describe('Destination IP address'),
      protocol: protocol.describe('tcp, udp, icmp or an IP protocol number'),
      destination_port: port.optional().describe('Destination port (tcp/udp)'),
      application: application.optional().describe('App-ID, e.g. ssl')
    }),
    cmd: (p: Record<string, unknown>) =>
      el('test', [
        [
          'security-policy-match',
          opt([
            ['from', p.from_zone],
            ['to', p.to_zone],
            ['source', p.source],
            ['destination', p.destination],
            ['protocol', p.protocol],
            ['destination-port', p.destination_port],
            ['application', p.application]
          ])
        ]
      ])
  },
  route_lookup: {
    summary: 'The forwarding entry used for one destination (test routing fib-lookup).',
    params: z.strictObject({ destination: ipv4.describe('Destination IPv4 address'), virtual_router: objName('virtual router').default('default').describe('Virtual router; default "default"') }),
    cmd: (p: Record<string, unknown>) => el('test', [['routing', [['fib-lookup', opt([['virtual-router', p.virtual_router], ['ip', p.destination]])]]]])
  },
  routes: {
    summary: 'Routing table entries, optionally for one prefix and one virtual router (show routing route).',
    params: z.strictObject({ destination: prefix.optional().describe('One prefix, e.g. 10.20.0.0/16'), virtual_router: objName('virtual router').optional() }),
    cmd: (p: Record<string, unknown>) => el('show', [['routing', [['route', opt([['destination', p.destination], ['virtual-router', p.virtual_router]])]]]])
  },
  interface: {
    summary: 'One interface (link state, speed, zone, addresses, counters), or "all" for the summary (show interface).',
    params: z.strictObject({ name: ifName.describe('e.g. ethernet1/1, or "all"') }),
    cmd: (p: Record<string, unknown>) => el('show', [['interface', String(p.name)]])
  },
  sessions: {
    summary: 'Sessions matching a filter (at least one field): rule, NAT, state, application, bytes (show session all filter).',
    params: z
      .strictObject({
        source: ip.optional(),
        destination: ip.optional(),
        destination_port: port.optional(),
        protocol: protocol.optional(),
        from_zone: objName('zone').optional(),
        to_zone: objName('zone').optional(),
        application: application.optional()
      })
      .refine((p) => Object.values(p).some((v) => v !== undefined), 'give at least one filter (source, destination, destination_port…)'),
    cmd: (p: Record<string, unknown>) =>
      el('show', [
        [
          'session',
          [
            [
              'all',
              [
                [
                  'filter',
                  opt([
                    ['source', p.source],
                    ['destination', p.destination],
                    ['destination-port', p.destination_port],
                    ['protocol', p.protocol],
                    ['from', p.from_zone],
                    ['to', p.to_zone],
                    ['application', p.application]
                  ])
                ]
              ]
            ]
          ]
        ]
      ])
  },
  ha_state: {
    summary: 'High-availability state of this firewall and its peer.',
    params: z.strictObject({}),
    cmd: () => el('show', [['high-availability', [['state', []]]]])
  },
  vpn: {
    summary: 'IKE (phase 1) or IPsec (phase 2) security associations, optionally for one gateway or tunnel.',
    params: z.union([
      z.strictObject({ sa: z.literal('ike'), gateway: objName('IKE gateway').optional() }),
      z.strictObject({ sa: z.literal('ipsec'), tunnel: objName('IPsec tunnel').optional() })
    ]),
    cmd: (p: Record<string, unknown>) => el('show', [['vpn', [p.sa === 'ike' ? ['ike-sa', opt([['gateway', p.gateway]])] : ['ipsec-sa', opt([['tunnel', p.tunnel]])]]]])
  },
  drop_counters: {
    summary: 'Global counters of severity drop that changed since the last delta read (show counter global filter delta yes severity drop). Reading a delta moves the firewall\'s delta baseline, as it does in the CLI.',
    params: z.strictObject({}),
    cmd: () => el('show', [['counter', [['global', [['filter', [['delta', 'yes'], ['severity', 'drop']]]]]]]])
  }
} as const

export type PanosQuery = keyof typeof PANOS_QUERIES
export const PANOS_QUERY_NAMES = Object.keys(PANOS_QUERIES) as PanosQuery[]

/** Params that may name an object the model only knows by its placeholder (revealed in main). */
export const PANOS_REVEALABLE = new Set(['from_zone', 'to_zone', 'virtual_router', 'gateway', 'tunnel'])

export const PanosApiInput = z.strictObject({
  query: z.enum(PANOS_QUERY_NAMES as [PanosQuery, ...PanosQuery[]]),
  params: z.record(z.string(), z.unknown()).default({}),
  reason: z.string().max(1000).optional()
})

/** The op command and the GET path for a validated query. Throws a readable error for bad params. */
export function buildPanosRequest(query: PanosQuery, raw: unknown): { cmd: string; path: string } {
  const q = PANOS_QUERIES[query]
  const parsed = (q.params as z.ZodType<Record<string, unknown>>).safeParse(raw ?? {})
  if (!parsed.success) throw new Error(parsed.error.issues.slice(0, 4).map((i) => `${i.path.join('.') || 'params'}: ${i.message}`).join('; '))
  const cmd = (q.cmd as (p: Record<string, unknown>) => string)(parsed.data)
  return { cmd, path: `/api/?${new URLSearchParams({ type: 'op', cmd }).toString()}` }
}

/** Rows of a list the model sees; the rest is counted. */
export const PANOS_MAX_ROWS = 200

type Js = string | { [k: string]: Js | Js[] }

/** An element as plain data: attributes as "@name", repeated children as arrays, text alone as a string. */
export function toJs(n: XmlNode): Js {
  const text = n.text.trim()
  if (!n.children.length && !Object.keys(n.attrs).length) return text
  // No prototype: an element named like an Object.prototype key stays plain data (xml.ts refuses them too).
  const o: { [k: string]: Js | Js[] } = Object.create(null) as { [k: string]: Js | Js[] }
  for (const [k, v] of Object.entries(n.attrs)) o[`@${k}`] = v
  for (const c of n.children) {
    const v = toJs(c)
    const prev = o[c.name]
    if (prev === undefined) o[c.name] = v
    else if (Array.isArray(prev)) prev.push(v)
    else o[c.name] = [prev as Js, v]
  }
  if (text) o['#text'] = text
  return o
}

/** Every element that holds <entry> children (not looking inside entries), breadth first. */
function lists(n: XmlNode): XmlNode[] {
  const out: XmlNode[] = []
  const queue = [n]
  while (queue.length) {
    const x = queue.shift()!
    if (x.children.some((c) => c.name === 'entry')) out.push(x)
    queue.push(...x.children.filter((c) => c.name !== 'entry'))
  }
  return out
}

/** The result without its entries: the facts around the lists (a legend, totals), or null when empty. */
function rest(n: XmlNode): Js | null {
  const strip = (x: XmlNode): XmlNode | null => {
    const children = x.children.filter((c) => c.name !== 'entry').map(strip).filter((c): c is XmlNode => !!c)
    if (!children.length && !x.text.trim() && !Object.keys(x.attrs).length) return null
    return { ...x, children }
  }
  const r = strip(n)
  return r ? toJs(r) : null
}

export interface PanosShaped {
  ok: boolean
  /** For the model, framed as untrusted. Device text (an error message) goes only here. */
  text: string
  /** Netaira's own words: shown outside the frame, so never device text. */
  note: string
  /** The device's error message, for the audit and the step (not the model's note). */
  detail?: string
  /** Rule names (policy_match): labels to mask. */
  labels: string[]
  rows?: number
}

/**
 * The PAN-OS envelope reduced to what helps. `<response status="error">` comes with HTTP 200, so the
 * status attribute decides, not the HTTP code. Never throws: a body that is not safe XML is an error.
 * Every list of entries is kept (one JSON object per line, named by its parent when there are
 * several), plus one line with whatever else the result holds.
 */
export function shapePanos(status: number, body: string, query?: PanosQuery): PanosShaped {
  let doc: XmlNode
  try {
    doc = parseXml(body)
  } catch (e) {
    return { ok: false, text: '', note: `HTTP ${status}; the answer is not well-formed XML, or declares a DTD or entities`, detail: e instanceof XmlError ? e.message : undefined, labels: [] }
  }
  if (doc.name !== 'response') return { ok: false, text: '', note: `HTTP ${status}; not a PAN-OS API answer`, labels: [] }
  const st = doc.attrs.status
  if (st !== 'success' || status < 200 || status >= 300) {
    const msg = collectText(child(doc, 'msg') ?? child(doc, 'result') ?? doc).slice(0, 500)
    const code = /^\d{1,5}$/.test(doc.attrs.code ?? '') ? ` code ${doc.attrs.code}` : ''
    return { ok: false, text: msg, note: `HTTP ${status}; PAN-OS ${st === 'error' ? 'error' : 'answer not successful'}${code}`, detail: msg, labels: [] }
  }
  const result = child(doc, 'result')
  if (!result) return { ok: true, text: collectText(doc), note: `HTTP ${status}`, labels: [] }
  const found = lists(result)
  if (!found.length) {
    const js = toJs(result)
    return { ok: true, text: typeof js === 'string' ? js : JSON.stringify(js), note: `HTTP ${status}`, labels: [] }
  }
  const labels: string[] = []
  const rows: string[] = []
  for (const l of found)
    for (const e of l.children.filter((c) => c.name === 'entry')) {
      if (query === 'policy_match' && e.attrs.name) labels.push(e.attrs.name)
      rows.push(`${found.length > 1 ? `${l.name}: ` : ''}${JSON.stringify(toJs(e))}`)
    }
  const other = rest(result)
  const head = other && typeof other !== 'string' && Object.keys(other).length ? [JSON.stringify(other)] : []
  const total = rows.length
  const note = total > PANOS_MAX_ROWS ? `HTTP ${status}, first ${PANOS_MAX_ROWS} of ${total} entries: narrow the question` : `HTTP ${status}, ${total} entries`
  return { ok: true, text: [...head, ...rows.slice(0, PANOS_MAX_ROWS)].join('\n'), note, labels, rows: total }
}

function collectText(n: XmlNode): string {
  const parts: string[] = []
  const walk = (x: XmlNode) => {
    if (x.text.trim()) parts.push(x.text.trim())
    x.children.forEach(walk)
  }
  walk(n)
  return parts.join(' ')
}

/** Op commands that act instead of read. Not reachable from the catalog; kept as a test oracle. */
export const PANOS_ACTION_ROOTS = ['request', 'clear', 'set', 'delete', 'debug', 'configure', 'commit', 'load', 'save', 'schedule', 'tftp', 'scp', 'ftp']
