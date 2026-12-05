import type { Entry } from './store'
import { fmtElapsed } from './status'

/** Pure helpers for the live step timeline (StepTimeline.tsx); unit-tested directly. */

export type Step = Extract<Entry, { kind: 'step' }>

/** A step that must stay in view: blocked, refused or failed never fold into the summary. */
export const keepsOpen = (s: Pick<Step, 'status'>): boolean => s.status !== 'ok' && s.status !== 'running'

/**
 * The one-line summary of a finished group: "Read show ip bgp summary on core-sw1 · 0.4s",
 * "Read 3 commands on core-sw1 · 2.4s". Only the steps that ran fine are counted.
 */
export function timelineSummary(steps: readonly (Pick<Step, 'command' | 'status' | 'cmdKind' | 'durationMs'> & { target?: string })[], device?: string): string {
  const done = steps.filter((s) => s.status === 'ok')
  if (!done.length) return ''
  const reads = done.every((s) => !s.cmdKind || s.cmdKind === 'read')
  const what = done.length === 1 ? done[0]!.command : `${done.length} commands`
  const ms = done.reduce((t, s) => t + (s.durationMs ?? 0), 0)
  // A controller step names the controller; a group mixing targets names none.
  const targets = new Set(done.map((s) => s.target ?? device))
  const where = targets.size === 1 ? [...targets][0] : undefined
  return `${reads ? 'Read' : 'Ran'} ${what}${where ? ` on ${where}` : ''}${ms ? ` · ${fmtElapsed(ms)}` : ''}`
}

/** The thread as it renders: consecutive step entries become one group; hidden steps (folded into a card) drop out. */
export type ThreadItem = { kind: 'entry'; entry: Entry; index: number } | { kind: 'steps'; steps: Step[]; index: number }

export function groupSteps(entries: readonly Entry[], hidden: ReadonlySet<string>): ThreadItem[] {
  const out: ThreadItem[] = []
  entries.forEach((entry, index) => {
    if (entry.kind !== 'step') return void out.push({ kind: 'entry', entry, index })
    if (hidden.has(entry.id)) return
    const last = out.at(-1)
    if (last?.kind === 'steps') last.steps.push(entry)
    else out.push({ kind: 'steps', steps: [entry], index })
  })
  return out
}
