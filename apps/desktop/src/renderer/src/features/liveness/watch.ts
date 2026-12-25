import type { IMarker } from '@xterm/xterm'
import { canShow, claim, release } from '../../lib/hints'
import { copyCounters, diffCounters, newCounters, shouldCatchUp, type OutputCounters } from '../../lib/catchup'
import { outputFeed, type TermHandle } from '../../lib/terminals'
import { useUi } from '../../store'
import { outputCounters } from '../terminal/liveness'
import { clearCatchUp, dropLive, FINISH_DOT_MS, patchLive, useLive, type LiveTab } from './store'

/**
 * Bridges one terminal to the liveness store (docs/design/LIVENESS-AI.md): the block tracker's
 * running command and prompt mode, the finish dot, and the away/return bookkeeping of the catch-up
 * row. Everything here runs on state changes (a prompt, a focus change), never per output chunk.
 */
export function watchLiveness(tabId: string, h: TermHandle, visible: () => boolean): () => void {
  const subs: (() => void)[] = []
  const focusedTab = () => useUi.getState().activeTabId === tabId

  const tracker = h.blocks?.tracker
  if (tracker) {
    const sync = () => {
      const prev = useLive.getState()[tabId]
      const done = tracker.lastRun ?? undefined
      const patch: Partial<LiveTab> = { run: tracker.running ?? undefined, done, mode: tracker.mode }
      if (done && done !== prev?.done && done.ms >= FINISH_DOT_MS && !focusedTab()) patch.finished = done
      if (prev?.run === patch.run && prev?.done === patch.done && prev?.mode === patch.mode && !patch.finished) return
      patchLive(tabId, patch)
    }
    sync()
    subs.push(tracker.onState(sync))
    // The session dropped: nothing is running on it any more.
    subs.push(
      useUi.subscribe((s) => {
        const state = s.tabs.find((t) => t.tabId === tabId)?.state
        if (tracker.running && state && state !== 'connected') tracker.abandonRun()
      })
    )
  }

  // ---- away and back: the catch-up row --------------------------------------------------------
  // Away = not on screen (another tab, another workspace) or the window in the background. A split
  // pane the engineer could watch is not away, even when another pane has focus.
  let away: { since: number; snap: OutputCounters; marker?: IMarker } | null = null
  const present = () => visible() && document.hasFocus()
  const leave = () => {
    release(tabId, 'catch-up')
    clearCatchUp(tabId)
    away?.marker?.dispose()
    const buf = h.term.buffer.active
    away = {
      since: Date.now(),
      snap: copyCounters(outputCounters.get(tabId) ?? newCounters()),
      marker: buf.type === 'normal' ? h.term.registerMarker(0) : undefined
    }
  }
  const back = () => {
    const a = away
    away = null
    if (!a) return
    // Output is counted as it is handed to the terminal: what a hidden one is still owed counts too.
    outputFeed.drain(tabId)
    const diff = diffCounters(outputCounters.get(tabId) ?? newCounters(), a.snap)
    if (shouldCatchUp(Date.now() - a.since, diff) && canShow(tabId, 'catch-up') && claim(tabId, 'catch-up')) {
      patchLive(tabId, { catchUp: { since: a.since, diff, marker: a.marker } })
    } else a.marker?.dispose()
  }
  let was = present()
  if (!was) leave()
  const update = () => {
    const now = present()
    if (now === was) return
    was = now
    if (now) back()
    else leave()
  }
  subs.push(
    useUi.subscribe((s, p) => {
      if (s.activeTabId === p.activeTabId && s.activeWsId === p.activeWsId && s.workspaces === p.workspaces) return
      // Focusing the tab clears its finish dot.
      if (s.activeTabId === tabId && useLive.getState()[tabId]?.finished) patchLive(tabId, { finished: undefined })
      update()
    })
  )
  window.addEventListener('focus', update)
  window.addEventListener('blur', update)
  subs.push(() => {
    window.removeEventListener('focus', update)
    window.removeEventListener('blur', update)
  })

  return () => {
    subs.forEach((d) => d())
    away?.marker?.dispose()
    release(tabId, 'catch-up')
    dropLive(tabId)
  }
}
