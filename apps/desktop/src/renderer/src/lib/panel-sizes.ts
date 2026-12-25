/**
 * Remembered sizes of the app's side panels (session sidebar, assistant, files, the fleet answer
 * column), per machine. A view preference like the theme, so it lives in localStorage; a missing
 * or unreadable value falls back to the default.
 */
const KEY = 'hopline.panelSizes'

type Sizes = Record<string, number>

function read(): Sizes {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Sizes) : {}
  } catch {
    return {}
  }
}

/** The saved pixel size of a panel, clamped to its limits; `fallback` when none was saved. */
export function panelSize(id: string, fallback: number, min: number, max: number): number {
  const v = read()[id]
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback
}

/** The width the terminals keep before a side panel gives way (as make-room.ts). */
const TERMINALS = 520

/** Widths for the open side panels: as chosen, or squeezed evenly towards their minimum so the terminals keep `floor`. */
export function fitWidths(total: number, panels: readonly { want: number; min: number }[], floor = TERMINALS): number[] {
  const over = panels.reduce((n, p) => n + p.want, floor - total)
  const slack = panels.reduce((n, p) => n + Math.max(0, p.want - p.min), 0)
  const share = over > 0 && slack > 0 ? Math.min(1, over / slack) : 0
  return panels.map((p) => Math.round(p.want - share * Math.max(0, p.want - p.min)))
}

interface SidePanel { current: { isCollapsed(): boolean; getSize(): { inPixels: number }; resize(px: number): void } | null }
const sides = new Map<string, { ref: SidePanel; fallback: number; min: number; max: number; px: number }>()
let box: HTMLElement | null = null

/** A panel beside the terminals, for `fitSidePanels` and `sidePanelsMoved`. */
export function sidePanel(id: string, ref: SidePanel, fallback: number, min: number, max: number): () => void {
  sides.set(id, { ref, fallback, min, max, px: 0 })
  return () => void sides.delete(id)
}

const isOpen = (id: string): boolean => {
  const p = sides.get(id)?.ref.current
  return !!p && !p.isCollapsed()
}

/**
 * Every open side panel at its chosen width, or what fits: when the window changes and when one
 * opens or closes. With both right panels just opened, make-room.ts decides first which one stays.
 */
export function fitSidePanels(opened = false): void {
  if (!box?.clientWidth || (opened && isOpen('ai') && isOpen('device'))) return
  const open = [...sides].filter(([id]) => isOpen(id))
  const widths = fitWidths(box.clientWidth, open.map(([id, s]) => ({ want: panelSize(id, s.fallback, s.min, s.max), min: s.min })))
  open.forEach(([, s], i) => {
    if (Math.abs(s.ref.current!.getSize().inPixels - widths[i]!) > 1) s.ref.current!.resize(widths[i]!)
    s.px = widths[i]!
  })
}

/** Fits the side panels in `el` now and whenever its width changes. */
export function watchSidePanels(el: HTMLElement): () => void {
  box = el
  let width = 0
  let frame = 0
  const watch = new ResizeObserver(() => {
    if (el.clientWidth === width) return
    width = el.clientWidth
    cancelAnimationFrame(frame)
    // A frame later: the panels take the new window size first, and report their old share until then.
    frame = requestAnimationFrame(() => fitSidePanels())
  })
  watch.observe(el)
  return () => { box = null; watch.disconnect(); cancelAnimationFrame(frame) }
}

/**
 * A layout settled. Only a divider someone moved is a chosen width: what the app squeezed or
 * restored is not saved, nor is the other panel beside a moved divider.
 */
export function sidePanelsMoved(byHand: boolean): void {
  // A size set from code reads as the old one until the next frame.
  if (!byHand) return void requestAnimationFrame(() => note(() => false))
  note((id, px) => Math.abs(px - sides.get(id)!.px) > 1)
}

/** A key moved this panel's divider (the library reports it as not user-made). */
export function sidePanelKeyMoved(moved: string): void {
  requestAnimationFrame(() => note((id) => id === moved))
}

function note(chosen: (id: string, px: number) => boolean): void {
  for (const [id, s] of sides) {
    if (!isOpen(id)) continue
    const px = s.ref.current!.getSize().inPixels
    if (chosen(id, px)) savePanelSize(id, px, s.min)
    s.px = px
  }
}

/** Remember an open panel's size (a collapsed panel keeps the size it had). */
export function savePanelSize(id: string, px: number, min: number): void {
  if (!(px >= min)) return
  try {
    const all = read()
    if (all[id] === Math.round(px)) return
    all[id] = Math.round(px)
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    // Storage full or blocked: sizes are a convenience.
  }
}

const RESET_EVENT = 'netaira:panel-sizes-reset'

/** Forget every remembered size; open panels go back to their default size at once, closed ones when they open. */
export function resetPanelSizes(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // Blocked storage: nothing was saved either.
  }
  window.dispatchEvent(new Event(RESET_EVENT))
}

/** Run `fn` when the sizes are reset; returns the unsubscribe. */
export function onPanelSizesReset(fn: () => void): () => void {
  window.addEventListener(RESET_EVENT, fn)
  return () => window.removeEventListener(RESET_EVENT, fn)
}
