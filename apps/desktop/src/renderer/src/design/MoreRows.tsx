import { useEffect, useRef, useState } from 'react'
import { MAX_ROWS } from '../lib/session-rank'

/** Under a group that found more than it draws. */
export function MoreRows({ found }: { found: number }): React.JSX.Element | null {
  if (found <= MAX_ROWS) return null
  return <p data-more-rows="" className="px-2 py-1.5 text-xs text-fg-subtle">First {MAX_ROWS} of {found.toLocaleString('en-US')}. Type more to narrow the list.</p>
}

/** A pause in typing before the count is read out, so it doesn't talk over the keys. */
const PAUSE_MS = 600

/**
 * Says how much a search found to screen readers, which hear only the selected row: "3 results",
 * "No results", or the MoreRows line. Rows in a group with `data-offer` (Ask Aira, Add host) are not
 * something found. It goes inside the cmdk root, outside its list, and is always in the page: a live
 * region added together with its text is often not read.
 */
export function FoundStatus({ typed }: { typed: string }): React.JSX.Element {
  const el = useRef<HTMLParagraphElement>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    if (!typed.trim()) return setText('')
    const t = setTimeout(() => {
      const root = el.current?.closest('[cmdk-root]')
      const n = [...(root?.querySelectorAll('[cmdk-item]') ?? [])].filter((row) => !row.closest('[data-offer]')).length
      setText(root?.querySelector('[data-more-rows]')?.textContent ?? (n ? `${n} ${n === 1 ? 'result' : 'results'}` : 'No results'))
    }, PAUSE_MS)
    return () => clearTimeout(t)
  }, [typed])
  return <p ref={el} role="status" data-testid="found-status" className="sr-only">{text}</p>
}
