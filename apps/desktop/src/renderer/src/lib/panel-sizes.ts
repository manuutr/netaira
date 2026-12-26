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
/** Dividers and card edges between the panels. */
const EDGES = 8
/** The least the library leaves the middle (AppShell's main panel). */
export const MAIN_MIN = 360

/** Widths for the open side panels: as chosen, or squeezed evenly towards their minimum so the terminals keep `floor`. */
export function fitWidths(total: number, panels: readonly { want: number; min: number }[], floor = TERMINALS): number[] {
  const over = panels.reduce((n, p) => n + p.want, floor - total)
  const slack = panels.reduce((n, p) => n + Math.max(0, p.want - p.min), 0)
  const share = over > 0 && slack > 0 ? Math.min(1, over / slack) : 0
  return panels.map((p) => Math.round(p.want - share * Math.max(0, p.want - p.min)))
}

type Side = 'sidebar' | 'ai' | 'device'
interface SidePanel { current: { collapse(): void; isCollapsed(): boolean; getSize(): { inPixels: number }; resize(px: number): void } | null }
interface Entry { ref: SidePanel; fallback: number; min: number; max: number; squeezedAt?: number | undefined }
const sides = new Map<Side, Entry>()
let box: HTMLElement | null = null
/** The divider held now, with its panel's width and the window's when it was taken. */
let held: { id: Side; px: number; box: number } | null = null
/** Dragged closed in the drag still going on: open again, it is moved wherever it is let go. */
let draggedShut: Side | null = null
let pressing = false
/** Asked to open while a divider was held: opened when it is let go. */
const waiting = new Set<Side>()
/** The window's width as last seen, and the fit due for it. */
let seen = 0
let fitDue = 0
/** Closed by the library when the window narrowed at once (a snap): opened again by that fit, or else reported closed. */
const shutByWindow = new Map<Side, () => void>()
/** Closed by key while a fit is due: that one is a wish. */
const shutByKey = new Set<Side>()
/** Sizes set by key and not saved yet: a fit in between would put the old width back. */
let keyed = 0
let fitAfterKey = false
/** The width each of those panels had before. */
const moving = new Map<Side, number>()

/** A panel beside the terminals. Its `Divider` carries the same `side`. */
export function sidePanel(id: Side, ref: SidePanel, fallback: number, min: number, max: number): () => void {
  sides.set(id, { ref, fallback, min, max })
  return () => void sides.delete(id)
}

/** Not by its width: a panel just opened still reads as 0 wide. */
const isOpen = (id: Side): boolean => sides.get(id)?.ref.current?.isCollapsed() === false
const width = (id: Side): number => (isOpen(id) ? sides.get(id)!.ref.current!.getSize().inPixels : 0)

/** The chosen width; for a panel squeezed for a split, its minimum plus what the window has grown since. */
function wanted(id: Side, s: Entry): number {
  const chosen = panelSize(id, s.fallback, s.min, s.max)
  return s.squeezedAt === undefined ? chosen : Math.min(chosen, s.min + Math.max(0, box!.clientWidth - s.squeezedAt))
}

/** Every open side panel at its chosen width, or what fits: when the window changes, when one closes, after a reset. Not while a divider is held. */
export function fitSidePanels(): void {
  if (!box?.clientWidth || held) return
  if (keyed) return void (fitAfterKey = true)
  fit([...sides].filter(([id]) => isOpen(id)))
}

function fit(open: [Side, Entry][]): void {
  const widths = fitWidths(box!.clientWidth - EDGES, open.map(([id, s]) => ({ want: wanted(id, s), min: s.min })))
  open.forEach(([id, s], i) => {
    if (!isOpen(id) || Math.abs(width(id) - widths[i]!) > 1) s.ref.current?.resize(widths[i]!)
  })
}

/**
 * Opens a side panel, or fits one a divider just opened. The others give way first: asked for more
 * than there is, the library would close the sidebar to find it. With both right panels open,
 * make-room.ts decides which one stays by the room their chosen widths leave, so nothing is
 * squeezed for them here.
 */
export function openSidePanel(id: Side): void {
  const s = sides.get(id)
  if (!s?.ref.current) return
  if (held || draggedShut === id) return isOpen(id) ? undefined : void waiting.add(id)
  if (!isOpen(id)) s.squeezedAt = undefined
  // Before the window has been measured (first paint): as chosen, fitted right after.
  if (!box?.clientWidth) return isOpen(id) ? undefined : s.ref.current.resize(wanted(id, s))
  const both = id === 'ai' ? isOpen('device') : id === 'device' && isOpen('ai')
  if (!both) return fit([...sides].filter(([other]) => other !== id && isOpen(other)).concat([[id, s]]))
  const room = box.clientWidth - EDGES - (isOpen('sidebar') ? sides.get('sidebar')!.min : 0) - MAIN_MIN
  const px = id === 'ai' ? Math.max(s.min, Math.min(wanted(id, s), room)) : wanted(id, s)
  if (!isOpen(id) || Math.abs(width(id) - px) > 1) s.ref.current.resize(px)
}

/**
 * A panel reports itself closed: true when only the window's new size did it, which is not a wish to
 * close it. It opens again with the fit that follows; `close` runs if there is no room for it.
 */
export function closedByWindow(id: Side, close: () => void): boolean {
  if (!box || held?.id === id || shutByKey.has(id) || isOpen(id) || (!fitDue && box.clientWidth === seen)) return false
  shutByWindow.set(id, close)
  return true
}

/** The fit for a new window size, with the panels that size closed. */
function refit(): void {
  fitDue = 0
  // A divider is held: its release does this.
  if (held || !box) return
  // A key's new width is not saved yet: a frame later.
  if (keyed) return void (fitDue = requestAnimationFrame(refit))
  const shut = [...sides].filter(([id]) => shutByWindow.has(id) && !isOpen(id))
  fit([...sides].filter(([id]) => isOpen(id)).concat(shut))
  // Again on the next frames: the device panel sits inside the middle one, which takes its new
  // width a frame after this.
  fitDue = requestAnimationFrame(() => {
    fitSidePanels()
    fitDue = requestAnimationFrame(() => {
      fitDue = 0
      fitSidePanels()
      for (const [id, close] of shutByWindow) if (!isOpen(id)) close()
      shutByWindow.clear()
      shutByKey.clear()
    })
  })
}

/** Closes a side panel; the others take back the width they gave up for it. */
export function closeSidePanel(id: Side): void {
  waiting.delete(id)
  shutByWindow.delete(id)
  const p = sides.get(id)?.ref.current
  if (p && !p.isCollapsed()) p.collapse()
  fitSidePanels()
}

function openWaiting(): void {
  if (held) return
  for (const id of waiting) {
    waiting.delete(id)
    if (!isOpen(id)) openSidePanel(id)
  }
}

/** The split a panel was squeezed for is gone: back to its chosen width. */
export function releaseSqueeze(): void {
  for (const s of sides.values()) s.squeezedAt = undefined
  fitSidePanels()
}

/** make-room.ts: this panel down to its minimum, for the panes of a split. */
export function squeezeSidePanel(id: Side): void {
  const s = sides.get(id)
  if (!s || !box || !isOpen(id)) return
  s.squeezedAt = box.clientWidth
  s.ref.current!.resize(s.min)
}

/** A size set from code reads as the old one until the next frame. */
const settled = (f: () => void) => requestAnimationFrame(f)

/**
 * Runs once a panel sized by a key reads other than `from`: mostly the next frame, on a busy machine
 * a few later. `moved` is false when it never does (no room), or when only the window did it: past
 * the first frame, a change of `room` (the size of what holds the panel) is taken for the cause.
 */
export function whenMoved(size: () => number, from: number, room: () => number, done: (moved: boolean) => void): void {
  const was = room()
  const look = (frame: number) => settled(() => {
    if (frame > 1 && room() !== was) return done(false)
    const moved = Math.abs(size() - from) > 1
    if (moved || frame === 4) done(moved)
    else look(frame + 1)
  })
  look(1)
}

/** A key was used on this panel's divider; it was `from` wide before. */
export function sidePanelKeyed(id: Side, toggled: boolean, from: number): void {
  if (toggled && !isOpen(id) && fitDue) {
    shutByKey.add(id)
    shutByWindow.get(id)?.()
    shutByWindow.delete(id)
  }
  if (toggled) {
    // Closed before the key ahead of it was saved: the width it left is `from`.
    const start = moving.get(id)
    if (start !== undefined && !isOpen(id) && Math.abs(from - start) > 1) savePanelSize(id, from, sides.get(id)?.min ?? 0)
  }
  if (toggled) return void settled(() => {
    const s = sides.get(id)
    if (s) s.squeezedAt = undefined
    // Sized by a key since: that width first, then the fit.
    if (keyed) return void (fitAfterKey = true)
    return isOpen(id) ? openSidePanel(id) : fitSidePanels()
  })
  keyed++
  if (!moving.has(id)) moving.set(id, from)
  whenMoved(() => width(id), from, () => box?.clientWidth ?? 0, (moved) => {
    if (!--keyed) moving.clear()
    if (moved) save(id)
    if (keyed || !fitAfterKey) return
    fitAfterKey = false
    fitSidePanels()
  })
}

function save(id: Side): void {
  const s = sides.get(id)
  if (!s) return
  s.squeezedAt = undefined
  savePanelSize(id, width(id), s.min)
}

/** A double click on its divider: back to the default width. */
export function resetSidePanel(id: Side): void {
  forget(id)
  sides.get(id)!.squeezedAt = undefined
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
  seen = 0
  const watch = new ResizeObserver(() => {
    if (el.clientWidth === seen) return
    seen = el.clientWidth
    cancelAnimationFrame(fitDue)
    // A frame later: the panels take the new window size first, and report their old share until then.
    fitDue = requestAnimationFrame(refit)
  })
  watch.observe(el)
  // The library marks the divider held, also when it was taken a few pixels beside its line.
  const hold = new MutationObserver(() => {
    const id = el.querySelector<HTMLElement>('[data-side][data-separator="active"]')?.dataset['side'] as Side | undefined
    if (id && !held) held = { id, px: draggedShut === id ? 0 : width(id), box: el.clientWidth }
    if (id || !held) return
    const was = held
    settled(() => {
      if (held !== was) return
      held = null
      const px = width(was.id)
      if (!px && pressing) draggedShut = was.id
      if (px && Math.abs(px - was.px) > 1 && el.clientWidth === was.box) save(was.id)
      else if (!px || el.clientWidth !== was.box) refit()
      openWaiting()
    })
  })
  // `blur`: a window that loses focus in a drag never hears the button come up.
  const press = (e: Event) => {
    if (e.type === 'blur' && e.target !== window) return // an element's, heard on its way down
    pressing = e.type === 'pointerdown'
    draggedShut = null
    if (!pressing) settled(openWaiting)
  }
  const presses = ['pointerdown', 'pointerup', 'pointercancel', 'blur'] as const
  for (const t of presses) window.addEventListener(t, press, true)
  hold.observe(el, { subtree: true, attributes: true, attributeFilter: ['data-separator'] })
  const off = onPanelSizesReset(releaseSqueeze)
  return () => { box = held = null; watch.disconnect(); hold.disconnect(); cancelAnimationFrame(fitDue); fitDue = 0; for (const t of presses) window.removeEventListener(t, press, true); off() }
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
