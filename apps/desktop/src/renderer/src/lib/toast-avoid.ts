import { useCallback, useRef, type Ref } from 'react'

/**
 * Toasts never cover an open popover or dialog (second pass, item 5). The design `PopoverContent`
 * and `Dialog` register their surface here while it is mounted; when the toast stack's place
 * (bottom right) overlaps one, the stack moves aside: to the left of it when there is room, else
 * up above it (never off screen). It moves back when the surface closes.
 *
 * Nothing watches the whole document (terminal output churns the DOM): only the registered
 * surfaces, the toast region itself and window resizes trigger a check, one per frame at most.
 * The move is a CSS `translate` on the toast region, so the toasts keep their own motion.
 */

const GAP = 8
const obstacles = new Set<HTMLElement>()
let frame = 0
let observer: MutationObserver | null = null
let settle: ReturnType<typeof setTimeout> | undefined

interface Box { left: number; top: number; right: number; bottom: number }

const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const moved = (b: Box, x: number, y: number): Box => ({ left: b.left + x, right: b.right + x, top: b.top + y, bottom: b.bottom + y })

/**
 * Where the stack should go, given its resting box and the open surfaces. Pure, so it is
 * unit-tested: no shift when nothing overlaps; left of the surfaces it touches when that fits on
 * screen and clears every surface; else up above them, clamped to the top of the window.
 */
export function avoidShift(stack: Box | null, surfaces: readonly Box[], gap = GAP): { x: number; y: number } {
  if (!stack) return { x: 0, y: 0 }
  const hits = surfaces.filter((s) => overlaps(stack, s))
  if (!hits.length) return { x: 0, y: 0 }
  const x = Math.min(...hits.map((s) => s.left)) - gap - stack.right
  if (stack.left + x >= gap && !surfaces.some((s) => overlaps(moved(stack, x, 0), s))) return { x, y: 0 }
  const y = Math.max(gap - stack.top, Math.min(...hits.map((s) => s.top)) - gap - stack.bottom)
  return { x: 0, y: Math.min(0, y) }
}

/** The region's computed `translate` ("none", "-120px" or "-120px 4px"). */
export function parseTranslate(value: string): { x: number; y: number } {
  if (!value || value === 'none') return { x: 0, y: 0 }
  const [x, y] = value.trim().split(/\s+/)
  return { x: parseFloat(x ?? '') || 0, y: parseFloat(y ?? '') || 0 }
}

function currentShift(list: HTMLElement): { x: number; y: number } {
  return parseTranslate(getComputedStyle(list).translate)
}

function region(): HTMLElement | null {
  return document.getElementById('toast-region')
}

function update(): void {
  frame = 0
  const list = region()?.querySelector<HTMLElement>('[data-slot="toast-region"]')
  if (!list) return
  // The shift the stack has now, not the one last asked for: it moves there on a spring, so a check
  // made mid-move would otherwise misplace where it rests and leave it short, over the surface.
  const { x: cx, y: cy } = currentShift(list)
  let stack: Box | null = null
  for (const t of list.querySelectorAll<HTMLElement>('[data-slot="toast"]')) {
    if (t.hasAttribute('data-ending-style')) continue
    const r = t.getBoundingClientRect()
    const w = t.offsetWidth
    const h = t.offsetHeight
    if (!w || !h) continue
    // Its full size, not the size it has while it grows in or steps back in the pile: a toast
    // scales about the middle of its foot, so the foot and the middle stay where they are.
    const mid = (r.left + r.right) / 2
    const full = { left: mid - w / 2, right: mid + w / 2, top: r.bottom - h, bottom: r.bottom }
    // Where it sits without the current shift.
    const b = moved(full, -cx, -cy)
    stack = stack ? { left: Math.min(stack.left, b.left), top: Math.min(stack.top, b.top), right: Math.max(stack.right, b.right), bottom: Math.max(stack.bottom, b.bottom) } : b
  }
  const surfaces: Box[] = []
  for (const el of obstacles) {
    if (!el.isConnected || el.dataset['state'] === 'closed') continue
    const r = el.getBoundingClientRect()
    if (r.width && r.height) surfaces.push(r)
  }
  const { x, y } = avoidShift(stack, surfaces)
  list.style.setProperty('--toast-avoid-x', `${x}px`)
  list.style.setProperty('--toast-avoid-y', `${y}px`)
  list.toggleAttribute('data-toast-avoid', x !== 0 || y !== 0)
}

function schedule(): void {
  if (!frame) frame = requestAnimationFrame(update)
}

function watch(on: boolean): void {
  if (on && !observer) {
    observer = new MutationObserver(schedule)
    const r = region()
    if (r) observer.observe(r, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ending-style', 'data-expanded'] })
    window.addEventListener('resize', schedule)
  } else if (!on && observer) {
    observer.disconnect()
    observer = null
    window.removeEventListener('resize', schedule)
  }
}

/** A surface that changes size in place (Aira's panel opening or being resized) is checked again. */
let sizes: ResizeObserver | null = null

function register(el: HTMLElement): void {
  obstacles.add(el)
  if (typeof ResizeObserver !== 'undefined') (sizes ??= new ResizeObserver(schedule)).observe(el)
  watch(true)
  schedule()
  // Once more when the surface's entrance has settled (it grows in from its trigger, so its first
  // box is smaller than its last). The end event is exact on a slow frame clock; the timer covers
  // Reduce motion, where no animation runs.
  el.addEventListener('animationend', settled)
  el.addEventListener('transitionend', settled)
  clearTimeout(settle)
  settle = setTimeout(schedule, 260)
}

/** The entrance may run on the surface or a child; a check is one frame at most, so either will do. */
function settled(): void {
  schedule()
}

function unregister(el: HTMLElement): void {
  obstacles.delete(el)
  sizes?.unobserve(el)
  el.removeEventListener('animationend', settled)
  el.removeEventListener('transitionend', settled)
  if (!obstacles.size) watch(false)
  schedule()
}

/**
 * A callback ref for a popover or dialog surface: registered while mounted. Pass the component's
 * forwarded ref to keep it working.
 */
export function useToastObstacle<T extends HTMLElement>(forwarded?: Ref<T>): (el: T | null) => void {
  const last = useRef<T | null>(null)
  const fwd = useRef(forwarded)
  fwd.current = forwarded
  return useCallback((el: T | null) => {
    if (last.current && last.current !== el) unregister(last.current)
    last.current = el
    if (el) register(el)
    const f = fwd.current
    if (typeof f === 'function') f(el)
    else if (f) (f as { current: T | null }).current = el
  }, [])
}
