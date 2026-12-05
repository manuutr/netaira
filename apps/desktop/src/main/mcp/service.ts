import { randomBytes } from 'node:crypto'
import { environmentOf } from '@shared/environment'
import { mcpBlockedBy, type PolicyLocks } from '@shared/policy'
import type { McpStatus, Settings } from '@shared/types'
import type { ToolResult } from '../agent/loop'
import type { AgentTab } from '../host/client'
import { McpListener, digest, PATH } from './server'
import type { McpBackend, McpSession } from './protocol'

/**
 * Agent access (competitor gap G3): outside agents (Claude Code, Codex …) use the engineer's open
 * Netaira sessions through the local MCP server, under Netaira's guard, policy, cards and audit.
 *
 * - Off by default; turning it on is confirmed in the renderer, and the status bar shows it.
 * - Every policy that limits or records where assistant data goes keeps it off (`mcpBlockedBy`).
 * - 127.0.0.1 only, a bearer token (only its SHA-256 is stored), Host and Origin checks (server.ts).
 * - Only tabs open in a window; nothing connects, lists saved sessions or reaches many devices.
 * - Reads and change proposals only; at most CALLS_PER_MINUTE calls a minute.
 */

export const CALLS_PER_MINUTE = 60
const TOKEN_KEY = 'mcp_token_sha256'

interface SettingsRepo {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string | null): void
}

export interface McpDeps {
  repo: SettingsRepo
  settings: { get(): Settings }
  locks: () => PolicyLocks
  tabs: () => AgentTab[]
  call: (tabId: string, name: 'run_show_command' | 'propose_config_change', input: unknown, signal?: AbortSignal) => Promise<ToolResult>
  maskedName: (tabId: string) => string | undefined
  version: string
  /** Write the client setup line to the clipboard (main: electron's clipboard). */
  copy: (text: string) => void
  onStatus?: (s: McpStatus) => void
  now?: () => number
}

export class McpService {
  private listener: McpListener | null = null
  /** The port the listener was asked for (0 in tests: any free port). */
  private askedPort: number | null = null
  private error: string | null = null
  private calls: number[] = []
  private syncing: Promise<void> = Promise.resolve()

  constructor(private readonly d: McpDeps) {}

  private backend(): McpBackend {
    return {
      version: this.d.version,
      sessions: () =>
        this.d.tabs().map((t): McpSession => {
          const env = environmentOf(t.session)
          return { session: t.tabId, name: this.d.maskedName(t.tabId) ?? t.session.name, platform: t.session.platform, ...(env ? { environment: env } : {}) }
        }),
      call: (tool, session, input, signal) => {
        if (!this.d.tabs().some((t) => t.tabId === session)) return Promise.resolve({ text: 'ERROR: no open session has that id. Call list_sessions.', isError: true })
        return this.d.call(session, tool, input, signal)
      }
    }
  }

  private allow(): boolean {
    const now = (this.d.now ?? Date.now)()
    this.calls = this.calls.filter((t) => now - t < 60_000)
    if (this.calls.length >= CALLS_PER_MINUTE) return false
    this.calls.push(now)
    return true
  }

  status(): McpStatus {
    const blocked = mcpBlockedBy(this.d.locks())
    const port = this.listener?.port ?? null
    return {
      enabled: this.d.settings.get().mcpServer,
      listening: port !== null,
      port: port ?? this.d.settings.get().mcpPort,
      url: `http://127.0.0.1:${port ?? this.d.settings.get().mcpPort}${PATH}`,
      hasToken: !!this.d.repo.getSetting(TOKEN_KEY),
      blocked,
      error: this.error
    }
  }

  /** Start or stop to match the settings and the policy (after every settings change and policy load). */
  sync(): Promise<void> {
    this.syncing = this.syncing.then(() => this.apply()).catch(() => undefined)
    return this.syncing
  }

  private async apply(): Promise<void> {
    const s = this.d.settings.get()
    const want = s.mcpServer && !mcpBlockedBy(this.d.locks()) && !!this.d.repo.getSetting(TOKEN_KEY)
    if (this.listener && (!want || this.askedPort !== s.mcpPort)) {
      await this.listener.stop()
      this.listener = null
    }
    if (want && !this.listener) {
      const l = new McpListener({ port: s.mcpPort, tokenDigest: () => this.d.repo.getSetting(TOKEN_KEY) ?? null, backend: this.backend(), allow: () => this.allow() })
      try {
        await l.start()
        this.listener = l
        this.askedPort = s.mcpPort
        this.error = null
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code
        this.error = code === 'EADDRINUSE' ? `Port ${s.mcpPort} is in use on 127.0.0.1. Choose another port.` : `Could not listen on 127.0.0.1:${s.mcpPort} (${code ?? (e as Error).message}).`
      }
    }
    if (!want) this.error = null
    this.d.onStatus?.(this.status())
  }

  /**
   * A new token (the old one stops working at once). Only its digest is stored; the token itself
   * goes to the clipboard inside the client setup line, never back to the renderer.
   */
  newToken(client: 'claude' | 'json'): McpStatus {
    if (mcpBlockedBy(this.d.locks())) throw new Error(mcpBlockedBy(this.d.locks())!)
    const token = randomBytes(32).toString('base64url')
    this.d.repo.setSetting(TOKEN_KEY, digest(token).toString('hex'))
    const url = this.status().url
    this.d.copy(
      client === 'claude'
        ? `claude mcp add --transport http netaira ${url} --header "Authorization: Bearer ${token}"`
        : JSON.stringify({ mcpServers: { netaira: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)
    )
    void this.sync()
    return this.status()
  }

  /** Forget the token: every client is cut off until a new one is made. */
  revoke(): McpStatus {
    this.d.repo.setSetting(TOKEN_KEY, null)
    void this.sync()
    return this.status()
  }

  async stop(): Promise<void> {
    await this.listener?.stop()
    this.listener = null
  }
}
