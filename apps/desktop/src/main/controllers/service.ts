import { merakiHost, type ControllerCert, type ControllerCheck, type ControllerInfo, type ControllerInput, type MerakiChoice, type MerakiRegion } from '@shared/controllers'
import { apicLogin, catalystLogin, type Send } from './clients'
import { pinnedRequest, probeCert, type GetOptions, type GetResult, type PeerCert, type Target } from './pinned-https'
import { caGet, type CaRequest, type CaResult } from './ca-https'
import { merakiCheckScope, merakiKey, merakiNetworks, merakiOrganizations, type MerakiSend } from './meraki'
import type { ControllerStore } from './store'

/**
 * Saving a controller from Settings: `probe` reads its certificate (sends nothing), the user
 * compares the SHA-256 fingerprint with the one their browser shows, and `save` refuses a pin it
 * did not just show, then logs in once with the credential profile before anything is stored.
 */
const PROBE_TTL_MS = 10 * 60_000
const TIMEOUT_MS = 15_000

export interface ControllerServiceDeps {
  store: ControllerStore
  credential: (id: string) => Promise<{ username: string; password: string }>
  net?: { probe: (t: Target) => Promise<PeerCert>; request: (o: GetOptions) => Promise<GetResult>; caGet?: (o: CaRequest) => Promise<CaResult> }
  now?: () => number
}

/** host[:port] or an https:// URL → host and port. */
export function parseTarget(host: string, port: number): { host: string; port: number } {
  const raw = host.trim()
  let h = raw
  let p = port
  if (/^https?:\/\//i.test(raw)) {
    const u = new URL(raw)
    if (u.protocol !== 'https:') throw new Error('Controllers are reached over HTTPS')
    h = u.hostname.replace(/^\[|\]$/g, '')
    if (u.port) p = Number(u.port)
  }
  if (!h || /[\s/?#@]/.test(h)) throw new Error('Enter the controller host name or address')
  if (!(p > 0 && p < 65536)) throw new Error('Enter a port from 1 to 65535')
  return { host: h, port: p }
}

export class ControllerService {
  private probed = new Map<string, { pin: string; at: number }>()
  private readonly net: NonNullable<ControllerServiceDeps['net']>
  private readonly now: () => number

  constructor(private readonly d: ControllerServiceDeps) {
    this.net = d.net ?? { probe: probeCert, request: pinnedRequest }
    this.now = d.now ?? Date.now
  }

  list(): ControllerInfo[] {
    return this.d.store.list()
  }

  async probe(host: string, port: number): Promise<ControllerCert> {
    const t = parseTarget(host, port)
    const c = await this.net.probe({ ...t, timeoutMs: TIMEOUT_MS })
    this.probed.set(`${t.host}:${t.port}`, { pin: c.pin, at: this.now() })
    return { pin: c.pin, fingerprint256: c.fingerprint256, subject: c.subject, issuer: c.issuer, validTo: c.validTo, selfSigned: c.selfSigned }
  }

  /**
   * Meraki, Settings only: the key's organizations, then one organization's networks, for the user
   * to pick the one network Aira may ask about. Never offered to the model.
   */
  async merakiOrgs(region: MerakiRegion, credentialId: string): Promise<MerakiChoice[]> {
    return merakiOrganizations(await this.merakiSend(region, credentialId))
  }

  async merakiNetworks(region: MerakiRegion, credentialId: string, orgId: string): Promise<MerakiChoice[]> {
    return merakiNetworks(await this.merakiSend(region, credentialId), orgId)
  }

  private async merakiSend(region: MerakiRegion, credentialId: string): Promise<MerakiSend> {
    const host = merakiHost(region)
    if (!host) throw new Error('Choose a Meraki region')
    const key = merakiKey((await this.d.credential(credentialId)).password)
    return async (path) => {
      const r = await (this.net.caGet ?? caGet)({ host, path, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, maxBytes: 2 * 1024 * 1024, timeoutMs: TIMEOUT_MS })
      return { status: r.status, body: r.body }
    }
  }

  private async saveMeraki(input: ControllerInput, name: string): Promise<{ info: ControllerInfo; check: ControllerCheck }> {
    const m = input.meraki
    if (!m) throw new Error('Choose the Meraki organization and network')
    const host = merakiHost(m.region)
    if (!host) throw new Error('Choose a Meraki region')
    const networkName = await merakiCheckScope(await this.merakiSend(m.region, input.credentialId), m)
    const info = this.d.store.save({ id: input.id, kind: 'meraki', name, host, port: 443, credentialId: input.credentialId, pin: '', meraki: { ...m, networkName } })
    return { info, check: { ok: true, detail: `The key reads ${networkName}` } }
  }

  async save(input: ControllerInput): Promise<{ info: ControllerInfo; check: ControllerCheck }> {
    if (input.kind === 'meraki') {
      const name = input.name.trim()
      if (!name || name.length > 60) throw new Error('Give the controller a name (up to 60 characters)')
      if (this.d.store.list().some((c) => c.name === name && c.id !== input.id)) throw new Error(`A controller named ${name} already exists`)
      if (input.id && !this.d.store.get(input.id)) throw new Error('No such controller')
      return this.saveMeraki(input, name)
    }
    const t = parseTarget(input.host, input.port)
    const name = input.name.trim()
    if (!name || name.length > 60) throw new Error('Give the controller a name (up to 60 characters)')
    if (this.d.store.list().some((c) => c.name === name && c.id !== input.id)) throw new Error(`A controller named ${name} already exists`)
    const prev = input.id ? this.d.store.get(input.id) : undefined
    if (input.id && !prev) throw new Error('No such controller')
    const p = this.probed.get(`${t.host}:${t.port}`)
    const fresh = p && p.pin === input.pin && this.now() - p.at < PROBE_TTL_MS
    const unchanged = prev && prev.pin === input.pin && prev.host === t.host && prev.port === t.port
    if (!fresh && !unchanged) throw new Error('Show the controller certificate again and compare it before trusting it')
    const cred = await this.d.credential(input.credentialId)
    const send: Send = async (method, path, opts = {}) => {
      const r = await this.net.request({ ...t, pin: input.pin, method, path, body: opts.body, headers: { Accept: 'application/json', ...opts.headers }, maxBytes: 256 * 1024, timeoutMs: TIMEOUT_MS })
      return { status: r.status, body: r.body }
    }
    if (input.kind === 'apic') await apicLogin(send, cred.username, cred.password)
    else await catalystLogin(send, cred.username, cred.password)
    this.probed.delete(`${t.host}:${t.port}`)
    const info = this.d.store.save({ id: input.id, kind: input.kind, name, host: t.host, port: t.port, credentialId: input.credentialId, pin: input.pin })
    return { info, check: { ok: true, detail: `Logged in as ${cred.username}` } }
  }

  remove(id: string): void {
    this.d.store.remove(id)
  }
}
