/**
 * Live reads around the open session: the CDP/LLDP neighbours of the device on screen, and a
 * before/after change check for a change the engineer types by hand. Both are read-only, run
 * through the guard on the open tab, and keep nothing on disk: they describe the device right now,
 * for the person at the keyboard. The comparison here is pure, so main, the renderer and the tests
 * share it.
 */
import { diffLines, normalizeOutput, stripEcho } from './output-diff'
import type { RunStatus, TargetSpec } from './productivity'
import type { RatesView } from './interface-rates'

// ------------------------------------------------------------------ neighbours

export type NeighborMatchBy = 'name' | 'short name' | 'host' | 'ip'

/** One link of the device on screen: CDP and LLDP entries for the same local port are one link. */
export interface NeighborLink {
  /** The advertised neighbour name, cleaned and capped. Display only (device-controlled text). */
  name: string
  localPort?: string
  remotePort?: string
  platform?: string
  ip?: string
  via: ('CDP' | 'LLDP')[]
  /** The saved session this neighbour appears to be (by name, host or management address). */
  session?: { id: string; name: string; by: NeighborMatchBy }
}

export interface ReadStep {
  command: string
  status: RunStatus
  reason?: string
}

export interface NeighborView {
  tabId: string
  sessionId: string
  /** The hostname the prompt showed. */
  device: string
  platform: string
  /** The platform has neighbour commands Netaira knows. */
  supported: boolean
  at: number
  links: NeighborLink[]
  steps: ReadStep[]
}

// ------------------------------------------------------------------ change check

export type CheckId = 'interfaces' | 'bgp' | 'ospf' | 'routes' | 'ha' | 'vpn' | 'sdwan'

export interface CheckTable {
  headers: string[]
  rows: string[][]
}

/** One check of a snapshot, as main keeps it (redacted output). */
export interface CheckRead {
  id: CheckId
  label: string
  command: string
  status: RunStatus
  reason?: string
  /** Redacted output (echo and prompt included). */
  output: string
  table?: CheckTable
  /** The output or the table was capped, so it is not complete. */
  truncated?: boolean
  /**
   * The table is per-protocol route counts (`PROTOCOL`, `ROUTES`) from a route summary, read
   * because the routing table was larger than Netaira keeps. `command` is the summary.
   */
  counts?: boolean
}

export interface SnapshotSummary {
  sessionId: string
  device: string
  /** Where it was read: the address (a port only when it is not the protocol's own), and the jump hosts' ids. */
  address?: string
  jump?: string[]
  platform: string
  at: number
  checks: { id: CheckId; label: string; command: string; status: RunStatus; reason?: string; rows?: number; truncated?: boolean; counts?: boolean }[]
}

export interface CellChange {
  column: string
  before: string
  after: string
}

export interface RowChange {
  key: string
  changes: CellChange[]
}

export type CheckOutcome = 'same' | 'changed' | 'unreadable' | 'unavailable'

export interface CheckDiff {
  id: CheckId
  label: string
  command: string
  outcome: CheckOutcome
  /**
   * How it was compared: parsed rows, normalised text lines when no template parsed both, or route
   * counts per protocol when the routing table was too large to keep.
   */
  mode: 'table' | 'text' | 'counts'
  /** Why it could not be compared, or why it is not available. */
  reason?: string
  /** One sentence per finding, most important first. */
  summary: string[]
  headers?: string[]
  added: string[][]
  removed: string[][]
  changed: RowChange[]
  /** Text mode: the lines that differ (normalised), capped. */
  lines?: { op: 'add' | 'del'; text: string }[]
  /** Could not compare because the read after the change failed (reading again may help). */
  afterFailed?: boolean
}

export interface ChangeReport {
  before: SnapshotSummary
  after: SnapshotSummary
  checks: CheckDiff[]
  /** Short findings across checks, most important first. */
  headline: string[]
}

/** Columns that change on every read (clocks, counters, queue depths), never compared. */
const NOISE = /^(UP_?DOWN|UP_?TIME|.*UPTIME|AGE|DEAD_?TIME|HOLD.*|TIME.*|.*_TIME|LAST.*|MSG_.*|MESSAGES_.*|IN_?PKT|OUT_?PKT|TABLE_VERSION|TBL_?VER|BGP_VERSION|IN(PUT)?_?Q(UEUE)?|OUT(PUT)?_?Q(UEUE)?|OUT_Q|EXPIRE.*|TTL|.*COUNTERS?.*|.*PACKETS.*|.*BYTES.*)$/
/** Prefix counts: a number that moves on a healthy peer. A number turning into a state is a finding. */
const COUNT = /^(STATE_OR_PREFIXES_RECEIVED|STATE_PFXRCD|RECEIVED|ACCEPTED|ACTIVE|DAMPED|PREFIXES?_?(RECEIVED|RCVD)?)$/

const KEYS: Record<CheckId, string[][]> = {
  // Each inner list: the first column present is used; lists marked by a leading '?' are optional extras.
  interfaces: [['PORT', 'INTERFACE', 'INTF', 'NAME']],
  bgp: [['?VRF'], ['?ADDRESS_FAMILY'], ['BGP_NEIGHBOR', 'BGP_NEIGH', 'PEER_IP', 'NEIGHBOR', 'NEIGHBOR_IP', 'PEER']],
  ospf: [['NEIGHBOR_ID', 'NEIGHBOR', 'ROUTER_ID'], ['?INTERFACE']],
  routes: [['?VRF'], ['NETWORK', 'DESTINATION', 'PREFIX', 'ROUTE'], ['?PREFIX_LENGTH', '?MASK']],
  // One row per cluster: the group (or the model, when the template has no group) identifies it.
  ha: [['HA_GROUP', 'GROUP', 'GROUP_ID', 'MODEL']],
  vpn: [['TUNNEL', 'NAME', 'PEER']],
  sdwan: [['HEALTH_CHECK'], ['MEMBER']]
}

/** Key columns for a check's table, or null when none of its identifying columns is there. */
export function keyColumns(id: CheckId, headers: string[]): number[] | null {
  const out: number[] = []
  for (const group of KEYS[id]) {
    const optional = group.every((c) => c.startsWith('?'))
    const names = group.map((c) => c.replace(/^\?/, ''))
    const i = names.map((n) => headers.indexOf(n)).find((x) => x >= 0)
    if (i === undefined) {
      if (!optional) return null
      continue
    }
    out.push(i)
  }
  return out.length ? out : null
}

/** Text mode: a number after a timer label (`lifetime remain: 33`, `Dead timer due in 00:00:34`, `age 12`) changes on every read. */
const TIMER = /\b(remain\w*|expir\w*|dead|due in|hold\w*|age|ttl|uptime|up time|elapsed|lifetime|timer|time to live|seconds?)(\b[^\d\n]{0,24})\d+(?:[:.]\d+)*/gi

const numeric = (s: string) => /^\d+$/.test(s.trim())
/** A peer's uptime column: compared only to catch a reset (the uptime went down between the reads). */
const UPTIME = /^(UP_?DOWN|UP_?TIME|UPTIME)$/

/** Seconds in an uptime as devices print it (`00:10:00`, `1d02h`, `5w6d`, `1y2w`, `3d`, `2h15m`); null otherwise. */
export function durationSeconds(v: string): number | null {
  const t = v.trim().toLowerCase()
  const hms = /^(\d+):(\d{2}):(\d{2})$/.exec(t)
  if (hms) return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3])
  if (!/^(\d+[ywdhms])+$/.test(t)) return null
  const unit: Record<string, number> = { y: 31_536_000, w: 604_800, d: 86_400, h: 3600, m: 60, s: 1 }
  let total = 0
  for (const [, n, u] of t.matchAll(/(\d+)([ywdhms])/g)) total += Number(n) * unit[u!]!
  return total
}
const MAX_ROWS_SHOWN = 200
const MAX_LINES_SHOWN = 200

const noun: Record<CheckId, [string, string]> = {
  interfaces: ['interface', 'interfaces'],
  bgp: ['BGP peer', 'BGP peers'],
  ospf: ['OSPF neighbor', 'OSPF neighbors'],
  routes: ['route', 'routes'],
  ha: ['HA cluster', 'HA clusters'],
  vpn: ['IPsec tunnel', 'IPsec tunnels'],
  sdwan: ['SD-WAN member', 'SD-WAN members']
}
const n = (id: CheckId, count: number) => `${count} ${noun[id][count === 1 ? 0 : 1]}`

function base(b: CheckRead): Omit<CheckDiff, 'outcome' | 'mode' | 'summary'> {
  return { id: b.id, label: b.label, command: b.command, added: [], removed: [], changed: [] }
}

/** Rows grouped by key; a key may have several rows (equal-cost routes). */
function groups(t: CheckTable, keys: number[], compared: number[]): Map<string, { row: string[]; sig: string }[]> {
  const m = new Map<string, { row: string[]; sig: string }[]>()
  for (const row of t.rows) {
    const k = keys.map((i) => row[i] ?? '').join('\0')
    const sig = compared.map((i) => row[i] ?? '').join('\0')
    m.set(k, [...(m.get(k) ?? []), { row, sig }])
  }
  return m
}

/** Compare one check's before and after reads. */
export function compareCheck(before: CheckRead, after: CheckRead): CheckDiff {
  const b = base(before)
  const failed = (r: CheckRead) => r.status !== 'ok'
  if (failed(before) && failed(after))
    return { ...b, outcome: 'unavailable', mode: 'text', reason: after.reason || before.reason || `not read (${after.status})`, summary: [] }
  if (failed(after))
    return { ...b, outcome: 'unreadable', mode: 'text', afterFailed: true, reason: `could not read after the change: ${after.reason || after.status}`, summary: [`${before.label}: could not read after the change (${after.reason || after.status})`] }
  if (failed(before))
    return { ...b, outcome: 'unreadable', mode: 'text', reason: `the before snapshot has no reading: ${before.reason || before.status}`, summary: [`${before.label}: not read before the change, so not compared`] }
  if (before.counts || after.counts) return compareCounts(b, before, after)
  if (before.truncated || after.truncated)
    return { ...b, outcome: 'unreadable', mode: 'text', reason: 'the output was larger than Netaira keeps, so it cannot be compared completely', summary: [`${before.label}: too large to compare`] }

  const keys = before.table && after.table && before.table.headers.join('\0') === after.table.headers.join('\0') ? keyColumns(before.id, after.table.headers) : null
  if (before.table && after.table && keys) return compareTables(b, before.id, before.label, before.table, after.table, keys)

  // No template parsed both (or the columns differ): compare the text with clocks and counters masked.
  const clean = (r: CheckRead) => normalizeOutput(stripEcho(r.output, r.command)).replace(TIMER, '$1$2<n>')
  const ops = diffLines(clean(before), clean(after)).filter((o) => o.op !== 'same') as { op: 'add' | 'del'; text: string }[]
  if (!ops.length) return { ...b, outcome: 'same', mode: 'text', summary: [] }
  const del = ops.filter((o) => o.op === 'del').length
  const add = ops.length - del
  return { ...b, outcome: 'changed', mode: 'text', summary: [`${before.label}: ${del} line${del === 1 ? '' : 's'} gone, ${add} new (compared as text)`], lines: ops.slice(0, MAX_LINES_SHOWN) }
}

const countOf = (t: CheckTable | undefined): Map<string, number> => new Map((t?.rows ?? []).map((r) => [r[0] ?? '', Number(r[1])]))

/**
 * Route counts per protocol (the routing table was larger than Netaira keeps). Both reads
 * must be counts: a full table on one side and counts on the other cannot be compared.
 */
function compareCounts(b: ReturnType<typeof base>, before: CheckRead, after: CheckRead): CheckDiff {
  const out = { ...b, command: after.counts ? after.command : before.command, mode: 'counts' as const }
  if (!before.counts || !after.counts || !before.table || !after.table) {
    const reason = before.counts
      ? 'the before snapshot has route counts only (its routing table was too large to keep), but the routing table was read in full after the change. Take a new before snapshot.'
      : 'the routing table grew larger than Netaira keeps (64 KB) after the change, so only route counts were read. Take a new before snapshot to compare counts.'
    return { ...out, outcome: 'unreadable', reason, summary: [`${before.label}: ${before.counts ? 'route counts before, full table after' : 'too large after the change, compare again from a new before snapshot'}`] }
  }
  const was = countOf(before.table)
  const now = countOf(after.table)
  const added: string[][] = []
  const removed: string[][] = []
  const changed: RowChange[] = []
  for (const [k, v] of now) {
    const old = was.get(k)
    if (old === undefined) added.push([k, String(v)])
    else if (old !== v) changed.push({ key: k, changes: [{ column: 'ROUTES', before: String(old), after: String(v) }] })
  }
  for (const [k, v] of was) if (!now.has(k)) removed.push([k, String(v)])
  // The total first: it is what moved; then each protocol that changed.
  const isTotal = (k: string) => /(^| )total$/.test(k)
  changed.sort((x, y) => Number(!isTotal(x.key)) - Number(!isTotal(y.key)))
  // `total` → "Routes, total", `inet.0 total` → "Routes in inet.0, total", `ospf 1` → "Routes from ospf 1".
  const label = (k: string) => (isTotal(k) ? `Routes${k === 'total' ? '' : ` in ${k.replace(/ total$/, '')}`}, total` : `Routes from ${k}`)
  const summary = [
    ...changed.slice(0, 6).map((c) => `${label(c.key)}: ${c.changes[0]!.before} → ${c.changes[0]!.after}`),
    ...removed.slice(0, 3).map((r) => `${label(r[0]!)}: ${r[1]} → none`),
    ...added.slice(0, 3).map((r) => `${label(r[0]!)}: none → ${r[1]}`)
  ]
  const outcome: CheckOutcome = added.length || removed.length || changed.length ? 'changed' : 'same'
  return { ...out, outcome, headers: [...after.table.headers], summary, added, removed, changed }
}

/** A row's key as the user reads it: `10.1.0.0/16`, `blue 10.1.0.0/16`, `Gi1/0/3`. */
function keyLabel(headers: string[], keys: number[], row: string[]): string {
  const parts = keys.map((i) => [headers[i]!, (row[i] ?? '').trim()] as const).filter(([, v]) => v)
  const out: string[] = []
  for (const [h, v] of parts) {
    if ((h === 'PREFIX_LENGTH' || h === 'MASK') && out.length && !out[out.length - 1]!.includes('/')) out[out.length - 1] += `/${v}`
    else out.push(v)
  }
  return out.join(' ')
}

function compareTables(b: ReturnType<typeof base>, id: CheckId, label: string, before: CheckTable, after: CheckTable, keys: number[]): CheckDiff {
  const headers = after.headers
  const compared = headers.map((_, i) => i).filter((i) => !keys.includes(i) && !NOISE.test(headers[i]!))
  const uptime = id === 'bgp' ? headers.findIndex((h) => UPTIME.test(h)) : -1
  const cellsText = (row: string[]) => compared.map((i) => row[i] ?? '').filter((x) => x.trim()).join(' ')
  const was = groups(before, keys, compared)
  const now = groups(after, keys, compared)
  const added: string[][] = []
  const removed: string[][] = []
  const changed: RowChange[] = []
  let moved = 0
  for (const [k, rows] of now) {
    const old = was.get(k)
    if (!old) {
      added.push(...rows.map((r) => r.row))
      continue
    }
    const a = rows.map((r) => r.sig).sort().join('\n')
    const o = old.map((r) => r.sig).sort().join('\n')
    // A BGP peer that bounced and came back reads the same, except for an uptime that went down.
    if (a === o && uptime >= 0 && rows.length === 1 && old.length === 1) {
      const was0 = durationSeconds(old[0]!.row[uptime] ?? '')
      const now0 = durationSeconds(rows[0]!.row[uptime] ?? '')
      if (was0 !== null && now0 !== null && now0 < was0) changed.push({ key: keyLabel(headers, keys, rows[0]!.row), changes: [{ column: 'UP_DOWN', before: old[0]!.row[uptime]!, after: `${rows[0]!.row[uptime]!} (reset)` }] })
      continue
    }
    if (a === o) continue
    if (rows.length === 1 && old.length === 1) {
      const cells = compared
        .filter((i) => (rows[0]!.row[i] ?? '') !== (old[0]!.row[i] ?? ''))
        .map((i) => ({ column: headers[i]!, before: old[0]!.row[i] ?? '', after: rows[0]!.row[i] ?? '' }))
      // Only a prefix count moved: a healthy peer does that between two reads.
      if (cells.every((c) => COUNT.test(c.column) && numeric(c.before) && numeric(c.after))) {
        moved++
        continue
      }
      changed.push({ key: keyLabel(headers, keys, rows[0]!.row), changes: cells })
    } else {
      // Several rows under one key (equal-cost next hops): name the ones that went and came.
      const nowSigs = new Set(rows.map((r) => r.sig))
      const wasSigs = new Set(old.map((r) => r.sig))
      const gone = old.filter((r) => !nowSigs.has(r.sig)).map((r) => cellsText(r.row))
      const came = rows.filter((r) => !wasSigs.has(r.sig)).map((r) => cellsText(r.row))
      changed.push({ key: keyLabel(headers, keys, rows[0]!.row), changes: [{ column: id === 'routes' ? 'paths' : 'rows', before: gone.join('; ') || 'none', after: came.join('; ') || 'none' }] })
    }
  }
  for (const [k, rows] of was) if (!now.has(k)) removed.push(...rows.map((r) => r.row))

  const summary: string[] = []
  const keyOf = (row: string[]) => keyLabel(headers, keys, row)
  const list = (rows: string[][]) => rows.slice(0, 3).map(keyOf).join(', ') + (rows.length > 3 ? ', …' : '')
  if (removed.length) summary.push(`${n(id, removed.length)} gone: ${list(removed)}`)
  for (const c of changed.slice(0, 5)) summary.push(`${noun[id][0]} ${c.key}: ${c.changes.map((x) => `${x.column.toLowerCase().replace(/_/g, ' ')} ${x.before || '(empty)'} → ${x.after || '(empty)'}`).join(', ')}`)
  if (changed.length > 5) summary.push(`${n(id, changed.length - 5)} more changed`)
  if (added.length) summary.push(`${n(id, added.length)} new: ${list(added)}`)
  if (moved) summary.push(`${n(id, moved)} with a different prefix count (not counted as a change)`)
  const outcome: CheckOutcome = removed.length || changed.length || added.length ? 'changed' : 'same'
  return {
    ...b,
    label,
    outcome,
    mode: 'table',
    summary,
    headers,
    added: added.slice(0, MAX_ROWS_SHOWN),
    removed: removed.slice(0, MAX_ROWS_SHOWN),
    changed: changed.slice(0, MAX_ROWS_SHOWN)
  }
}

/** Compare two snapshots of the same device. A check missing from either side is unreadable. */
export function compareSnapshots(before: CheckRead[], after: CheckRead[]): { checks: CheckDiff[]; headline: string[] } {
  const checks: CheckDiff[] = []
  for (const a of after) {
    const b = before.find((x) => x.id === a.id)
    checks.push(b ? compareCheck(b, a) : { ...base(a), outcome: 'unreadable', mode: 'text', reason: 'not in the before snapshot', summary: [] })
  }
  for (const b of before) if (!after.some((a) => a.id === b.id)) checks.push({ ...base(b), outcome: 'unreadable', mode: 'text', afterFailed: true, reason: 'not read after the change', summary: [`${b.label}: not read after the change`] })
  // Headline: what broke first (unreadable after, gone, changed), then what is new.
  const order: CheckOutcome[] = ['unreadable', 'changed']
  const headline = order.flatMap((o) => checks.filter((c) => c.outcome === o).flatMap((c) => c.summary.slice(0, 3)))
  return { checks, headline: headline.slice(0, 12) }
}

/** The renderer's view of these channels (preload). */
// ------------------------------------------------------------------ find host

/** One read of a Find host hop, and the line of its output that answered (device text, cleaned and capped). */
export interface FindHostEvidence {
  command: string
  status: RunStatus
  reason?: string
  line?: string
}

/** One device on the way to the host. */
export interface FindHostHop {
  sessionId: string
  /** The saved session's name (the engineer's own label, not device text). */
  device: string
  platform: string
  /** Where the MAC is learned on this device. */
  port?: string
  /** The port is a port-channel: its member ports. */
  members?: string[]
  vlan?: string
  /** The CDP/LLDP neighbour on that port (name and port are device text, cleaned and capped). */
  neighbor?: { name: string; port?: string; session?: { id: string; name: string; by: NeighborMatchBy } }
  evidence: FindHostEvidence[]
}

/**
 * - `found`: the MAC is learned on a port with no CDP/LLDP neighbour (an access port);
 * - `behind`: the port's neighbour is not a saved session (an AP, a phone, a switch Netaira doesn't know);
 * - `next`: the port leads to a saved switch, waiting for Follow;
 * - `stopped`: not found, a read failed, a rule stopped the walk, or Stop.
 */
export type FindHostState = 'found' | 'behind' | 'next' | 'stopped'

export interface FindHostView {
  tabId: string
  /** What was looked up, as normalised (`10.10.30.57`, `aabb.cc00.0230`). */
  query: string
  ip?: string
  mac?: string
  /** The VRF whose table answered for `ip`, when it was not the default one. */
  vrf?: string
  hops: FindHostHop[]
  state: FindHostState
  /** One sentence: where it ended and why. */
  reason: string
  /** `next`: the saved switch to follow; `auto` when Follow saved switches may follow it by itself. */
  next?: { name: string; by: NeighborMatchBy; auto: boolean }
  at: number
}

/** `core-sw1 Gi1/0/48 → dist-2 Te1/1/1 → acc-3F Gi1/0/17 (VLAN 30)`: each device and the port the MAC is learned on. */
export function hostPath(v: Pick<FindHostView, 'hops'>): string {
  const hops = v.hops.filter((h) => h.port)
  const vlan = hops.at(-1)?.vlan
  const path = hops.map((h) => `${h.device} ${h.port}${h.members?.length ? ` (${h.members.join(', ')})` : ''}`).join(' → ')
  return path && vlan ? `${path} (VLAN ${vlan})` : path
}

export interface DeviceReadsApi {
  neighbors(tabId: string): Promise<NeighborView>
  /** Find a host by IPv4, IPv6 or MAC address from the tab's device; `follow`: follow saved switches by itself. */
  findHost(tabId: string, query: string, follow: boolean): Promise<FindHostView>
  /** Follow the walk to the saved switch it stopped at (FindHostView.next). */
  followHost(tabId: string, follow: boolean): Promise<FindHostView>
  checkPlan(tabId: string): Promise<{ platform: string; checks: { id: CheckId; label: string; command: string }[]; before: SnapshotSummary | null }>
  checkBefore(tabId: string, checks?: CheckId[]): Promise<SnapshotSummary>
  /** Stop the read running on the tab. */
  cancel(tabId: string): Promise<void>
  checkAfter(tabId: string): Promise<ChangeReport>
  checkForget(tabId: string): Promise<void>
}

// ------------------------------------------------------------------ check across devices

/** Devices one multi-device check reads (the same cap as fleet). */
export const MULTI_CHECK_MAX = 32

/**
 * Where a device of a multi-device check is: waiting, reading (`connecting`, `reading`), or done
 * with the phase it last ran (`done`), failed (`failed`: no connection, a refused prompt, every
 * read lost) or interrupted (`stopped`).
 */
export type MultiCheckStatus = 'idle' | 'queued' | 'connecting' | 'reading' | 'done' | 'failed' | 'stopped'
export type MultiCheckPhase = 'before' | 'compare'

export interface MultiCheckDevice {
  sessionId: string
  name: string
  host: string
  platform: string
  /** Left out, and why (never read). */
  excluded?: string
  status: MultiCheckStatus
  /** The phase the status is about. */
  phase?: MultiCheckPhase
  reason?: string
  /** The before snapshot, while main holds it. */
  before?: SnapshotSummary
  /** The last comparison. */
  report?: ChangeReport
  /** It goes in Retry these (main decides: see `retryPhase`). */
  retry?: MultiCheckPhase
}

export interface MultiCheckState {
  id: string
  checks: CheckId[]
  devices: MultiCheckDevice[]
  running: MultiCheckPhase | 'retry' | null
  /** When the before snapshots were taken, and the last Compare all. */
  beforeAt?: number
  comparedAt?: number
}

/** A device changed, or a run started or ended. */
export interface MultiCheckEvent {
  id: string
  device?: MultiCheckDevice
  running?: MultiCheckState['running']
  comparedAt?: number
}

export interface MultiCheckPick {
  devices: MultiCheckDevice[]
  /** Every check the picked platforms have, in Check's order. */
  checks: { id: CheckId; label: string }[]
}

/**
 * Whether a device goes in Retry these, and what retrying runs. A before snapshot that failed is
 * only retaken while nothing was compared yet: after Compare all the change may be made, and a
 * new before would take the changed state as the baseline and report no change.
 */
export function retryPhase(d: Pick<MultiCheckDevice, 'excluded' | 'status' | 'phase' | 'before' | 'report'>, compared: boolean): MultiCheckPhase | undefined {
  if (d.excluded || !d.phase) return undefined
  const lost = d.status === 'failed' || d.status === 'stopped'
  if (d.phase === 'before') {
    const timedOut = d.status === 'done' && !!d.before?.checks.some((c) => c.status === 'timeout' || c.status === 'cancelled')
    // Compare all reads only devices with a before, so this is before the first compare, or never retried.
    return (lost || timedOut) && !compared ? 'before' : undefined
  }
  if (!d.before) return undefined
  if (lost) return 'compare'
  // Only a read that failed after the change: one the before snapshot lacks can't be fixed by reading again.
  if (d.status === 'done' && d.report?.checks.some((c) => c.outcome === 'unreadable' && c.afterFailed)) return 'compare'
  return undefined
}

/** How bad a device's comparison is, for worst-first order: could not compare, then gone, changed and new rows. */
export function findingWeight(r: ChangeReport | undefined): [number, number, number, number] {
  if (!r) return [0, 0, 0, 0]
  let unreadable = 0
  let gone = 0
  let changed = 0
  let added = 0
  for (const c of r.checks) {
    if (c.outcome === 'unreadable') unreadable++
    if (c.outcome !== 'changed') continue
    gone += c.removed.length + (c.lines?.filter((l) => l.op === 'del').length ?? 0)
    changed += c.changed.length
    added += c.added.length + (c.lines?.filter((l) => l.op === 'add').length ?? 0)
  }
  return [unreadable, gone, changed, added]
}

/**
 * Said beside a comparison whose two reads went to different places: the session was edited in between. Null when they did not.
 * `named: false` leaves the addresses out, for what goes to an AI provider: a chat masks its own tab's address, not one from before.
 */
export function addressNote(r: Pick<ChangeReport, 'before' | 'after'>, named = true): string | null {
  const { before: b, after: a } = r
  if (b.address === undefined || a.address === undefined) return null
  if (b.address !== a.address && !named) return 'Before and after were read at different addresses. Make sure both are the same device.'
  if (b.address !== a.address) return `Before was read at ${b.address}, after at ${a.address}. Make sure both are the same device.`
  return (b.jump ?? []).join() === (a.jump ?? []).join() ? null : `Before and after were read ${named ? `at ${a.address} ` : ''}through different jump hosts. Make sure both are the same device.`
}

/** A compared device has findings when any check changed or could not be compared (never "no change" for what was not read). */
export const hasFindings = (r: ChangeReport): boolean => r.checks.some((c) => c.outcome === 'changed' || c.outcome === 'unreadable')

/**
 * The compared devices, split for the findings list: devices with findings, worst first (a check
 * that could not be compared, then most gone, most changed, most new), and devices whose every
 * check is no change or not available. Devices never compared (no connection, no before) are in
 * neither: they are listed apart.
 */
export function partitionFindings(devices: MultiCheckDevice[]): { findings: MultiCheckDevice[]; same: MultiCheckDevice[] } {
  const compared = devices.filter((d) => d.report && d.status === 'done' && d.phase === 'compare')
  const w = new Map(compared.map((d) => [d.sessionId, findingWeight(d.report)]))
  const findings = compared
    .filter((d) => hasFindings(d.report!))
    .map((d, i) => ({ d, i }))
    .sort((a, b) => {
      const x = w.get(a.d.sessionId)!
      const y = w.get(b.d.sessionId)!
      return y[0] - x[0] || y[1] - x[1] || y[2] - x[2] || y[3] - x[3] || a.i - b.i
    })
    .map(({ d }) => d)
  return { findings, same: compared.filter((d) => !hasFindings(d.report!)) }
}

/** The renderer's view of the multi-device check channels (preload). */
export interface MultiCheckApi {
  /** The picked devices, with the ones left out and why; nothing is read. */
  resolve(targets: TargetSpec): Promise<MultiCheckPick>
  /** Take a before snapshot on every device that can be read (replaces an earlier check). */
  before(req: { targets: TargetSpec; checks: CheckId[] }): Promise<MultiCheckState>
  /** Read every device with a before snapshot again and compare. */
  compare(): Promise<void>
  /** Run again what failed: Retry these. */
  retry(): Promise<void>
  cancel(): Promise<void>
  discard(): Promise<void>
  /** This window's check, if any (after a reload). */
  state(): Promise<MultiCheckState | null>
  onEvent(cb: (e: MultiCheckEvent) => void): () => void
}

// ------------------------------------------------------------------ watch

/** Ends every refusal that watching in the tab gets around: the panel offers that when it sees it. */
export const WATCH_IN_TAB = 'You can watch in this tab instead.'

export interface WatchStart {
  tabId: string
  command: string
  intervalSec: number
  /** Run in the open tab instead of a background connection (its output then shows in the terminal). */
  inTab?: boolean
  /** Stop at the first read whose output differs from the one before (main ends it, not the window). */
  untilChange?: boolean
}

export interface WatchInfo {
  id: string
  tabId: string
  /** As classified (abbreviations kept as typed). */
  command: string
  intervalSec: number
  background: boolean
  startedAt: number
  runs: number
  untilChange?: boolean
}

/** One read of a watch, or its end (`done`). */
export interface WatchEvent {
  id: string
  tabId: string
  at: number
  run?: number
  status?: RunStatus
  reason?: string
  /** Redacted output of this read, capped. */
  output?: string
  /** Lines that differ from the previous read (normalised: clocks and counters masked), capped. */
  changed?: { op: 'add' | 'del'; text: string }[]
  changedCount?: number
  /** Indexes of the output's lines that are new since the previous read. */
  addedLines?: number[]
  /** Per-interface rates when the output parses as interface counters (main parses the whole output, uncapped). */
  rates?: RatesView
  /** Why a counter command gave no rates (a pipe removed the counter lines). */
  ratesHint?: string
  done?: boolean
}

export interface WatchApi {
  start(req: WatchStart): Promise<WatchInfo>
  stop(id: string): Promise<void>
  list(): Promise<WatchInfo[]>
  onEvent(cb: (e: WatchEvent) => void): () => void
}
