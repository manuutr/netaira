/** Network controllers Aira may ask read-only questions (main/controllers). Secrets never cross IPC. */
export type ControllerKind = 'catalyst-center' | 'apic'

export const CONTROLLER_LABEL: Record<ControllerKind, string> = { 'catalyst-center': 'Catalyst Center', apic: 'Cisco APIC' }

export interface ControllerInfo {
  id: string
  kind: ControllerKind
  name: string
  host: string
  port: number
  /** A password credential profile (username and password, or a 1Password reference). */
  credentialId: string
  /** "SHA256:…" of the trusted certificate's public key. */
  pin: string
  pinnedAt: number
}

/** The certificate a controller presented, for the user to compare before trusting it. */
export interface ControllerCert {
  pin: string
  fingerprint256: string
  subject: string
  issuer: string
  validTo: string
  selfSigned: boolean
}

export interface ControllerInput {
  id?: string
  kind: ControllerKind
  name: string
  host: string
  port: number
  credentialId: string
  /** The pin `probe` just showed (or the saved one, unchanged). */
  pin: string
}

/** What the login check read (release, user). */
export interface ControllerCheck {
  ok: boolean
  detail?: string
}
