import { useLayoutEffect, useRef, type RefObject } from 'react'
import { layoutMotionOptions, reducedMotion } from './theme'

const tokenMs = (el: HTMLElement, name: string) => {
  const v = getComputedStyle(el).getPropertyValue(name).trim()
  return parseFloat(v) * (v.endsWith('ms') ? 1 : 1000) || 160
}

/**
 * List presence (VISUAL-DIRECTION.md, "Motion vocabulary": enter/exit and reflow for rows: new
 * sessions, open connections, messages). Reconcile already-laid-out rows with compositor transforms (FLIP). Moved rows glide on the spring;
 * a new row slides 4 px down into place and fades in (200 ms ease-out-quint); a removed row leaves an
 * inert face that folds up and fades in 160 ms while the rows below glide up into its space, so the
 * list closes the gap without animating any row's height.
 * `drawn` is for a windowed list (lib/row-window), whose `keys` name every row, joined by `|`, drawn or
 * not: a row that only came into or went out of the window neither enters nor leaves.
 */
export function useListMotion(ref: RefObject<HTMLElement | null>, attribute: string, keys: string, drawn?: string) {
  const listed = useRef('')
  const last = useRef(new Map<string, { node: HTMLElement; left: number; top: number; width: number; height: number }>())
  useLayoutEffect(() => {
    const container = ref.current
    if (!container) { last.current.clear(); return }
    const nodes = Array.from(container.querySelectorAll<HTMLElement>('[' + attribute + ']'))
    // Reduced motion: rows never move; a row that arrives fades in over 120 ms, one that leaves just goes.
    if (reducedMotion()) {
      const seen = last.current
      last.current = new Map(nodes.map((node) => [node.getAttribute(attribute)!, { node, left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight }]))
      const before = listed.current
      listed.current = keys
      if (!seen.size || (drawn !== undefined && before === keys)) return
      const fades = nodes.filter((node) => !seen.has(node.getAttribute(attribute)!)).map((node) => node.animate({ opacity: [0, 1] }, { duration: 120, easing: 'linear' }))
      return () => fades.forEach((a) => a.cancel())
    }
    const now = new Map(nodes.map((node) => [node.getAttribute(attribute)!, {
      node, left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight
    }]))
    const previous = last.current
    last.current = now
    const before = listed.current
    listed.current = keys
    if (!previous.size || (drawn !== undefined && before === keys)) return
    const was = new Set(drawn === undefined ? [] : before.split('|'))
    const still = new Set(drawn === undefined ? [] : keys.split('|'))
    const options = layoutMotionOptions(container, '--ease-spring')
    const enter = { ...layoutMotionOptions(container, '--ease-out-quint'), fill: 'backwards' as const }
    const exit = { ...options, duration: tokenMs(container, '--dur-collapse-exit'), easing: getComputedStyle(container).getPropertyValue('--ease-in').trim() }
    const ghosts: HTMLElement[] = []
    const animations: Animation[] = []
    const bounds = container.closest('[data-tree-scroller]')?.getBoundingClientRect() ?? container.getBoundingClientRect()
    const origin = container.getBoundingClientRect().top - container.scrollTop
    const visible = (y: number, h: number) => origin + y < bounds.bottom && origin + y + h > bounds.top
    for (const [key, box] of now) {
      if (!visible(box.top, box.height)) continue
      const old = previous.get(key)
      if (!old && was.has(key)) continue
      if (old && old.left === box.left && old.top === box.top && old.width === box.width) continue
      animations.push(old
        ? box.node.animate([{ transform: `translate(${old.left - box.left}px,${old.top - box.top}px) scaleX(${old.width / (box.width || 1)})` }, { transform: 'none' }], options)
        : box.node.animate([{ transform: 'translateY(-4px)', opacity: 0 }, { transform: 'none', opacity: 1 }], enter))
    }
    for (const [key, box] of previous) {
      if (now.has(key) || still.has(key) || !visible(box.top, box.height) || !box.width) continue
      const ghost = document.createElement('div')
      ghost.inert = true
      ghost.setAttribute('aria-hidden', 'true')
      ghost.className = 'list-exit-face'
      ghost.textContent = box.node.textContent
      Object.assign(ghost.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' })
      container.append(ghost)
      ghosts.push(ghost)
      const animation = ghost.animate([{ opacity: .8, transform: 'none' }, { opacity: 0, transform: 'scaleY(.4)' }], exit)
      animation.onfinish = () => ghost.remove()
      animations.push(animation)
    }
    return () => { animations.forEach((a) => a.cancel()); ghosts.forEach((g) => g.remove()) }
  }, [ref, keys, attribute, drawn])
}
