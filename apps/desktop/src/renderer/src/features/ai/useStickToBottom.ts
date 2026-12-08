import { useLayoutEffect, useRef, type RefObject } from 'react'

/** How close to the bottom still counts as "following" the conversation. */
const SLACK_PX = 48

/**
 * Follow new content only while the reader is at the bottom (LIVENESS-AI.md, feature 13): a reply
 * that streams in never moves the view of someone who scrolled up to read. Any growth of the log
 * (an entry, a streamed batch, a row that expands) keeps a following view at the bottom.
 * `repin` changes when the user asks something (or the log is mounted again): the view goes back
 * to the bottom and follows again.
 */
export function useStickToBottom(ref: RefObject<HTMLElement | null>, repin?: unknown): void {
  const pinned = useRef(true)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    pinned.current = true
    const onScroll = () => {
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight <= SLACK_PX
    }
    const follow = () => {
      if (pinned.current && !('stickHold' in el.dataset)) el.scrollTop = el.scrollHeight
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    // A row that opens with a height animation changes no DOM while it grows: follow when it ends.
    el.addEventListener('animationend', follow)
    const mo = new MutationObserver(follow)
    mo.observe(el, { childList: true, subtree: true, characterData: true })
    // The log's own height changes too (the composer grows, the panel is resized).
    const ro = new ResizeObserver(follow)
    ro.observe(el)
    follow()
    return () => {
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('animationend', follow)
      mo.disconnect()
      ro.disconnect()
    }
  }, [ref, repin])
}

/**
 * Something in the log moves the view itself (a new approval card opens, then brings its top to the
 * top of the thread): following the bottom meanwhile would scroll one way and then the other.
 * Returns the release; call it right before the element's own scroll, which it then waits for.
 */
export function holdStick(inside: HTMLElement | null): () => void {
  const log = inside?.closest<HTMLElement>('[role=log]')
  if (!log) return () => {}
  log.dataset['stickHold'] = ''
  let done = false
  const end = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    log.removeEventListener('scrollend', end)
    delete log.dataset['stickHold']
  }
  // A cap, in case nothing settles (the element left the log, or there was nothing to scroll).
  let timer = setTimeout(end, 2000)
  return () => {
    if (done) return
    // Held until the element's own (smooth) scroll ends, so following cannot pull against it.
    log.addEventListener('scrollend', end)
    clearTimeout(timer)
    timer = setTimeout(end, 700)
  }
}
