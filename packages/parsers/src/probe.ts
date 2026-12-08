/**
 * Reading traceroute and ping output (engineer-daily-gaps E3). Pure, local and deterministic: no
 * model. It turns the raw output into hops or a ping result, then into short findings in plain
 * words, such as ICMP rate limiting on a middle hop, ECMP, where answers stop, and the IOS `!.!!.`
 * stream read aloud.
 *
 * It reads the raw text, not the TextFSM rows. The bundled templates drop facts this needs (which
 * RTT belongs to which ECMP address, FortiOS keeps a hop's probes as one string) and cover only
 * IOS and FortiOS traceroute. One tolerant reader handles the two shapes every platform prints:
 *
 *   IOS, IOS-XE, IOS-XR:      `  3 10.1.3.1 2 msec` with ECMP addresses on indented lines
 *   NX-OS, EOS, Junos, FortiOS: ` 3  10.1.3.1 (10.1.3.1)  1.2 ms 10.1.3.5 (10.1.3.5)  1.4 ms`
 *
 * Ping covers the IOS family stream (`!!.!!`, `Success rate is …`) and the BSD/Linux summary
 * (`5 packets transmitted, 4 packets received`, `round-trip min/avg/max`). Formats are modelled on
 * vendor documentation output [unverified on every platform's real device].
 *
 * Untrusted device output: every regex here is anchored and linear (no nested quantifiers), and
 * the input is capped, so it is safe on the UI thread.
 */

/** Output past this many lines is not read (a ping with a huge repeat count). */
export const PROBE_MAX_LINES = 4000
const PROBE_MAX_CHARS = 512 * 1024

export type ProbeKind = 'traceroute' | 'ping'

/** One finding, in a sentence. `tone` is the status ladder rung it reads as. */
export interface ProbeFinding {
  kind: 'loop' | 'stop' | 'unreachable' | 'rate-limit' | 'ecmp' | 'ping'
  tone: 'ok' | 'warn' | 'danger' | 'neutral'
  text: string
}

export interface ProbeReading {
  kind: ProbeKind
  findings: ProbeFinding[]
}

export interface TraceProbe {
  addr?: string
  /** Round-trip time in ms, when the probe was answered. */
  rtt?: number
  /** An unreachable code (`H`, `N`, `P`, `A`, …) the hop answered with. */
  flag?: string
  timeout?: boolean
}

export interface TraceHop {
  n: number
  probes: TraceProbe[]
  /** Distinct answering addresses, in order of first appearance. */
  addrs: string[]
}

export interface Trace {
  target?: string
  hops: TraceHop[]
}

export interface PingResult {
  target?: string
  sent: number
  received: number
  min?: number
  avg?: number
  max?: number
  /** The IOS stream (`!`, `.`, `U`, …), when the platform prints one. */
  stream?: string
  /** 0-based positions of the echoes that got no reply, when known. */
  lost?: number[]
}

// ------------------------------------------------------------------ commands

/** Matches the command as typed: `ping`, `trace`, `traceroute vrf X`, `do ping`, FortiOS `execute ping`. */
const COMMAND = /^\s*(?:do\s+)?(?:exec(?:ute)?\s+)?(ping6?|trace(?:route6?)?|tracert)(?=\s|$)/i

/** Which kind of probe a command runs, or null for anything else. */
export function probeKind(command: string): ProbeKind | null {
  const m = COMMAND.exec(command)
  if (!m) return null
  return m[1]!.toLowerCase().startsWith('ping') ? 'ping' : 'traceroute'
}

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
const IPV6 = /^[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}$/i
const isAddr = (s: string): boolean => IPV4.test(s) || (s.includes(':') && IPV6.test(s))

/** The address the command names, if it names one. */
function commandTarget(command: string): string | undefined {
  return command.trim().split(/\s+/).slice(1).find(isAddr)
}

function linesOf(text: string): string[] {
  const t = text.length > PROBE_MAX_CHARS ? text.slice(0, PROBE_MAX_CHARS) : text
  return t.replace(/\r\n?/g, '\n').split('\n').slice(0, PROBE_MAX_LINES)
}

// ------------------------------------------------------------------ traceroute

const HOP_LINE = /^\s{0,6}(\d{1,3})\s+(\S.*)$/
const CONTINUATION = /^\s+(\S.*)$/
const IOS_HEADER = /^Tracing the route to (\S+)(?: \((\S+)\))?/
const UNIX_HEADER = /^\s*traceroute6? to (\S+) \(([^)\s]+)\)/
const NUMBER = /^\d{1,6}(?:\.\d{1,4})?$/
const FLAG = /^!([A-Z]\d{0,3})?$/
const PAREN_ADDR = /^\(([^()\s]+)\),?$/

/** Read one hop line's text (after the hop number) into probes; returns the address in effect. */
function readProbes(rest: string, hop: TraceHop, current: string | undefined): string | undefined {
  const t = rest.split(/\s+/).filter(Boolean)
  let addr = current
  let unixTimes = false
  for (let i = 0; i < t.length; i++) {
    const tok = t[i]!
    if (tok.startsWith('[')) {
      // IOS annotations: [MPLS: Label 16 Exp 0], [AS 65001].
      while (i < t.length && !t[i]!.endsWith(']')) i++
      continue
    }
    if (tok === '*') {
      hop.probes.push({ timeout: true })
      continue
    }
    if (NUMBER.test(tok) && (t[i + 1] === 'ms' || t[i + 1] === 'msec')) {
      unixTimes = t[i + 1] === 'ms'
      hop.probes.push({ addr, rtt: Number(tok) })
      i++
      continue
    }
    const flag = FLAG.exec(tok)
    if (flag || tok === '?') {
      const code = flag ? (flag[1] ?? '') : '?'
      const last = hop.probes.at(-1)
      // BSD/Linux traceroute prints the code after the time (`1.2 ms !H`); IOS prints it as the probe.
      if (unixTimes && last && last.rtt !== undefined && !last.flag) last.flag = code
      else hop.probes.push({ addr, flag: code })
      continue
    }
    const paren = PAREN_ADDR.exec(tok)
    if (paren && isAddr(paren[1]!)) {
      addr = paren[1]!.toLowerCase()
      continue
    }
    if (isAddr(tok)) {
      addr = tok.toLowerCase()
      // `10.0.12.2 (10.0.12.2)`: the parenthesised copy is the same address.
      if (t[i + 1] && PAREN_ADDR.test(t[i + 1]!)) i++
      continue
    }
    // A host name (`r2.lab (10.0.12.2)` sets the address on the next token) or noise: skip.
  }
  for (const p of hop.probes) if (p.addr && !hop.addrs.includes(p.addr)) hop.addrs.push(p.addr)
  return addr
}

/** Hops and the target from traceroute output, or null when it isn't one. */
export function parseTraceroute(text: string, command = ''): Trace | null {
  const hops: TraceHop[] = []
  let target: string | undefined
  let hop: TraceHop | undefined
  let addr: string | undefined
  for (const line of linesOf(text)) {
    const ios = IOS_HEADER.exec(line)
    const unix = ios ? null : UNIX_HEADER.exec(line)
    if (ios || unix) {
      const t = ios ? (ios[2]?.replace(/\)$/, '') ?? ios[1]!) : unix![2]!
      target = isAddr(t) ? t.toLowerCase() : target
      continue
    }
    const h = HOP_LINE.exec(line)
    if (h) {
      const n = Number(h[1])
      hop = hops.find((x) => x.n === n)
      if (!hop) {
        hop = { n, probes: [], addrs: [] }
        hops.push(hop)
      }
      addr = readProbes(h[2]!, hop, undefined)
      continue
    }
    const c = hop ? CONTINUATION.exec(line) : null
    // An ECMP line: an indented address and its probes (Junos MPLS label lines have no address).
    if (c && hop && c[1]!.split(/\s+/).some((x) => isAddr(x) || PAREN_ADDR.test(x))) addr = readProbes(c[1]!, hop, addr)
  }
  const real = hops.filter((x) => x.probes.length)
  if (!real.length) return null
  real.sort((a, b) => a.n - b.n)
  return { target: target ?? commandTarget(command)?.toLowerCase(), hops: real }
}

const UNREACHABLE: Record<string, string> = {
  H: 'host unreachable',
  N: 'network unreachable',
  P: 'protocol unreachable',
  A: 'administratively prohibited',
  X: 'administratively prohibited',
  S: 'source route failed',
  F: 'fragmentation needed',
  Q: 'source quench',
  U: 'unreachable',
  '?': 'unknown packet type',
  '': 'unreachable'
}

const answered = (p: TraceProbe): boolean => p.rtt !== undefined || p.flag !== undefined
/** The share of a hop's probes that timed out. */
const lossOf = (h: TraceHop): number => (h.probes.length ? h.probes.filter((p) => p.timeout).length / h.probes.length : 0)

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

const hopName = (h: TraceHop): string => (h.addrs.length === 1 ? `hop ${h.n} (${h.addrs[0]})` : `hop ${h.n}`)
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** Findings for a trace: a loop, where answers stop, unreachable codes, rate limiting, ECMP. */
export function traceFindings(trace: Trace): ProbeFinding[] {
  const out: ProbeFinding[] = []
  const { hops, target } = trace
  const reached = !!target && hops.some((h) => h.probes.some((p) => p.addr === target && p.rtt !== undefined && !p.flag))

  // A routing loop: one address at two hops with another address between them, and no arrival.
  const firstAt = new Map<string, number>()
  const loopAddrs = new Set<string>()
  hops.forEach((h, i) => {
    for (const a of h.addrs) {
      const seen = firstAt.get(a)
      if (seen !== undefined && i - seen >= 2 && !reached) loopAddrs.add(a)
      if (seen === undefined) firstAt.set(a, i)
    }
  })
  if (loopAddrs.size) {
    const looped = hops.filter((h) => h.addrs.some((a) => loopAddrs.has(a)))
    out.push({ kind: 'loop', tone: 'danger', text: `Routing loop: hops ${looped[0]!.n} to ${looped.at(-1)!.n} repeat ${list([...loopAddrs])}.` })
  }

  // Where answers stop. Only silent hops at the end say so: a trace whose last hop answers from
  // another address than the target (a router's loopback answered from its interface) is not cut.
  const lastAnswer = [...hops].reverse().find((h) => h.probes.some((p) => p.rtt !== undefined))
  const flagged = hops.find((h) => h.probes.some((p) => p.flag !== undefined))
  if (flagged) {
    const code = flagged.probes.find((p) => p.flag !== undefined)!.flag!
    const where = flagged.probes.find((p) => p.flag !== undefined)!.addr
    out.push({ kind: 'unreachable', tone: 'danger', text: `Hop ${flagged.n}${where ? ` (${where})` : ''} answers !${code}: ${UNREACHABLE[code] ?? 'unreachable'}.` })
  }
  if (!reached && !loopAddrs.size && !flagged) {
    if (!lastAnswer) out.push({ kind: 'stop', tone: 'danger', text: 'No hop answers.' })
    else if (hops.at(-1)!.n > lastAnswer.n) out.push({ kind: 'stop', tone: 'warn', text: `No answer after ${hopName(lastAnswer)}.` })
  }

  // A middle hop with timeouts while a later hop loses fewer probes: loss through a hop would show
  // at every hop after it, so the hop only rate-limits its own ICMP. (The destination often drops
  // one probe itself: IOS rate-limits unreachables, so `4 msec * 4 msec` still counts as fewer.)
  const partial: TraceHop[] = []
  const silent: TraceHop[] = []
  hops.forEach((h, i) => {
    const loss = lossOf(h)
    if (!loss) return
    if (!hops.slice(i + 1).some((later) => later.probes.some((p) => p.rtt !== undefined) && lossOf(later) < loss)) return
    ;(h.probes.some(answered) ? partial : silent).push(h)
  })
  if (partial.length) {
    const names = list(partial.map((h) => String(h.n)))
    out.push(
      partial.length === 1
        ? { kind: 'rate-limit', tone: 'neutral', text: `Hop ${names} doesn't answer every probe, but later hops do: usually ICMP rate limiting on hop ${names}, not loss through it.` }
        : { kind: 'rate-limit', tone: 'neutral', text: `Hops ${names} don't answer every probe, but later hops do: usually ICMP rate limiting on those hops, not loss through them.` }
    )
  }
  if (silent.length) {
    const names = list(silent.map((h) => String(h.n)))
    out.push(
      silent.length === 1
        ? { kind: 'rate-limit', tone: 'neutral', text: `Hop ${names} doesn't answer, but later hops do: it filters or rate-limits ICMP, and traffic passes through it.` }
        : { kind: 'rate-limit', tone: 'neutral', text: `Hops ${names} don't answer, but later hops do: they filter or rate-limit ICMP, and traffic passes through them.` }
    )
  }

  // Several addresses answering one hop: equal-cost paths.
  for (const h of hops) {
    const addrs = h.addrs.filter((a) => !loopAddrs.has(a))
    if (addrs.length >= 2) out.push({ kind: 'ecmp', tone: 'neutral', text: `${cap(`hop ${h.n}`)} answers from ${list(addrs)}: equal-cost paths (ECMP).` })
  }
  return out
}

// ------------------------------------------------------------------ ping

const IOS_SENDING = /^Sending (\d+), \d+-byte .*? to (\S+?),? timeout is/
const IOS_STREAM = /^[!.UQM?&]+$/
const IOS_SUCCESS = /^Success rate is (\d+) percent \((\d+)\/(\d+)\)(?:, round-trip min\/avg\/max = (\d+)\/(\d+)\/(\d+) ms)?/
const UNIX_PING = /^PING (\S+)/
const UNIX_STATS = /^\s*(\d+) packets transmitted, (\d+) (?:packets )?received/
const UNIX_RTT = /^\s*(?:round-trip|rtt) ([a-z/]+) = ([\d./]+) ms/
const UNIX_REPLY = /icmp_seq=(\d+)/
const UNIX_TIMEOUT = /^Request (\d+) timed out/

/** A ping result from its output, or null when it isn't one. */
export function parsePing(text: string, command = ''): PingResult | null {
  let target: string | undefined
  let sent: number | undefined
  let received: number | undefined
  let rtt: { min?: number; avg?: number; max?: number } = {}
  let stream = ''
  let streaming = false
  const seqs: number[] = []
  let zeroBased = false
  /** Linux iputils (EOS bash, hosts) counts echoes from 1: `5 received`, not `5 packets received`. */
  let iputils = false
  for (const line of linesOf(text)) {
    const s = line.trim()
    const sending = IOS_SENDING.exec(s)
    if (sending) {
      target = sending[2]
      streaming = true
      continue
    }
    if (streaming && s && IOS_STREAM.test(s)) {
      stream += s
      continue
    }
    if (s) streaming = false
    const ok = IOS_SUCCESS.exec(s)
    if (ok) {
      received = Number(ok[2])
      sent = Number(ok[3])
      if (ok[4]) rtt = { min: Number(ok[4]), avg: Number(ok[5]), max: Number(ok[6]) }
      continue
    }
    const head = UNIX_PING.exec(s)
    if (head) {
      target = head[1]
      continue
    }
    const stats = UNIX_STATS.exec(line)
    if (stats) {
      sent = Number(stats[1])
      received = Number(stats[2])
      iputils = !/packets received/.test(line)
      continue
    }
    const r = UNIX_RTT.exec(line)
    if (r) {
      const names = r[1]!.split('/')
      const vals = r[2]!.split('/').map(Number)
      const at = (k: string): number | undefined => (names.indexOf(k) >= 0 ? vals[names.indexOf(k)] : undefined)
      rtt = { min: at('min'), avg: at('avg'), max: at('max') }
      continue
    }
    const reply = UNIX_REPLY.exec(line)
    if (reply && /bytes from/.test(line)) {
      seqs.push(Number(reply[1]))
      if (reply[1] === '0') zeroBased = true
      continue
    }
    const to = UNIX_TIMEOUT.exec(s)
    if (to && to[1] === '0') zeroBased = true
  }
  if (sent === undefined && stream) {
    sent = stream.length
    received = [...stream].filter((c) => c === '!').length
  }
  if (sent === undefined || received === undefined) return null
  const result: PingResult = { target: target ?? commandTarget(command), sent, received, ...rtt }
  if (stream) {
    result.stream = stream
    result.lost = [...stream].flatMap((c, i) => (c === '!' ? [] : [i]))
  } else if (seqs.length === received && received < sent) {
    // Echo numbers from the replies: NX-OS, FortiOS and Junos count from 0, Linux iputils from 1.
    const base = zeroBased || !iputils ? 0 : 1
    const got = new Set(seqs.map((q) => q - base))
    if ([...got].every((q) => q >= 0 && q < sent)) result.lost = Array.from({ length: sent }, (_, i) => i).filter((i) => !got.has(i))
  }
  return result
}

function ordinal(n: number): string {
  const v = n % 100
  const suffix = v >= 11 && v <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')
  return `${n}${suffix}`
}

/** `the 2nd and 5th`, `the 1st to 3rd`: 1-based positions, runs folded. */
function positions(zeroBased: number[]): string {
  const runs: [number, number][] = []
  for (const p of zeroBased) {
    const last = runs.at(-1)
    if (last && p === last[1] + 1) last[1] = p
    else runs.push([p, p])
  }
  const parts = runs.map(([a, b]) => (a === b ? ordinal(a + 1) : b === a + 1 ? `${ordinal(a + 1)} and ${ordinal(b + 1)}` : `${ordinal(a + 1)} to ${ordinal(b + 1)}`))
  return `the ${list(parts)}`
}

const STREAM_WORDS: Record<string, string> = {
  '.': 'timed out',
  U: 'came back unreachable (U)',
  Q: 'got source quench (Q)',
  M: "couldn't be fragmented (M)",
  '?': 'got an unknown reply (?)',
  '&': 'expired in transit (&)'
}

const fmtMs = (n: number): string => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))))
/** Past this many runs of lost echoes, the reading gives counts, not positions. */
const MAX_RUNS = 4

/** The one-line ping result: replies, the lost echoes in words, min/avg/max. */
export function pingFinding(p: PingResult): ProbeFinding {
  const pct = p.sent ? Math.round((p.received / p.sent) * 100) : 0
  const head = p.received === 0 ? `No replies (0 of ${p.sent})` : `${p.received} of ${p.sent} replies (${pct}%)`
  let lost = ''
  if (p.received > 0 && p.received < p.sent && p.lost?.length) {
    const byKind = new Map<string, number[]>()
    for (const i of p.lost) {
      const c = p.stream?.[i] ?? '.'
      byKind.set(c, [...(byKind.get(c) ?? []), i])
    }
    const runs = p.lost.filter((x, k) => k === 0 || p.lost![k - 1] !== x - 1).length
    const parts = [...byKind].map(([c, at]) => (runs > MAX_RUNS ? `${at.length} ${STREAM_WORDS[c] ?? 'got no reply'}` : `${positions(at)} ${STREAM_WORDS[c] ?? 'got no reply'}`))
    lost = `; ${parts.join('; ')}`
    // `.!!!!`: the first echo waits for ARP on IOS.
    if (p.stream && p.lost.length === 1 && p.lost[0] === 0 && p.stream[0] === '.') lost += ', usual while ARP resolves'
  } else if (p.received === 0 && p.stream && /U/.test(p.stream)) lost = '; unreachable (U)'
  const times = p.received > 0 && p.min !== undefined && p.avg !== undefined && p.max !== undefined ? ` · min/avg/max ${fmtMs(p.min)}/${fmtMs(p.avg)}/${fmtMs(p.max)} ms` : ''
  const tone = p.received === 0 ? 'danger' : p.received < p.sent ? 'warn' : 'ok'
  return { kind: 'ping', tone, text: `${head}${lost}${times}.` }
}

// ------------------------------------------------------------------ entry point

/**
 * The reading of a finished traceroute or ping block: null when the command is neither, the
 * output doesn't parse, or (traceroute) there is nothing worth saying.
 */
export function readProbe(command: string, text: string): ProbeReading | null {
  const kind = probeKind(command)
  if (!kind) return null
  if (kind === 'ping') {
    const p = parsePing(text, command)
    return p ? { kind, findings: [pingFinding(p)] } : null
  }
  const t = parseTraceroute(text, command)
  if (!t) return null
  const findings = traceFindings(t)
  return findings.length ? { kind, findings } : null
}
