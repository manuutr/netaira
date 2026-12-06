/**
 * Parsers written in TypeScript for output that ntc-templates does not cover: Cisco APIC
 * `moquery` (blocks of `key : value` lines, one per managed object, whose columns depend on the
 * class) and `show endpoints` (one table per tenant, application and EPG). They return the same
 * `ParseResult` shape as a TextFSM template, under a `netaira_` template name, so the app treats
 * them like any other parser. Pure, linear in the input (no backtracking regex), and checked
 * against the same time budget between lines.
 *
 * Formats are from Cisco documentation and community transcripts [unverified on a real APIC]:
 * see docs/research/cli-cisco-apic.md.
 */
import { ParseTimeoutError, type Cell, type ParseOptions, type ParseResult } from './types'

export const NATIVE_PLATFORM = 'cisco_apic'

interface NativeParser {
  template: string
  /** A command it parses, for listings and tests. */
  example: string
  /** Matches the command as typed (whitespace collapsed, no pipe). */
  command: RegExp
  parse: (text: string, opts: ParseOptions) => ParseResult | null
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

function lines(text: string, opts: ParseOptions): { list: string[]; check: (i: number) => void } {
  const deadline = opts.budgetMs !== undefined ? now() + opts.budgetMs : undefined
  return {
    list: text.replace(/\r\n?/g, '\n').split('\n'),
    check: (i) => {
      if ((i & 63) === 0 && deadline !== undefined && now() > deadline) throw new ParseTimeoutError()
    }
  }
}

/**
 * `moquery` block output:
 *
 *     Total Objects shown: 2
 *
 *     # fv.Tenant
 *     name         : common
 *     dn           : uni/tn-common
 *     ...
 *
 * One row per object; the columns are `class`, then every attribute in first-seen order (objects
 * of several classes, `-c a,b`, share one table). An attribute line inside an object is
 * `key<spaces>: value` (the value may be empty or contain colons, like a MAC or a timestamp).
 */
export function parseMoquery(text: string, opts: ParseOptions = {}): ParseResult | null {
  const { list, check } = lines(text, opts)
  const headers = ['class']
  const index = new Map<string, number>([['class', 0]])
  const objects: Map<number, string>[] = []
  let cur: Map<number, string> | undefined
  for (let i = 0; i < list.length; i++) {
    check(i)
    const line = list[i]!.trimEnd()
    const head = /^#\s*([A-Za-z][\w]*\.[A-Za-z][\w]*)\s*$/.exec(line)
    if (head) {
      cur = new Map([[0, head[1]!.replace('.', '')]])
      objects.push(cur)
      continue
    }
    if (!line.trim()) continue
    if (!cur) continue
    const kv = /^([A-Za-z][\w]*)\s*:(?: (.*))?$/.exec(line)
    if (!kv) continue
    const key = kv[1]!
    let col = index.get(key)
    if (col === undefined) {
      col = headers.length
      headers.push(key)
      index.set(key, col)
    }
    cur.set(col, (kv[2] ?? '').trim())
  }
  if (!objects.length) return null
  const rows: Cell[][] = objects.map((o) => headers.map((_, c) => o.get(c) ?? ''))
  const result: ParseResult = { template: 'netaira_cisco_apic_moquery', ntcPlatform: NATIVE_PLATFORM, headers, rows }
  if (index.has('dn')) result.keys = ['dn']
  return result
}

const ENDPOINT_HEADERS = ['TENANT', 'APPLICATION', 'EPG', 'MAC', 'IP', 'SOURCE', 'NODE', 'INTERFACE', 'ENCAP']

/**
 * `show endpoints`:
 *
 *     Dynamic Endpoints:
 *     Tenant      : Prod
 *     Application : app1
 *     AEPg        : epg1
 *
 *      End Point MAC      IP Address        Source        Node        Interface   Encap
 *      -----------------  ----------------  ------------  ----------  ----------  ---------
 *      00:50:56:B6:3F:9A  10.1.1.10         learned       101         eth1/3      vlan-100
 *                         10.1.1.12
 *
 * Column edges come from the dashes line. A line whose MAC cell is empty continues the row above
 * (more IP addresses, a second node of a vPC pair). The Tenant / Application / AEPg lines above a
 * table fill the first three columns of its rows.
 */
export function parseShowEndpoints(text: string, opts: ParseOptions = {}): ParseResult | null {
  const { list, check } = lines(text, opts)
  const ctx = { TENANT: '', APPLICATION: '', EPG: '' }
  let spans: [number, number][] | undefined
  let headerSeen = false
  const rows: { ctx: typeof ctx; mac: string; ip: string[]; source: string; node: string[]; iface: string[]; encap: string }[] = []
  const cell = (line: string, k: number) => {
    const s = spans![k]
    return s ? line.slice(s[0], k === spans!.length - 1 ? undefined : s[1]).trim() : ''
  }
  for (let i = 0; i < list.length; i++) {
    check(i)
    const line = list[i]!.replace(/\t/g, ' ').trimEnd()
    const c = /^\s*(Tenant|Application|AEPg)\s*:\s*(\S*)\s*$/i.exec(line)
    if (c) {
      const key = c[1]!.toLowerCase() === 'tenant' ? 'TENANT' : c[1]!.toLowerCase() === 'application' ? 'APPLICATION' : 'EPG'
      ctx[key] = c[2]!
      spans = undefined
      headerSeen = false
      continue
    }
    if (/End\s*Point\s+MAC/i.test(line) && /IP\s+Address/i.test(line)) {
      headerSeen = true
      spans = undefined
      continue
    }
    if (headerSeen && !spans && /^\s*-{3,}(?:\s+-{3,})+\s*$/.test(line)) {
      spans = [...line.matchAll(/-+/g)].map((m) => [m.index, m.index + m[0].length])
      continue
    }
    if (!spans) continue
    if (!line.trim()) continue
    if (spans.length < 6) continue
    const mac = cell(line, 0)
    const ip = cell(line, 1)
    const node = cell(line, 3)
    const iface = cell(line, 4)
    if (mac) {
      if (!/^[0-9A-F]{2}(?::[0-9A-F]{2}){5}$/i.test(mac)) {
        // Not a row of this table (a footer, the next prompt): the table is over.
        spans = undefined
        headerSeen = false
        continue
      }
      rows.push({ ctx: { ...ctx }, mac, ip: ip ? [ip] : [], source: cell(line, 2), node: node ? [node] : [], iface: iface ? [iface] : [], encap: cell(line, 5) })
      continue
    }
    const prev = rows.at(-1)
    if (!prev) continue
    if (ip) prev.ip.push(ip)
    if (node) prev.node.push(node)
    if (iface) prev.iface.push(iface)
  }
  if (!rows.length) return null
  const one = (v: string[]): Cell => (v.length > 1 ? v : (v[0] ?? ''))
  return {
    template: 'netaira_cisco_apic_show_endpoints',
    ntcPlatform: NATIVE_PLATFORM,
    headers: ENDPOINT_HEADERS,
    rows: rows.map((r) => [r.ctx.TENANT, r.ctx.APPLICATION, r.ctx.EPG, r.mac, one(r.ip), r.source, one(r.node), one(r.iface), r.encap]),
    keys: ['MAC']
  }
}

/** Native parsers per Netaira platform id. */
const NATIVE: Readonly<Record<string, readonly NativeParser[]>> = {
  apic: [
    // Only the block format: -o json, xml or table print something else.
    { template: 'netaira_cisco_apic_moquery', example: 'moquery -c fvTenant', command: /^moquery(?=\s)(?!.*\s(?:-o|--output)(?:\s|=)(?!block\b))/, parse: parseMoquery },
    { template: 'netaira_cisco_apic_show_endpoints', example: 'show endpoints', command: /^show endpoints(?:\s|$)/, parse: parseShowEndpoints }
  ]
}

/** The native parser for this command, or undefined (a pipe, another platform, another command). */
export function nativeParser(platform: string, command: string): NativeParser | undefined {
  const c = command.trim().replace(/\s+/g, ' ')
  if (!c || c.includes('|')) return undefined
  return NATIVE[platform]?.find((p) => p.command.test(c))
}

/** Native templates, for listings: name and an example command they parse. */
export function nativeTemplates(platform?: string): { template: string; ntcPlatform: string; command: string }[] {
  return Object.entries(NATIVE)
    .filter(([p]) => platform === undefined || p === platform)
    .flatMap(([, ps]) => ps.map((p) => ({ template: p.template, ntcPlatform: NATIVE_PLATFORM, command: p.example })))
}
