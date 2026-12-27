import type { Session } from '@shared/types'
import { endpointOf } from '@shared/endpoint'

export { endpointOf }

/** Whether a tab is still a connection to where its session points: not one opened before the session was edited. */
export const pointsAt = (tab: { endpoint?: string }, s: Parameters<typeof endpointOf>[0]): boolean => tab.endpoint === undefined || tab.endpoint === endpointOf(s)

/** Reached through a jump host: its address may be another network's, so it is not the same device as that address from here. */
export const behindJump = (s: Pick<Session, 'protocol' | 'options'>): boolean => s.protocol === 'ssh' && !!s.options?.ssh?.jump?.length

type Named = Pick<Session, 'id' | 'name'>
/** Names by id, once per list (the store replaces the list on every change): a palette draws a row for every session on each key. */
const names = new WeakMap<readonly Named[], Map<string, string>>()
function nameOf(id: string, sessions: readonly Named[]): string | undefined {
  let map = names.get(sessions)
  if (!map) names.set(sessions, (map = new Map(sessions.map((s) => [s.id, s.name]))))
  return map.get(id)
}

/** " via bastion", after an address that is only reached through a jump host; the same address from here is another device. */
export function viaJump(s: Pick<Session, 'protocol' | 'options'>, sessions: readonly Named[]): string {
  if (!behindJump(s)) return ''
  return ` via ${s.options.ssh!.jump!.map((id) => nameOf(id, sessions) ?? 'a jump host').join(' → ')}`
}
