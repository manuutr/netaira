import type { PanosApiCert, PanosApiCheck, PanosApiInfo } from '@shared/vendor-api'
import { pinnedGet, probeCert, type GetOptions, type GetResult, type PeerCert, type Target } from '../controllers/pinned-https'
import { buildPanosRequest } from './panos'
import { child, parseXml } from './xml'
import type { FortiApiStore } from './store'

/**
 * Setting up PAN-OS XML API access for one saved session, from its Edit dialog. The same steps as
 * FortiOS (service.ts): `probe` reads the certificate of the session's own host and sends nothing;
 * `save` refuses a pin it did not just show, then checks the key with one `show system info` before
 * anything is stored. The host always comes from the saved session, never from the renderer.
 */

const PROBE_TTL_MS = 10 * 60_000
const TIMEOUT_MS = 10_000

interface SessionLookup {
  getSession(id: string): { id: string; host: string; platform: string } | undefined
}

export class PanosApiService {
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
    if (s.platform !== 'panos') throw new Error('PAN-OS API access is for Palo Alto firewall sessions (platform PAN-OS)')
    return s
  }

  info(sessionId: string): PanosApiInfo | null {
    return this.store.info(sessionId)
  }

  async probe(sessionId: string, port: number): Promise<PanosApiCert> {
    const s = this.session(sessionId)
    const c = await this.net.probe({ host: s.host, port, timeoutMs: TIMEOUT_MS })
    this.probed.set(sessionId, { pin: c.pin, port, at: this.now() })
    const saved = this.store.info(sessionId)
    return { pin: c.pin, fingerprint256: c.fingerprint256, subject: c.subject, issuer: c.issuer, validTo: c.validTo, selfSigned: c.selfSigned, matchesSaved: saved ? saved.pin === c.pin : null }
  }

  async save(req: { sessionId: string; port: number; pin: string; token?: string }): Promise<{ info: PanosApiInfo; check: PanosApiCheck }> {
    const s = this.session(req.sessionId)
    const saved = this.store.info(req.sessionId)
    const p = this.probed.get(req.sessionId)
    const fresh = p && p.pin === req.pin && p.port === req.port && this.now() - p.at < PROBE_TTL_MS
    const unchanged = saved && saved.pin === req.pin && saved.port === req.port
    if (!fresh && !unchanged) throw new Error('Show the device certificate again and compare it before trusting it')
    // A new certificate gets the key typed again: the saved one never goes to a key it was not trusted with.
    if (saved && saved.pin !== req.pin && !req.token?.trim()) throw new Error('The certificate is not the one you trusted before: enter the API key again to trust the new one')
    const token = req.token?.trim() || (await this.store.token(req.sessionId))
    if (!token) throw new Error('Enter the API key from the firewall (type=keygen)')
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

  private async check(host: string, port: number, pin: string, key: string): Promise<PanosApiCheck & { error: string }> {
    let r: GetResult
    try {
      r = await this.net.get({ host, port, pin, path: buildPanosRequest('system_info', {}).path, headers: { 'X-PAN-KEY': key, Accept: 'application/xml' }, maxBytes: 256 * 1024, timeoutMs: TIMEOUT_MS })
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
    if (r.status === 401 || r.status === 403) return { ok: false, error: `The firewall refused the API key (HTTP ${r.status}). Check the key, and that the admin's role allows XML API operational requests.` }
    let doc
    try {
      doc = parseXml(r.body)
    } catch {
      return { ok: false, error: `The answer is not PAN-OS XML (HTTP ${r.status}). Is this the HTTPS management port of a Palo Alto firewall?` }
    }
    if (doc.name !== 'response' || doc.attrs.status !== 'success') {
      const why = (child(doc, 'msg') ?? child(doc, 'result'))?.children.map((c) => c.text.trim()).join(' ') || child(doc, 'msg')?.text.trim() || ''
      return { ok: false, error: `The firewall refused the request${why ? `: ${why.slice(0, 200)}` : ''}. Check the key and the admin role (XML API, operational requests).` }
    }
    const sys = child(child(doc, 'result'), 'system')
    const f = (n: string) => child(sys, n)?.text.trim() || undefined
    return { ok: true, error: '', hostname: f('hostname'), model: f('model'), version: f('sw-version'), serial: f('serial') }
  }
}
