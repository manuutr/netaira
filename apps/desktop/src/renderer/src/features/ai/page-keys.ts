import type { KeyboardEvent } from 'react'

/**
 * Page Up / Page Down (and Space) in a thread whose card keeps its buttons in view: a page is the room above
 * them, less a line. The browser's own page is the whole thread, so lines passed behind the buttons
 * unread. (Not scroll-padding: it makes the browser scroll the change away as the name is typed.)
 */
export function pageByRoom(e: KeyboardEvent<HTMLElement>): void {
  const space = e.key === ' '
  if ((!space && e.key !== 'PageDown' && e.key !== 'PageUp') || e.ctrlKey || e.metaKey || e.altKey || (e.shiftKey && !space) || e.defaultPrevented) return
  const log = e.currentTarget
  // A popover opened from a card is elsewhere in the page, though React passes its keys here.
  if (!log.contains(e.target as Node)) return
  // Space on a control presses it or types.
  if (space && (e.target as HTMLElement).closest('button, a, input, textarea, select, summary, [contenteditable="true"], [role="textbox"], [role="button"], [role="checkbox"]')) return
  // Something inside that scrolls by itself (a diff, a check's output) keeps the key.
  for (let el = e.target as HTMLElement | null; el && el !== log; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return
  }
  const view = log.getBoundingClientRect()
  // Only while the bar rests at the bottom of the view, over the lines; above that nothing is behind it.
  const bar = [...log.querySelectorAll('[data-testid="proposal-actions"]')].map((b) => b.getBoundingClientRect()).find((b) => b.height > 0 && b.top < view.bottom && b.bottom > view.bottom - 16)
  if (!bar) return
  e.preventDefault()
  log.scrollBy({ top: Math.max(bar.top - view.top - 24, 24) * (e.key === 'PageUp' || (space && e.shiftKey) ? -1 : 1) })
}
