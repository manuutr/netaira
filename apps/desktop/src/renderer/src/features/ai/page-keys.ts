import type { KeyboardEvent } from 'react'

/**
 * Page Up / Page Down in a thread whose card keeps its buttons in view: a page is the room above
 * them, less a line. The browser's own page is the whole thread, so lines passed behind the buttons
 * unread. (Not scroll-padding: it makes the browser scroll the change away as the name is typed.)
 */
export function pageByRoom(e: KeyboardEvent<HTMLElement>): void {
  if ((e.key !== 'PageDown' && e.key !== 'PageUp') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented) return
  const log = e.currentTarget
  // Something inside that scrolls by itself (a diff, a check's output) keeps the key.
  for (let el = e.target as HTMLElement | null; el && el !== log; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return
  }
  const view = log.getBoundingClientRect()
  const bar = [...log.querySelectorAll('[data-testid="proposal-actions"]')].map((b) => b.getBoundingClientRect()).find((b) => b.height > 0 && b.top < view.bottom && b.bottom > view.top)
  if (!bar) return
  e.preventDefault()
  log.scrollBy({ top: Math.max(bar.top - view.top - 24, 24) * (e.key === 'PageDown' ? 1 : -1) })
}
