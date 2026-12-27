import { cn } from '../../design'
import { placeOf } from '../../lib/places'
import { useUi } from '../../store'

/** Beside a device's name in a list of targets: where it is, only when another session has the same name. */
export function Place({ sessionId, className }: { sessionId: string | undefined; className?: string }): React.JSX.Element | null {
  const place = useUi((s) => (sessionId ? placeOf(sessionId, s.sessions, s.folders) : undefined))
  return place ? <span data-place className={cn('min-w-0 max-w-[40%] shrink truncate text-2xs text-fg-subtle', className)} title={place}>{place}</span> : null
}
