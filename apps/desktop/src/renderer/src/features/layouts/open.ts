import type { SavedLayout } from '@shared/ux'
import type { Session } from '@shared/types'
import { holdConnect, isHeld, releaseConnect } from '../../lib/connect-gate'
import { toast } from '../../lib/notify'
import { connectOrder, nameList, planOpen } from '../../lib/saved-layouts'
import { useUi } from '../../store'
import { openUnlock, quietUnlockRequests, UNLOCK_CLOSED } from '../vault/UnlockDialog'
import { useLayouts } from './store'

/**
 * Opening a layout without a login storm (docs/guide/terminal.md, Layouts):
 *
 * 1. Every new terminal is held before it mounts (lib/connect-gate).
 * 2. A locked master-password vault is unlocked once, up front, when any pane needs a stored
 *    credential. "Continue without" also counts for the rest of this layout: the other panes do
 *    not ask again (their devices prompt as usual).
 * 3. The focused pane of the active tab connects first. The others follow one at a time, a short
 *    gap apart, once the first has finished connecting (or after FIRST_WAIT_MS). A held pane the
 *    user focuses connects at once.
 */
export const STAGGER_MS = 350
export const FIRST_WAIT_MS = 8_000

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** A credential stored in the vault is needed by this session or one of its jump hosts. */
function needsVault(s: Session, all: Session[], depth = 0): boolean {
  if (s.credentialId) return true
  if (depth > 4) return false
  return (s.options.ssh?.jump ?? []).some((id) => {
    const j = all.find((x) => x.id === id)
    return !!j && needsVault(j, all, depth + 1)
  })
}

/** Ask for the master password once; resolves when unlocked or the dialog is closed. True when still locked. */
async function unlockOnce(sessionIds: string[]): Promise<boolean> {
  const { vault, sessions } = useUi.getState()
  if (!vault || vault.mode !== 'master' || !vault.locked) return false
  if (!sessionIds.some((id) => { const s = sessions.find((x) => x.id === id); return !!s && needsVault(s, sessions) })) return false
  await new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      off()
      window.removeEventListener(UNLOCK_CLOSED, finish)
      resolve()
    }
    const off = useUi.subscribe((s) => {
      if (!s.vault?.locked) finish()
    })
    window.addEventListener(UNLOCK_CLOSED, finish)
    openUnlock()
  })
  return !!useUi.getState().vault?.locked
}

/** Release held terminals in order: the first, then (once it settled) the rest with a gap. */
async function releaseInOrder(order: string[], declined: boolean): Promise<void> {
  if (!order.length) return
  // The user focusing a waiting pane does not wait for its turn.
  const offFocus = useUi.subscribe((s) => {
    if (s.activeTabId && isHeld(s.activeTabId)) releaseConnect(s.activeTabId)
  })
  const quiet = () => declined && quietUnlockRequests(Date.now() + 20_000)
  try {
    quiet()
    const [first, ...rest] = order
    releaseConnect(first!)
    const start = Date.now()
    while (Date.now() - start < FIRST_WAIT_MS) {
      const t = useUi.getState().tabs.find((x) => x.tabId === first)
      if (!t || t.state !== 'connecting') break
      await delay(100)
    }
    for (const id of rest) {
      if (!isHeld(id)) continue
      await delay(STAGGER_MS)
      quiet()
      releaseConnect(id)
    }
  } finally {
    offFocus()
    // Anything still held (the loop threw) must not wait forever.
    for (const id of order) releaseConnect(id)
  }
}

/** Open a saved layout's tabs after the ones already open. */
export async function openSavedLayout(layout: SavedLayout): Promise<void> {
  const ui = useUi.getState()
  const plan = planOpen(layout, (id) => ui.sessions.some((s) => s.id === id))
  if (plan.missing.length) {
    const one = plan.missing.length === 1
    toast(`Skipped ${nameList(plan.missing)}`, { description: `${one ? 'This session was' : 'These sessions were'} deleted after the layout ${layout.name} was saved.` })
  }
  if (!plan.tabs.length) {
    toast(`Could not open layout ${layout.name}`, { description: 'None of its sessions exist any more.' })
    return
  }
  if (useLayouts.getState().lastId !== layout.id) void useLayouts.getState().write((cur) => (cur.items.some((l) => l.id === layout.id) ? { ...cur, lastId: layout.id } : null))
  const groups = ui.openLayout(plan.tabs, plan.active, holdConnect)
  const order = connectOrder(groups, Math.min(plan.active, groups.length - 1))
  const sessionIds = [...new Set(order.map((id) => useUi.getState().tabs.find((t) => t.tabId === id)?.sessionId).filter((x): x is string => !!x))]
  let declined = false
  try {
    declined = await unlockOnce(sessionIds)
  } finally {
    await releaseInOrder(order, declined)
  }
}

/** "Reopen last layout on launch": main answers once per app run, and only with the setting on. */
export async function openLaunchLayout(): Promise<void> {
  const layout = await window.netaira.ux.layouts.launch().catch(() => null)
  if (layout && useUi.getState().tabs.length === 0) await openSavedLayout(layout)
}
