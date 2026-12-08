import { create } from 'zustand'
import type { MultiCheckEvent, MultiCheckPick, MultiCheckState } from '@shared/device-reads'
import type { TargetSpec } from '@shared/productivity'

/**
 * Check these devices…: the window's view of its multi-device check. Main holds the check and
 * its snapshots (one per window); this mirrors it from the call results and `multicheck:event`.
 */
interface MultiCheckUi {
  open: boolean
  /** Picking devices and checks, or the check itself. */
  step: 'pick' | 'check'
  picked: Required<TargetSpec>
  pick: MultiCheckPick | null
  state: MultiCheckState | null
  show: (picked?: TargetSpec) => void
  close: () => void
}

const empty = (): Required<TargetSpec> => ({ tabs: [], sessions: [], folders: [], tags: [] })

export const useMultiCheck = create<MultiCheckUi>((set, get) => ({
  open: false,
  step: 'pick',
  picked: empty(),
  pick: null,
  state: null,
  show: (picked) => {
    // A check in memory is shown first: its snapshots are what the engineer came back for.
    // New picks wait on the pick step (New check), until a new Take before replaces it.
    set({ open: true, ...(picked ? { picked: { ...empty(), ...picked } } : {}), step: get().state ? 'check' : 'pick' })
    void window.netaira.multiCheck.state().then((state) => {
      if (state) set({ state, ...(get().state ? {} : { step: 'check' }) })
    }, () => undefined)
  },
  close: () => set({ open: false })
}))

/** Apply one event of this window's check (others, from a check since replaced, are dropped). */
export function applyEvent(e: MultiCheckEvent): void {
  const s = useMultiCheck.getState().state
  if (!s || s.id !== e.id) return
  const next: MultiCheckState = { ...s }
  if (e.device) next.devices = s.devices.map((d) => (d.sessionId === e.device!.sessionId ? e.device! : d))
  if (e.running !== undefined) {
    next.running = e.running
    // A before run that ended (or a retry before any compare) is the before time.
    if (e.running === null && s.running && s.comparedAt === undefined) next.beforeAt = Date.now()
  }
  if (e.comparedAt !== undefined) next.comparedAt = e.comparedAt
  useMultiCheck.setState({ state: next })
}

let subscribed = false
export function subscribeMultiCheck(): void {
  if (subscribed) return
  subscribed = true
  window.netaira.multiCheck.onEvent(applyEvent)
}
