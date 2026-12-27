import type { Session } from '@shared/types'
import { endpointOf } from '@shared/endpoint'
import { isProduction } from '@shared/environment'
import { endpoint } from './quickconnect'

export { endpointOf }

/** Whether a tab is still a connection to where its session points: not one opened before the session was edited. */
export const pointsAt = (tab: { endpoint?: string }, s: Parameters<typeof endpointOf>[0]): boolean => tab.endpoint === undefined || tab.endpoint === endpointOf(s)

/**
 * Whether this tab only reads because of Production, as main decides it (asOpen in main/host/client): the
 * session is tagged, or was edited to another device while this tab stays on the tagged one.
 */
export const productionTab = (tab: { endpoint?: string; production?: boolean } | null | undefined, s: Session | null | undefined): boolean =>
  isProduction(s) || (!!s && !!tab?.production && !pointsAt(tab, s))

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

/**
 * What to say of a tab whose session was edited since it connected: where it still is, and whether that
 * is another address (host, port or protocol) or only another user or jump host. Null while they agree.
 */
export function editedSince(tab: { endpoint?: string }, s: Session, sessions: readonly Named[]): { from: string; to: string; moved: boolean } | null {
  if (pointsAt(tab, s)) return null
  const [protocol, host, port, username, jump] = JSON.parse(tab.endpoint!) as [Session['protocol'], string, number, string, string[]]
  // The protocol only when it is what changed: the rest of the app shows addresses without it.
  const as = (p: Session['protocol']) => (protocol === s.protocol ? '' : `${p}://`)
  return {
    from: as(protocol) + endpoint({ protocol, host, port, username }) + viaJump({ protocol, options: { ssh: { jump } } } as Pick<Session, 'protocol' | 'options'>, sessions),
    to: as(s.protocol) + endpoint(s) + viaJump(s, sessions),
    moved: protocol !== s.protocol || host !== s.host || port !== s.port
  }
}
