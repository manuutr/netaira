/**
 * Overlays leave and come back from where they are (VISUAL-DIRECTION.md, Motion "Rules": interruptible).
 *
 * Exits: a popover, menu, tooltip, dialog, palette or scrim closed while it is still arriving (a
 * tooltip swept past, Escape right after Mod+K) used to jump to full opacity and then fade: the exit
 * keyframes started at rest. While an entrance runs, this copies the surface's drawn opacity and
 * transform into `--exit-o` and `--exit-t` once a frame; the exit keyframes start from them
 * (styles.css `popover-out`, `dialog-out`; tokens.css `fade-out`, `rm-fade-out`). When the entrance
 * ends they are removed, so an exit from rest starts at rest.
 *
 * Entrances: reopened while it is still leaving (Mod+K again 40 ms after Escape), Radix keeps the same
 * element and restarts its entrance, which dipped from where it was drawn to nothing and faded in
 * again. While an exit runs, the drawn opacity, transform and filter go into `--enter-o`, `--enter-t`
 * and `--enter-f`; the entrance keyframes start from them (`popover-in`, `surface-in`, `dialog-in`,
 * `palette-in`, `fade-in`, `rm-fade-in`). Copying stops the moment the surface opens again (keyframes
 * re-read the variables, so they must hold still) and they are removed once it has arrived, or once
 * an exit has finished on an element that stays mounted.
 */
const SURFACE = '.hop-pop, .hop-fade'
const ENTRANCES = new Set(['popover-in', 'dialog-in', 'palette-in', 'surface-in', 'fade-in', 'rm-fade-in'])
const EXITS = new Set(['popover-out', 'dialog-out', 'fade-out', 'rm-fade-out'])

const arriving = new Set<HTMLElement>()
const leaving = new Set<HTMLElement>()
let frame = 0

const closed = (el: HTMLElement): boolean => el.dataset['state'] === 'closed'

const running = (el: HTMLElement, names: Set<string>): boolean =>
  el.getAnimations().some((a) => a.playState === 'running' && names.has((a as CSSAnimation).animationName))

function clearExit(el: HTMLElement): void {
  el.style.removeProperty('--exit-o')
  el.style.removeProperty('--exit-t')
}

function clearEnter(el: HTMLElement): void {
  el.style.removeProperty('--enter-o')
  el.style.removeProperty('--enter-t')
  el.style.removeProperty('--enter-f')
}

function follow(): void {
  frame = 0
  for (const el of arriving) {
    // Closed: its exit has started from the last values; leave them for it.
    if (!el.isConnected || closed(el)) { arriving.delete(el); continue }
    const cs = getComputedStyle(el)
    el.style.setProperty('--exit-o', cs.opacity)
    el.style.setProperty('--exit-t', cs.transform)
  }
  for (const el of leaving) {
    // Open again: its entrance has started from the last values; leave them for it.
    if (!el.isConnected || !closed(el)) { leaving.delete(el); continue }
    const cs = getComputedStyle(el)
    el.style.setProperty('--enter-o', cs.opacity)
    el.style.setProperty('--enter-t', cs.transform)
    el.style.setProperty('--enter-f', cs.filter)
  }
  if (arriving.size || leaving.size) frame = requestAnimationFrame(follow)
}

function track(set: Set<HTMLElement>, el: HTMLElement): void {
  set.add(el)
  if (!frame) frame = requestAnimationFrame(follow)
}

function onStart(e: AnimationEvent): void {
  const el = e.target
  if (!(el instanceof HTMLElement) || !el.matches(SURFACE)) return
  if (ENTRANCES.has(e.animationName) && !closed(el)) track(arriving, el)
  else if (EXITS.has(e.animationName) && closed(el)) track(leaving, el)
}

function onEnd(e: AnimationEvent): void {
  const el = e.target
  if (!(el instanceof HTMLElement) || !el.matches(SURFACE)) return
  if (ENTRANCES.has(e.animationName) && !closed(el) && !running(el, ENTRANCES)) {
    // Arrived: the next exit or entrance starts from rest.
    if (arriving.delete(el)) clearExit(el)
    clearEnter(el)
  } else if (EXITS.has(e.animationName) && leaving.has(el) && closed(el) && !running(el, EXITS)) {
    // Gone but still mounted: the next entrance starts from nothing, as usual.
    leaving.delete(el)
    clearEnter(el)
  }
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
