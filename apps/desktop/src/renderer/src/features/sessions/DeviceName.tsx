import { Fragment } from 'react'
import type { Session } from '@shared/types'
import { cn } from '../../design'
import { tellingParts } from '../../lib/similar-names'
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
 * starts the same, the part that tells them apart stays: the end gives way first, then the start.
 */
export function DeviceName({ name, words = [], className, title }: { name: string; words?: string[]; className?: string; title?: string }): React.JSX.Element {
  // A second tab to a device is "name (2)": its number stays too.
  const copy = / \(\d+\)$/.exec(name)?.[0] ?? ''
  const range = useUi((s) => partsOf(s.sessions).get(name) ?? (copy ? partsOf(s.sessions).get(name.slice(0, -copy.length)) : undefined))
  if (!range) return <span className={cn('truncate', className)} title={title}>{words.length ? <Marked parts={highlight(name, words)} /> : name}</span>
  const [from, to] = range
  const own = name.length - (partsOf(useUi.getState().sessions).has(name) ? 0 : copy.length)
  const cut = (a: number, b: number, cls: string) => {
    if (a >= b) return null
    let at = 0
    const parts = highlight(name, words).flatMap((p) => {
      const start = at
      at += p.text.length
      const text = p.text.slice(Math.max(0, a - start), Math.max(0, b - start))
      return text ? [{ ...p, text }] : []
    })
    return <Marked className={cn('whitespace-pre', cls)} parts={parts} />
  }
  return (
    <span data-telling className={cn('flex min-w-0 overflow-hidden', className)} title={title}>
      {cut(0, from, 'min-w-0 overflow-hidden text-ellipsis')}
      {cut(from, to, 'shrink-0')}
      {cut(to, own, 'min-w-0 shrink-[9999] overflow-hidden text-ellipsis')}
      {cut(own, name.length, 'shrink-0')}
    </span>
  )
}
