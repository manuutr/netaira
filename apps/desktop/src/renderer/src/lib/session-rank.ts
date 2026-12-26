import { defaultFilter } from 'cmdk'
import type { Session } from '@shared/types'
import { endpoint } from './quickconnect'
import { nameScore } from './name-score'

/** A name match, exact or partial, scores at least this; an exact address too. Below it a match is loose. */
export const NAMED = 0.6

export interface Findable {
  /** What the row is called: the tab's title and the session's name. */
  names: readonly string[]
  /** Its address, as it can be typed: host, user@host, user@host:port. */
  hosts: readonly string[]
  /** Anything else worth finding it by. */
  rest: readonly string[]
}

export const findable = (s: Session | undefined, title?: string): Findable => ({
  names: [title, s?.name].filter((x): x is string => !!x),
  hosts: s ? [s.host, `${s.username}@${s.host}`, endpoint(s)] : [],
  rest: s ? [s.platform, s.protocol, ...(s.tags ?? [])] : []
})

/** cmdk's own loose match: letters in order, anywhere. */
export const loose = (text: string, typed: string, rest: readonly string[] = []): number => defaultFilter?.(text, typed, [...rest]) ?? 0

/**
 * How well a session answers what was typed, 0 to 1: its exact name, its exact address, a partial
 * name (nameScore), then a loose match on everything. Used by every list Enter opens a device from.
 */
export function sessionScore(typed: string, f: Findable, verb = ''): number {
  const q = typed.trim().toLowerCase()
  if (!q) return 1
  const named = Math.max(0, ...f.names.map((n) => nameScore(n, q)))
  if (named < 1 && f.hosts.some((h) => h.toLowerCase() === q)) return 0.97
  return named || 0.5 * loose(verb + f.names.join(' '), q, [...f.hosts, ...f.rest])
}

export interface Ranked<T> {
  score: number
  row: T
}

/** The rows that match, best first; equals keep their order. cmdk only draws them (`shouldFilter={false}`): it never reorders groups, and sorts before new rows are on screen. */
export const ranked = <T>(rows: readonly Ranked<T>[]): Ranked<T>[] => rows.filter((r) => r.score > 0).sort((a, b) => b.score - a.score)
