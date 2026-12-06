/** Network controllers Aira may ask read-only questions (main/controllers). Secrets never cross IPC. */
export type ControllerKind = 'catalyst-center' | 'apic' | 'meraki'

export const CONTROLLER_LABEL: Record<ControllerKind, string> = { 'catalyst-center': 'Catalyst Center', apic: 'Cisco APIC', meraki: 'Meraki' }

/**
 * Meraki Dashboard API hosts: the global cloud and the country dashboards Cisco documents. The host
 * is one of these, never typed: the API key goes only to Meraki's own cloud, checked by the public CA
 * chain (its certificate rotates, so it is not pinned).
 */
export const MERAKI_HOSTS = {
  global: 'api.meraki.com',
  canada: 'api.meraki.ca',
  china: 'api.meraki.cn',
  india: 'api.meraki.in',
  fedramp: 'api.gov-meraki.com'
} as const
export type MerakiRegion = keyof typeof MERAKI_HOSTS
/** The host for a region, or undefined for anything that is not one (a tampered settings row). */
export const merakiHost = (region: unknown): string | undefined =>
  typeof region === 'string' && Object.prototype.hasOwnProperty.call(MERAKI_HOSTS, region) ? MERAKI_HOSTS[region as MerakiRegion] : undefined
export const MERAKI_REGION_LABEL: Record<MerakiRegion, string> = { global: 'Global (api.meraki.com)', canada: 'Canada', china: 'China', india: 'India', fedramp: 'US FedRAMP' }

/** The one organization and network a saved Meraki entry is scoped to (chosen in Settings). */
export interface MerakiScope {
  region: MerakiRegion
  orgId: string
  orgName: string
  networkId: string
  networkName: string
}

/** An organization or network the user picks from in Settings (never offered to the model). */
export interface MerakiChoice {
  id: string
  name: string
}

export interface ControllerInfo {
  id: string
  kind: ControllerKind
  name: string
  host: string
  port: number
  /** A password credential profile (username and password, or a 1Password reference). */
  credentialId: string
  /** "SHA256:…" of the trusted certificate's public key. Empty for Meraki (public CA chain instead). */
  pin: string
  pinnedAt: number
  /** Meraki only: the organization and network every question is scoped to. */
  meraki?: MerakiScope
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
  /** The pin `probe` just showed (or the saved one, unchanged). Empty for Meraki. */
  pin: string
  /** Meraki only (host and port then come from the region). */
  meraki?: MerakiScope
}

/** What the login check read (release, user). */
export interface ControllerCheck {
  ok: boolean
  detail?: string
}
