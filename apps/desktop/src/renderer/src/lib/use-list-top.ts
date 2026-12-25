import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * A new query highlights its first result: show it. cmdk keeps the last scroll offset, which left the
 * best match hidden under the input. Give it to the list; the arguments say what counts as a new query.
 */
export function useListTop(...query: unknown[]): RefObject<HTMLDivElement | null> {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const id = requestAnimationFrame(() => { el.scrollTop = 0 })
    return () => cancelAnimationFrame(id)
  }, query)
  return list
}
