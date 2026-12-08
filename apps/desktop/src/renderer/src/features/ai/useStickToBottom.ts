import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { reducedMotion } from '../../design/theme'

/** How close to the bottom still counts as "following" the conversation. */
const SLACK_PX = 48

/**
 * Follow new content only while the reader is at the bottom (LIVENESS-AI.md, feature 13): a reply
 * that streams in never moves the view of someone who scrolled up to read. Any growth of the log
 * (an entry, a streamed batch, a row that expands) keeps a following view at the bottom.
 * `repin` changes when the user asks something (or the log is mounted again): the view goes back
 * to the bottom and follows again.
 *
 * `behind` is true while the reader is scrolled up and new content has arrived below since (the
 * Jump to latest pill); `toLatest` takes them back to the bottom, which follows again from there.
 */
export function useStickToBottom(ref: RefObject<HTMLElement | null>, repin?: unknown): { behind: boolean; toLatest: () => void } {
  const pinned = useRef(true)
  /** A jump to the bottom is gliding there: no snapping or unpinning until it ends (or the reader stops it). */
  const jumping = useRef(false)
  const [behind, setBehind] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    setBehind(false)
    if (!el) return
    pinned.current = true
    /** The log's height when the reader last moved: growth past it while they are up is news. */
    let seen = el.scrollHeight
    const onScroll = () => {
      if (jumping.current) return
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight <= SLACK_PX
      seen = el.scrollHeight
      if (pinned.current) setBehind(false)
    }
    const follow = () => {
      if (pinned.current && !jumping.current && !('stickHold' in el.dataset)) el.scrollTop = el.scrollHeight
    }
    // The jump ended: at the bottom it set out for (follow what arrived meanwhile), or wherever the
    // reader's wheel, key or pointer stopped it (they are reading there).
    let stopped = false
    const onScrollEnd = () => {
      if (!jumping.current) return
      jumping.current = false
      if (stopped) onScroll()
      else pinned.current = true
      stopped = false
      follow()
    }
    const interrupt = (e: Event) => {
      if (jumping.current) stopped = true
      // Scrolling up lets go at once: a streamed batch landing before the scroll event would pull back.
      if (e.type === 'wheel' && (e as WheelEvent).deltaY < 0) pinned.current = false
    }
    for (const ev of ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const) el.addEventListener(ev, interrupt, { passive: true })
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('scrollend', onScrollEnd)
    // A row that opens with a height animation changes no DOM while it grows: follow when it ends.
    el.addEventListener('animationend', follow)
    const mo = new MutationObserver(() => {
      follow()
      if (!pinned.current && el.scrollHeight > seen + 8) setBehind(true)
    })
    mo.observe(el, { childList: true, subtree: true, characterData: true })
    // The log's own height changes too (the composer grows, the panel is resized).
    const ro = new ResizeObserver(follow)
    ro.observe(el)
    follow()
    return () => {
      jumping.current = false
      for (const ev of ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const) el.removeEventListener(ev, interrupt)
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('scrollend', onScrollEnd)
      el.removeEventListener('animationend', follow)
      mo.disconnect()
      ro.disconnect()
    }
  }, [ref, repin])

  const toLatest = useCallback(() => {
    const el = ref.current
    if (!el) return
    pinned.current = true
    setBehind(false)
    if (reducedMotion()) {
      el.scrollTop = el.scrollHeight
      return
    }
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 2) return
    jumping.current = true
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    // In case no scrollend comes (the log was resized under it): never stay stuck in a jump.
    setTimeout(() => el.dispatchEvent(new Event('scrollend')), 1500)
  }, [ref])
  return { behind, toLatest }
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
