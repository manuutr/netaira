/** FortiOS REST API access for one saved session (main/vendor-api). The token itself never crosses IPC. */
export interface FortiApiInfo {
  port: number
  /** "SHA256:…" of the trusted certificate's public key. */
  pin: string
  pinnedAt: number
  hasToken: boolean
}

/** The certificate the device presented, for the user to compare before trusting it. */
export interface FortiApiCert {
  pin: string
  /** Colon-hex SHA-256 of the certificate (what FortiOS and browsers show). */
  fingerprint256: string
  subject: string
  issuer: string
  validTo: string
  selfSigned: boolean
  /** null: nothing trusted yet; false: differs from the trusted one. */
  matchesSaved: boolean | null
}

/** What the token check read from `monitor/system/status`. */
export interface FortiApiCheck {
  ok: boolean
  hostname?: string
  model?: string
  version?: string
  build?: string
  serial?: string
}

export const FORTI_API_DEFAULT_PORT = 443
