import { useEffect, useRef, useState } from 'react'
import { MAX_ROWS } from '../lib/session-rank'

/** Under a group that found more than it draws. */
export function MoreRows({ found }: { found: number }): React.JSX.Element | null {
  if (found <= MAX_ROWS) return null
  return <p data-more-rows={found - MAX_ROWS} className="px-2 py-1.5 text-xs text-fg-subtle">First {MAX_ROWS} of {found.toLocaleString('en-US')}. Type more to narrow the list.</p>
}

/** A pause in typing (or in the list filling) before the count is read out, so it doesn't talk over the keys. */
const PAUSE_MS = 600

/** What the list holds, in words. Rows with `data-offer` on them or their group (Ask Aira, Add host) are not something found. */
function counted(root: Element): string {
  const shown = [...root.querySelectorAll('[cmdk-item]')].filter((row) => !row.closest('[data-offer]')).length
  const more = [...root.querySelectorAll<HTMLElement>('[data-more-rows]')].reduce((sum, el) => sum + Number(el.dataset['moreRows']), 0)
  if (more) return `First ${shown} of ${(shown + more).toLocaleString('en-US')}. Type more to narrow the list.`
  return shown ? `${shown} ${shown === 1 ? 'result' : 'results'}` : 'No results'
}

/**
 * Says how much a search found to screen readers, which hear only the selected row. It goes inside
 * the cmdk root, outside its list, and is always in the page: a live region added together with its
 * text is often not read. It counts again when the list changes later (sessions still loading).
 */
export function FoundStatus({ typed }: { typed: string }): React.JSX.Element {
  const el = useRef<HTMLParagraphElement>(null)
  const [text, setText] = useState('')
  const searching = !!typed.trim()
  useEffect(() => {
    const root = el.current?.closest('[cmdk-root]')
    if (!searching || !root) return setText('')
    let t: ReturnType<typeof setTimeout>
    const later = () => {
      clearTimeout(t)
      t = setTimeout(() => setText(counted(root)), PAUSE_MS)
    }
    later()
    const list = root.querySelector('[cmdk-list]')
    const o = new MutationObserver(later)
    if (list) o.observe(list, { childList: true, subtree: true })
    return () => {
      clearTimeout(t)
      o.disconnect()
    }
  }, [typed, searching])
  return <p ref={el} role="status" data-testid="found-status" className="sr-only">{text}</p>
}
