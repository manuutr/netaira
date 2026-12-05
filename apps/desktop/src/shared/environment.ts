import type { Session } from './types'

/**
 * A session's environment (Edit session › Environment). Tags only ever tighten policy: Production
 * makes every automated send to that session read-only (the assistant, snippets, send-to-many,
 * backups), on top of global read-only mode; Staging and Lab are labels the user and the model see.
 * Nothing here loosens a global or team setting.
 */
export const ENVIRONMENTS = ['production', 'staging', 'lab'] as const
export type SessionEnvironment = (typeof ENVIRONMENTS)[number]

export const ENVIRONMENT_LABEL: Record<SessionEnvironment, string> = { production: 'Production', staging: 'Staging', lab: 'Lab' }
/** Tree and tab badge. */
export const ENVIRONMENT_SHORT: Record<SessionEnvironment, string> = { production: 'PROD', staging: 'STG', lab: 'LAB' }

export function environmentOf(s: Pick<Session, 'options'> | null | undefined): SessionEnvironment | undefined {
  const e = s?.options?.environment
  return e && (ENVIRONMENTS as readonly string[]).includes(e) ? e : undefined
}

export const isProduction = (s: Pick<Session, 'options'> | null | undefined): boolean => environmentOf(s) === 'production'

/** Why an automated change to a Production session is refused (one wording everywhere). */
export const PRODUCTION_REASON = 'this session is tagged Production, so automated sends to it are read-only (Edit session › Environment)'
