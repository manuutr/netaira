import { request as httpsRequest } from 'node:https'
import type { SecureContextOptions } from 'node:tls'
import { PinnedHttpsError } from './pinned-https'

/**
 * HTTPS to a public cloud API (Meraki Dashboard) checked by the public CA chain, not pinned.
 *
 * Meraki's certificate is a public one that Cisco rotates; pinning it like an SSH host key would
 * break on every rotation and teach people to click "trust" without looking. What protects the key
 * instead: the host is one of a fixed list in code (never typed), the chain must verify against
 * Node's bundled trust store with TLS 1.2 or later, and the host name must match. Redirects are
 * followed only to https on the same Meraki domain, at most twice; anything else fails without
 * sending the key on.
 */

export interface CaRequest {
  host: string
  /** Path and query, starting with "/". Built by the caller from a fixed catalog. */
  path: string
  headers: Record<string, string>
  maxBytes: number
  timeoutMs: number
  signal?: AbortSignal
  /** Tests only: a CA for a local stand-in. Nothing in the app sets it. */
  ca?: SecureContextOptions['ca']
  /** Tests only: the stand-in's port. */
  port?: number
}

export interface CaResult {
  status: number
  body: string
  bytes: number
  durationMs: number
  /** Retry-After in seconds, when the server sent one (429). */
  retryAfter?: number
}

const MAX_REDIRECTS = 2

/** The registrable domain a redirect may stay inside: api.meraki.com → meraki.com. */
const baseDomain = (host: string) => host.split('.').slice(-2).join('.')

function once(o: CaRequest, host: string, path: string): Promise<CaResult & { location?: string }> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new PinnedHttpsError('Cancelled', 'timeout'))
    const started = Date.now()
    let settled = false
    const done = (f: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', onAbort)
      f()
    }
    const req = httpsRequest({
      host,
      port: o.port ?? 443,
      servername: host,
      method: 'GET',
      path,
      headers: { ...o.headers, Host: host, Connection: 'close' },
      agent: false,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      ...(o.ca ? { ca: o.ca } : {})
    })
    const onAbort = () => {
      req.destroy()
      done(() => reject(new PinnedHttpsError('Cancelled', 'timeout')))
    }
    o.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      req.destroy()
      done(() => reject(new PinnedHttpsError(`No answer from ${host} within ${Math.round(o.timeoutMs / 1000)} s`, 'timeout')))
    }, o.timeoutMs)
    req.once('error', (e) => {
      const code = (e as NodeJS.ErrnoException).code ?? ''
      const cert = /CERT|SELF_SIGNED|UNABLE_TO|ALTNAME|ERR_TLS/i.test(code) || /certificate/i.test(e.message)
      done(() => reject(new PinnedHttpsError(cert ? `The certificate of ${host} did not verify (${code || e.message}). Nothing was sent. A proxy that inspects TLS would cause this.` : `Request to ${host} failed: ${e.message}`, cert ? 'pin' : 'network')))
    })
    req.once('response', (res) => {
      const chunks: Buffer[] = []
      let bytes = 0
      res.on('data', (c: Buffer) => {
        bytes += c.length
        if (bytes > o.maxBytes) {
          req.destroy()
          done(() => reject(new PinnedHttpsError(`The answer is larger than ${Math.round(o.maxBytes / 1024)} KB; ask a narrower question`, 'size')))
          return
        }
        chunks.push(c)
      })
      res.once('end', () => {
        const ra = Number(res.headers['retry-after'])
        const loc = res.headers.location
        done(() =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            bytes,
            durationMs: Date.now() - started,
            ...(Number.isFinite(ra) && ra >= 0 ? { retryAfter: ra } : {}),
            ...(typeof loc === 'string' ? { location: loc } : {})
          })
        )
      })
      res.once('error', (e) => done(() => reject(new PinnedHttpsError(`Reading the answer failed: ${e.message}`, 'network'))))
    })
    req.end()
  })
}

/** One GET, CA-verified, with bounded same-domain redirects. */
export async function caGet(o: CaRequest): Promise<CaResult> {
  if (!o.path.startsWith('/') || o.path.startsWith('//')) throw new PinnedHttpsError('Invalid request path', 'format')
  let host = o.host
  let path = o.path
  for (let hop = 0; ; hop++) {
    const r = await once(o, host, path)
    if (r.status < 300 || r.status >= 400 || r.status === 304) {
      const { location: _l, ...rest } = r
      return rest
    }
    if (!r.location || hop >= MAX_REDIRECTS) throw new PinnedHttpsError(`${o.host} redirected more than ${MAX_REDIRECTS} times`, 'http', r.status)
    let next: URL
    try {
      next = new URL(r.location, `https://${host}`)
    } catch {
      throw new PinnedHttpsError(`${o.host} redirected to an invalid address`, 'http', r.status)
    }
    const domain = baseDomain(o.host)
    if (next.protocol !== 'https:' || (next.hostname !== domain && !next.hostname.endsWith(`.${domain}`)) || (next.port && next.port !== String(o.port ?? 443)))
      throw new PinnedHttpsError(`${o.host} redirected to ${next.protocol}//${next.hostname}, outside ${domain}; the key was not sent there`, 'http', r.status)
    host = next.hostname
    path = next.pathname + next.search
  }
}
