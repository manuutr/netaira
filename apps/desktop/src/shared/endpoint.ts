import type { Session } from './types'

/**
 * Where a session connects: protocol, host, port, user and jump chain. A tab remembers the endpoint
 * it was opened with; once the saved session is edited to point elsewhere, that tab is no longer
 * "the open connection" to it (openSession opens a new tab instead of focusing the stale one).
 */
export const endpointOf = (s: Pick<Session, 'protocol' | 'host' | 'port' | 'username' | 'options'>): string =>
  JSON.stringify([s.protocol, s.host, s.port ?? null, s.username ?? '', s.options?.ssh?.jump ?? []])
