/**
 * What a terminal never takes the keyboard back from when its frame comes late (a busy machine): a pane
 * divider, an open dialog, the find field. The next key was meant for them, not for the device.
 */
export function keepsFocus(el: Element | null): boolean {
  return (
    !!el &&
    (el.getAttribute('role') === 'separator' ||
      el.matches('[data-find-field]') ||
      !!el.closest('[role=dialog]:not([data-state=closed]):not([data-ending-style]), [role=alertdialog]:not([data-state=closed])'))
  )
}
