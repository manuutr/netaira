import type { DocumentSource } from '@shared/documents'
import type { Entry } from './store'

/**
 * The document passages an answer shows under it (Settings › Assistant › Documents). Built only
 * from `search_documents` step events, never from the answer's text: an id the model writes that
 * no search returned (`[D9]`) matches nothing and shows nothing.
 *
 * Only the last answer of a turn has a list. If it cites ids (`[D2]`), those passages, in the order
 * cited (a citation may name a passage found earlier in the conversation); if it cites none, the
 * passages this turn's searches found.
 */
export function answerSources(entries: readonly Entry[], index: number): { cited: boolean; sources: DocumentSource[] } {
  const e = entries[index]
  if (e?.kind !== 'assistant') return { cited: false, sources: [] }
  // Not the turn's last answer: a later one (after more steps) has the list.
  for (let i = index + 1; i < entries.length && entries[i]!.kind !== 'user'; i++) if (entries[i]!.kind === 'assistant') return { cited: false, sources: [] }
  const all = new Map<string, DocumentSource>()
  let turn: DocumentSource[] = []
  for (let i = 0; i <= index; i++) {
    const x = entries[i]!
    if (x.kind === 'user') turn = []
    if (x.kind === 'step' && x.sources) {
      for (const s of x.sources) all.set(s.cite, s)
      turn = [...turn, ...x.sources]
    }
  }
  const ids = [...new Set([...e.text.matchAll(/\[(D\d{1,4})\]/g)].map((m) => m[1]!))]
  const cited = ids.map((id) => all.get(id)).filter((s): s is DocumentSource => !!s)
  return cited.length ? { cited: true, sources: cited } : { cited: false, sources: turn }
}

/** "runbook.md › Uplinks › LACP · lines 12–40" */
export const sourceLabel = (s: Pick<DocumentSource, 'name' | 'heading' | 'lines'>): string =>
  `${s.name}${s.heading ? ` › ${s.heading}` : ''} · lines ${s.lines[0]}–${s.lines[1]}`
