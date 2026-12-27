/** The exit fade of a list, and a double press a little slower than it. */
const QUIET = 250

let stop: (() => void) | null = null

/**
 * After a list closes, a second Esc or Enter, and the repeats of one held down, were meant for the
 * list: they must not reach the device (an Esc is a prefix there, an Enter runs the line) or a button
 * behind it. Letters pass, and end it. In an open dialog every key works at once.
 */
export function quietClosingKeys(backIn: Element | null = null): void {
  stop?.()
  const until = performance.now() + QUIET
  const onKey = (e: KeyboardEvent) => {
    // Anything else typed or clicked: from there on, an Enter is meant for where you are.
    if (e.key !== 'Escape' && e.key !== 'Enter') return end()
    if (!e.repeat && performance.now() >= until) return end()
    if (e.target instanceof Element && e.target.closest('[role=dialog]:not([data-state=closed]), [role=alertdialog]:not([data-state=closed])')) return
    // One press in a field is for that field; but a second Esc would leave the one the keyboard went back to, or empty it.
    if (!e.repeat && e.target instanceof Element && e.target.matches('input, textarea:not(.xterm-helper-textarea)') && !(e.key === 'Escape' && e.target === backIn)) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const end = () => {
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('pointerdown', end, true)
    if (stop === end) stop = null
  }
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('pointerdown', end, true)
  stop = end
}
