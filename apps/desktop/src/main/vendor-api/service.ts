import type { FortiApiCert, FortiApiCheck, FortiApiInfo } from '@shared/vendor-api'
import { pinnedGet, probeCert, type GetOptions, type GetResult, type PeerCert, type Target } from '../controllers/pinned-https'
import type { FortiApiStore } from './store'

/**
 * Setting up FortiOS API access for one saved session, from its Edit dialog:
 *
 * 1. `probe` connects to the session's own host and port, reads the certificate and sends nothing.
 * 2. The user compares the SHA-256 fingerprint with the one their browser shows for the FortiGate's
 *    admin page, and saves with the pin they saw and a token.
 * 3. `save` refuses a pin it did not just show for that session, then checks the token with one GET
 *    of `monitor/system/status` before anything is stored.
 *
 * The host always comes from the saved session, never from the renderer.
 */

/** A shown certificate stays acceptable this long: the dialog's natural lifetime. */
const PROBE_TTL_MS = 10 * 60_000
const TIMEOUT_MS = 10_000

interface SessionLookup {
  getSession(id: string): { id: string; host: string; platform: string } | undefined
}

export class FortiApiService {
  private probed = new Map<string, { pin: string; port: number; at: number }>()

  constructor(
    private readonly store: FortiApiStore,
    private readonly sessions: SessionLookup,
    private readonly net: { probe: (t: Target) => Promise<PeerCert & { subjectName?: string }>; get: (o: GetOptions) => Promise<GetResult> } = { probe: probeCert, get: pinnedGet },
    private readonly now: () => number = Date.now
  ) {}

  private session(id: string) {
    const s = this.sessions.getSession(id)
    if (!s) throw new Error('No such session: save it first')
    if (s.platform !== 'fortios') throw new Error('FortiOS API access is for FortiGate sessions (platform FortiOS)')
    return s
  }

  info(sessionId: string): FortiApiInfo | null {
    return this.store.info(sessionId)
  }

  async probe(sessionId: string, port: number): Promise<FortiApiCert> {
    const s = this.session(sessionId)
    const c = await this.net.probe({ host: s.host, port, timeoutMs: TIMEOUT_MS })
    this.probed.set(sessionId, { pin: c.pin, port, at: this.now() })
    const saved = this.store.info(sessionId)
    return { pin: c.pin, fingerprint256: c.fingerprint256, subject: c.subject, issuer: c.issuer, validTo: c.validTo, selfSigned: c.selfSigned, matchesSaved: saved ? saved.pin === c.pin : null }
  }

  /**
   * Save access. A pin must be the one the last probe showed (or the saved one, unchanged). With a
   * token typed, the token is checked first; without one the saved token is checked against the
   * (possibly new) pin, so a save never leaves a pair that does not work unnoticed.
   */
  async save(req: { sessionId: string; port: number; pin: string; token?: string }): Promise<{ info: FortiApiInfo; check: FortiApiCheck }> {
    const s = this.session(req.sessionId)
    const saved = this.store.info(req.sessionId)
    const p = this.probed.get(req.sessionId)
    const fresh = p && p.pin === req.pin && p.port === req.port && this.now() - p.at < PROBE_TTL_MS
    const unchanged = saved && saved.pin === req.pin && saved.port === req.port
    if (!fresh && !unchanged) throw new Error('Show the device certificate again and compare it before trusting it')
    // A new certificate gets the token typed again: the saved one never goes to a key it was not trusted with.
    if (saved && saved.pin !== req.pin && !req.token?.trim()) throw new Error('The certificate is not the one you trusted before: enter the API token again to trust the new one')
    const token = req.token?.trim() || (await this.store.token(req.sessionId))
    if (!token) throw new Error('Enter the API token from the FortiGate (execute api-user generate-key)')
    const check = await this.check(s.host, req.port, req.pin, token)
    if (!check.ok) throw new Error(check.error)
    this.probed.delete(req.sessionId)
    const info = await this.store.save(req.sessionId, { port: req.port, pin: req.pin, token: req.token?.trim() || undefined })
    return { info, check }
  }

  forget(sessionId: string): void {
    this.probed.delete(sessionId)
    this.store.forget(sessionId)
  }

  private async check(host: string, port: number, pin: string, token: string): Promise<FortiApiCheck & { error: string }> {
    let r: GetResult
    try {
      r = await this.net.get({ host, port, pin, path: '/api/v2/monitor/system/status', headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, maxBytes: 256 * 1024, timeoutMs: TIMEOUT_MS })
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
    if (r.status === 401) return { ok: false, error: 'The FortiGate refused the token (HTTP 401). Check the token, and that this computer\'s address is in the API user\'s trusted hosts.' }
    if (r.status === 403) return { ok: false, error: 'The API user\'s profile does not allow reading system status (HTTP 403). Give it a read-only profile such as super_admin_readonly.' }
    if (r.status < 200 || r.status >= 300) return { ok: false, error: `The FortiGate answered HTTP ${r.status}. Is this the HTTPS admin port?` }
    let j: Record<string, unknown>
    try {
      j = JSON.parse(r.body) as Record<string, unknown>
    } catch {
      return { ok: false, error: 'The answer is not FortiOS JSON. Is this the HTTPS admin port of a FortiGate?' }
    }
    const results = (j.results && typeof j.results === 'object' ? j.results : {}) as Record<string, unknown>
    const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : undefined)
    return {
      ok: true,
      error: '',
      hostname: str(results.hostname),
      model: str(results.model_name) ?? str(results.model),
      version: str(j.version),
      build: str(j.build),
      serial: str(j.serial)
    }
  }
}
