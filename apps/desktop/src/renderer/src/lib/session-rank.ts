import { defaultFilter } from 'cmdk'
import type { Session } from '@shared/types'
import { behindJump, pointsAt } from './endpoint'
import { endpoint, parseQuickConnect } from './quickconnect'
import { fold, nameScore } from './name-score'

/** A name match, exact or partial, scores at least this; an exact address too. Below it a match is loose. */
export const NAMED = 0.6

/** Written as an address: digits with a dot or a colon, an IPv6 address, or user@host. */
const ADDRESS = /^\d+[.:][\d.:/]*$|^[\da-f]*:[\da-f:.]*$|@/

/** The exact address scores this, the exact name 1. */
export const EXACT = 0.97

/** The address of a pasted command, but behind a jump host: listed below "Connect to", as it may be another network's device. */
const BEHIND_JUMP = 0.9

export interface Findable {
  /** What the row is called: the tab's title and the session's name. */
  names: readonly string[]
  /** Its address, as it can be typed: host, host:port, user@host, user@host:port. */
  hosts: readonly string[]
  /** Anything else worth finding it by. */
  rest: readonly string[]
  /** Reached through a jump host: a pasted "ssh admin@10.0.0.1" means the 10.0.0.1 on this side of it. */
  jump?: boolean
}

export const findable = (s: Session | undefined, title?: string): Findable => ({
  names: [...new Set([title, s?.name])].filter((x): x is string => !!x),
  hosts: s ? [...new Set([s.host, `${s.username}@${s.host}`, endpoint(s), endpoint({ ...s, username: '' })])] : [],
  rest: s ? [s.platform, s.protocol, ...(s.tags ?? [])] : [],
  jump: !!s && behindJump(s)
})

/** Every word typed is a whole word, one at least in the name: at least this. */
const SURE = 0.95

/** A whole IPv4 address, or user@host, with or without its port. Beside other words it is that address or none. */
const FULL_ADDRESS = /^(?:\S+@\S+|\d+(?:\.\d+){3}(?::\d+)?)$/

/** `w` stands in `text` as a whole word (nameScore's own edges): "sw1" in "sw1-lima", not in "sw10". */
const whole = (w: string, text: string): boolean => nameScore(text, w) >= 0.9

/**
 * Several words, each of them whole somewhere, in any order: below the exact name, above every part
 * of one, so "lima sw1" is "sw1 Lima" and never "lima-sw10". With none of them in the name (all in tags,
 * a folder, the address) below any name: "lima core" is "Lima core1" before edge-1 tagged both. 0 when a
 * word is missing or only begins one.
 */
export function wordsScore(typed: string, names: readonly string[], rest: readonly string[] = []): number {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length < 2 || !words.every((w) => [...names, ...rest].some((t) => whole(w, t)))) return 0
  // Among those, the closer names: "connect sw1" is sw1 before core-sw1.
  const all = [...names, ...rest]
  const named = words.some((w) => names.some((n) => whole(w, n)))
  return (named ? SURE : NAMED - 0.02) + (0.01 * words.reduce((sum, w) => sum + Math.max(...all.map((t) => nameScore(t, w))), 0)) / words.length
}

/** What words in another order score: below every match in the order typed. */
const ANY_ORDER = 0.01

/** cmdk's own loose match, letters in order, anywhere; or every word as written, in any order ("lima 10.30" for "10.30 Lima"). */
export const loose = (text: string, typed: string, rest: readonly string[] = []): number => {
  const inOrder = defaultFilter?.(fold(text), fold(typed), rest.map(fold)) ?? 0
  if (inOrder) return inOrder
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length < 2) return 0
  // Each word as it answers a name: a whole word before the start of a longer one.
  const found = words.map((w) => Math.max(...[text, ...rest].map((t) => nameScore(t, w))))
  return found.every(Boolean) ? (ANY_ORDER * found.reduce((a, b) => a + b)) / found.length : 0
}

/** The start of an address, or of its host after user@, scores at least this. */
const HOST_START = 0.57

/** How well part of an address, as written, answers `q` (0: not in it): its start, a later octet or label, anywhere; whole octets first. */
function hostScore(host: string, q: string): number {
  let best = 0
  for (let i = host.indexOf(q); i >= 0; i = host.indexOf(q, i + 1)) {
    const starts = i === 0 || host[i - 1] === '@' ? HOST_START : /[.:/]/.test(host[i - 1]!) ? 0.55 : 0.53
    const next = host[i + q.length]
    best = Math.max(best, starts + (next === undefined || /[^a-z0-9]/.test(next) || /[.:@/]$/.test(q) ? 0.01 : 0))
  }
  return best
}

/**
 * How well a session answers what was typed, 0 to 1: its exact name, its exact address, every word
 * typed as a whole word (wordsScore), a partial name (nameScore), then a loose match on everything. Used by every list Enter opens a device from.
 */
export function sessionScore(typed: string, f: Findable, verb = ''): number {
  const q = typed.trim().toLowerCase()
  if (!q) return 1
  const named = Math.max(0, ...f.names.map((n) => nameScore(n, q)))
  // A pasted "ssh admin@10.0.0.1" is that address, port and protocol or none: never the Telnet console on it.
  const command = /\s/.test(q) ? parseQuickConnect(typed) : null
  if (command?.ok && !command.target.bare) {
    const at = endpoint(command.target).toLowerCase()
    if (named < 1 && f.rest.includes(command.target.protocol) && f.hosts.some((h) => h.toLowerCase() === at)) return f.jump ? BEHIND_JUMP : EXACT
    // "telnet core 2003" may also be the name "core 2003"; a whole address, or one with a user, is nothing else.
    if (named < 1 && (command.target.username || /[.:]/.test(command.target.host))) return 0
  }
  if (named < 1 && f.hosts.some((h) => h.toLowerCase() === q)) return EXACT
  const words = q.split(/\s+/)
  if (words.length > 1 && words.some((w) => FULL_ADDRESS.test(w) && ![...f.names, ...f.hosts, ...f.rest].some((t) => whole(w, t)))) return 0
  // Part of an address, or a bare number (every address ends in ":22"), is not a word: it counts by where it is in the host (below).
  const plain = words.filter((w) => !(ADDRESS.test(w) || /^\d+$/.test(w)) || [...f.names, ...f.rest].some((t) => whole(w, t)))
  const every = named < 1 && plain.length === words.length ? wordsScore(q, f.names, [verb, ...f.rest, ...f.hosts]) : 0
  if (every || named) return Math.max(every, named)
  // An address matches only as it is written, never digit by digit: one that isn't saved finds nothing,
  // so Enter can't open an unrelated device for it. Other words match loosely ("lima 10.20").
  const inHost = (w: string) => Math.max(0, ...f.hosts.map((h) => hostScore(h.toLowerCase(), w)))
  const others = words.filter((w) => !inHost(w))
  const host = Math.max(...words.map(inHost))
  if (!others.length) return Math.min(...words.map(inHost))
  if (others.some((w) => ADDRESS.test(w) && ![...f.names, ...f.rest].some((n) => n.toLowerCase().includes(w)))) return 0
  // Of the same words, the better address first.
  return loose(verb + f.names.join(' '), others.join(' '), f.rest) * (0.45 + host / 20)
}

/**
 * How well an open tab answers what was typed. One opened before its session was edited is still on the
 * old address: found by its own title only, and below the session, which opens the new one.
 */
export function tabScore(typed: string, tab: { title: string; endpoint?: string }, s: Session | undefined, verb = ''): number {
  if (!s || pointsAt(tab, s)) return sessionScore(typed, findable(s, tab.title), verb)
  return sessionScore(typed, findable(undefined, tab.title), verb) * (typed.trim() ? 0.9 : 1)
}

/**
 * The sessions for several words in any order, for a list with its own ranking (the glass field), best
 * first. When some have every word whole ("sw1 Lima" for "lima sw1") only those are listed: that list
 * would put "Lima sw10", which only begins with them, above. A pasted "ssh admin@10.0.0.1" lists the saved
 * session of that address only. Null for a single word: the list's own rule.
 */
export function sessionsForWords<T>(typed: string, rows: readonly T[], find: (row: T) => Findable): T[] | null {
  const words = fold(typed).split(/\s+/).filter(Boolean)
  if (words.length < 2) return null
  const command = parseQuickConnect(typed)
  if (command?.ok && !command.target.bare) return ranked(rows.map((row) => ({ row, score: sessionScore(typed, find(row)) }))).filter((r) => r.score >= SURE).map((r) => r.row)
  // Anywhere in a name; elsewhere from the start of a word: "sh in" is not every ssh session of admin.
  const has = (f: Findable): boolean => words.every((w) => f.names.some((n) => fold(n).includes(w)) || [...f.hosts, ...f.rest].some((t) => nameScore(t, w) >= 0.7))
  const found = ranked(rows.map((row) => ({ row, f: find(row) })).filter(({ f }) => has(f)).map(({ row, f }) => ({ row, score: sessionScore(typed, f) })))
  const sure = found.filter((r) => r.score >= SURE)
  return (sure.length ? sure : found).map((r) => r.row)
}

export interface Ranked<T> {
  score: number
  row: T
}

/** The rows that match, best first; equals keep their order. cmdk only draws them (`shouldFilter={false}`): it never reorders groups, and sorts before new rows are on screen. */
export const ranked = <T>(rows: readonly Ranked<T>[]): Ranked<T>[] => rows.filter((r) => r.score > 0).sort((a, b) => b.score - a.score)

/** The most rows a group draws: cmdk searches the whole list again for every row that goes, which takes seconds with thousands. */
export const MAX_ROWS = 200
