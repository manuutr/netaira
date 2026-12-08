import type { AgentSuggestion } from '@shared/types'
import { CLI_FENCE, extractCommandBlocks } from '@shared/cli-extract'

/**
 * The summon card's command rows (docs/design/SUMMON.md): one per command the answer suggested in a
 * ```cli fence, extracted with the same function main uses. Insert types it at the prompt through
 * the terminal's own paste path; Run is offered only for commands main's guard classified as a
 * read, and runs by id (main holds the text), so the guard and the audit log apply. Pure, so the
 * gating is unit-tested directly.
 */

export interface CardCommand {
  command: string
  /** Insert at the prompt (without Enter). */
  insert: boolean
  /** The suggestion id to run by (reads only). */
  run?: string
  /** The guard's class, when main classified it. */
  kind?: AgentSuggestion['kind']
  /** Why Insert or Run is not offered (a tooltip). */
  why?: string
}

/** At most this many rows; the panel has the rest. */
export const MAX_ROWS = 6

/** One printable line: what can be typed at a device prompt. */
const PRINTABLE = /^[\x20-\x7e]+$/

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()

export function cardCommands(answer: string, items: readonly AgentSuggestion[] | undefined, o: { readOnly: boolean; connected: boolean }): CardCommand[] {
  let lines = extractCommandBlocks(answer, { lang: CLI_FENCE }).flat()
  // Suggest mode extracts every fence: use main's list when the answer had no ```cli fence.
  if (!lines.length && items?.length) lines = items.flatMap((s) => s.commands)
  const seen = new Set<string>()
  const out: CardCommand[] = []
  for (const command of lines) {
    const k = norm(command)
    if (!k || seen.has(k)) continue
    seen.add(k)
    const item = items?.find((s) => s.commands.some((c) => norm(c) === k))
    const kind = item?.kind
    let why: string | undefined
    if (!o.connected) why = 'Connect the terminal first'
    else if (!PRINTABLE.test(command)) why = 'Not a printable CLI line'
    else if (kind === 'blocked') why = item!.reason
    else if (o.readOnly && kind !== 'read') why = 'Read-only mode is on: only read commands can be inserted'
    const insert = !why
    const run = o.connected && kind === 'read' && item!.commands.length === 1 ? item!.id : undefined
    out.push({ command, insert, ...(run ? { run } : {}), ...(kind ? { kind } : {}), ...(why ? { why } : {}) })
    if (out.length >= MAX_ROWS) break
  }
  return out
}

/** The answer as the card shows it once done: its ```cli fences become the command rows below it. */
export function withoutCliFences(answer: string): string {
  return answer
    .replace(/```([^\n`]*)\n[\s\S]*?```/g, (m, lang: string) => (CLI_FENCE.test(lang.trim()) ? '' : m))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * The same while the answer streams: a ```cli fence that is still open is left out too, so its
 * lines never show in the card only to vanish into the command rows when the answer completes.
 */
export function withoutCliFencesLive(answer: string): string {
  const done = withoutCliFences(answer)
  const at = done.lastIndexOf('```')
  if (at < 0 || (done.split('```').length - 1) % 2 === 0) return done
  const lang = /^```([^\n`]*)(\n|$)/.exec(done.slice(at))
  // The language may still be arriving: wait for the newline before showing the block.
  return !lang || !lang[2] || CLI_FENCE.test(lang[1]!.trim()) ? done.slice(0, at).trimEnd() : done
}
