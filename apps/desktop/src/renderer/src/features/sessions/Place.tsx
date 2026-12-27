import { cn } from '../../design'
import { endpointOf, viaJump } from '../../lib/endpoint'
import { placeOf } from '../../lib/places'
import { endpoint } from '../../lib/quickconnect'
import { baseTitle } from '../../lib/tab-title'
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

/**
 * Where an open tab's device is, when its name alone does not say: another session has it, or the tab is on
 * an old address. A quick connection says its address when a saved session, or a quick one to elsewhere, shows the same name.
 */
export function placeOfTab(s: Pick<ReturnType<typeof useUi.getState>, 'tabs' | 'sessions' | 'folders' | 'quick'>, tabId: string | undefined): string | undefined {
  const tab = tabId ? s.tabs.find((t) => t.tabId === tabId) : undefined
  if (!tab) return undefined
  const q = s.quick.find((x) => x.id === tab.sessionId)
  if (!q) return placeOf(tab.sessionId, s.sessions, s.folders, tab)
  const name = baseTitle(tab.title)
  const taken = s.sessions.some((x) => x.name === name || x.name === q.name) || s.tabs.some((t) => {
    const other = t.tabId !== tab.tabId && baseTitle(t.title) === name ? s.quick.find((x) => x.id === t.sessionId) : undefined
    return !!other && endpointOf(other) !== endpointOf(q)
  })
  return taken ? endpoint(q) + viaJump(q, s.sessions) : undefined
}

/** A place beside a name, muted and cut at its end. */
export function PlaceText({ place, className }: { place: string | undefined; className?: string }): React.JSX.Element | null {
  return place ? <span data-place className={cn('min-w-0 max-w-[50%] shrink truncate text-2xs text-fg-subtle', className)} title={place}>{place}</span> : null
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
    return tab ? placeOfTab(s, tabId) : placeOf(sessionId, s.sessions, s.folders)
  })
  return <PlaceText place={place} className={className} />
}
