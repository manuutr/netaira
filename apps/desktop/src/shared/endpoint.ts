import type { Session } from './types'

/**
 * Where a session connects: protocol, host, port, user and jump chain. A tab remembers the endpoint
 * it was opened with; once the saved session is edited to point elsewhere, that tab is no longer
 * "the open connection" to it (openSession opens a new tab instead of focusing the stale one).
 */
export const endpointOf = (s: Pick<Session, 'protocol' | 'host' | 'port' | 'username' | 'options'>): string =>
  JSON.stringify([s.protocol, s.host, s.port ?? null, s.username ?? '', s.options?.ssh?.jump ?? []])

/**
 * Which device that is: the endpoint, where its jump hosts are and the user signed in as (some access
 * gateways pick the device by it), which a shared credential can set for the session. What was approved for one is not run on another, even one with the same hostname.
 */
export const deviceAt = (t: { session: Parameters<typeof endpointOf>[0]; hops?: string; login?: string }): string =>
  `${endpointOf(t.session)} ${t.hops ?? ''} ${t.login ?? t.session.username ?? ''}`
/** The user a session signs in as: its credential's, when that names one. */
export const loginOf = (s: { username: string }, credential: { username: string } | undefined): string => credential?.username || s.username
/** Where jump hosts are and who signs in on them, in order: `deviceAt`'s `hops`. */
export const hopsOf = (jump: readonly { host: string; port: number; username: string }[]): string => jump.map((j) => `${j.username}@${j.host}:${j.port}`).join(' ')

/**
 * A session as a tab opened at `endpoint` has it: everything as saved now, but the address, user and jump
 * hosts the tab really uses. For what is said or recorded of an open tab; never to decide whether it moved.
 */
export function asConnected(s: Session, endpoint: string | undefined): Session {
  if (endpoint === undefined || endpoint === endpointOf(s)) return s
  const [protocol, host, port, username, jump] = JSON.parse(endpoint) as [Session['protocol'], string, number | null, string, string[]]
  return { ...s, protocol, host, port: port ?? s.port, username, options: { ...s.options, ssh: { ...s.options?.ssh, jump } } }
}
