import { Fragment } from 'react'
import type { Session } from '@shared/types'
import { cn } from '../../design'
import { tellingParts } from '../../lib/similar-names'
import { baseTitle } from '../../lib/tab-title'
import { useUi } from '../../store'
import { highlight, type Segment } from './tree'

let last: { sessions: readonly Session[]; parts: ReturnType<typeof tellingParts> } | undefined
/** Worked out once per session list, whatever the number of rows. */
const partsOf = (sessions: readonly Session[]) => {
  if (last?.sessions !== sessions) last = { sessions, parts: tellingParts(sessions.map((s) => s.name)) }
  return last.parts
}

/** Text with its search matches marked. */
export function Marked({ parts, className }: { parts: Segment[]; className?: string }): React.JSX.Element {
  return (
    <span className={className}>
      {parts.map((p, i) =>
        p.hit ? (
          <mark key={i} className="rounded-sm bg-accent-soft text-fg [box-decoration-break:clone]">
            {p.text}
          </mark>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        )
      )}
    </span>
  )
}

/**
 * A device's name on one line. Cut at the end when it doesn't fit; when another session's name
 * starts the same, what tells them apart stays: the end gives way first, then the text between.
 */
export function DeviceName({ name, words = [], className, title }: { name: string; words?: string[]; className?: string; title?: string }): React.JSX.Element {
  // A second tab to a device is "name · 2" (lib/tab-title): its number stays too.
  const base = baseTitle(name)
  const kept = useUi((s) => partsOf(s.sessions).get(name) ?? partsOf(s.sessions).get(base))
  if (!kept) return <span className={cn('truncate', className)} title={title}>{words.length ? <Marked parts={highlight(name, words)} /> : name}</span>
  const own = kept === partsOf(useUi.getState().sessions).get(name) ? name.length : base.length
  const marks = highlight(name, words)
  const cut = (a: number, b: number, cls: string, gap = false) => {
    if (a >= b) return null
    let at = 0
    const parts = marks.flatMap((p) => {
      const start = at
      at += p.text.length
      const text = p.text.slice(Math.max(0, a - start), Math.max(0, b - start))
      return text ? [{ ...p, text }] : []
    })
    // A cut text always keeps its first character: in a gap an invisible one, so no stray letter shows.
    if (gap) parts.unshift({ text: '\u200b', hit: false })
    return <Marked key={a} className={cn('overflow-hidden text-ellipsis whitespace-pre', cls)} parts={parts} />
  }
  const last = kept.length - 1
  return (
    <span data-telling className={cn('relative flex min-w-0 overflow-hidden', className)} title={title}>
      <span aria-hidden className="flex min-w-0 overflow-hidden">
        {kept.map(([from, to], i) => (
          <Fragment key={from}>
            {/* Between two kept parts at least the ellipsis shows. */}
            {i > 0 && cut(kept[i - 1]![1], from, 'min-w-[1em] shrink-[9999]', true)}
            {cut(from, to, i === last ? 'max-w-full shrink-0' : 'min-w-0 shrink')}
          </Fragment>
        ))}
        {cut(kept[last]![1], own, 'min-w-0 shrink-[99999999]')}
        {cut(own, name.length, 'shrink-0')}
      </span>
      <span className="sr-only">{name}</span>
    </span>
  )
}
