import { cn } from '../../design'
import { placeOf } from '../../lib/places'
import { useUi } from '../../store'
import { DeviceName } from './DeviceName'

/** A device's name in a narrow row that also says where it is: it keeps its own width, up to 45 % of the row, and what is beside it gives way. */
export function RowName({ name }: { name: string }): React.JSX.Element {
  return (
    <span className="flex flex-1" style={{ minWidth: `min(45%, ${name.length + 1}ch)` }}>
      <DeviceName className="min-w-0 flex-1" name={name} title={name} />
    </span>
  )
}

/** Where an open tab's device is, when its name alone does not say (another session has it, or the tab is on an old address). */
export function placeOfTab(s: Pick<ReturnType<typeof useUi.getState>, 'tabs' | 'sessions' | 'folders'>, tabId: string | undefined): string | undefined {
  const tab = tabId ? s.tabs.find((t) => t.tabId === tabId) : undefined
  return tab && placeOf(tab.sessionId, s.sessions, s.folders, tab)
}

/**
 * Beside a device's name in a list of targets: where it is, when another session has the same name or its
 * tab (`tabId`) is still on an old address. `host`: what the run used, for a result whose tab has closed since.
 */
export function Place({ sessionId, tabId, host, className }: { sessionId: string | undefined; tabId?: string; host?: string; className?: string }): React.JSX.Element | null {
  const place = useUi((s) => {
    if (!sessionId) return undefined
    const tab = tabId ? s.tabs.find((t) => t.tabId === tabId) : undefined
    if (tabId && !tab && host && s.sessions.some((x) => x.id === sessionId && x.host !== host)) return host
    return placeOf(sessionId, s.sessions, s.folders, tab)
  })
  return place ? <span data-place className={cn('min-w-0 max-w-[50%] shrink truncate text-2xs text-fg-subtle', className)} title={place}>{place}</span> : null
}
