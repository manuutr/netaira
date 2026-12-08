import { EQUIVALENTS, type PlatformId } from '@netaira/cli-model'
import { compareSnapshots, type ChangeReport, type CheckId, type CheckRead, type CheckTable, type NeighborLink, type NeighborView, type ReadStep, type SnapshotSummary } from '@shared/device-reads'
import type { Session, SessionPlatform } from '@shared/types'
import { matchSession, parseLinks, portKey, TOPOLOGY_ALTERNATIVES, TOPOLOGY_COMMANDS } from '../fleet/topology'
import { parseTable, RUN_PARSE_BUDGET_MS } from './parsers'
import type { GuardedRunner, Source } from './runner'
import { sameHost } from '@shared/cli'

/**
 * Live reads around the open session, for the person at the keyboard:
 *
 * - neighbours: the CDP/LLDP links of the device on screen, matched to saved sessions;
 * - change check: a before snapshot of a few show commands, then an after snapshot compared with it,
 *   for a change the engineer types by hand.
 *
 * Every command runs on the open tab through the GuardedRunner as a read (classified again for the
 * tab's platform, refused unless it is read-only, audited, redacted). The renderer names a tab, never
 * a command. Snapshots live in memory, by session, until Netaira quits: nothing is written to disk.
 */

interface Check {
  id: CheckId
  label: string
  /** Rows of the equivalents table, first one the platform has wins. */
  from: string[]
  /** Commands for checks only one vendor has (no equivalents row). */
  own?: Partial<Record<PlatformId, string>>
}

export const CHECKS: readonly Check[] = [
  { id: 'interfaces', label: 'Interfaces', from: ['interface-status', 'ip-interfaces'] },
  { id: 'bgp', label: 'BGP peers', from: ['bgp-summary'] },
  { id: 'ospf', label: 'OSPF neighbors', from: ['ospf-neighbors'] },
  { id: 'routes', label: 'Routing table', from: ['routes'] },
  { id: 'ha', label: 'High availability', from: ['ha-status'] },
  { id: 'vpn', label: 'IPsec tunnels', from: ['ipsec-tunnels'] },
  { id: 'sdwan', label: 'SD-WAN health', from: [], own: { fortios: 'diagnose sys sdwan health-check' } }
]

/**
 * Tables for check outputs no bundled template parses (or whose upstream template stops at a line
 * newer firmware prints). Column names follow the ntc templates, so KEYS and NOISE apply unchanged.
 */
const FORTI_TUNNEL = /^\s*'([^'\n]{1,64})'\s+(\S+)\s+selectors\(total,up\):\s*(\d+)\/(\d+)/
/**
 * `S*      0.0.0.0/0 [10/0] via 203.0.113.41, port1, [1/0]`, `O E2    192.0.2.0/24 [110/10] via 10.1.1.3, port2, 01:39:31`,
 * `C       10.2.2.0/24 is directly connected, port7`, and ECMP continuation lines `                [110/2] via 10.1.1.1, port1, 00:49:01`.
 * The code is one or more words (`O*E2`, `O IA`, `B*`) before the prefix.
 */
const FORTI_ROUTE = /^\s*(?:([A-Za-z*][A-Za-z0-9* ]*?)\s+)?(?:(\d+\.\d+\.\d+\.\d+\/\d+|[0-9a-fA-F]*:[0-9a-fA-F:]*\/\d+)\s+)?(?:\[(\d+)\/(\d+)\]\s+via\s+([^,\s]+)(?:\s+tunnel\s+\S+)?|(is directly connected)),\s*([^,\s]+)/
/** `10.10.10.253 4      65400      41      37        4    0    0 00:23:39        8` (BGP summary neighbor row). */
const FORTI_BGP = /^(\d+\.\d+\.\d+\.\d+|[0-9a-fA-F]*:[0-9a-fA-F:]+)\s+[46]\s+(\d+(?:\.\d+)?)\s+\d+\s+\d+\s+\d+\s+\d+\s+\d+\s+(\S+)\s+(\S+(?:\s+\(\S+\))?)\s*$/
/** `10.11.101.1     255   Full/DR         00:00:35    10.11.101.1     port1` (OSPF neighbor row). */
const FORTI_OSPF = /^(\d+\.\d+\.\d+\.\d+)\s+(\d+)\s+(\S+)\s+(\d+:\d+:\d+|-)\s+(\d+\.\d+\.\d+\.\d+)\s+(\S+)\s*$/
/** `Seq(1 R150): state(alive), packet-loss(0.000%) latency(0.110), jitter(0.024) sla_map=0x0` (6.2 prints `Seq(1):`). */
const FORTI_SLA = /^\s*Seq\((\d+)(?:\s+([^)]+))?\):\s*state\s*\((\w+)\)(?:.*?\bsla_map=(\S+))?/
/** `Primary     : FGT-A          , FG5H0E1234567890, HA cluster index = 0` (also Master/Slave/Secondary). */
const FORTI_HA_UNIT = /^(Master|Primary|Slave|Secondary)\s*:\s+(\S+)\s*,\s+(\S+),\s+(?:HA\s+)?cluster\s+index\s*=\s*\d+/

function fortiTunnels(output: string): CheckTable | null {
  const rows: string[][] = []
  for (const line of output.split(/\r?\n/)) {
    const m = FORTI_TUNNEL.exec(line)
    if (m) rows.push([m[1]!, m[2]!, m[3]!, m[4]!])
  }
  return rows.length ? { headers: ['TUNNEL', 'PEER', 'SELECTORS_TOTAL', 'SELECTORS_UP'], rows } : null
}

function fortiRoutes(output: string): CheckTable | null {
  const rows: string[][] = []
  let vrf = '0'
  let type = ''
  let dest = ''
  for (const line of output.split(/\r?\n/)) {
    const v = /^Routing table for VRF=(\S+)/.exec(line)
    if (v) {
      vrf = v[1]!
      dest = ''
      continue
    }
    const m = FORTI_ROUTE.exec(line)
    if (!m) continue
    // A line without a prefix is another next hop of the route above it.
    if (m[2]) {
      dest = m[2]
      type = (m[1] ?? '').trim()
    } else if (!dest || m[1]) continue
    rows.push([vrf, type, dest, m[3] ?? '', m[4] ?? '', m[5] ?? 'is directly connected', m[7]!])
  }
  return rows.length ? { headers: ['VRF', 'TYPE', 'DESTINATION', 'DISTANCE', 'METRIC', 'GATEWAY', 'INTERFACE'], rows } : null
}

function fortiBgp(output: string): CheckTable | null {
  const rows: string[][] = []
  let vrf = '0'
  for (const line of output.split(/\r?\n/)) {
    const v = /^VRF (\S+) BGP router identifier/.exec(line)
    if (v) vrf = v[1]!
    const m = FORTI_BGP.exec(line)
    if (m) rows.push([vrf, m[1]!, m[2]!, m[3]!, m[4]!])
  }
  return rows.length ? { headers: ['VRF', 'BGP_NEIGH', 'NEIGH_AS', 'UP_DOWN', 'STATE_PFXRCD'], rows } : null
}

function fortiOspf(output: string): CheckTable | null {
  const rows: string[][] = []
  for (const line of output.split(/\r?\n/)) {
    const m = FORTI_OSPF.exec(line)
    if (m) rows.push([m[1]!, m[2]!, m[3]!, m[4]!, m[5]!, m[6]!])
  }
  return rows.length ? { headers: ['NEIGHBOR_ID', 'PRIORITY', 'STATE', 'DEAD_TIME', 'ADDRESS', 'INTERFACE'], rows } : null
}

/** Health check and member state; latency, jitter and loss move every read and are left out. */
function fortiSdwan(output: string): CheckTable | null {
  const rows: string[][] = []
  let check = ''
  for (const line of output.split(/\r?\n/)) {
    const h = /^Health Check\(([^)]+)\):/.exec(line)
    if (h) check = h[1]!
    const m = FORTI_SLA.exec(line)
    if (m && check) rows.push([check, m[2] ? `${m[1]} ${m[2]}` : m[1]!, m[3]!, m[4] ?? ''])
  }
  return rows.length ? { headers: ['HEALTH_CHECK', 'MEMBER', 'STATE', 'SLA_MAP'], rows } : null
}

function fortiHa(output: string): CheckTable | null {
  const field = (re: RegExp) => re.exec(output)?.[1]?.trim() ?? ''
  const mode = field(/^Mode:[ \t]*(.*)$/m)
  if (!mode) return null
  const primary: string[] = []
  const secondary: string[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = FORTI_HA_UNIT.exec(line)
    if (m) (/^(Master|Primary)$/.test(m[1]!) ? primary : secondary).push(`${m[2]} (${m[3]})`)
  }
  const group = field(/^Group(?: Name)?:[ \t]*(.*)$/m) || field(/^Group ID:[ \t]*(.*)$/m) || '-'
  const row = [group, field(/^Model:[ \t]*(.*)$/m), mode, field(/^HA Health Status:[ \t]*(.*)$/m), primary.join(', '), secondary.join(', '), field(/^override:[ \t]*(\S+)/m)]
  return { headers: ['HA_GROUP', 'MODEL', 'HA_MODE', 'HA_HEALTH', 'PRIMARY', 'SECONDARY', 'OVERRIDE'], rows: [row] }
}

export function builtinTable(platform: string, command: string, output: string): CheckTable | null {
  if (platform !== 'fortios') return null
  if (command === 'get vpn ipsec tunnel summary') return fortiTunnels(output)
  if (command === 'get router info routing-table all') return fortiRoutes(output)
  if (command === 'get system ha status') return fortiHa(output)
  if (command === 'get router info bgp summary') return fortiBgp(output)
  if (command === 'get router info ospf neighbor') return fortiOspf(output)
  if (command === 'diagnose sys sdwan health-check') return fortiSdwan(output)
  return null
}

/**
 * Per-protocol route counts, read instead of the routing table when the table is larger than
 * Netaira keeps (a router with about 900 routes or more). Counts compare on any size.
 */
export const ROUTE_SUMMARY: Partial<Record<PlatformId, string>> = {
  ios: 'show ip route summary',
  iosxe: 'show ip route summary',
  nxos: 'show ip route summary',
  eos: 'show ip route summary',
  asa: 'show route summary',
  iosxr: 'show route summary',
  junos: 'show route summary'
}

/** Headers of a route-count table (one row per protocol, and a total). */
export const COUNT_HEADERS = ['PROTOCOL', 'ROUTES']

/**
 * Per-protocol route counts from a route summary, as a table keyed by protocol (`ospf 1`,
 * `bgp 65000`, Junos `inet.0 BGP`) with a `total` row. Null when the output has no counts.
 * Device text is untrusted: names are capped and only digits are taken as counts.
 */
export function routeCounts(platform: string, output: string): CheckTable | null {
  const rows: string[][] = []
  const seen = new Set<string>()
  const add = (name: string, count: number) => {
    const key = name.trim().replace(/\s+/g, ' ').slice(0, 64).toLowerCase()
    if (!key || seen.has(key) || !Number.isSafeInteger(count)) return
    seen.add(key)
    rows.push([key, String(count)])
  }
  const lines = output.split(/\r?\n/)
  // A source name, then numbers: `ospf 1          0           12`, `connected       0   4`.
  const SOURCE_ROW = /^([A-Za-z][\w-]{0,31}(?: [\w.:-]{1,32})?)\s+(\d{1,10})(?:\s+(\d{1,10}))?(?:\s|$)/
  if (platform === 'junos') {
    let table = ''
    for (const line of lines) {
      const t = /^(\S{1,64}): (\d{1,10}) destinations, (\d{1,10}) routes/.exec(line)
      if (t) {
        table = t[1]!
        add(`${table} total`, Number(t[3]))
        continue
      }
      const p = /^\s+([\w-]{1,32}):\s+(\d{1,10}) routes,/.exec(line)
      if (p && table) add(`${table} ${p[1]}`, Number(p[2]))
    }
  } else if (platform === 'nxos') {
    let inBest = false
    for (const line of lines) {
      const total = /^Total number of routes:\s*(\d{1,10})/.exec(line)
      if (total) add('total', Number(total[1]))
      if (/^Best paths per protocol:/.test(line)) {
        inBest = true
        continue
      }
      if (!inBest) continue
      const m = /^\s+(\S{1,64})\s*:\s*(\d{1,10})/.exec(line)
      if (m) add(m[1]!, Number(m[2]))
      else inBest = false
    }
  } else if (platform === 'eos') {
    let vrf = ''
    let inTable = false
    for (const line of lines) {
      const v = /^VRF:\s*(\S{1,64})/.exec(line)
      if (v) {
        vrf = v[1] === 'default' ? '' : `${v[1]} `
        continue
      }
      if (/Route Source\s+Number Of Routes/.test(line)) {
        inTable = true
        continue
      }
      if (!inTable) continue
      const m = /^\s{1,8}([A-Za-z][\w ()/-]{0,48}?)\s{2,}(\d{1,10})\s*$/.exec(line)
      if (m) add(vrf + (/^total routes$/i.test(m[1]!) ? 'total' : m[1]!), Number(m[2]))
    }
  } else if (platform === 'iosxr') {
    let inTable = false
    for (const line of lines) {
      if (/^\s*Route Source\s+Routes\s+Backup/.test(line)) {
        inTable = true
        continue
      }
      const m = inTable ? SOURCE_ROW.exec(line) : null
      if (m) add(m[1]!, Number(m[2]))
    }
  } else {
    // IOS, IOS-XE, ASA: networks plus subnets per source; `internal` is the router's own entries.
    let inTable = false
    for (const line of lines) {
      if (/^\s*Route Source\s+Networks\s+Subnets/.test(line)) {
        inTable = true
        continue
      }
      const m = inTable ? SOURCE_ROW.exec(line) : null
      if (!m || m[3] === undefined || /^internal$/i.test(m[1]!)) continue
      add(m[1]!, Number(m[2]) + Number(m[3]))
    }
  }
  return rows.length ? { headers: [...COUNT_HEADERS], rows } : null
}

/** The change-check commands for a platform (none for an unknown one). */
export function checkCommands(platform: string): { id: CheckId; label: string; command: string }[] {
  const out: { id: CheckId; label: string; command: string }[] = []
  for (const c of CHECKS) {
    const command = c.from.map((id) => EQUIVALENTS.find((e) => e.id === id)?.commands[platform as PlatformId]).find(Boolean) ?? c.own?.[platform as PlatformId]
    if (command) out.push({ id: c.id, label: c.label, command })
  }
  return out
}

/** At most this many sessions keep a before snapshot (the oldest is dropped). */
const MAX_SNAPSHOTS = 32

export interface Snapshot {
  summary: SnapshotSummary
  reads: CheckRead[]
}

export interface DeviceReadsDeps {
  runner: GuardedRunner
  repo: { listSessions(): Session[] }
  /**
   * The background connection Watch and backups use (stored credentials only, no prompts, no
   * window), so the reads never scroll through the user's terminal (G12). Absent in some tests.
   */
  host?: { openBackground(sessionId: string, signal?: AbortSignal): Promise<{ tabId: string }>; close(tabId: string): void }
}

/**
 * Whether reads can go to a background connection: the same rules as backups (main/backups):
 * SSH with a stored credential or the agent. A typed password would only add a failed login on
 * the device (and count toward an AAA lockout); telnet and serial sign in at the device; a quick
 * connect is only used from its own tab.
 */
export function readsInBackground(s: Session): boolean {
  return s.protocol === 'ssh' && !s.ephemeral && (!!s.credentialId || !!s.options?.ssh?.useAgent)
}

/** Reads a batch of read-only commands on one device, through the guard; `note` goes to the audit row. */
export type ReadBatch = (commands: string[], note: string) => Promise<{ hostname: string; results: (ReadStep & { output: string })[] }>

/**
 * One change-check snapshot of a device: the platform's check commands (all, or `only`), parsed
 * into tables where a template or a built-in parser reads them, with the route-summary fallback
 * for a routing table larger than Netaira keeps. `read` decides where the commands run (the open
 * tab, or a background connection for a multi-device check). Each snapshot has its own parse
 * budget, so one device's output never leaves another's unparsed (text vs table: false findings).
 * `counts`: checks to read as per-protocol route counts straight away (the before snapshot did).
 */
export async function takeSnapshot(sessionId: string, platform: string, read: ReadBatch, note: string, only?: readonly CheckId[], counts: ReadonlySet<CheckId> = new Set()): Promise<Snapshot> {
  const all = checkCommands(platform)
  if (!all.length) throw new Error(`Netaira has no change-check commands for this platform (${platform || 'not set'})`)
  const summary = ROUTE_SUMMARY[platform as PlatformId]
  const checks = (only?.length ? all.filter((c) => only.includes(c.id)) : all).map((c) => (c.id === 'routes' && summary && counts.has(c.id) ? { ...c, command: summary } : c))
  if (!checks.length) throw new Error('Choose at least one check')
  const { hostname, results } = await read(checks.map((c) => c.command), note)
  const budget = { remainingMs: RUN_PARSE_BUDGET_MS }
  const reads: CheckRead[] = []
  for (const [i, c] of checks.entries()) {
    const r = results[i]!
    let one: CheckRead = { id: c.id, label: c.label, command: c.command, status: r.status, output: r.output, ...(r.reason ? { reason: r.reason } : {}) }
    if (r.status === 'ok' && c.command === summary && c.id === 'routes') {
      one = countsRead(one, platform, r)
    } else if (r.status === 'ok') {
      if (r.output.startsWith('…\n')) one.truncated = true
      const t = await parseTable(platform, c.command, r.output, budget)
      if (t?.rows.length) {
        one.table = { headers: t.headers, rows: t.rows.map((row) => row.map((x) => (Array.isArray(x) ? x.join(', ') : x))) }
        if (t.totalRows) one.truncated = true
      } else {
        const own = builtinTable(platform, c.command, r.output)
        if (own) one.table = own
      }
    }
    // The routing table is larger than Netaira keeps (cut to 64 KB, stopped at the output
    // cap, or still scrolling at the timeout): compare route counts per protocol instead. A summary
    // that fails or has no counts leaves the read as it was, so it still cannot be compared.
    if (one.id === 'routes' && summary && c.command !== summary && (one.truncated || r.status === 'capped' || r.status === 'timeout')) {
      const { results: more } = await read([summary], `${note}, route counts`)
      const s = more[0]
      if (s?.status === 'ok' && routeCounts(platform, s.output)) one = countsRead({ ...one, command: summary }, platform, s)
    }
    reads.push(one)
  }
  const snapshotSummary: SnapshotSummary = {
    sessionId,
    device: hostname,
    platform,
    at: Date.now(),
    checks: reads.map((r) => ({ id: r.id, label: r.label, command: r.command, status: r.status, ...(r.reason ? { reason: r.reason } : {}), ...(r.table ? { rows: r.table.rows.length } : {}), ...(r.truncated ? { truncated: true } : {}), ...(r.counts ? { counts: true } : {}) }))
  }
  return { summary: snapshotSummary, reads }
}

/** A route-summary read as a counts table; without counts it is a failed read, never "no routes". */
function countsRead(base: CheckRead, platform: string, r: { status: CheckRead['status']; output: string }): CheckRead {
  const table = routeCounts(platform, r.output)
  const { truncated: _t, table: _old, reason: _r, ...rest } = base
  if (!table) return { ...rest, status: 'error', output: r.output, reason: 'the route summary had no per-protocol counts Netaira could read' }
  return { ...rest, status: 'ok', output: r.output, table, counts: true }
}

/** The after snapshot for a before one: the same checks, and route counts where the before had them. */
export function afterPlan(was: Snapshot): { only: CheckId[]; counts: Set<CheckId> } {
  return { only: was.reads.map((r) => r.id), counts: new Set(was.reads.filter((r) => r.counts).map((r) => r.id)) }
}

/** Compare two snapshots of one device; refused when the prompt shows another device than before. */
export function compareWith(was: Snapshot, now: Snapshot): ChangeReport {
  if (was.summary.device && now.summary.device && was.summary.device.toLowerCase() !== now.summary.device.toLowerCase())
    throw new Error(`The prompt now shows "${now.summary.device}", but the before snapshot was taken on "${was.summary.device}" (a nested ssh/telnet session?)`)
  const { checks, headline } = compareSnapshots(was.reads, now.reads)
  return { before: was.summary, after: now.summary, checks, headline }
}

const NOT_EXEC = 'The session is in configuration mode. Leave it (end or exit) and try again: show commands only run at the exec prompt.'

export class DeviceReads {
  private readonly snapshots = new Map<string, Snapshot>()
  /** Tabs with a read running, and how to stop it. */
  private readonly busy = new Map<string, AbortController>()

  constructor(private readonly d: DeviceReadsDeps) {}

  /** The CDP/LLDP links of the device on the tab. */
  async neighbors(tabId: string): Promise<NeighborView> {
    return this.once(tabId, async () => {
      const tab = this.tab(tabId)
      const platform = tab.session.platform
      const commands = TOPOLOGY_COMMANDS[platform as SessionPlatform] ?? []
      const view: NeighborView = { tabId, sessionId: tab.session.id, device: '', platform, supported: commands.length > 0, at: Date.now(), links: [], steps: [] }
      if (!commands.length) return view
      const { hostname, results } = await this.read(tabId, commands, 'neighbors', 'neighbors', TOPOLOGY_ALTERNATIVES[platform as SessionPlatform])
      view.device = hostname
      const links = new Map<string, NeighborLink>()
      const sessions = this.d.repo.listSessions().filter((s) => s.id !== tab.session.id)
      for (const r of results) {
        view.steps.push({ command: r.command, status: r.status, ...(r.reason ? { reason: r.reason } : {}) })
        if (r.status !== 'ok') continue
        const via = /\bcdp\b/i.test(r.command) ? 'CDP' : 'LLDP'
        for (const e of parseLinks(platform as SessionPlatform, r.command, r.output)) {
          // One link per local port and neighbour: CDP and LLDP describe the same cable.
          const key = `${e.localPort ? portKey(e.localPort) : `?${e.remotePort ?? ''}`}\0${e.name}`
          const prev = links.get(key)
          if (prev) {
            if (!prev.via.includes(via)) prev.via.push(via)
            prev.remotePort ??= e.remotePort
            prev.platform ??= e.platform
            prev.ip ??= e.ip
            continue
          }
          const m = matchSession(e, sessions)
          links.set(key, {
            name: e.shown,
            ...(e.localPort ? { localPort: e.localPort } : {}),
            ...(e.remotePort ? { remotePort: e.remotePort } : {}),
            ...(e.platform ? { platform: e.platform } : {}),
            ...(e.ip ? { ip: e.ip } : {}),
            via: [via],
            ...(m ? { session: { id: m.session.id, name: m.session.name, by: m.by } } : {})
          })
        }
      }
      view.links = [...links.values()].sort((a, b) => (a.localPort ?? '~').localeCompare(b.localPort ?? '~', undefined, { numeric: true }) || a.name.localeCompare(b.name))
      return view
    })
  }

  /** The commands a change check would run on this tab. */
  plan(tabId: string): { platform: string; checks: { id: CheckId; label: string; command: string }[]; before: SnapshotSummary | null } {
    const tab = this.tab(tabId)
    return { platform: tab.session.platform, checks: checkCommands(tab.session.platform), before: this.snapshots.get(tab.session.id)?.summary ?? null }
  }

  /** Take the before snapshot (replacing an earlier one of this session); `only` limits it to some checks. */
  async before(tabId: string, only?: readonly CheckId[]): Promise<SnapshotSummary> {
    return this.once(tabId, async () => {
      const tab = this.tab(tabId)
      const snap = await this.snapshot(tabId, 'before', only)
      this.snapshots.delete(tab.session.id)
      this.snapshots.set(tab.session.id, snap)
      while (this.snapshots.size > MAX_SNAPSHOTS) this.snapshots.delete(this.snapshots.keys().next().value!)
      return snap.summary
    })
  }

  /** Read again and compare with the before snapshot (which is kept, so the check can be repeated). */
  async after(tabId: string): Promise<ChangeReport> {
    return this.once(tabId, async () => {
      const tab = this.tab(tabId)
      const was = this.snapshots.get(tab.session.id)
      if (!was) throw new Error('Take a before snapshot first')
      // The same checks as the before snapshot; a check the before snapshot read as counts is read as counts again.
      const { only, counts } = afterPlan(was)
      const now = await this.snapshot(tabId, 'after', only, counts)
      return compareWith(was, now)
    })
  }

  /** Stop the read running on the tab: the command on the device is interrupted, the rest are not sent. */
  cancel(tabId: string): void {
    this.busy.get(tabId)?.abort()
  }

  /** Drop the before snapshot of the tab's session. */
  forget(tabId: string): void {
    const tab = this.tab(tabId)
    this.snapshots.delete(tab.session.id)
  }

  /** `counts`: checks to read as per-protocol route counts straight away (the before snapshot did). */
  private async snapshot(tabId: string, phase: 'before' | 'after', only?: readonly CheckId[], counts: ReadonlySet<CheckId> = new Set()): Promise<Snapshot> {
    const tab = this.tab(tabId)
    return takeSnapshot(tab.session.id, tab.session.platform, (commands, note) => this.read(tabId, commands, 'change-check', note), `change check, ${phase}`, only, counts)
  }

  /**
   * Run read-only commands one by one, through the guard, without scrolling the user's terminal
   * (G12). On a background connection to the same session when it can sign in on its own (and
   * lands on the device and privilege the tab shows); otherwise on the open tab with the output
   * folded, and one line in the terminal for the whole batch.
   * `untilOk`: the commands are alternatives; stop at the first one that reads.
   */
  private async read(tabId: string, commands: string[], source: Source, note: string, untilOk?: boolean): Promise<{ hostname: string; results: (ReadStep & { output: string })[] }> {
    const tab = this.tab(tabId)
    const p = await this.d.runner.term.prompt(tab)
    // Even with a background connection: a change being typed in the tab is not finished yet.
    if (p.mode === 'config') throw new Error(NOT_EXEC)
    const signal = this.busy.get(tabId)?.signal
    const bg = await this.background(tab.session, p, signal)
    const runOn = bg ?? tabId
    const results: (ReadStep & { output: string })[] = []
    try {
      for (const command of commands) {
        if (signal?.aborted) throw new Error('Stopped')
        const plan = await this.d.runner.analyze(runOn, [command], { readOnly: true })
        if (!plan) throw new Error(bg ? 'The background connection closed' : 'The tab is closed')
        const r = await this.d.runner.run(runOn, plan.analysis, { source, approved: false, readOnly: true, hostname: plan.hostname, note: bg ? `${note}, background connection` : note, session: tab.session, ...(bg ? {} : { fold: 'read' as const }), ...(signal ? { signal } : {}) })
        if (r.status === 'cancelled' || signal?.aborted) throw new Error('Stopped')
        results.push({ command, status: r.status, output: r.output, ...(r.reason ? { reason: r.reason } : {}) })
        if (untilOk && r.status === 'ok') break
      }
    } finally {
      if (bg) this.d.host!.close(bg)
      // Folded on the user's tab: one line for the batch, where they can see it ran there.
      else if (results.length) this.d.runner.term.note?.(tab, `Device panel read ${results.length === 1 ? results[0]!.command : `${results.length} show commands`} here; output in the panel`)
    }
    return { hostname: p.hostname, results }
  }

  /**
   * A background connection for a batch of reads, or null to use the open tab. Null too when it
   * fails to connect or reaches another device or privilege than the tab shows.
   */
  private async background(s: Session, shown: { mode: string; hostname: string }, signal?: AbortSignal): Promise<string | null> {
    if (!this.d.host || !readsInBackground(s)) return null
    let id: string
    try {
      id = (await this.d.host.openBackground(s.id, signal)).tabId
    } catch {
      if (signal?.aborted) throw new Error('Stopped')
      return null
    }
    const bg = this.d.runner.term.get(id)
    const at = bg ? await this.d.runner.term.prompt(bg) : null
    const same = !!at && at.mode !== 'unknown' && (shown.mode === 'unknown' || at.mode === shown.mode) && (!shown.hostname || !at.hostname || sameHost(shown.hostname, at.hostname))
    if (same && !signal?.aborted) return id
    this.d.host.close(id)
    if (signal?.aborted) throw new Error('Stopped')
    return null
  }

  private tab(tabId: string) {
    const tab = this.d.runner.term.get(tabId)
    if (!tab) throw new Error('The tab is closed')
    return tab
  }

  /** One read at a time per tab: a second click waits for nothing, it is refused. */
  private async once<T>(tabId: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy.has(tabId)) throw new Error('A read is already running on this tab')
    this.busy.set(tabId, new AbortController())
    try {
      return await fn()
    } finally {
      this.busy.delete(tabId)
    }
  }
}
