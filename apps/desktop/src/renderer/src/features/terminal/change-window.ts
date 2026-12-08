import { create } from 'zustand'
import { useUi } from '../../store'
import type { ChangeWindow } from '../../lib/change-window'

export { decideBy, rollbackMinutes, windowEnd, windowTone, WARN_BEFORE_MS, type ChangeWindow, type WindowTone } from '../../lib/change-window'

/**
 * The change window clock (E6): an optional reminder per connection. The engineer says when the
 * window ends and how long a rollback takes; the strip shows "Decide by HH:MM" (the end minus the
 * rollback), warn colour 10 minutes before, danger once passed. A reminder only: nothing is
 * blocked or enforced (a team policy that requires a window is a separate ROADMAP item).
 *
 * Kept in memory per tab (one connection): it survives a reconnect of that tab, and goes when the
 * tab closes or the app quits. Never saved, never sent to main.
 */
interface WindowState {
  byTab: Record<string, ChangeWindow>
  /** The tab whose window dialog is open (null: closed). */
  editing: string | null
  set(tabId: string, w: ChangeWindow): void
  clear(tabId: string): void
  edit(tabId: string | null): void
}

export const useChangeWindow = create<WindowState>((set) => ({
  byTab: {},
  editing: null,
  set: (tabId, w) => set((s) => ({ byTab: { ...s.byTab, [tabId]: w } })),
  clear: (tabId) =>
    set((s) => {
      if (!(tabId in s.byTab)) return s
      const { [tabId]: _gone, ...byTab } = s.byTab
      return { byTab }
    }),
  edit: (tabId) => set({ editing: tabId })
}))

// A closed tab takes its window with it.
useUi.subscribe((s, prev) => {
  if (s.tabs === prev.tabs) return
  const { byTab, editing } = useChangeWindow.getState()
  const open = new Set(s.tabs.map((t) => t.tabId))
  const gone = Object.keys(byTab).filter((id) => !open.has(id))
  for (const id of gone) useChangeWindow.getState().clear(id)
  if (editing && !open.has(editing)) useChangeWindow.getState().edit(null)
})
