import { connect as tlsConnect, type PeerCertificate, type TLSSocket } from 'node:tls'
import { Agent as HttpAgent, request as httpRequest } from 'node:http'
import { createHash, X509Certificate } from 'node:crypto'

/**
 * HTTPS to a device's or controller's management API with a certificate pinned like an SSH host key.
 *
 * Firewalls and controllers ship self-signed certificates, and every vendor guide says
 * `--insecure`. Netaira never does that. The pin is the SHA-256 of the leaf certificate's public key
 * (SPKI), the user trusts it once after comparing it, and every request checks it.
 *
 * The order is what makes this safe: the TLS handshake finishes, the peer key is checked, and only
 * then is the HTTP request (with the API token) written to that same socket. A certificate that does
 * not match the pin never sees the token.
 */

export interface PeerCert {
  /** "SHA256:" + base64 of the SPKI digest: the pin. */
  pin: string
  /** Colon-hex SHA-256 of the whole certificate, as browsers and FortiOS's GUI show it. */
  fingerprint256: string
  subject: string
  issuer: string
  validTo: string
  selfSigned: boolean
}

export class PinnedHttpsError extends Error {
  constructor(
    message: string,
    readonly kind: 'network' | 'pin' | 'http' | 'auth' | 'format' | 'size' | 'timeout',
    readonly status?: number
  ) {
    super(message)
    this.name = 'PinnedHttpsError'
  }
}

const nameOf = (o: unknown): string => {
  if (!o || typeof o !== 'object') return ''
  const r = o as Record<string, unknown>
  const cn = Array.isArray(r.CN) ? r.CN.join(', ') : r.CN
  return [cn, r.O, r.OU].filter((x) => typeof x === 'string' && x).join(', ')
}

/** The pin and the facts a person compares before trusting a certificate. */
export function describeCert(raw: Buffer): PeerCert {
  const x = new X509Certificate(raw)
  const spki = x.publicKey.export({ type: 'spki', format: 'der' })
  return {
    pin: 'SHA256:' + createHash('sha256').update(spki).digest('base64').replace(/=+$/, ''),
    fingerprint256: x.fingerprint256,
    subject: x.subject.replace(/\n/g, ', '),
    issuer: x.issuer.replace(/\n/g, ', '),
    validTo: x.validTo,
    selfSigned: x.subject === x.issuer
  }
}

export interface Target {
  host: string
  port: number
  /** Connect and handshake budget, and the whole request's. */
  timeoutMs: number
  signal?: AbortSignal
}

/** A literal IPv6 address in brackets is not a TLS server name; neither is any IP. */
const servername = (host: string): string | undefined => (/^[\d.]+$/.test(host) || host.includes(':') ? undefined : host)

function open(t: Target): Promise<{ socket: TLSSocket; cert: PeerCert }> {
  return new Promise((resolve, reject) => {
    if (t.signal?.aborted) return reject(new PinnedHttpsError('Cancelled', 'timeout'))
    const host = t.host.replace(/^\[|\]$/g, '')
    // rejectUnauthorized: false only so a self-signed certificate completes the handshake; the pin,
    // checked below before a byte of HTTP is written, is the actual trust decision.
    const socket = tlsConnect({ host, port: t.port, servername: servername(host), rejectUnauthorized: false, timeout: t.timeoutMs })
    const fail = (e: PinnedHttpsError) => {
      socket.destroy()
      reject(e)
    }
    const onAbort = () => fail(new PinnedHttpsError('Cancelled', 'timeout'))
    t.signal?.addEventListener('abort', onAbort, { once: true })
    socket.once('timeout', () => fail(new PinnedHttpsError(`No TLS handshake from ${t.host}:${t.port} within ${Math.round(t.timeoutMs / 1000)} s`, 'timeout')))
    socket.once('error', (e) => fail(new PinnedHttpsError(`Could not reach ${t.host}:${t.port}: ${e.message}`, 'network')))
    socket.once('secureConnect', () => {
      t.signal?.removeEventListener('abort', onAbort)
      const peer = socket.getPeerCertificate(false) as PeerCertificate | null
      if (!peer?.raw) return fail(new PinnedHttpsError(`${t.host}:${t.port} sent no certificate`, 'pin'))
      socket.setTimeout(0)
      resolve({ socket, cert: describeCert(peer.raw) })
    })
  })
}

/** Connect, read the certificate and close: what the user compares before trusting it. Sends nothing. */
export async function probeCert(t: Target): Promise<PeerCert & { subjectName: string }> {
  const { socket, cert } = await open(t)
  const peer = socket.getPeerCertificate(false) as PeerCertificate
  socket.destroy()
  return { ...cert, subjectName: nameOf(peer.subject) }
}

export interface GetOptions extends Target {
  /** The trusted pin ("SHA256:…"). Required: there is no unpinned request. */
  pin: string
  /** GET unless set. Callers fix method and path in code; nothing here comes from a model. */
  method?: 'GET' | 'POST' | 'DELETE'
  /** A JSON body (POST). */
  body?: string
  /** Path and query, starting with "/". Built by the caller from a fixed catalog. */
  path: string
  headers: Record<string, string>
  /** Response bytes read before the request is cut off. */
  maxBytes: number
}

export interface GetResult {
  status: number
  body: string
  bytes: number
  durationMs: number
}

/**
 * An agent that hands out exactly one socket: the TLS socket whose certificate was just checked.
 * (The `createConnection` request option is not honoured without an agent; an agent's is.) HTTP is
 * spoken over that TLS socket, so `node:http` is right here: `node:https` would verify again.
 */
function onSocket(socket: TLSSocket): HttpAgent {
  const agent = new HttpAgent({ keepAlive: false, maxSockets: 1 })
  let used = false
  ;(agent as unknown as { createConnection: () => TLSSocket }).createConnection = () => {
    if (used) throw new Error('The pinned connection was already used')
    used = true
    return socket
  }
  return agent
}

/** A request over a socket whose certificate matched `pin`. Never follows redirects. */
export async function pinnedRequest(o: GetOptions): Promise<GetResult> {
  if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(o.pin)) throw new PinnedHttpsError('No trusted certificate for this device: trust its certificate first', 'pin')
  if (!o.path.startsWith('/') || o.path.startsWith('//')) throw new PinnedHttpsError('Invalid request path', 'format')
  const started = Date.now()
  const { socket, cert } = await open(o)
  if (cert.pin !== o.pin) {
    socket.destroy()
    throw new PinnedHttpsError(
      `The certificate of ${o.host}:${o.port} changed (now ${cert.pin}, trusted ${o.pin}). Nothing was sent. If the device's certificate was replaced on purpose, trust the new one in the session's API settings.`,
      'pin'
    )
  }
  return new Promise<GetResult>((resolve, reject) => {
    let settled = false
    const done = (f: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', onAbort)
      f()
    }
    const req = httpRequest({
      host: o.host.replace(/^\[|\]$/g, ''),
      port: o.port,
      method: o.method ?? 'GET',
      path: o.path,
      headers: { ...o.headers, ...(o.body !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(o.body)) } : {}), Host: o.host.includes(':') && !o.host.startsWith('[') ? `[${o.host}]:${o.port}` : `${o.host}:${o.port}`, Connection: 'close' },
      agent: onSocket(socket)
    })
    const onAbort = () => {
      req.destroy()
      done(() => reject(new PinnedHttpsError('Cancelled', 'timeout')))
    }
    o.signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      req.destroy()
      done(() => reject(new PinnedHttpsError(`No answer from ${o.host}:${o.port} within ${Math.round(o.timeoutMs / 1000)} s`, 'timeout')))
    }, o.timeoutMs)
    req.once('error', (e) => done(() => reject(new PinnedHttpsError(`Request to ${o.host}:${o.port} failed: ${e.message}`, 'network'))))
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
      res.once('end', () => done(() => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), bytes, durationMs: Date.now() - started })))
      res.once('error', (e) => done(() => reject(new PinnedHttpsError(`Reading the answer failed: ${e.message}`, 'network'))))
    })
    req.end(o.body)
  })
}

/** GET over a pinned socket. */
export const pinnedGet = (o: GetOptions): Promise<GetResult> => pinnedRequest({ ...o, method: 'GET', body: undefined })
