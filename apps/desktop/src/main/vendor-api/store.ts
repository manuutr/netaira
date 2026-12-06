import type { SecretCipher } from '../db/repo'
import type { FortiApiInfo } from '@shared/vendor-api'

export type { FortiApiInfo }

/**
 * Per-session FortiOS API access: the HTTPS port, the trusted certificate pin and the API token.
 *
 * One settings row holds every session's entry (so a session-only vault can drop every token at
 * once). The token is AES-GCM under the data key with the session id in the AAD, so a sealed token
 * copied to another session's entry does not decrypt. It is decrypted only in main, only for a
 * request to that session's own host and pinned certificate, and never returned over IPC.
 */

/** Where one vendor's entries live: the settings row and the AAD label of its tokens. */
export interface VendorNs {
  key: string
  aad: string
}
export const FORTIOS_NS: VendorNs = { key: 'vendor_api_fortios', aad: 'fortios_api_token' }
/** PAN-OS keys: their own row and AAD, so a FortiOS token never decrypts as a PAN-OS key. */
export const PANOS_NS: VendorNs = { key: 'vendor_api_panos', aad: 'panos_api_key' }

interface Entry {
  port: number
  pin: string
  /** base64 of the sealed token. */
  token?: string
  /** When the certificate was trusted (epoch ms). */
  pinnedAt: number
}


interface SettingsRepo {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string | null): void
}

export class FortiApiStore {
  constructor(
    private readonly repo: SettingsRepo,
    private readonly cipher: SecretCipher,
    private readonly ns: VendorNs = FORTIOS_NS
  ) {}

  private aad(sessionId: string): string {
    return `setting:${this.ns.aad}:${sessionId}`
  }

  private all(): Record<string, Entry> {
    const raw = this.repo.getSetting(this.ns.key)
    if (!raw) return {}
    try {
      const j = JSON.parse(raw) as unknown
      return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, Entry>) : {}
    } catch {
      return {}
    }
  }

  private write(m: Record<string, Entry>): void {
    this.repo.setSetting(this.ns.key, Object.keys(m).length ? JSON.stringify(m) : null)
  }

  info(sessionId: string): FortiApiInfo | null {
    const e = this.all()[sessionId]
    return e ? { port: e.port, pin: e.pin, pinnedAt: e.pinnedAt, hasToken: !!e.token } : null
  }

  /** Ready for a request: a pin and a token. */
  configured(sessionId: string): boolean {
    const e = this.all()[sessionId]
    return !!(e?.pin && e.token)
  }

  /**
   * Save the port and the pin the user trusted, and a newly typed token. `token` undefined keeps the
   * saved one; a new pin with no token at all is allowed (the token can come later).
   */
  async save(sessionId: string, v: { port: number; pin: string; token?: string }, at = Date.now()): Promise<FortiApiInfo> {
    const sealed = v.token ? (await this.cipher.encrypt(Buffer.from(v.token, 'utf8'), this.aad(sessionId))).toString('base64') : undefined
    const m = this.all()
    const prev = m[sessionId]
    m[sessionId] = { port: v.port, pin: v.pin, pinnedAt: prev?.pin === v.pin ? prev.pinnedAt : at, ...((sealed ?? prev?.token) ? { token: sealed ?? prev!.token } : {}) }
    this.write(m)
    return this.info(sessionId)!
  }

  async token(sessionId: string): Promise<string | undefined> {
    const enc = this.all()[sessionId]?.token
    return enc ? (await this.cipher.decrypt(Buffer.from(enc, 'base64'), this.aad(sessionId))).toString('utf8') : undefined
  }

  forget(sessionId: string): void {
    const m = this.all()
    if (!(sessionId in m)) return
    delete m[sessionId]
    this.write(m)
  }

  /** Entries of sessions that no longer exist (deleted sessions). */
  prune(exists: (sessionId: string) => boolean): void {
    const m = this.all()
    let changed = false
    for (const id of Object.keys(m))
      if (!exists(id)) {
        delete m[id]
        changed = true
      }
    if (changed) this.write(m)
  }

  /** Session-only vault start: tokens saved last run are under a key that no longer exists. */
  dropEphemeralTokens(): void {
    const m = this.all()
    for (const e of Object.values(m)) delete e.token
    this.write(m)
  }
}
