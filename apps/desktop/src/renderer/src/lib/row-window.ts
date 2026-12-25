import { useLayoutEffect, useState, type RefObject } from 'react'

/** A list this short is drawn whole: windowing buys nothing and every row stays findable in the page. */
export const WINDOW_FROM = 100
/** Rows drawn beyond each edge of the view, and the step the window moves in (so a scroll rarely re-renders). */
const OVERSCAN = 20
const STEP = 10

/** The rows [start, end) to draw for a scroll position; the same answer for every scroll within a step. */
export function rowWindow(scrollTop: number, height: number, rowHeight: number, count: number): [number, number] {
  const first = Math.max(0, Math.min(count - 1, Math.floor(scrollTop / rowHeight)))
  const last = Math.ceil((scrollTop + height) / rowHeight)
  const start = Math.max(0, Math.floor((first - OVERSCAN) / STEP) * STEP)
  return [start, Math.min(count, Math.max(start, Math.ceil((last + OVERSCAN) / STEP) * STEP))]
}

/** What to draw, in order: a row's index, or a gap standing in for that many rows. `keep` rows are always drawn. */
export function rowSlots(count: number, [start, end]: [number, number], keep: Iterable<number>): ({ row: number } | { gap: number; at: number })[] {
  const drawn = new Set([...keep].filter((i) => i >= 0 && i < count))
  for (let i = start; i < Math.min(end, count); i++) drawn.add(i)
  const out: ({ row: number } | { gap: number; at: number })[] = []
  let next = 0
  for (const i of [...drawn].sort((a, b) => a - b)) {
    if (i > next) out.push({ gap: i - next, at: next })
    out.push({ row: i })
    next = i + 1
  }
  if (count > next) out.push({ gap: count - next, at: next })
  return out
}

/** The window of a scrolling list whose rows share one height; null while the list is short enough to draw whole. */
export function useRowWindow(scroller: RefObject<HTMLElement | null>, count: number, rowHeight: number): [number, number] | null {
  const on = count > WINDOW_FROM
  const [range, setRange] = useState<[number, number]>([0, WINDOW_FROM])
  useLayoutEffect(() => {
    const el = scroller.current
    if (!on || !el) return
    const update = () => {
      const next = rowWindow(el.scrollTop, el.clientHeight, rowHeight, count)
      setRange((cur) => (cur[0] === next[0] && cur[1] === next[1] ? cur : next))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      ro.disconnect()
    }
  }, [scroller, on, count, rowHeight])
  return on ? range : null
}
