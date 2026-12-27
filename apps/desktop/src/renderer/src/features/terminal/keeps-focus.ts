/**
 * What a terminal never takes the keyboard back from when its frame comes late (a busy machine): a pane
 * divider, an open dialog, the find field. The next key was meant for them, not for the device.
 */
export function keepsFocus(el: Element | null): boolean {
  return (
    !!el &&
    (el.getAttribute('role') === 'separator' ||
      el.matches('[data-find-field]') ||
      !!el.closest('[role=dialog]:not([data-state=closed]):not([data-ending-style]), [role=alertdialog]:not([data-state=closed]):not([data-ending-style])'))
  )
}

/** A text field outside the terminals (the sidebar search, a name being edited, Aira's box). One in a closing dialog does not count. */
export const isTypingElsewhere = (el: Element | null): boolean =>
  !!el?.matches('input, textarea, [contenteditable=true]') && !el.closest('[data-terminal-area], [role=dialog], [role=alertdialog]')
