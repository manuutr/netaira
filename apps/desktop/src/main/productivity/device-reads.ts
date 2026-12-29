import { EQUIVALENTS, type PlatformId } from '@netaira/cli-model'
import { compareSnapshots, type ChangeReport, type CheckId, type CheckRead, type CheckTable, type FindHostEvidence, type FindHostHop, type FindHostView, type NeighborLink, type NeighborMatchBy, type NeighborView, type ReadStep, type SnapshotSummary } from '@shared/device-reads'
import type { Session, SessionPlatform } from '@shared/types'
import { matchSession, normaliseName, parseLinks, portKey, TOPOLOGY_ALTERNATIVES, TOPOLOGY_COMMANDS, type LinkEntry } from '../fleet/topology'
import { exclusion, nearSeed, type ScopeRepo } from '../fleet/scope'
import { channelMembers, cleanLine, FIND_COMMANDS, FIND_PLATFORMS, findArp, findArpVrfs, findMac, findNeighbors, isChannel, macHex, MAX_VRFS, parseTarget, sviVlan, vrfNames, type ArpHit } from './find-host'
import { parseTable, RUN_PARSE_BUDGET_MS } from './parsers'
import type { GuardedRunner, Source } from './runner'
import { bindingHostname, sameHost, unbindablePrompt } from '@shared/cli'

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
  /** Find host follows CDP/LLDP to saved sessions by fleet's rules, so it needs the folders, credentials and host keys too. */
  repo: Pick<ScopeRepo, 'listSessions'> & Partial<Pick<ScopeRepo, 'listFolders' | 'getCredential' | 'hostKeys'>>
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

/** The port left out of a snapshot's address: the protocol's own. */
const OWN_PORT: Partial<Record<Session['protocol'], number>> = { ssh: 22, telnet: 23 }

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
export async function takeSnapshot(session: Pick<Session, 'id' | 'platform' | 'protocol' | 'host' | 'port' | 'options'>, read: ReadBatch, note: string, only?: readonly CheckId[], counts: ReadonlySet<CheckId> = new Set()): Promise<Snapshot> {
  const { id: sessionId, platform } = session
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
    address: session.protocol === 'serial' || session.port === OWN_PORT[session.protocol] ? session.host : `${session.host.includes(':') && !session.host.startsWith('[') ? `[${session.host}]` : session.host}:${session.port}`,
    jump: session.options?.ssh?.jump ?? [],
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

/** Find host: at most this many devices in one path (the start device included). */
export const MAX_FIND_HOPS = 8
/** Walks kept for Follow (the oldest is dropped). */
const MAX_WALKS = 32

/** Read-only commands on one device, one at a time; `close` ends the background connection. */
interface Reader {
  hostname: string
  run(command: string): Promise<ReadStep & { output: string }>
  close(): void
}

/** A Find host walk between clicks: the view so far, and the saved switch Follow would go to. */
interface Walk {
  view: FindHostView
  seed: Session
  visited: Set<string>
  /** 12 hex digits, once known. */
  mac?: string
  vlan?: string
  pending?: Session
  /**
   * Who the previous hop's CDP/LLDP says is on the port: the pending switch must answer with this
   * name before anything is read on it (its saved address may now reach another device).
   */
  expect?: { name: string; shown: string; where: string }
}

/** Truncated output (the 64 KB tail is kept) can never answer "not here". */
const cut = (output: string): boolean => output.startsWith('…\n')

const NOT_EXEC = 'The session is in configuration mode. Leave it (end or exit) and try again: show commands only run at the exec prompt.'

export class DeviceReads {
  private readonly snapshots = new Map<string, Snapshot>()
  /** Tabs with a read running, and how to stop it. */
  private readonly busy = new Map<string, AbortController>()
  private readonly walks = new Map<string, Walk>()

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

  // ---------------------------------------------------------------- find host

  /**
   * Find a host by IPv4, IPv6 or MAC address, starting from the tab's device: ARP for the MAC, the MAC
   * table for the port, port-channel members, then the CDP/LLDP neighbour on that port. A
   * neighbour that is a saved session is offered (`next`), or followed when `follow` is on and
   * fleet's walk rules allow it. Reads on other devices use background connections with stored
   * credentials; nothing is kept but the walk itself, in memory, for Follow.
   */
  async findHost(tabId: string, query: string, follow: boolean): Promise<FindHostView> {
    const target = parseTarget(query)
    return this.once(tabId, async () => {
      const tab = this.tab(tabId)
      if (!FIND_COMMANDS[tab.session.platform]) throw new Error(`Find host works on ${FIND_PLATFORMS} (this session's platform is ${tab.session.platform || 'not set'})`)
      const text = target.kind === 'mac' ? target.mac : target.ip
      const view: FindHostView = { tabId, query: text, ...(target.kind === 'mac' ? { mac: target.mac } : { ip: target.ip }), hops: [], state: 'stopped', reason: '', at: Date.now() }
      const walk: Walk = { view, seed: tab.session, visited: new Set([tab.session.id]), ...(target.kind === 'mac' ? { mac: macHex(target.mac)! } : {}) }
      this.walks.delete(tabId)
      this.walks.set(tabId, walk)
      while (this.walks.size > MAX_WALKS) this.walks.delete(this.walks.keys().next().value!)
      await this.guarded(walk, async () => {
        const r = await this.reader(tabId, 'find-host', `find host ${text}`)
        try {
          await this.hop(walk, r, tab.session, true)
        } finally {
          r.close()
        }
        if (follow) await this.onward(walk, tabId)
      })
      return { ...view, at: Date.now() }
    })
  }

  /** Go on to the saved switch the walk stopped at; with `follow`, keep following by the rules. */
  async followHost(tabId: string, follow: boolean): Promise<FindHostView> {
    return this.once(tabId, async () => {
      const walk = this.walks.get(tabId)
      if (!walk?.pending || walk.view.state !== 'next') throw new Error('There is no switch to follow: find the host again')
      await this.guarded(walk, async () => {
        await this.step(walk, tabId)
        if (follow) await this.onward(walk, tabId)
      })
      return { ...walk.view, at: Date.now() }
    })
  }

  /** Keep following while the next switch may be followed by itself. */
  private async onward(walk: Walk, tabId: string): Promise<void> {
    while (walk.view.state === 'next' && walk.view.next?.auto) await this.step(walk, tabId)
  }

  /** Stop and errors end the walk with a reason; the hops read so far stay. */
  private async guarded(walk: Walk, fn: () => Promise<void>): Promise<void> {
    try {
      await fn()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.end(walk, 'stopped', msg === 'Stopped' ? 'Stopped.' : msg)
    }
  }

  private end(walk: Walk, state: FindHostView['state'], reason: string): void {
    walk.view.state = state
    walk.view.reason = reason
    walk.view.next = undefined
    walk.pending = undefined
    walk.expect = undefined
  }

  /** Connect to the pending saved switch in the background and read it. */
  private async step(walk: Walk, tabId: string): Promise<void> {
    const s = walk.pending!
    const expect = walk.expect
    walk.pending = undefined
    walk.expect = undefined
    walk.view.next = undefined
    walk.visited.add(s.id)
    const signal = this.busy.get(tabId)?.signal
    if (!this.d.host) return this.end(walk, 'stopped', `Netaira can't open a background connection to ${s.name} here`)
    let id: string
    try {
      id = (await this.d.host.openBackground(s.id, signal)).tabId
    } catch (e) {
      if (signal?.aborted) throw new Error('Stopped')
      return this.end(walk, 'stopped', `Could not connect to ${s.name}: ${e instanceof Error ? e.message : String(e)}.`)
    }
    const bg = this.d.runner.term.get(id)
    const at = bg ? await this.d.runner.term.prompt(bg) : null
    const run = this.runOn(id, true, s, 'find-host', `find host ${walk.view.query}`, signal)
    try {
      if (!at || at.mode === 'config') return this.end(walk, 'stopped', `${s.name} did not reach the exec prompt.`)
      const wrong = expect ? this.notExpected(s, at.hostname, expect) : `Netaira does not know which device ${s.name} should be; find the host again.`
      if (wrong) return this.end(walk, 'stopped', wrong)
      await this.hop(walk, { hostname: at.hostname, run, close: () => {} }, s, false)
    } finally {
      this.d.host.close(id)
    }
  }

  /**
   * Why the switch a saved session reached is not the neighbour the previous hop reported, or null
   * when its prompt shows that name. The advertised name decides (the session name is a label the
   * engineer chose, and a session matched by address may be named anything); compared the way
   * Neighbors matches names (no domain, no "(serial)", any case). A prompt with no usable name fails
   * closed: nothing is read on a device Netaira can't tell apart.
   */
  private notExpected(s: Session, prompt: string, expect: NonNullable<Walk['expect']>): string | null {
    const shown = bindingHostname(s.platform, prompt)
    if (unbindablePrompt(s.platform, prompt)) return `${expect.where} leads to ${expect.shown}, but the prompt of ${s.name} shows no hostname to check that against, so Netaira did not read it.`
    if (normaliseName(shown) === expect.name) return null
    const said = cleanLine(shown).slice(0, 64)
    return `${expect.where} leads to ${expect.shown}, but saved session ${s.name} reached "${said}". Netaira did not read it: check the session's address, or connect to ${expect.shown} and find the host from there.`
  }

  /**
   * The ARP entries for `ip` in the device's non-default VRFs (one per VRF that has it), how many
   * VRFs were read and how many were left (over MAX_VRFS). A platform or device that can't list them
   * (`unread`) gives no hits: Find host then says the default VRF had none.
   */
  private async otherVrfs(read: (command: string) => Promise<ReadStep & { output: string; e: FindHostEvidence }>, cmds: NonNullable<(typeof FIND_COMMANDS)[SessionPlatform]>, ip: string): Promise<{ hits: (ArpHit & { vrf: string })[]; read: number; more: number; cut: boolean; unread: boolean; failed: string[]; all?: boolean }> {
    const none = { hits: [], read: 0, more: 0, cut: false, unread: false, failed: [] }
    if (cmds.arpAll) {
      const y = await read(cmds.arpAll)
      if (y.status !== 'ok') return { ...none, unread: true }
      const hits = findArpVrfs(y.output, y.command, ip).filter((h) => h.vrf.toLowerCase() !== 'default')
      if (hits.length) y.e.line = hits.map((h) => h.line).join(' | ').slice(0, 200)
      return { ...none, hits, all: true, cut: cut(y.output) }
    }
    if (!cmds.vrfs) return none
    const l = await read(cmds.vrfs.list)
    if (l.status !== 'ok') return { ...none, unread: true }
    const names = vrfNames(l.output)
    const hits: (ArpHit & { vrf: string })[] = []
    let lost = false
    const failed: string[] = []
    for (const vrf of names.slice(0, MAX_VRFS)) {
      const y = await read(cmds.vrfs.arp(ip, vrf))
      if (y.status !== 'ok') {
        failed.push(vrf)
        continue
      }
      if (cut(y.output)) lost = true
      const h = findArp(y.output, y.command, ip)
      if (!h) continue
      y.e.line = h.line
      hits.push({ ...h, vrf })
    }
    return { hits, read: Math.min(names.length, MAX_VRFS) - failed.length, more: Math.max(0, names.length - MAX_VRFS), cut: lost, unread: false, failed }
  }

  /** Read one device: ARP (first device, IP lookups), the MAC table, port-channel members, the neighbour on the port. */
  private async hop(walk: Walk, r: Reader, s: Session, first: boolean): Promise<void> {
    const v = walk.view
    const platform = s.platform as SessionPlatform
    const cmds = FIND_COMMANDS[platform]
    if (!cmds) return this.end(walk, 'stopped', `${s.name} is ${platform || 'of an unknown platform'}; Find host works on ${FIND_PLATFORMS}.`)
    const h: FindHostHop = { sessionId: s.id, device: s.name, platform, evidence: [] }
    v.hops.push(h)
    const read = async (command: string) => {
      const x = await r.run(command)
      const e: FindHostEvidence = { command, status: x.status, ...(x.reason ? { reason: cleanLine(x.reason) } : {}) }
      h.evidence.push(e)
      return { ...x, e }
    }
    const failed = (x: { command: string; status: string; reason?: string }) => this.end(walk, 'stopped', `${s.name}: ${x.command} ${x.status === 'error' ? 'failed' : `ended with ${x.status}`}${x.reason ? `: ${cleanLine(x.reason)}` : ''}.`)
    let routed: string | undefined
    if (first && v.ip?.includes(':')) {
      // IPv6: the neighbour (ND) table of the default VRF gives the MAC; then the same path as ARP.
      const x = await read(cmds.nd(v.ip))
      if (x.status !== 'ok') return failed(x)
      const hits = findNeighbors(x.output, x.command, v.ip)
      const macs = [...new Set(hits.map((h) => h.mac))]
      const a = hits.find((h) => !h.incomplete) ?? hits[0]
      if (a) x.e.line = a.line
      if (!a) return this.end(walk, 'stopped', cut(x.output) ? `The IPv6 neighbor table of ${s.name} was larger than Netaira keeps, so ${v.ip} could not be looked up.` : `${s.name} has no IPv6 neighbor entry for ${v.ip} (default VRF). Start from the host's gateway, or enter its MAC address.`)
      if (macs.filter(Boolean).length > 1) return this.end(walk, 'stopped', `${v.ip} has several MAC addresses in the IPv6 neighbor table of ${s.name} (${macs.filter(Boolean).join(', ')}). Enter the MAC address of the host you mean.`)
      if (a.incomplete) return this.end(walk, 'stopped', `The IPv6 neighbor entry for ${v.ip} on ${s.name} is incomplete: the host does not answer neighbor solicitation.`)
      walk.mac = macHex(a.mac)!
      v.mac = a.mac
      walk.vlan = sviVlan(a.iface)
      if (!walk.vlan && a.iface) routed = a.iface
    } else if (first && v.ip) {
      const x = await read(cmds.arp(v.ip))
      if (x.status !== 'ok') return failed(x)
      let a = findArp(x.output, x.command, v.ip)
      if (a) x.e.line = a.line
      if (!a && cut(x.output)) return this.end(walk, 'stopped', `The ARP table of ${s.name} was larger than Netaira keeps, so ${v.ip} could not be looked up.`)
      if (!a) {
        // Not in the default VRF: the other VRFs, each named, and never a guess between two of them.
        const o = await this.otherVrfs(read, cmds, v.ip)
        if (o.hits.length > 1) return this.end(walk, 'stopped', `${v.ip} is in the ARP tables of several VRFs on ${s.name} (${o.hits.map((h) => `${h.vrf}: ${h.mac || 'incomplete'}`).join(', ')}). Enter the MAC address of the host you mean.`)
        const hit = o.hits[0]
        if (!hit) {
          const where = o.all ? ' in any VRF' : o.read ? ` in the default VRF or its ${o.read === 1 ? 'other VRF' : `${o.read} other VRFs`}${o.more ? ` (${o.more} more ${o.more === 1 ? 'was' : 'were'} not read: Netaira reads at most ${MAX_VRFS})` : ''}` : ''
          const lost = [o.failed.length ? ` The ARP table of ${o.failed.length === 1 ? 'VRF' : 'VRFs'} ${o.failed.join(', ')} could not be read.` : '', o.cut ? ' Some VRF tables were larger than Netaira keeps.' : '', o.unread ? ' Netaira could not read its other VRFs.' : ''].join('')
          return this.end(walk, 'stopped', `${s.name} has no ARP entry for ${v.ip}${where}. Start from the host's gateway, or enter its MAC address.${lost}`)
        }
        a = hit
        v.vrf = hit.vrf
      }
      if (a.incomplete) return this.end(walk, 'stopped', `The ARP entry for ${v.ip} on ${s.name}${v.vrf ? ` (VRF ${v.vrf})` : ''} is incomplete: the host does not answer ARP.`)
      walk.mac = macHex(a.mac)!
      v.mac = a.mac
      walk.vlan = sviVlan(a.iface)
      // ARP on a routed port: the host is cabled to it, no MAC table involved.
      if (!walk.vlan && a.iface) routed = a.iface
    }
    const x = await read(cmds.mac(walk.mac!))
    if (x.status !== 'ok') return failed(x)
    const m = findMac(platform, x.output, x.command, walk.mac!, walk.vlan)
    if (m) x.e.line = m.line
    if (m?.own) return this.end(walk, 'stopped', `${v.mac} is ${s.name}'s own address (${m.port}).`)
    if (!m && !routed) return this.end(walk, 'stopped', cut(x.output) ? `The MAC table of ${s.name} was larger than Netaira keeps, so ${v.mac} could not be looked up.` : `${v.mac} is not in the MAC table of ${s.name}${first ? '' : ' (it may have aged out)'}.`)
    h.port = m?.port ?? routed
    walk.vlan = m?.vlan ?? walk.vlan
    if (walk.vlan) h.vlan = walk.vlan
    let ports = [h.port!]
    if (isChannel(h.port!)) {
      if (!cmds.lag) return this.end(walk, 'stopped', `${h.port} on ${s.name} is a port-channel, and Netaira can't read its members on this platform.`)
      const c = await read(cmds.lag)
      if (c.status !== 'ok') return failed(c)
      const { members, line } = channelMembers(c.output, h.port!)
      if (line) c.e.line = line
      if (!members.length) return this.end(walk, 'stopped', `Netaira could not read the members of ${h.port} on ${s.name}.`)
      h.members = members
      ports = members
    }
    // The CDP/LLDP neighbour on the port (or its members), from Neighbors' parsers.
    const links: LinkEntry[] = []
    /** Protocols whose whole table was read, and the reads that failed or were cut. */
    const read_: string[] = []
    const partial: string[] = []
    for (const command of TOPOLOGY_COMMANDS[platform] ?? []) {
      const n = await read(command)
      const proto = /\bcdp\b/i.test(command) ? 'CDP' : 'LLDP'
      if (n.status !== 'ok') {
        if (!TOPOLOGY_ALTERNATIVES[platform]) partial.push(`${command} could not be read`)
        continue
      }
      // The protocol is off on this device: no neighbor of that kind can be seen, so say so.
      if (/%\s*(?:cdp|lldp)\s+is\s+not\s+(?:enabled|running)/i.test(n.output)) {
        if (!TOPOLOGY_ALTERNATIVES[platform]) partial.push(`${proto} is not enabled`)
        continue
      }
      // The kept tail of a cut table may have lost the port's entry: it can't prove "no neighbor".
      if (cut(n.output)) partial.push(`${command} was larger than Netaira keeps`)
      else if (!read_.includes(proto)) read_.push(proto)
      const want = new Set(ports.map(portKey))
      for (const l of parseLinks(platform, command, n.output)) if (l.localPort && want.has(portKey(l.localPort)) && !links.some((k) => k.name === l.name)) links.push(l)
      if (TOPOLOGY_ALTERNATIVES[platform]) break
    }
    const where = `${s.name} ${h.port}${walk.vlan ? ` (VLAN ${walk.vlan})` : ''}`
    if (!links.length && !read_.length) return this.end(walk, 'stopped', `The MAC is learned on ${where}, but no neighbor table could be read whole there (${partial.join('; ')}), so Netaira can't tell what is on that port.`)
    if (!links.length && partial.some((x) => x.endsWith('keeps'))) return this.end(walk, 'stopped', `The MAC is learned on ${where}, but ${partial.join('; ')}, so Netaira can't tell whether it is an access port.`)
    if (!links.length) return this.end(walk, 'found', `Access port: ${where} has no ${read_.join(' or ')} neighbor${partial.length ? ` (${partial.join('; ')})` : ''}.`)
    const sessions = this.d.repo.listSessions().filter((x) => !x.ephemeral)
    const matched = links.map((l) => ({ l, m: matchSession(l, sessions) })).filter((x) => x.m)
    const ids = new Set(matched.map((x) => x.m!.session.id))
    const shown = (l: LinkEntry) => ({ name: l.shown, ...(l.remotePort ? { port: l.remotePort } : {}) })
    if (ids.size > 1) {
      h.neighbor = shown(matched[0]!.l)
      return this.end(walk, 'stopped', `The members of ${h.port} on ${s.name} lead to several saved switches (${[...new Set(matched.map((x) => x.m!.session.name))].join(', ')}). Connect to the one you want and find the host from there.`)
    }
    if (!matched.length) {
      h.neighbor = shown(links[0]!)
      return this.end(walk, 'behind', `${where} leads to ${links.map((l) => l.shown).join(', ')}, which is not a saved session; Netaira did not connect to it.`)
    }
    const { l, m: to } = matched[0]!
    h.neighbor = { ...shown(l), session: { id: to!.session.id, name: to!.session.name, by: to!.by } }
    this.offer(walk, to!.session, to!.by, where)
    if (walk.pending) walk.expect = { name: l.name, shown: l.shown, where }
  }

  /**
   * Offer the next saved switch, or stop with the rule that forbids it (fleet's topology walk):
   * a background connection must be possible, its host key already stored, no loop, at most
   * MAX_FIND_HOPS devices. Past the first switch it stays inside the starting device's folder (with
   * subfolders) or tags; the first switch may be outside them, but then only the engineer's click
   * follows it (Follow saved switches does not).
   */
  private offer(walk: Walk, s: Session, by: NeighborMatchBy, where: string): void {
    const repo = this.d.repo
    if (walk.visited.has(s.id)) return this.end(walk, 'stopped', `${where} leads back to ${s.name}, which this search already read (a loop).`)
    if (walk.view.hops.length >= MAX_FIND_HOPS) return this.end(walk, 'stopped', `${where} leads to ${s.name}; Find host stops after ${MAX_FIND_HOPS} devices.`)
    const why = repo.getCredential ? exclusion(s, { getCredential: repo.getCredential.bind(repo) }) : 'Netaira cannot check its sign-in here'
    if (why) return this.end(walk, 'stopped', `${where} leads to ${s.name}, which Netaira can't read in the background: ${why}.`)
    if (!repo.hostKeys?.(s.host, s.port).length) return this.end(walk, 'stopped', `${where} leads to ${s.name}, which has no stored host key. Connect to it once, then find the host again.`)
    const near = repo.listFolders ? nearSeed(walk.seed, repo.listFolders()) : () => false
    const last = walk.view.hops.at(-1)!.device
    if (walk.view.hops.length > 1 && !near(s)) return this.end(walk, 'stopped', `${where} leads to ${s.name}, outside ${walk.seed.name}'s folder and tags. Past the first switch, Find host stays inside them: connect to ${last} and find the host from there.`)
    walk.pending = s
    walk.view.state = 'next'
    walk.view.next = { name: s.name, by, auto: near(s) }
    walk.view.reason = near(s) ? `${where} leads to ${s.name}.` : `${where} leads to ${s.name}, outside ${walk.seed.name}'s folder and tags, so it is not followed by itself.`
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
    return takeSnapshot(tab.session, (commands, note) => this.read(tabId, commands, 'change-check', note), `change check, ${phase}`, only, counts)
  }

  /**
   * Run read-only commands one by one, through the guard, without scrolling the user's terminal
   * (G12). On a background connection to the same session when it can sign in on its own (and
   * lands on the device and privilege the tab shows); otherwise on the open tab with the output
   * folded, and one line in the terminal for the whole batch.
   * `untilOk`: the commands are alternatives; stop at the first one that reads.
   */
  private async read(tabId: string, commands: string[], source: Source, note: string, untilOk?: boolean): Promise<{ hostname: string; results: (ReadStep & { output: string })[] }> {
    const r = await this.reader(tabId, source, note)
    const results: (ReadStep & { output: string })[] = []
    try {
      for (const command of commands) {
        const x = await r.run(command)
        results.push(x)
        if (untilOk && x.status === 'ok') break
      }
    } finally {
      r.close()
    }
    return { hostname: r.hostname, results }
  }

  /** A reader for the tab's device: a background connection when it can, else the tab (see `read`). */
  private async reader(tabId: string, source: Source, note: string): Promise<Reader> {
    const tab = this.tab(tabId)
    const p = await this.d.runner.term.prompt(tab)
    // Even with a background connection: a change being typed in the tab is not finished yet.
    if (p.mode === 'config') throw new Error(NOT_EXEC)
    const signal = this.busy.get(tabId)?.signal
    // By the session, it would sign in to where that points now; a hostname two devices share would not tell.
    const bg = tab.moved ? null : await this.background(tab.session, p, signal)
    let count = 0
    let last = ''
    const run = this.runOn(bg ?? tabId, !!bg, tab.session, source, note, signal)
    return {
      hostname: p.hostname,
      run: async (command) => {
        const x = await run(command)
        count++
        last = command
        return x
      },
      close: () => {
        if (bg) this.d.host!.close(bg)
        // Folded on the user's tab: one line for the batch, where they can see it ran there.
        else if (count) this.d.runner.term.note?.(tab, `Device panel read ${count === 1 ? last : `${count} show commands`} here; output in the panel`)
      }
    }
  }

  /** One read-only command on a tab or background connection, through the guard and the audit log. */
  private runOn(runOn: string, bg: boolean, session: Session, source: Source, note: string, signal?: AbortSignal): (command: string) => Promise<ReadStep & { output: string }> {
    return async (command) => {
      if (signal?.aborted) throw new Error('Stopped')
      const plan = await this.d.runner.analyze(runOn, [command], { readOnly: true })
      if (!plan) throw new Error(bg ? 'The background connection closed' : 'The tab is closed')
      const r = await this.d.runner.run(runOn, plan.analysis, { source, approved: false, readOnly: true, hostname: plan.hostname, note: bg ? `${note}, background connection` : note, session, ...(bg ? {} : { fold: 'read' as const }), ...(signal ? { signal } : {}) })
      if (r.status === 'cancelled' || signal?.aborted) throw new Error('Stopped')
      return { command, status: r.status, output: r.output, ...(r.reason ? { reason: r.reason } : {}) }
    }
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
