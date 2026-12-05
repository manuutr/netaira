import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { ERR, handleMessage, PROTOCOL_VERSIONS, type McpBackend } from './protocol'

/**
 * The local MCP listener (Streamable HTTP, JSON responses only). Bound to 127.0.0.1, never another
 * interface. Every request must:
 * - carry `Authorization: Bearer <token>` (compared as SHA-256 digests, in constant time; only the
 *   digest is stored);
 * - name a loopback `Host` (a web page reaching it through DNS rebinding sends its own name);
 * - carry no `Origin` header (browsers send one; MCP clients do not), and no CORS header is ever sent;
 * - be a POST of `application/json`, at most 256 KB, to /mcp.
 * GET (the optional SSE stream) answers 405, as the spec allows.
 */

export const MAX_BODY = 256 * 1024
export const PATH = '/mcp'

export const digest = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest()

export interface McpListenerOpts {
  port: number
  /** SHA-256 of the current token (hex); read on every request, so a new token applies at once. */
  tokenDigest: () => string | null
  backend: McpBackend
  /** Per-client calls left this minute (service.ts); false: refuse with 429. */
  allow: () => boolean
  onError?: (e: Error) => void
}

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i

function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  const text = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), 'Cache-Control': 'no-store', ...headers })
  res.end(text)
}

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', id: null, error: { code, message } })

/** Whether a request may go further; the status and body to send when not. */
export function gate(req: Pick<IncomingMessage, 'method' | 'url' | 'headers'>, tokenDigest: string | null): { ok: true } | { ok: false; status: number; body?: unknown; headers?: Record<string, string> } {
  const url = (req.url ?? '').split('?')[0]
  if (url !== PATH) return { ok: false, status: 404 }
  const host = req.headers.host ?? ''
  if (!LOOPBACK_HOST.test(host)) return { ok: false, status: 403, body: rpcError(ERR.invalidRequest, 'Host must be a loopback address') }
  if (req.headers.origin !== undefined) return { ok: false, status: 403, body: rpcError(ERR.invalidRequest, 'Requests from web pages are refused') }
  const auth = req.headers.authorization ?? ''
  const m = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(auth)
  const want = tokenDigest ? Buffer.from(tokenDigest, 'hex') : null
  if (!m || !want || want.length !== 32 || !timingSafeEqual(digest(m[1]!), want))
    return { ok: false, status: 401, body: rpcError(ERR.invalidRequest, 'Missing or wrong token'), headers: { 'WWW-Authenticate': 'Bearer' } }
  if (req.method === 'GET') return { ok: false, status: 405, headers: { Allow: 'POST' } }
  if (req.method !== 'POST') return { ok: false, status: 405, headers: { Allow: 'POST' } }
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return { ok: false, status: 415, body: rpcError(ERR.invalidRequest, 'Content-Type must be application/json') }
  const version = req.headers['mcp-protocol-version']
  if (typeof version === 'string' && !(PROTOCOL_VERSIONS as readonly string[]).includes(version)) return { ok: false, status: 400, body: rpcError(ERR.invalidRequest, `Unsupported MCP-Protocol-Version: ${version.slice(0, 20)}`) }
  return { ok: true }
}

export class McpListener {
  private server: Server | null = null

  constructor(private readonly o: McpListenerOpts) {}

  get port(): number | null {
    const a = this.server?.address() as AddressInfo | null | undefined
    return a ? a.port : null
  }

  async start(): Promise<number> {
    if (this.server) return this.port!
    const server = createServer((req, res) => void this.handle(req, res))
    // No keep-alive surprises: a held call (an approval card) may last; idle sockets do not.
    server.keepAliveTimeout = 5_000
    server.requestTimeout = 0
    server.headersTimeout = 10_000
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.o.port, '127.0.0.1', () => (server.off('error', reject), resolve()))
    })
    server.on('error', (e) => this.o.onError?.(e))
    this.server = server
    return this.port!
  }

  async stop(): Promise<void> {
    const s = this.server
    this.server = null
    if (!s) return
    s.closeAllConnections?.()
    await new Promise<void>((resolve) => s.close(() => resolve()))
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const g = gate(req, this.o.tokenDigest())
    if (!g.ok) {
      req.resume()
      return send(res, g.status, g.body, g.headers)
    }
    let size = 0
    const chunks: Buffer[] = []
    let tooBig = false
    for await (const c of req as AsyncIterable<Buffer>) {
      size += c.length
      if (size > MAX_BODY) {
        tooBig = true
        break
      }
      chunks.push(c)
    }
    if (tooBig) return send(res, 413, rpcError(ERR.invalidRequest, 'Request too large'), { Connection: 'close' })
    let msg: unknown
    try {
      msg = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return send(res, 400, rpcError(ERR.parse, 'Parse error'))
    }
    if (Array.isArray(msg)) return send(res, 400, rpcError(ERR.invalidRequest, 'Batches are not supported'))
    const isCall = !!msg && typeof msg === 'object' && (msg as { method?: unknown }).method === 'tools/call'
    if (isCall && !this.o.allow()) return send(res, 429, { jsonrpc: '2.0', id: (msg as { id?: unknown }).id ?? null, error: { code: ERR.internal, message: 'Too many calls this minute; wait a little' } }, { 'Retry-After': '30' })
    // The client closing the request (Esc in its UI) cancels a held call: the card closes.
    const ctrl = new AbortController()
    res.on('close', () => !res.writableFinished && ctrl.abort())
    try {
      const out = await handleMessage(msg, this.o.backend, ctrl.signal)
      if (res.destroyed) return
      if (out === null) return send(res, 202)
      send(res, 200, out)
    } catch (e) {
      this.o.onError?.(e as Error)
      if (!res.destroyed) send(res, 500, rpcError(ERR.internal, 'Internal error'))
    }
  }
}
