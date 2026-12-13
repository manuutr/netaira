import { flushSync } from 'react-dom'
import { springEasing } from './spring'
import { reducedMotion } from './theme'

/**
 * View Transitions for the big moves (docs/design/PREMIUM-POLISH.md, "Motion (1.4)").
 *
 * `kind` lands on <html data-vt> for the life of the transition; styles.css keys every
 * per-kind rule off it. The terminal area is named `hop-main`: its old image (a frozen xterm) is
 * used only under an opening panel. Both images stay unscaled so terminal text never stretches.
 *
 * The update runs synchronously, with no transition, without the API, or when called from inside
 * another transition's update (it then belongs to that transition). Under reduced motion only the
 * panels and the theme still transition, as a 120 ms cross-fade; the others are instant.
 */
export type VtKind = 'panels' | 'handoff' | 'pane' | 'theme'

let depth = 0
let seq = 0

export interface VtOptions {
  /** Runs before the old state is captured (name the elements that leave). */
  before?: () => void
  /** Runs after the update, before the new state is captured (name the elements that arrive). */
  after?: () => void
  /** The pseudo-elements exist: start custom animations. */
  ready?: (t: ViewTransition) => void
  /** Always runs at the end, skipped or not (undo inline names). */
  done?: () => void
}

export const inViewTransitionUpdate = (): boolean => depth > 0

const CROSS_FADE: VtKind[] = ['panels', 'theme']

export function canViewTransition(kind?: VtKind): boolean {
  if (typeof document === 'undefined' || typeof document.startViewTransition !== 'function' || document.visibilityState !== 'visible') return false
  // The unlock's sweep (glass-sweep.ts) owns the screen while it turns: a second transition would skip it.
  if (document.documentElement.hasAttribute('data-sweep')) return false
  return !reducedMotion() || (!!kind && CROSS_FADE.includes(kind))
}

// Updates of the transition whose old state is being captured. A request arriving in that window
// joins it instead of starting a second transition (which would skip the first and run its update
// late, after the newer change).
let pending: (() => void)[] | null = null
/** The panels (or handoff) transition still on screen, if any. */
let panelsRunning: ViewTransition | null = null

export function viewTransition(kind: VtKind, update: () => void, options: VtOptions = {}): ViewTransition | null {
  if (depth > 0 || !canViewTransition(kind)) {
    update()
    return null
  }
  if (pending) {
    pending.push(update)
    return null
  }
  // Side panels: where each one is on screen now (mid-way through the last move, if it is still
  // running), read before anything below ends that move.
  const panels = kind === 'panels' || kind === 'handoff' ? panelsNow() : null
  // Reopening a panel that is still sliding out: a new transition would first capture (and show,
  // for a few frames) the panel fully closed. End the running one and slide the live panel back
  // from where it is instead.
  if (kind === 'panels' && panels && panelsRunning && !reducedMotion() && closingPanel()) {
    panelsRunning.skipTransition()
    update()
    requestAnimationFrame(() => slideLive(panels))
    return null
  }
  const root = document.documentElement
  const id = ++seq
  // Closing a panel that is still sliding in: hold the live panel at its current reveal until the
  // old state is captured, so the frames before the new transition starts don't show it fully open.
  const held = panels ? holdPanels(panels) : new Set<string>()
  // The terminal area's box before the move: the panels push it on the same spring.
  const mainBefore = panels ? mainRect() : null
  let mainAfter: DOMRect | null = null
  // An interrupted transition's cleanup can run after the next capture starts.
  delete root.dataset.vtMain
  root.style.removeProperty('--vt-main-width')
  root.dataset.vt = kind
  root.dataset.vtPhase = 'old'
  options.before?.()
  const updates = (pending = [update])
  let shownAfter: Record<string, boolean> = {}
  const run = () => {
    if (pending === updates) pending = null
    depth++
    try {
      flushSync(() => { for (const u of updates.splice(0)) u() })
      root.dataset.vtPhase = 'new'
      releasePanels(held)
      if (panels) {
        shownAfter = shownPanels()
        mainAfter = mainRect()
      }
      options.after?.()
    } finally {
      depth--
    }
  }
  let push: Animation | undefined
  const transition = document.startViewTransition(run)
  if (panels) panelsRunning = transition
  transition.ready.then(() => {
    if (seq !== id) return
    if (panels) {
      const timing = movePanels(panels, shownAfter, held)
      if (timing && mainBefore && mainAfter) push = pushMain(mainBefore, mainAfter, timing)
    }
    options.ready?.(transition)
  }, () => {})
  void transition.finished.catch(() => {}).finally(() => {
    push?.cancel()
    releasePanels(held)
    if (panelsRunning === transition) panelsRunning = null
    options.done?.()
    if (seq !== id) return
    delete root.dataset.vt
    delete root.dataset.vtPhase
    delete root.dataset.vtMain
    root.style.removeProperty('--vt-main-width')
  })
  return transition
}

/*
 * Side panels (the assistant dock and the session sidebar) open and close as one motion: the whole
 * card slides in from the window side and pushes the terminal area aside on the same spring, edge to
 * edge, so no empty space ever opens between them (pushMain). The terminal refits once, at the end
 * of an opening (its old image rides the push) or at the start of a closing (the card slides off
 * it). Smooth spring in, snappy out. Toggling again mid-way reverses from where the panel is on
 * screen, not from the end. Reduced motion: a 120 ms cross-fade.
 */
const PANELS = [
  { name: 'hop-dock', element: '.assistant-dock', side: 'right' },
  { name: 'hop-sidebar', element: '.side-dock', side: 'left' }
] as const

/** How open each panel looks (0 closed, 1 open), and the animation drawing it while one runs. */
const live = new Map<string, { animation: Animation; from: number; to: number }>()

const shownSelector = (p: (typeof PANELS)[number]) => `${p.element}[data-shown=true]`

function shownPanels(): Record<string, boolean> {
  return Object.fromEntries(PANELS.map((p) => [p.name, !!document.querySelector(shownSelector(p))]))
}

function panelsNow(): Record<string, number> {
  const shown = shownPanels()
  const out: Record<string, number> = {}
  for (const p of PANELS) {
    const run = live.get(p.name)
    // `progress` is after the easing, so this is how far open the panel looks.
    const progress = run?.animation.playState === 'running' ? run.animation.effect?.getComputedTiming().progress : null
    out[p.name] = typeof progress === 'number' ? run!.from + (run!.to - run!.from) * progress : shown[p.name] ? 1 : 0
  }
  return out
}

/** A panel is sliding out right now. */
function closingPanel(): boolean {
  return [...live.values()].some((r) => r.to === 0 && r.animation.playState === 'running')
}

/** How far the card sits off its place toward the window side, as a share of (its width + the gap). */
export function panelFrame(side: 'left' | 'right', open: number): Keyframe {
  const off = Math.min(1, Math.max(0, 1 - open))
  const sign = side === 'right' ? 1 : -1
  return { transform: `translateX(calc(${(sign * off * 100).toFixed(3)}% + ${(sign * off * GAP).toFixed(3)}px))` }
}

/** The gap between the card and the window edge it slides past (the shell's inset). */
const GAP = 8

function mainRect(): DOMRect | null {
  return document.querySelector<HTMLElement>('[data-vt-main]')?.getBoundingClientRect() ?? null
}

/**
 * Keep the wider snapshot at its native size. Only its visible edge and position move, so the
 * browser needn't lay out the transition group and its images on every frame of the spring.
 */
function pushMain(before: DOMRect, after: DOMRect, timing: { duration: number; easing: string }): Animation | undefined {
  if (Math.abs(before.width - after.width) < 1 && Math.abs(before.left - after.left) < 1) return
  const root = document.documentElement
  const width = Math.max(before.width, after.width)
  if (before.width > after.width) root.dataset.vtMain = 'old'
  root.style.setProperty('--vt-main-width', `${width}px`)
  // An empty workspace centers its connection form. Trim both margins equally until the
  // form fills the available width. A live terminal always keeps its first column anchored.
  const launcher = document.querySelector<HTMLElement>('[data-vt-main] [data-terminal-area] > [data-launcher] > :first-child')
  const formWidth = launcher ? parseFloat(getComputedStyle(launcher).maxWidth) : width
  const margin = Number.isFinite(formWidth) ? Math.max(0, (width - formWidth) / 2) : 0
  const frame = (box: DOMRect) => {
    const trim = width - box.width
    const left = Math.min(trim / 2, margin)
    return {
      translate: `${box.left - after.left - left}px ${box.top - after.top}px`,
      clipPath: `inset(0 ${trim - left}px 0 ${left}px round var(--panel-radius))`
    }
  }
  // Leave the final clip in place until the pseudo-element disappears, including longer handoffs.
  return root.animate([frame(before), frame(after)], {
    duration: timing.duration, easing: timing.easing, fill: 'both', pseudoElement: '::view-transition-group(hop-main)'
  })
}

/** Pin each shown, part-open panel's live element at its current reveal (inline clip-path). */
function holdPanels(now: Record<string, number>): Set<string> {
  const held = new Set<string>()
  for (const p of PANELS) {
    const f = now[p.name] ?? 0
    const el = document.querySelector<HTMLElement>(shownSelector(p))
    if (!el || f <= 0 || f >= 1) continue
    for (const a of el.getAnimations()) if (a.id === 'hop-panel-live') a.cancel()
    el.style.transform = String(panelFrame(p.side, f).transform)
    held.add(p.name)
  }
  return held
}

function releasePanels(held: Set<string>): void {
  for (const p of PANELS) if (held.has(p.name)) document.querySelector<HTMLElement>(p.element)?.style.removeProperty('transform')
}

/** Slide the live panel elements that just reopened from where they were (no View Transition). */
function slideLive(before: Record<string, number>): void {
  const { easing, duration } = springEasing('smooth')
  for (const p of PANELS) {
    const el = document.querySelector<HTMLElement>(shownSelector(p))
    const from = before[p.name] ?? 0
    if (!el || from >= 1) continue
    const animation = el.animate([panelFrame(p.side, from), panelFrame(p.side, 1)], { duration, easing, id: 'hop-panel-live' })
    live.set(p.name, { animation, from, to: 1 })
    void animation.finished.then(() => { if (live.get(p.name)?.animation === animation) live.delete(p.name) }, () => {})
  }
}

/** Draws each panel's move; returns the spring used (for the push), or null when nothing slid. */
function movePanels(before: Record<string, number>, after: Record<string, boolean>, held: Set<string>): { duration: number; easing: string; opening: boolean } | null {
  const reduce = reducedMotion()
  let timing: { duration: number; easing: string; opening: boolean } | null = null
  const root = document.documentElement
  for (const p of PANELS) {
    const from = before[p.name] ?? 0
    const to = after[p.name] ? 1 : 0
    live.delete(p.name)
    if (from === to) continue
    // Opening draws the new image; closing draws the old one (the panel is already gone).
    const pseudoElement = `::view-transition-${to ? 'new' : 'old'}(${p.name})`
    let animation: Animation
    if (reduce) {
      animation = root.animate({ opacity: [to ? 0 : 1, to] }, { duration: 120, easing: 'linear', fill: 'both', pseudoElement })
    } else {
      // Closing leaves faster than it came (exits are short): the snappy spring. A held panel was
      // captured as it looked (clipped, unshifted, opaque), so it starts from exactly that.
      const { easing, duration } = springEasing(to ? 'smooth' : 'snappy')
      // A held panel was captured where it was on screen, so its image starts in place.
      const start = held.has(p.name) ? panelFrame(p.side, 1) : panelFrame(p.side, from)
      animation = root.animate([start, panelFrame(p.side, to)], { duration, easing, fill: 'both', pseudoElement })
      if (!timing || to) timing = { duration, easing, opening: !!to }
    }
    live.set(p.name, { animation, from, to })
    void animation.finished.then(() => { if (live.get(p.name)?.animation === animation) live.delete(p.name) }, () => {})
  }
  return timing
}

/** Read a duration token in milliseconds (minifiers may write 200ms as .2s). */
export function durationToken(name: string): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return parseFloat(value) * (value.endsWith('ms') ? 1 : 1000) || 0
}
