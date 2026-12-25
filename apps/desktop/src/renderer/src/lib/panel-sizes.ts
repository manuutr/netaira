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

/**
 * The window changed: what the panels report until it settles is what fits, not what was chosen,
 * so none of it is saved.
 */
let fittingUntil = 0
let fitting = 0
const HOLD = 250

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
const sides = new Map<string, { ref: SidePanel; fallback: number; min: number; max: number }>()

/** A panel beside the terminals, for `fitSidePanels`. */
export function sidePanel(id: string, ref: SidePanel, fallback: number, min: number, max: number): () => void {
  sides.set(id, { ref, fallback, min, max })
  return () => void sides.delete(id)
}

/** After the window changed to `total` wide: every open side panel at its chosen width, or what fits. */
export function fitSidePanels(total: number): void {
  fittingUntil = performance.now() + HOLD
  cancelAnimationFrame(fitting)
  // A frame later: the panels take the new window size first, and report their old share until then.
  fitting = requestAnimationFrame(() => fit(total))
}

function fit(total: number): void {
  const open = [...sides].filter(([, s]) => s.ref.current && !s.ref.current.isCollapsed())
  const widths = fitWidths(total, open.map(([id, s]) => ({ want: panelSize(id, s.fallback, s.min, s.max), min: s.min })))
  open.forEach(([, s], i) => {
    if (Math.abs(s.ref.current!.getSize().inPixels - widths[i]!) > 1) s.ref.current!.resize(widths[i]!)
  })
}

/** Remember an open panel's size (a collapsed panel keeps the size it had). */
export function savePanelSize(id: string, px: number, min: number): void {
  if (!(px >= min) || performance.now() < fittingUntil) return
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
