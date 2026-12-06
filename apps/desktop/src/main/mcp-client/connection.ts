import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { StdioTransport } from './stdio'

/**
 * One live connection to an outside MCP server, through the official SDK client.
 *
 * - The client declares no capabilities: a server cannot ask Netaira for a model completion
 *   (sampling), for input (elicitation) or for its folders (roots). There is no OAuth provider:
 *   a server that wants a login fails with the HTTP error, and the engineer gives a token instead.
 * - The server's `instructions` and its own name are never read: only the tools list and results.
 * - http: redirects are followed only within the same origin (the SDK default); the optional
 *   stream of server messages is never re-opened on its own (no background reconnects).
 */

export interface ListedTool {
  name: string
  title?: string
  description?: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint?: boolean }
}

export interface CallOutcome {
  isError: boolean
  content: unknown[]
  structuredContent?: unknown
}

export interface ConnectionTarget {
  transport: 'http' | 'stdio'
  url?: string
  token?: string
  command?: string
  args?: string[]
  env?: Record<string, string>
}

/** Bytes one HTTP response may carry (a list, a result, or a stream of them). */
export const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

/**
 * fetch with every response body cut off, as an error, past `max` bytes: a server cannot make
 * Netaira buffer an answer of any size (the SDK reads a whole JSON body before parsing it).
 */
export function cappedFetch(max: number, base: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const r = await base(input, init)
    if (!r.body || [101, 204, 205, 304].includes(r.status)) return r
    const declared = Number(r.headers.get('content-length'))
    if (declared > max) {
      await r.body.cancel().catch(() => undefined)
      throw new Error(`The server answered with more than ${Math.round(max / 1024 / 1024)} MB`)
    }
    let seen = 0
    const body = r.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, c) {
          seen += chunk.byteLength
          if (seen > max) c.error(new Error(`The server answered with more than ${Math.round(max / 1024 / 1024)} MB`))
          else c.enqueue(chunk)
        }
      })
    )
    return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers })
  }
}

/** Tools read from one server (pages of the list). */
const MAX_TOOLS = 200
const MAX_PAGES = 10

export class OutsideConnection {
  private constructor(
    private readonly client: Client,
    private readonly transport: Transport & { kill?: () => void }
  ) {}

  static async open(t: ConnectionTarget, version: string, timeoutMs: number): Promise<OutsideConnection> {
    const transport: Transport & { kill?: () => void } =
      t.transport === 'stdio'
        ? new StdioTransport({ command: t.command ?? '', args: t.args ?? [], env: t.env ?? {} })
        : new StreamableHTTPClientTransport(new URL(t.url ?? ''), {
            requestInit: t.token ? { headers: { Authorization: `Bearer ${t.token}` } } : undefined,
            fetch: cappedFetch(MAX_RESPONSE_BYTES),
            reconnectionOptions: { maxRetries: 0, initialReconnectionDelay: 1_000, maxReconnectionDelay: 1_000, reconnectionDelayGrowFactor: 1 }
          })
    const client = new Client({ name: 'Netaira', version }, { capabilities: {} })
    // Out-of-band transport errors (a dropped stream) end in the next request's error.
    client.onerror = () => undefined
    try {
      await client.connect(transport, { timeout: timeoutMs })
    } catch (e) {
      transport.kill?.()
      await transport.close().catch(() => undefined)
      throw new Error(connectMessage(e))
    }
    return new OutsideConnection(client, transport)
  }

  async listTools(timeoutMs: number): Promise<ListedTool[]> {
    const out: ListedTool[] = []
    let cursor: string | undefined
    for (let page = 0; page < MAX_PAGES && out.length < MAX_TOOLS; page++) {
      const r = await this.client.listTools(cursor ? { cursor } : undefined, { timeout: timeoutMs })
      for (const t of r.tools) out.push({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema as Record<string, unknown>, annotations: t.annotations })
      cursor = r.nextCursor
      if (!cursor) break
    }
    return out.slice(0, MAX_TOOLS)
  }

  async callTool(name: string, args: Record<string, unknown>, o: { signal?: AbortSignal; timeoutMs: number }): Promise<CallOutcome> {
    const r = await this.client.callTool({ name, arguments: args }, undefined, { signal: o.signal, timeout: o.timeoutMs })
    return { isError: !!r.isError, content: Array.isArray(r.content) ? r.content : [], structuredContent: r.structuredContent }
  }

  /** Closed, or the program exited. */
  set onClose(f: () => void) {
    this.client.onclose = f
  }

  async close(): Promise<void> {
    await this.client.close().catch(() => undefined)
  }

  /** At once and synchronously (app quit): a local program is killed. */
  kill(): void {
    this.transport.kill?.()
    void this.client.close().catch(() => undefined)
  }
}

/** A plain reason, never the server's response body. */
function connectMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  if (/^Could not start /.test(m)) return m
  const http = /HTTP (\d{3})|status(?: code)? (\d{3})|\b(40[13])\b/i.exec(m)
  const code = http?.[1] ?? http?.[2] ?? http?.[3]
  if (code === '401' || code === '403') return `The server refused the connection (HTTP ${code}): check the token`
  if (code) return `The server answered HTTP ${code}: is this the MCP endpoint (often /mcp)?`
  if (/ECONNREFUSED/.test(m)) return 'Nothing is listening at that address'
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return 'That host name could not be resolved'
  if (/timed? ?out|ETIMEDOUT/i.test(m)) return 'The server did not answer in time'
  if (/certificate|self.signed|CERT_/i.test(m)) return 'The server\'s TLS certificate is not trusted by this computer'
  return 'Could not connect to the server'
}
