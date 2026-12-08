import { useLayoutEffect, useRef } from 'react'
import { springEasing } from './spring'
import { layoutMotionOptions, reducedMotion } from './theme'

/**
 * The element's layout box inside `parent`, from offsets: a row that is mid-FLIP (useListMotion
 * moves rows with transforms) reports where it is going, not where it is drawn this frame. Falls
 * back to the drawn box when `parent` is not on the element's offsetParent chain.
 */
function boxIn(target: HTMLElement, parent: HTMLElement): { x: number; y: number; width: number; height: number } {
  let x = 0
  let y = 0
  let n: HTMLElement | null = target
  while (n && n !== parent) {
    x += n.offsetLeft
    y += n.offsetTop
    const next = n.offsetParent as HTMLElement | null
    if (next && next !== parent && !parent.contains(next)) { n = null; break }
    n = next
  }
  if (n === parent) return { x, y, width: target.offsetWidth, height: target.offsetHeight }
  const box = target.getBoundingClientRect()
  const base = parent.getBoundingClientRect()
  return { x: box.x - base.x + parent.scrollLeft, y: box.y - base.y + parent.scrollTop, width: box.width, height: box.height }
}

/** One frame follows the selected element, including when a divider changes its bounds. */
export function FocusFrame({ selector, identity, rail = false }: { selector: string; identity: string; rail?: boolean }) {
  const frame = useRef<HTMLDivElement>(null)
  const previous = useRef<{ x: number; y: number; width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const el = frame.current
    const parent = el?.parentElement
    const target = parent?.querySelector<HTMLElement>(selector)
    if (!el || !parent || !target) return
    let animation: Animation | undefined
    const place = (animate: boolean) => {
      const box = boxIn(target, parent)
      const old = previous.current
      const width = rail ? 2 : box.width
      const height = box.height
      Object.assign(el.style, { left: box.x + 'px', top: box.y + 'px', width: width + 'px', height: height + 'px' })
      if (animate && old && width && height && !reducedMotion()) {
        const transform = `translate(${old.x - box.x}px,${old.y - box.y}px) scale(${rail ? 1 : old.width / width},${old.height / height})`
        // The session rail moves with the same click's other selection (the open-connections fill
        // and the tab indicator ride the smooth spring), so the two never travel at different speeds.
        animation = el.animate([{ transform }, { transform: 'none' }], rail ? springEasing('smooth') : layoutMotionOptions(el, '--ease-out'))
      }
      previous.current = box
    }
    place(true)
    const observer = new ResizeObserver(() => place(false))
    observer.observe(target)
    observer.observe(parent)
    return () => { observer.disconnect(); animation?.cancel() }
  }, [selector, identity, rail])
  return <div ref={frame} aria-hidden className={rail ? 'selection-rail' : 'focus-frame'} />
}
