import type { Session } from '@shared/types'

/**
 * Where a session connects: protocol, host, port, user and jump chain. A tab remembers the endpoint
 * it was opened with; once the saved session is edited to point elsewhere, that tab is no longer
 * "the open connection" to it (openSession opens a new tab instead of focusing the stale one).
 */
export const endpointOf = (s: Pick<Session, 'protocol' | 'host' | 'port' | 'username' | 'options'>): string =>
  JSON.stringify([s.protocol, s.host, s.port ?? null, s.username ?? '', s.options?.ssh?.jump ?? []])

/** Whether a tab is still a connection to where its session points: not one opened before the session was edited. */
export const pointsAt = (tab: { endpoint?: string }, s: Parameters<typeof endpointOf>[0]): boolean => tab.endpoint === undefined || tab.endpoint === endpointOf(s)

/** Reached through a jump host: its address may be another network's, so it is not the same device as that address from here. */
export const behindJump = (s: Pick<Session, 'protocol' | 'options'>): boolean => s.protocol === 'ssh' && !!s.options?.ssh?.jump?.length
