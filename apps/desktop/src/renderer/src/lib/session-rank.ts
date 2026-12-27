import { defaultFilter } from 'cmdk'
import type { Session } from '@shared/types'
import { endpoint } from './quickconnect'
import { nameScore } from './name-score'

/** A name match, exact or partial, scores at least this; an exact address too. Below it a match is loose. */
export const NAMED = 0.6

/** Written as an address: digits with a dot or a colon, an IPv6 address, or user@host. */
const ADDRESS = /^\d+[.:][\d.:/]*$|^[\da-f]*:[\da-f:.]*$|@/

/** The exact address scores this, the exact name 1. */
export const EXACT = 0.97

export interface Findable {
  /** What the row is called: the tab's title and the session's name. */
  names: readonly string[]
  /** Its address, as it can be typed: host, host:port, user@host, user@host:port. */
  hosts: readonly string[]
  /** Anything else worth finding it by. */
  rest: readonly string[]
}

export const findable = (s: Session | undefined, title?: string): Findable => ({
  names: [title, s?.name].filter((x): x is string => !!x),
  hosts: s ? [...new Set([s.host, `${s.username}@${s.host}`, endpoint(s), endpoint({ ...s, username: '' })])] : [],
  rest: s ? [s.platform, s.protocol, ...(s.tags ?? [])] : []
})

/** What words in another order score: below every match in the order typed. */
const ANY_ORDER = 0.01

/** cmdk's own loose match, letters in order, anywhere; or every word as written, in any order ("lima 10.30" for "10.30 Lima"). */
export const loose = (text: string, typed: string, rest: readonly string[] = []): number => {
  const inOrder = defaultFilter?.(text, typed, [...rest]) ?? 0
  if (inOrder) return inOrder
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length < 2) return 0
  // Each word as it answers a name, so a whole word goes before the start of a longer one: "lima sw1" is sw1, never sw10.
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
 * How well a session answers what was typed, 0 to 1: its exact name, its exact address, a partial
 * name (nameScore), then a loose match on everything. Used by every list Enter opens a device from.
 */
export function sessionScore(typed: string, f: Findable, verb = ''): number {
  const q = typed.trim().toLowerCase()
  if (!q) return 1
  const named = Math.max(0, ...f.names.map((n) => nameScore(n, q)))
  if (named < 1 && f.hosts.some((h) => h.toLowerCase() === q)) return EXACT
  if (named) return named
  // An address matches only as it is written, never digit by digit: one that isn't saved finds nothing,
  // so Enter can't open an unrelated device for it. Other words match loosely ("lima 10.20").
  const inHost = (w: string) => Math.max(0, ...f.hosts.map((h) => hostScore(h.toLowerCase(), w)))
  const words = q.split(/\s+/)
  const others = words.filter((w) => !inHost(w))
  const host = Math.max(...words.map(inHost))
  if (!others.length) return Math.min(...words.map(inHost))
  if (others.some((w) => ADDRESS.test(w) && ![...f.names, ...f.rest].some((n) => n.toLowerCase().includes(w)))) return 0
  // Of the same words, the better address first.
  return loose(verb + f.names.join(' '), others.join(' '), f.rest) * (0.45 + host / 20)
}

export interface Ranked<T> {
  score: number
  row: T
}

/** The rows that match, best first; equals keep their order. cmdk only draws them (`shouldFilter={false}`): it never reorders groups, and sorts before new rows are on screen. */
export const ranked = <T>(rows: readonly Ranked<T>[]): Ranked<T>[] => rows.filter((r) => r.score > 0).sort((a, b) => b.score - a.score)

/** The most rows a group draws: cmdk searches the whole list again for every row that goes, which takes seconds with thousands. */
export const MAX_ROWS = 200
