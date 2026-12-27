import { cn } from '../../design'
import { placeOf } from '../../lib/places'
import { useUi } from '../../store'

/** Beside a device's name in a list of targets: where it is, when another session has the same name or its tab (`tabId`) is still on an old address. */
export function Place({ sessionId, tabId, className }: { sessionId: string | undefined; tabId?: string; className?: string }): React.JSX.Element | null {
  const place = useUi((s) => (sessionId ? placeOf(sessionId, s.sessions, s.folders, tabId ? s.tabs.find((t) => t.tabId === tabId) : undefined) : undefined))
  return place ? <span data-place className={cn('min-w-0 max-w-[50%] shrink truncate text-2xs text-fg-subtle', className)} title={place}>{place}</span> : null
}
