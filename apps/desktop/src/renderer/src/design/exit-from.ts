/**
 * Overlays leave from where they are (VISUAL-DIRECTION.md, Motion "Rules": interruptible).
 *
 * A popover, menu, tooltip, dialog, palette or scrim closed while it is still arriving (a tooltip
 * swept past, Escape right after Mod+K) used to jump to full opacity and then fade: the exit
 * keyframes started at rest. While an entrance runs, this copies the surface's drawn opacity and
 * transform into `--exit-o` and `--exit-t` once a frame; the exit keyframes start from them
 * (styles.css `popover-out`, `dialog-out`; tokens.css `fade-out`, `rm-fade-out`). When the entrance
 * ends they are removed, so an exit from rest starts at rest.
 */
const SURFACE = '.hop-pop, .hop-fade'
const ENTRANCES = new Set(['popover-in', 'dialog-in', 'palette-in', 'materialize', 'fade-in', 'rm-fade-in'])

const arriving = new Set<HTMLElement>()
let frame = 0

const entering = (el: HTMLElement): boolean =>
  el.getAnimations().some((a) => a.playState === 'running' && ENTRANCES.has((a as CSSAnimation).animationName))

function clear(el: HTMLElement): void {
  el.style.removeProperty('--exit-o')
  el.style.removeProperty('--exit-t')
}

function follow(): void {
  frame = 0
  for (const el of arriving) {
    // Closed: its exit has started from the last values; leave them for it.
    if (!el.isConnected || el.dataset['state'] === 'closed') { arriving.delete(el); continue }
    const cs = getComputedStyle(el)
    el.style.setProperty('--exit-o', cs.opacity)
    el.style.setProperty('--exit-t', cs.transform)
  }
  if (arriving.size) frame = requestAnimationFrame(follow)
}

function onStart(e: AnimationEvent): void {
  const el = e.target
  if (!(el instanceof HTMLElement) || !ENTRANCES.has(e.animationName) || !el.matches(SURFACE)) return
  if (el.dataset['state'] === 'closed') return
  arriving.add(el)
  if (!frame) frame = requestAnimationFrame(follow)
}

function onEnd(e: AnimationEvent): void {
  const el = e.target
  if (!(el instanceof HTMLElement) || !arriving.has(el) || !ENTRANCES.has(e.animationName)) return
  if (el.dataset['state'] === 'closed' || entering(el)) return
  arriving.delete(el)
  clear(el)
}

let installed = false

/** Once, at startup (main.tsx). */
export function installExitFrom(): void {
  if (installed) return
  installed = true
  document.addEventListener('animationstart', onStart, true)
  document.addEventListener('animationend', onEnd, true)
  document.addEventListener('animationcancel', onEnd, true)
}
