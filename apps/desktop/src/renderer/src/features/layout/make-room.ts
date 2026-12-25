import { create } from 'zustand'
import { activeWorkspace, useUi } from '../../store'
import { panes } from '../../lib/layout'
import { releaseSqueeze } from '../../lib/panel-sizes'
import { useDevice } from '../device/store'

/** Narrower than this, a terminal pane stops being readable (about 38 columns). */
export const MIN_PANE_PX = 300

/**
 * Narrower than this, the terminal column cannot hold a device's output (about 64 columns of the
 * 13 px font): two right panels at once give way to the one opened last (lead's decision,
 * 2026-12-06). At 1600 px with default widths the column is about 540, so both stay; at 1280 it
 * would be well under 300.
 */
export const MIN_COLUMN_PX = 520

/** How long the "Sessions hidden" chip stays (it also goes when the sessions come back). */
const NOTICE_MS = 6000

/**
 * The "Sessions hidden · Show" chip beside the title bar's sidebar toggle: where the sessions went,
 * never over the terminal (the toast it replaces sat on the last lines, near the prompt).
 */
/** `aside`: the sessions were stepped aside and are still hidden; the toggle keeps a dot after the chip goes (round 7). */
export const useMakeRoomNotice = create<{ shown: boolean; aside: boolean }>(() => ({ shown: false, aside: false }))
let noticeTimer: ReturnType<typeof setTimeout> | undefined
export function showMakeRoomNotice(): void {
  clearTimeout(noticeTimer)
  useMakeRoomNotice.setState({ shown: true, aside: true })
  noticeTimer = setTimeout(hideMakeRoomNotice, NOTICE_MS)
}
export function hideMakeRoomNotice(): void {
  clearTimeout(noticeTimer)
  useMakeRoomNotice.setState({ shown: false })
}

/**
 * C11: on a laptop-width window, opening the device panel or Aira's panel beside a split squeezed
 * each terminal to about 110 px. On an open, in order:
 * 1. Both right panels open and the terminal column under MIN_COLUMN_PX: the other right panel
 *    closes (the one you just asked for wins). At wide windows both stay.
 * 2. A visible terminal pane still under MIN_PANE_PX: the session sidebar steps aside and the chip
 *    offers it back.
 * 3. Still not enough (or the sidebar was already closed): the panel just opened takes its minimum.
 * Only on an open: a window you resize yourself is left as you made it, and so is a panel or
 * sidebar you reopen afterwards.
 */
/** Shrink a side panel to its minimum width; each panel registers its own (DeviceSplit, AppShell). */
export const shrinkToMin: { device?: () => void; ai?: () => void } = {}

/**
 * Note a side panel's width now; the returned function puts it back. When the other right panel
 * closes, the freed room goes to the terminal, not to the panel that stayed (react-resizable-panels
 * would otherwise grow it, and save that width).
 */
export const keepWidth: { device?: () => () => void; ai?: () => () => void } = {}

export function installMakeRoom(measure: () => number | undefined, column: () => number | undefined = terminalColumn): () => void {
  // Aira's panel opens inside a view transition, whose update can land a few frames later: look
  // after the next paint and again once the move has had time to settle.
  const later = (f: () => void) => {
    requestAnimationFrame(() => requestAnimationFrame(f))
    setTimeout(f, 300)
  }
  const narrow = () => {
    const width = measure()
    return width !== undefined && width < MIN_PANE_PX
  }
  const tight = () => {
    const width = column()
    return width !== undefined && width < MIN_COLUMN_PX
  }
  // The latest open: a check still pending for an earlier one (the device panel opened just before
  // Aira) does nothing, so the panel you asked for last always wins.
  let latest = 0
  const sidebarStep = (opened: 'device' | 'ai') => {
    if (!narrow()) return
    const ui = useUi.getState()
    if (ui.sidebarOpen) {
      ui.set({ sidebarOpen: false })
      showMakeRoomNotice()
      // Once the sidebar has gone (its own transition), the panel just opened gives way to its
      // minimum if the panes are still too narrow.
      setTimeout(() => { if (!useUi.getState().sidebarOpen && narrow()) shrinkToMin[opened]?.() }, 350)
    } else shrinkToMin[opened]?.()
  }
  const bothOpen = () => useUi.getState().aiOpen && useDevice.getState().open
  const check = (opened: 'device' | 'ai') => {
    const id = ++latest
    let done = false
    const current = () => !done && id === latest
    // Early (after the next paint): only the sidebar step, and only with one right panel open.
    later(() => {
      if (!current() || bothOpen() || !narrow()) return
      done = true
      sidebarStep(opened)
    })
    // Two right panels: decided once the layout has settled (a panel still expanding measures wrong).
    setTimeout(() => {
      if (!current() || !bothOpen()) return
      if (tight()) {
        done = true
        const restore = keepWidth[opened]?.()
        if (opened === 'ai') useDevice.setState({ open: false })
        else useUi.getState().set({ aiOpen: false })
        // After the other panel's own close: the panel that stayed back at its width (the room is
        // the terminal's), then the usual steps if a pane is still too narrow.
        requestAnimationFrame(() => restore?.())
        setTimeout(() => {
          restore?.()
          requestAnimationFrame(() => sidebarStep(opened))
        }, 350)
      } else if (narrow()) {
        done = true
        sidebarStep(opened)
      }
    }, 450)
  }
  const offUi = useUi.subscribe((cur, prev) => {
    if (cur.aiOpen && !prev.aiOpen) check('ai')
    if (cur.workspaces !== prev.workspaces) {
      const now = activeWorkspace(cur)
      const was = prev.workspaces.find((w) => w.id === now?.id)
      if (now && was && panes(now.root).length === 1 && panes(was.root).length > 1) releaseSqueeze()
    }
    // The sessions are back (the chip, the toggle, a key): the chip has said its piece.
    if (cur.sidebarOpen && !prev.sidebarOpen) {
      hideMakeRoomNotice()
      useMakeRoomNotice.setState({ aside: false })
    }
  })
  const offDevice = useDevice.subscribe((cur, prev) => { if (cur.open && !prev.open) check('device') })
  return () => { offUi(); offDevice(); hideMakeRoomNotice(); useMakeRoomNotice.setState({ aside: false }) }
}

/** The terminal column's width (the terminals, without the device panel docked beside them). */
export function terminalColumn(): number | undefined {
  const w = document.querySelector('[data-terminal-column]')?.getBoundingClientRect().width
  return w ? w : undefined
}

/** The narrowest visible terminal pane in the terminal column (a split has two or more). */
export function narrowestPane(): number | undefined {
  const widths = [...document.querySelectorAll('[data-terminal-column] .xterm')]
    .map((el) => el.getBoundingClientRect().width)
    .filter((w) => w > 0)
  return widths.length ? Math.min(...widths) : undefined
}
