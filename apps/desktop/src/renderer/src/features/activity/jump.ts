import type { ActivityItem } from '../../lib/activity'
import { nextNeed } from '../../lib/activity'
import { announce } from '../a11y/LiveRegion'
import { terminals } from '../../lib/terminals'
import { useUi } from '../../store'
import { selectDeviceChat } from '../ai/workspace-chat'
import { openDevice } from '../device/store'
import { useFleet } from '../fleet/store'
import { activityNow, clearFinished, openActivity } from './store'

/** Two frames: the tab, the panel and the card mount before focus moves. */
const afterPaint = (f: () => void) => requestAnimationFrame(() => requestAnimationFrame(f))

/**
 * Go to where an activity row happened: its tab, then the card or panel that shows it. It only
 * navigates. It never approves, rejects, confirms or rolls back anything, and it never focuses a
 * button that would: an approval lands on the card itself, so Enter there does nothing.
 */
export function jumpTo(item: Pick<ActivityItem, 'kind' | 'tabId' | 'targetId'>): void {
  openActivity(false)
  const ui = useUi.getState()
  if (item.kind === 'fleet') {
    clearFinished((e) => e.kind === 'fleet')
    useFleet.getState().show()
    return
  }
  const tabId = item.tabId
  if (!tabId || !ui.tabs.some((t) => t.tabId === tabId)) return
  ui.activate(tabId)
  clearFinished((e) => e.tabId === tabId && e.kind === item.kind)
  switch (item.kind) {
    case 'approval':
    case 'confirm':
    case 'answer':
    case 'working': {
      selectDeviceChat()
      ui.set({ aiOpen: true })
      afterPaint(() => {
        const card = item.targetId ? document.querySelector<HTMLElement>(`[data-proposal-id="${CSS.escape(item.targetId)}"]`) : null
        if (card) {
          card.scrollIntoView({ block: 'start' })
          card.focus({ preventScroll: true })
        } else terminals.get(tabId)?.focus()
      })
      return
    }
    case 'watch':
      openDevice('watch', tabId)
      return
    default:
      afterPaint(() => terminals.get(tabId)?.focus())
  }
}

/** `activity.next`: the next row that needs you, after the focused tab's. */
export function jumpNext(): void {
  const next = nextNeed(activityNow().needs, useUi.getState().activeTabId)
  if (!next) return announce('Nothing needs you')
  announce(`${next.name}: ${next.verb}`)
  jumpTo(next)
}
