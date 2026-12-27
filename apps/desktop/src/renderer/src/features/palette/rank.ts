import { asAddress } from '../../lib/quickconnect'

/** The palette's list rules (G1, G13): pure, so they are unit-tested. */

/** The value prefix of the "Ask Aira: …" row. */
export const ASK = '__ask'

/** The value prefix of a command (action) row; the id follows the title as the last word. */
export const ACTION = 'action '

/**
 * The Ask Aira row's score: always shown for a real question, and always last (below every real
 * match, including a keyword-only command hit), so Enter picks it only when nothing else matches.
 */
export function askScore(query: string): number {
  return query.trim().length > 1 ? 0.01 : 0
}

/** Saved sessions without an open tab: an open one is listed once, under Open connections. */
export function closedSessions<S extends { id: string }>(sessions: readonly S[], tabs: readonly { sessionId: string }[]): S[] {
  const open = new Set(tabs.map((t) => t.sessionId))
  return sessions.filter((s) => !open.has(s.id))
}

const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/**
 * A command or setting row's score (engineer-native P1-8). Every typed word must start a word of
 * the title, or else a word of its keywords; a scattered subsequence ("bgp" in "Browse persona
 * templates") is no match. A title that starts with the query ranks first, then title-word hits,
 * then keyword-only hits.
 */
export function wordScore(title: string, query: string, keywords: readonly string[] = []): number {
  const typed = wordsOf(query)
  if (!typed.length) return 1
  const inTitle = wordsOf(title)
  const inKeywords = keywords.flatMap(wordsOf)
  let titleHits = 0
  for (const w of typed) {
    if (inTitle.some((x) => x.startsWith(w))) titleHits++
    else if (!inKeywords.some((x) => x.startsWith(w))) return 0
  }
  if (titleHits < typed.length) return 0.3
  return title.toLowerCase().startsWith(query.trim().toLowerCase()) ? 1 : 0.8
}

/** The title inside a command or setting row's value (`<prefix><title> <id>`). */
export function rowTitle(value: string, prefix = ACTION): string {
  const rest = value.slice(prefix.length)
  const i = rest.lastIndexOf(' ')
  return i < 0 ? rest : rest.slice(0, i)
}

/**
 * Whether palette text could be a typed target worth a "Connect to" row: it needs a `.`, `@` or
 * `:` (an address, user@host, host:port or a scheme), or to be a command such as `ssh -p 2222 core`. A bare word is a search, not a host; Mod+O
 * quick connect still takes one.
 */
export function looksLikeTarget(text: string): boolean {
  return /[.@:]/.test(text.trim()) || asAddress(text) !== text
}
