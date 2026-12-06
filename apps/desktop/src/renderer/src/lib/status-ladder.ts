/**
 * The status ladder (ENGINEER-NATIVE "status ladder"): one word-to-rung table for the terminal
 * highlighter and the table view, so `up`, `down`, `administratively down` and the BGP and OSPF
 * states read the same everywhere. Pure: unit-tested in test/status-ladder.test.ts.
 *
 * - ok: working (up, connected, Established, FULL, forwarding).
 * - warn: in transition or trying (BGP Active/Connect/OpenSent, OSPF EXSTART…, STP listening).
 * - severe: up but degraded (a suspended bundle member, a flapping link).
 * - danger: failed (down, err-disabled, notconnect, BGP Idle, failed).
 * - neutral: off on purpose or unknown (administratively down, disabled, shutdown, not present).
 *
 * Colour is never alone: the word itself is always on screen beside it.
 */

export type Rung = 'ok' | 'warn' | 'severe' | 'danger' | 'neutral'

const OK = ['up', 'connected', 'established', 'estab', 'full', 'fwd', 'forwarding', 'reachable']
const WARN = ['active', 'connect', 'opensent', 'openconfirm', 'init', 'exstart', 'exchange', 'loading', '2way', 'lrn', 'lis', 'learning', 'listening', 'testing', 'dormant', 'blk', 'blocking']
const SEVERE = ['suspended', 'flapping']
const DANGER = ['down', 'notconnect', 'notconnected', 'err-disabled', 'errdisabled', 'idle', 'failed', 'unreachable']
const NEUTRAL = ['administratively down', 'admin down', 'admin-down', 'disabled', 'shutdown', 'inactive', 'notpresent', 'sfpabsent', 'monitoring', 'idle (admin)']

const TABLE = new Map<string, Rung>([
  ...OK.map((w) => [w, 'ok'] as const),
  ...WARN.map((w) => [w, 'warn'] as const),
  ...SEVERE.map((w) => [w, 'severe'] as const),
  ...DANGER.map((w) => [w, 'danger'] as const),
  ...NEUTRAL.map((w) => [w, 'neutral'] as const)
])

/** The rung of one status word or phrase, or undefined when it is not a status. Case-insensitive. */
export function rungOf(word: string): Rung | undefined {
  return TABLE.get(word.trim().toLowerCase().replace(/\s+/g, ' '))
}

/**
 * The rung of a table cell: the whole cell when it is a status (`up`, `administratively down`,
 * `Idle (Admin)`), or a BGP State/PfxRcd cell (a number means Established). Anything else is not a
 * status and keeps the default colour.
 */
export function cellRung(cell: string, header = ''): Rung | undefined {
  const text = cell.trim()
  if (!text) return undefined
  const direct = rungOf(text)
  if (direct) return direct
  // `show ip bgp summary`: State/PfxRcd holds the prefix count once the session is Established.
  if (/state.*pfx|pfx.*state/i.test(header) && /^\d+$/.test(text)) return 'ok'
  return undefined
}

/**
 * True when the status word at `index` in `line` is negated by the words just before it ("not
 * directly connected", "No Active Message Discriminator", "is not up"): such a word describes an
 * absence, not a state, so it gets no good or bad colour.
 */
export function negated(line: string, index: number): boolean {
  return /\b(?:not|no|non)(?:[ -]+[A-Za-z]+){0,2}[ -]+$/i.test(line.slice(Math.max(0, index - 40), index))
}

/** Tailwind text colour per rung (one map for tables, Watch and Check). */
export const RUNG_TEXT: Record<Rung, string> = { ok: 'text-ok', warn: 'text-warn', severe: 'text-severe', danger: 'text-danger', neutral: 'text-neutral' }

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')
/** Every status word or phrase, longest first, as whole words (`up` never matches `uplink`). */
const WORDS = new RegExp(`(?<![\\w-])(?:${[...TABLE.keys()].sort((a, b) => b.length - a.length).map(esc).join('|')})(?![\\w-])`, 'gi')

/**
 * A line of device output cut into plain text and status words with their rung, for plain-text
 * views (Watch output, Check diffs). Negated words ("not connected") stay plain.
 */
export function ladderSpans(line: string): { text: string; rung?: Rung }[] {
  const out: { text: string; rung?: Rung }[] = []
  let at = 0
  for (const m of line.matchAll(WORDS)) {
    const i = m.index!
    if (negated(line, i)) continue
    if (i > at) out.push({ text: line.slice(at, i) })
    out.push({ text: m[0], rung: rungOf(m[0]) })
    at = i + m[0].length
  }
  if (at < line.length || !out.length) out.push({ text: line.slice(at) })
  return out
}
