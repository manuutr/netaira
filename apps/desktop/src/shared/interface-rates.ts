/**
 * Rates from counters (Watch, E4 in docs/research/engineer-daily-gaps-2026-12.md). Pure: unit-tested
 * in test/interface-rates.test.ts with output modelled on each vendor's documentation.
 *
 * `parseCounters` reads per-interface counters out of one read of a `show interfaces` style command
 * (IOS/IOS-XE, IOS-XR, NX-OS, EOS: the `X is up, line protocol is up` blocks; Junos: the `Physical
 * interface:` blocks of `show interfaces extensive` or `detail`). `interfaceRates` turns two reads
 * into bps, pps and error deltas over the interval Netaira measured between them. The device's own
 * rate (`5 minute input rate`, a lagging average) is kept only as a secondary figure.
 *
 * A counter that went down between two reads (cleared, wrapped, or the device reloaded) makes that
 * interface's row a gap for that read: never a negative rate, never a spike.
 *
 * Nothing here keeps history: the caller holds the last read while its watch runs, and drops it
 * when the watch ends.
 */

export interface IfCounters {
  name: string
  inBytes?: number
  outBytes?: number
  inPkts?: number
  outPkts?: number
  inErrors?: number
  crc?: number
  outErrors?: number
  /** Input drops or discards (IOS input queue drops, XR total input drops, NX-OS/EOS input discards, Junos input Drops). */
  inDrops?: number
  outDrops?: number
  /** The device's own averaged rate, as printed (bits/sec, packets/sec). */
  deviceInBps?: number
  deviceOutBps?: number
}

/** One read's counters, per interface, in output order. */
export interface CounterRead {
  interfaces: IfCounters[]
  /** The device's averaging window as printed, e.g. `5 minute`, `30 seconds`; Junos has none. */
  deviceWindow?: string
}

export interface CounterSample extends CounterRead {
  /** When the counters were read (ms epoch). */
  at: number
}

export type RateRowState = 'ok' | 'cleared' | 'new'

export interface RateRow {
  name: string
  /** ok: rates below; cleared: a counter went down since the read before (a gap, no rates); new: not in the read before. */
  state: RateRowState
  inBps?: number
  outBps?: number
  inPps?: number
  outPps?: number
  /** Increases since the read before (undefined when the platform does not print the counter). */
  inErrors?: number
  crc?: number
  outErrors?: number
  /** Input plus output drops/discards. */
  drops?: number
  deviceInBps?: number
  deviceOutBps?: number
}

export interface RatesView {
  /** waiting: the first read (or the first after a read that did not parse); ok: rows have rates. */
  state: 'waiting' | 'ok'
  /** Seconds between Netaira's two reads, measured. */
  intervalSec?: number
  deviceWindow?: string
  /** Every interface of the latest read, in output order (the panel sorts). */
  rows: RateRow[]
}

/** Interfaces carried per read (a chassis with many subinterfaces is cut here). */
export const MAX_RATE_ROWS = 500
/** Output longer than this is not parsed (a router's whole `show interfaces` fits easily). */
const MAX_TEXT = 4_000_000
/** Longer lines are skipped (counter lines are under 200 characters on every platform). */
const MAX_LINE = 400

const num = (s: string | undefined): number | undefined => {
  if (s === undefined) return undefined
  const n = Number(s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : undefined
}

const N = '(\\d[\\d,]*)'
const re = (s: string, flags = '') => new RegExp(s.replace(/#/g, N), flags)

// Block headers. Cisco-style: `GigabitEthernet1/0/1 is up, line protocol is up (connected)`,
// `Ethernet1/1 is down (Link not connected)`, `Vlan1 is administratively down, …`. The name has a digit.
const CISCO_HEAD = /^([A-Za-z][\w\-./:]*\d[\w\-./:]*) is (?:up|down|administratively down|deleted|disabled|err-disabled|testing|dormant|notpresent|lowerlayerdown)\b/i
// Junos: `Physical interface: ge-0/0/0, Enabled, Physical link is Up`; a logical unit ends the physical block.
const JUNOS_HEAD = /^Physical interface: ([^\s,]+)/
const JUNOS_LOGICAL = /^\s+Logical interface \S+/

// Cisco-style counter lines.
const DEVICE_RATE = re('^\\s*(\\d+ (?:seconds?|minutes?)) (input|output) rate ([\\d.]+) (bits/sec|bps|kbps|Mbps|Gbps)\\b', 'i')
const PKTS_IN = re('^\\s*# packets input,? # bytes(?:, # total input drops)?')
const PKTS_OUT = re('^\\s*# packets output,? # bytes(?:, # total output drops)?')
// NX-OS: an `RX`/`TX` section with `N input packets  N bytes` (or, on mgmt0, the bytes on the next line).
const NX_SECTION = /^\s*(RX|TX)\s*$/i
const NX_PKTS = re('(?:^|\\s)# (input|output) packets\\b')
const NX_BYTES = re('(?:^|\\s)# bytes\\b')
const IN_ERR = re('(?:^|[\\s,])# input errors?\\b')
const CRC = re('(?:^|[\\s,])# CRC\\b')
const OUT_ERR = re('(?:^|[\\s,])# output errors?\\b')
const IN_DISC = re('(?:^|[\\s,])# input discards?\\b')
const OUT_DISC = re('(?:^|[\\s,])# output discards?\\b')
const IOS_QUEUE = re('Input queue: #/#/#/# \\(size/max/drops/flushes\\)')
const IOS_OUT_DROPS = re('Total output drops: #')

// Junos `extensive`/`detail` lines (physical block only).
const J_BYTES = re('^\\s*(Input|Output)\\s+bytes\\s*:\\s*#(?:\\s+# bps)?')
const J_PKTS = re('^\\s*(Input|Output)\\s+packets\\s*:\\s*#')
const J_ERRS = re('(?:^|[\\s,])Errors: #')
const J_DROPS = re('(?:^|[\\s,])Drops: #')
const J_CRC = re('^\\s*CRC/Align errors\\s+#')

const UNITS: Record<string, number> = { 'bits/sec': 1, bps: 1, kbps: 1e3, mbps: 1e6, gbps: 1e9 }

/** Counters of one read, or null when no interface has byte and packet counters both ways. */
export function parseCounters(text: string): CounterRead | null {
  if (!text || text.length > MAX_TEXT) return null
  const out: IfCounters[] = []
  let deviceWindow: string | undefined
  let cur: IfCounters | undefined
  // Junos: which part of the physical block a line is in.
  let junos = false
  let traffic = false
  let errSection: 'in' | 'out' | undefined
  let nxDir: 'in' | 'out' | undefined
  const set = (k: keyof Omit<IfCounters, 'name'>, v: string | undefined) => {
    const n = num(v)
    if (cur && n !== undefined && cur[k] === undefined) cur[k] = n
  }
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    // Device output is untrusted: no counter line is this long, and skipping keeps every regex linear.
    if (raw.length > MAX_LINE) continue
    const line = raw.trimEnd()
    let m = CISCO_HEAD.exec(line)
    if (m) {
      cur = { name: m[1]! }
      out.push(cur)
      junos = false
      nxDir = undefined
      continue
    }
    m = JUNOS_HEAD.exec(line)
    if (m) {
      cur = { name: m[1]! }
      out.push(cur)
      junos = true
      traffic = false
      errSection = undefined
      continue
    }
    if (!cur) continue
    if (junos) {
      if (JUNOS_LOGICAL.test(line)) {
        cur = undefined
        continue
      }
      if (/^\s*Traffic statistics:\s*$/.test(line)) {
        traffic = true
        continue
      }
      // Any other statistics heading (IPv6 transit, MAC, filter) ends the traffic part.
      if (/statistics:\s*$/i.test(line)) traffic = false
      if (/^\s*Input errors:\s*$/.test(line)) {
        errSection = 'in'
        continue
      }
      if (/^\s*Output errors:\s*$/.test(line)) {
        errSection = 'out'
        continue
      }
      if (traffic) {
        if ((m = J_BYTES.exec(line))) {
          const dir = m[1] === 'Input' ? 'in' : 'out'
          set(dir === 'in' ? 'inBytes' : 'outBytes', m[2])
          set(dir === 'in' ? 'deviceInBps' : 'deviceOutBps', m[3])
          continue
        }
        if ((m = J_PKTS.exec(line))) {
          set(m[1] === 'Input' ? 'inPkts' : 'outPkts', m[2])
          continue
        }
      }
      if (errSection) {
        const e = J_ERRS.exec(line)
        const d = J_DROPS.exec(line)
        if (e) set(errSection === 'in' ? 'inErrors' : 'outErrors', e[1])
        if (d) set(errSection === 'in' ? 'inDrops' : 'outDrops', d[1])
        // The section is one wrapped line pair; anything not indented deeper ends it.
        if (!e && !d && !/^\s{4,}\S/.test(line)) errSection = undefined
      }
      if ((m = J_CRC.exec(line))) set('crc', m[1])
      continue
    }
    if ((m = DEVICE_RATE.exec(line))) {
      deviceWindow ??= m[1]!.toLowerCase()
      const v = num(m[3])
      const mult = UNITS[m[4]!.toLowerCase()] ?? 1
      if (v !== undefined) set(m[2]!.toLowerCase() === 'input' ? 'deviceInBps' : 'deviceOutBps', String(Math.round(v * mult)))
      continue
    }
    if ((m = NX_SECTION.exec(line))) {
      nxDir = m[1]!.toUpperCase() === 'RX' ? 'in' : 'out'
      continue
    }
    if (nxDir) {
      const p = NX_PKTS.exec(line)
      if (p && (p[2] === 'input') === (nxDir === 'in')) set(nxDir === 'in' ? 'inPkts' : 'outPkts', p[1])
      const b = NX_BYTES.exec(line)
      if (b) set(nxDir === 'in' ? 'inBytes' : 'outBytes', b[1])
    }
    if ((m = PKTS_IN.exec(line))) {
      set('inPkts', m[1])
      set('inBytes', m[2])
      set('inDrops', m[3])
      continue
    }
    if ((m = PKTS_OUT.exec(line))) {
      set('outPkts', m[1])
      set('outBytes', m[2])
      set('outDrops', m[3])
      continue
    }
    if ((m = IOS_QUEUE.exec(line))) set('inDrops', m[3])
    if ((m = IOS_OUT_DROPS.exec(line))) set('outDrops', m[1])
    if ((m = IN_ERR.exec(line))) set('inErrors', m[1])
    if ((m = CRC.exec(line))) set('crc', m[1])
    if ((m = OUT_ERR.exec(line))) set('outErrors', m[1])
    if ((m = IN_DISC.exec(line))) set('inDrops', m[1])
    if ((m = OUT_DISC.exec(line))) set('outDrops', m[1])
  }
  const complete = out.filter((i) => i.inBytes !== undefined && i.outBytes !== undefined && i.inPkts !== undefined && i.outPkts !== undefined)
  if (!complete.length) return null
  return { interfaces: complete.slice(0, MAX_RATE_ROWS), ...(deviceWindow ? { deviceWindow } : {}) }
}

/** The command before any pipe, whitespace collapsed. */
const bare = (command: string) => command.split('|')[0]!.trim().replace(/\s+/g, ' ')
/** `show interfaces`, `sh int`, `show interface Gi1/0/1`, `show interfaces extensive` (not `status`, `description`…). */
const COUNTER_COMMAND = /^sh(?:o(?:w)?)?\s+int(?:e(?:r(?:f(?:a(?:c(?:es?)?)?)?)?)?)?(?:\s+(?!(?:status|description|desc|brief|br|counters|switchport|trunk|transceiver|summary|terse|capabilities|ip|stats|statistics|queue|queueing)\b)\S+)*$/i

/**
 * Why a read that looks like interface counters gave no rates, or undefined (the command is not a
 * counter command, or it parsed). Shown in place of the Rates view.
 */
export function ratesHint(command: string, text: string): string | undefined {
  const cmd = bare(command)
  if (!COUNTER_COMMAND.test(cmd)) return undefined
  // Junos: plain `show interfaces` has rates but no byte counters (a `| no-more` is not the problem).
  if (/^Physical interface: /m.test(text)) return /\b(?:extensive|detail)\b/i.test(cmd) ? undefined : 'Rates need the byte counters: use show interfaces extensive.'
  if (command.includes('|')) return 'Rates need the unfiltered command: remove the | filter so each interface keeps its counter lines.'
  return undefined
}

const delta = (a: number | undefined, b: number | undefined): number | undefined => (a === undefined || b === undefined ? undefined : b - a)

/**
 * Rates between two reads of the same watch. With no previous read (or no measurable interval) the
 * view is `waiting`. Every row of `cur` appears once, in output order.
 */
export function interfaceRates(prev: CounterSample | undefined, cur: CounterSample): RatesView {
  const window = cur.deviceWindow ? { deviceWindow: cur.deviceWindow } : {}
  const device = (i: IfCounters) => ({ ...(i.deviceInBps !== undefined ? { deviceInBps: i.deviceInBps } : {}), ...(i.deviceOutBps !== undefined ? { deviceOutBps: i.deviceOutBps } : {}) })
  const sec = prev ? (cur.at - prev.at) / 1000 : 0
  if (!prev || !(sec > 0)) return { state: 'waiting', ...window, rows: cur.interfaces.map((i) => ({ name: i.name, state: 'new', ...device(i) })) }
  const before = new Map(prev.interfaces.map((i) => [i.name, i]))
  const rows = cur.interfaces.map((i): RateRow => {
    const p = before.get(i.name)
    if (!p) return { name: i.name, state: 'new', ...device(i) }
    const d = {
      inBytes: delta(p.inBytes, i.inBytes),
      outBytes: delta(p.outBytes, i.outBytes),
      inPkts: delta(p.inPkts, i.inPkts),
      outPkts: delta(p.outPkts, i.outPkts),
      inErrors: delta(p.inErrors, i.inErrors),
      crc: delta(p.crc, i.crc),
      outErrors: delta(p.outErrors, i.outErrors),
      inDrops: delta(p.inDrops, i.inDrops),
      outDrops: delta(p.outDrops, i.outDrops)
    }
    // A counter that went down: cleared, wrapped or reloaded. A gap for this read, not a negative or a spike.
    if (Object.values(d).some((v) => v !== undefined && v < 0)) return { name: i.name, state: 'cleared', ...device(i) }
    const drops = d.inDrops === undefined && d.outDrops === undefined ? undefined : (d.inDrops ?? 0) + (d.outDrops ?? 0)
    return {
      name: i.name,
      state: 'ok',
      inBps: (d.inBytes! * 8) / sec,
      outBps: (d.outBytes! * 8) / sec,
      inPps: d.inPkts! / sec,
      outPps: d.outPkts! / sec,
      ...(d.inErrors !== undefined ? { inErrors: d.inErrors } : {}),
      ...(d.crc !== undefined ? { crc: d.crc } : {}),
      ...(d.outErrors !== undefined ? { outErrors: d.outErrors } : {}),
      ...(drops !== undefined ? { drops } : {}),
      ...device(i)
    }
  })
  return { state: 'ok', intervalSec: Math.round(sec * 10) / 10, ...window, rows }
}

/** Error, CRC and drop increases of a row (0 when none or not printed). */
export const errorDelta = (r: RateRow): number => (r.inErrors ?? 0) + (r.crc ?? 0) + (r.outErrors ?? 0) + (r.drops ?? 0)

export type RateSort = 'total' | 'in' | 'out' | 'errors'

/** Rows with rates first, highest first by `by`; gaps and new interfaces after them in output order. */
export function sortRates(rows: readonly RateRow[], by: RateSort = 'total'): RateRow[] {
  const key = (r: RateRow) => (by === 'in' ? r.inBps! : by === 'out' ? r.outBps! : by === 'errors' ? errorDelta(r) : r.inBps! + r.outBps!)
  const ok = rows.filter((r) => r.state === 'ok')
  // Ties (idle ports) fall back to the total, then to output order.
  const idx = new Map(rows.map((r, i) => [r, i]))
  ok.sort((a, b) => key(b) - key(a) || b.inBps! + b.outBps! - (a.inBps! + a.outBps!) || idx.get(a)! - idx.get(b)!)
  return [...ok, ...rows.filter((r) => r.state !== 'ok')]
}

/** `0 bps`, `950 bps`, `12.4 kbps`, `1.25 Mbps`, `9.87 Gbps`: three significant figures. */
export function fmtBps(bps: number): string {
  const v = Math.max(0, bps)
  if (v < 1000) return `${Math.round(v)} bps`
  const [div, unit] = v < 1e6 ? [1e3, 'kbps'] : v < 1e9 ? [1e6, 'Mbps'] : v < 1e12 ? [1e9, 'Gbps'] : [1e12, 'Tbps']
  const x = v / div
  return `${x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2)} ${unit}`
}

/** `0 pps`, `3.5 pps`, `120 pps`, `12.3k pps`. */
export function fmtPps(pps: number): string {
  const v = Math.max(0, pps)
  if (v >= 10_000) return `${(v / 1000).toFixed(1)}k pps`
  if (v >= 100 || v === 0) return `${Math.round(v)} pps`
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} pps`
}

/** The non-zero error increases of a row in words: `5 input errors, 5 CRC`. Empty when none. */
export function errorWords(r: RateRow): string {
  const parts: string[] = []
  if (r.inErrors) parts.push(`${r.inErrors} input error${r.inErrors === 1 ? '' : 's'}`)
  if (r.crc) parts.push(`${r.crc} CRC`)
  if (r.outErrors) parts.push(`${r.outErrors} output error${r.outErrors === 1 ? '' : 's'}`)
  if (r.drops) parts.push(`${r.drops} drop${r.drops === 1 ? '' : 's'}`)
  return parts.join(', ')
}

/** Plain-text rates for a ticket or for Aira: busiest first, up to `max` rows. Empty while waiting. */
export function ratesText(v: RatesView, max = 20): string {
  if (v.state !== 'ok') return ''
  const rows = sortRates(v.rows).slice(0, max)
  const width = Math.max(...rows.map((r) => r.name.length), 9)
  const lines = [`Rates over ${v.intervalSec} s between the last two reads (from counters, not the device average):`]
  for (const r of rows) {
    const name = r.name.padEnd(width)
    if (r.state !== 'ok') lines.push(`${name}  ${r.state === 'cleared' ? 'counters cleared' : 'new since the last read'}`)
    else lines.push(`${name}  in ${fmtBps(r.inBps!)} (${fmtPps(r.inPps!)})  out ${fmtBps(r.outBps!)} (${fmtPps(r.outPps!)})${errorDelta(r) ? `  errors: ${errorWords(r)}` : ''}`)
  }
  if (v.rows.length > rows.length) lines.push(`… ${v.rows.length - rows.length} more`)
  return lines.join('\n')
}

const SHORT: [RegExp, string][] = [
  [/^HundredGig(?:abitEthernet|E)/i, 'Hu'],
  [/^FortyGig(?:abitEthernet|E)/i, 'Fo'],
  [/^TwentyFiveGig(?:abitEthernet|E)/i, 'Twe'],
  [/^TenGig(?:abitEthernet|E)/i, 'Te'],
  [/^GigabitEthernet/i, 'Gi'],
  [/^FastEthernet/i, 'Fa'],
  [/^Ethernet(?=\d)/, 'Eth'],
  [/^Port-channel/i, 'Po'],
  [/^Bundle-Ether/i, 'BE'],
  [/^Management(?=\d)/, 'Ma'],
  [/^Loopback/i, 'Lo']
]

/** The name engineers type: `GigabitEthernet1/0/1` → `Gi1/0/1`, `Ethernet1/1` → `Eth1/1`; Junos names stay. */
export function shortIfName(name: string): string {
  for (const [re, short] of SHORT) if (re.test(name)) return name.replace(re, short)
  return name
}
