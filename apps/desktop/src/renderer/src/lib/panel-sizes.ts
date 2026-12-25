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

/** The width the terminals keep before a side panel gives way (as make-room.ts), and per pane beside another. */
const TERMINALS = 520
const PANE = 304
/** Dividers and card edges between the panels. */
const EDGES = 8

/** Widths for the open side panels: as chosen, or squeezed evenly towards their minimum so the terminals keep `floor`. */
export function fitWidths(total: number, panels: readonly { want: number; min: number }[], floor = TERMINALS): number[] {
  const over = panels.reduce((n, p) => n + p.want, floor - total)
  const slack = panels.reduce((n, p) => n + Math.max(0, p.want - p.min), 0)
  const share = over > 0 && slack > 0 ? Math.min(1, over / slack) : 0
  return panels.map((p) => Math.round(p.want - share * Math.max(0, p.want - p.min)))
}

type Side = 'sidebar' | 'ai' | 'device'
interface SidePanel { current: { isCollapsed(): boolean; getSize(): { inPixels: number }; resize(px: number): void } | null }
const sides = new Map<Side, { ref: SidePanel; fallback: number; min: number; max: number }>()
let box: HTMLElement | null = null
/** The divider held now, with its panel's width when it was taken. */
let held: { id: Side; px: number } | null = null

/** A panel beside the terminals. Its `Divider` carries the same `side`. */
export function sidePanel(id: Side, ref: SidePanel, fallback: number, min: number, max: number): () => void {
  sides.set(id, { ref, fallback, min, max })
  return () => void sides.delete(id)
}

/** Not by its width: a panel just opened still reads as 0 wide. */
const isOpen = (id: Side): boolean => sides.get(id)?.ref.current?.isCollapsed() === false
const width = (id: Side): number => (isOpen(id) ? sides.get(id)!.ref.current!.getSize().inPixels : 0)

/** What the terminals need: readable output in one pane, or each of the panes side by side. */
function floor(): number {
  const lefts = [...document.querySelectorAll('[data-terminal-column] .xterm')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => Math.round(r.left))
  return Math.max(TERMINALS, new Set(lefts).size * PANE)
}

/**
 * Every open side panel at its chosen width, or what fits: when the window changes, when one opens
 * or closes, after a reset. Not while a divider is held. `opened`: with both right panels open,
 * make-room.ts decides first which one stays, by the room the widths you chose would leave.
 */
export function fitSidePanels(opened?: Side): void {
  if (!box?.clientWidth || held) return
  const right = opened === 'ai' || opened === 'device'
  if (right && isOpen('ai') && isOpen('device')) return
  const open = [...sides].filter(([id]) => isOpen(id))
  const widths = fitWidths(box.clientWidth - EDGES, open.map(([id, s]) => ({ want: panelSize(id, s.fallback, s.min, s.max), min: s.min })), right ? TERMINALS : floor())
  open.forEach(([id, s], i) => {
    if (Math.abs(width(id) - widths[i]!) > 1) s.ref.current!.resize(widths[i]!)
  })
}

/** A size set from code reads as the old one until the next frame. */
const settled = (f: () => void) => requestAnimationFrame(f)

/** A key moved this panel's divider, or closed or opened it: its new width is yours. */
export function sidePanelKeyed(id: Side, toggled: boolean): void {
  settled(() => {
    if (toggled) fitSidePanels(id)
    else save(id)
  })
}

const save = (id: Side): void => savePanelSize(id, width(id), sides.get(id)?.min ?? 0)

/** A double click on its divider: back to the default width. */
export function resetSidePanel(id: Side): void {
  forget(id)
  held = null
  fitSidePanels()
}

/**
 * Looks after the side panels in `el`: fits them now and whenever its width changes, and saves a
 * width when someone lets go of a divider they moved. Only that panel's: one it pushed aside keeps
 * the width chosen for it.
 */
export function watchSidePanels(el: HTMLElement): () => void {
  box = el
  let last = 0
  let frame = 0
  const watch = new ResizeObserver(() => {
    if (el.clientWidth === last) return
    last = el.clientWidth
    cancelAnimationFrame(frame)
    // A frame later: the panels take the new window size first, and report their old share until then.
    frame = requestAnimationFrame(() => fitSidePanels())
  })
  watch.observe(el)
  // The library marks the divider held, also when it was taken a few pixels beside its line.
  const hold = new MutationObserver(() => {
    const id = el.querySelector<HTMLElement>('[data-side][data-separator="active"]')?.dataset['side'] as Side | undefined
    if (id && !held) held = { id, px: width(id) }
    if (id || !held) return
    const was = held
    settled(() => {
      if (held !== was) return
      held = null
      const px = width(was.id)
      if (Math.abs(px - was.px) <= 1) return
      if (px) save(was.id)
      else fitSidePanels()
    })
  })
  hold.observe(el, { subtree: true, attributes: true, attributeFilter: ['data-separator'] })
  const off = onPanelSizesReset(() => fitSidePanels())
  return () => { box = held = null; watch.disconnect(); hold.disconnect(); cancelAnimationFrame(frame); off() }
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

function forget(id: string): void {
  try {
    const { [id]: _gone, ...rest } = read()
    localStorage.setItem(KEY, JSON.stringify(rest))
  } catch {
    // Storage blocked: nothing was saved either.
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
