import type { Session } from '@shared/types'
import { endpointOf } from '@shared/endpoint'

export { endpointOf }

/** Whether a tab is still a connection to where its session points: not one opened before the session was edited. */
export const pointsAt = (tab: { endpoint?: string }, s: Parameters<typeof endpointOf>[0]): boolean => tab.endpoint === undefined || tab.endpoint === endpointOf(s)

/** Reached through a jump host: its address may be another network's, so it is not the same device as that address from here. */
export const behindJump = (s: Pick<Session, 'protocol' | 'options'>): boolean => s.protocol === 'ssh' && !!s.options?.ssh?.jump?.length
