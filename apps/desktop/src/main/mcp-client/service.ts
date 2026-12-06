import { isLoopbackEndpoint, parseEndpoint } from '@shared/ollama'
import { destinationOf, displayUrl, isLocalServer, serverBlockedBy, toolAllowed, type OutsideServerInfo, type OutsideServerSave, type OutsideToolListing } from '@shared/mcp-client'
import type { PolicyLocks } from '@shared/policy'
import { neutralise } from '../agent/untrusted'
import type { CallOutcome, ConnectionTarget, ListedTool } from './connection'
import { defHash, stdioIdentity, type OutsideServerStore, type ServerEntry, type ToolDef } from './store'

/**
 * Outside tools (competitor gap G4): the servers the engineer saved, their live connections, the
 * per-tool approvals and their pins. Nothing here runs on its own: a server is connected when the
 * engineer clicks Connect in Settings or when an assistant run starts with one of its tools
 * approved, and stays connected until it is turned off, edited, removed, or the app quits.
 * No list is refreshed in the background.
 */

/** Connecting and listing, per server. */
const CONNECT_TIMEOUT_MS = 15_000
/** A description as Settings shows it. */
const DISPLAY_DESCRIPTION = 600

export interface Conn {
  listTools(timeoutMs: number): Promise<ListedTool[]>
  callTool(name: string, args: Record<string, unknown>, o: { signal?: AbortSignal; timeoutMs: number }): Promise<CallOutcome>
  onClose: () => void
  close(): Promise<void>
  kill(): void
}

export interface OutsideServiceDeps {
  store: OutsideServerStore
  locks: () => PolicyLocks
  settings: { get(): { aiLocalOnly: boolean } }
  version: string
  /**
   * A native dialog in main (never the renderer's): starting a local program is confirmed here, with
   * the exact program and arguments, the first time and after any change to them. Absent: refused.
   */
  confirm?: (message: string, detail: string, ok: string) => Promise<boolean>
  /** Tests may replace the SDK connection. */
  open?: (t: ConnectionTarget, version: string, timeoutMs: number) => Promise<Conn>
}

/** A tool offered for one run: the approved definition, where it goes, and how it is asked. */
export interface RunTool {
  serverId: string
  server: string
  destination: string
  ask: boolean
  def: ToolDef
}

const NAME = /^[\w][\w .-]{0,39}$/
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

const toDef = (t: ListedTool): ToolDef => ({ name: t.name, description: t.description ?? '', inputSchema: t.inputSchema ?? { type: 'object' } })
/** One line of a native dialog: no controls or invisible characters, bounded. */
const dialogLine = (s: string) =>
  neutralise(s)
    .replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
    .slice(0, 300)
const display = (s: string) =>
  neutralise(s)
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .slice(0, DISPLAY_DESCRIPTION)

export class OutsideToolsService {
  private conns = new Map<string, Promise<Conn>>()
  /** The connections that are open (killed synchronously at quit). */
  private live = new Map<string, Conn>()
  /** The tools each server listed last (for approving one): never persisted. */
  private listings = new Map<string, ListedTool[]>()

  constructor(private readonly d: OutsideServiceDeps) {}

  private blocked(e: Pick<ServerEntry, 'name' | 'transport' | 'url' | 'command'>): string | null {
    return serverBlockedBy(this.d.locks(), this.d.settings.get(), e)
  }

  private info(e: ServerEntry): OutsideServerInfo {
    return {
      id: e.id,
      name: e.name,
      transport: e.transport,
      ...(e.transport === 'http' ? { url: displayUrl(e.url ?? '') } : { command: e.command, args: e.args ?? [] }),
      envKeys: Object.keys(e.env ?? {}),
      hasToken: !!e.token,
      enabled: e.enabled,
      ask: e.ask,
      local: isLocalServer(e),
      blocked: this.blocked(e),
      tools: Object.entries(e.tools)
        .map(([name, t]) => ({ name, changed: !!t.changed }))
        .sort((a, b) => a.name.localeCompare(b.name))
    }
  }

  list(): OutsideServerInfo[] {
    return this.d.store.all().map((e) => this.info(e))
  }

  private entry(id: string): ServerEntry {
    const e = this.d.store.get(id)
    if (!e) throw new Error('That server is no longer saved')
    return e
  }

  /**
   * Add or edit a server. Editing what it is (address, program, arguments, environment) withdraws
   * every approval: the same tool names may now come from something else. A new address origin
   * needs the token typed again, so a saved token never goes to a server it was not given for.
   */
  async save(req: OutsideServerSave): Promise<OutsideServerInfo> {
    const { store } = this.d
    const prev = req.id ? this.entry(req.id) : undefined
    const name = req.name.trim()
    if (!NAME.test(name)) throw new Error('Name it with letters, digits, spaces, dots, dashes or underscores (40 at most)')
    if (store.all().some((e) => e.id !== prev?.id && e.name.toLowerCase() === name.toLowerCase())) throw new Error(`A server named ${name} is already saved`)
    const id = prev?.id ?? store.newId()
    const next: ServerEntry = { id, name, transport: req.transport, enabled: prev?.enabled ?? true, ask: prev?.ask ?? true, tools: prev?.tools ?? {}, ...(prev?.startOk ? { startOk: prev.startOk } : {}) }

    if (req.transport === 'http') {
      const raw = (req.url ?? '').trim()
      const u = parseEndpoint(raw)
      if (!u) throw new Error('Enter the server\'s http or https address, without a user name or password in it')
      if (u.search) throw new Error('Leave the query string out of the address: put a token in the Token field')
      if (u.protocol === 'http:' && !isLoopbackEndpoint(raw)) throw new Error('Use https for a server on another computer (plain http is allowed only on this computer)')
      u.hash = ''
      next.url = u.toString()
      const sameOrigin = prev?.transport === 'http' && prev.url && new URL(prev.url).origin === u.origin
      if (req.token !== undefined && req.token.trim()) next.token = await store.seal(id, 'token', req.token.trim())
      else if (req.token === undefined && prev?.token) {
        if (!sameOrigin) throw new Error('The address moved to another server: enter the token again')
        next.token = prev.token
      }
    } else {
      const command = (req.command ?? '').trim()
      if (!command) throw new Error('Enter the program to start')
      next.command = command
      next.args = (req.args ?? []).map((a) => a.trim()).filter(Boolean)
      const env: Record<string, string> = {}
      for (const { key, value } of req.env ?? []) {
        const k = key.trim()
        if (!ENV_KEY.test(k)) throw new Error(`${k.slice(0, 40) || 'An empty name'} is not an environment variable name`)
        if (value !== undefined) env[k] = await store.seal(id, `env:${k}`, value)
        else if (prev?.env?.[k] !== undefined) env[k] = prev.env[k]!
        else throw new Error(`Enter a value for ${k}`)
      }
      if (Object.keys(env).length) next.env = env
    }

    const identity = (e?: ServerEntry) => (e ? JSON.stringify([e.transport, e.url ?? null, e.command ?? null, e.args ?? [], Object.keys(e.env ?? {}).sort(), e.env ?? {}]) : '')
    if (prev && identity(prev) !== identity(next)) next.tools = {}
    store.put(next)
    await this.disconnect(id)
    return this.info(next)
  }

  async remove(id: string): Promise<void> {
    await this.disconnect(id)
    this.d.store.remove(id)
  }

  /** Turn a server's tools on or off for Aira (off stops its program), or the per-call ask. */
  async setServer(id: string, patch: { enabled?: boolean; ask?: boolean }): Promise<OutsideServerInfo> {
    const e = this.entry(id)
    if (patch.enabled !== undefined) e.enabled = patch.enabled
    if (patch.ask !== undefined) e.ask = patch.ask
    this.d.store.put(e)
    if (!e.enabled) await this.disconnect(id)
    return this.info(e)
  }

  /**
   * A local program starts only as the engineer confirmed it in main's own dialog. The renderer can
   * save a command (it is untrusted), but nothing runs until this dialog was answered for exactly
   * that program, arguments and environment. Only Settings' Connect asks; a run never does.
   */
  private async startAllowed(e: ServerEntry, ask: boolean): Promise<void> {
    if (e.transport !== 'stdio') return
    const id = stdioIdentity(e)
    if (e.startOk === id) return
    if (!ask || !this.d.confirm) throw new Error('Start the program from Settings › Outside tools first (Review tools)')
    const args = (e.args ?? []).map((a) => `  ${dialogLine(a)}`).join('\n')
    const env = Object.keys(e.env ?? {})
    const ok = await this.d.confirm(
      `Start ${dialogLine(e.command ?? '')} for outside tools?`,
      `Netaira will run this program on this computer, without a shell, so Aira can use its tools:\n\n${dialogLine(e.command ?? '')}\n${args || '  (no arguments)'}${env.length ? `\n\nEnvironment: ${env.join(', ')} (values hidden)` : ''}\n\nIt runs with your user's rights until you turn the server off or quit Netaira. Start it only if you know what it is.`,
      'Start program'
    )
    if (!ok) throw new Error('Not started')
    const fresh = this.entry(e.id)
    if (stdioIdentity(fresh) !== id) throw new Error('The server was changed while you were asked; review it again')
    fresh.startOk = id
    e.startOk = id
    this.d.store.put(fresh)
  }

  /** The live connection to a server (opened now if needed). */
  private conn(e: ServerEntry): Promise<Conn> {
    const have = this.conns.get(e.id)
    if (have) return have
    // Not confirmed in main: never spawned (startAllowed runs first in connect(); runs and calls refuse).
    if (e.transport === 'stdio' && e.startOk !== stdioIdentity(e)) return Promise.reject(new Error('Start the program from Settings › Outside tools first (Review tools)'))
    // eslint-disable-next-line prefer-const
    let p: Promise<Conn>
    p = (async () => {
      const target: ConnectionTarget =
        e.transport === 'http' ? { transport: 'http', url: e.url, token: await this.d.store.token(e) } : { transport: 'stdio', command: e.command, args: e.args ?? [], env: await this.d.store.env(e) }
      const open = this.d.open ?? (async (t, v, ms) => (await import('./connection')).OutsideConnection.open(t, v, ms))
      const c = await open(target, this.d.version, CONNECT_TIMEOUT_MS)
      c.onClose = () => {
        if (this.conns.get(e.id) === p) this.conns.delete(e.id)
        if (this.live.get(e.id) === c) this.live.delete(e.id)
      }
      // Turned off, edited or removed while connecting: this connection is not wanted any more.
      if (this.conns.get(e.id) !== p!) {
        await c.close()
        throw new Error('The server was changed while connecting')
      }
      this.live.set(e.id, c)
      return c
    })()
    this.conns.set(e.id, p)
    p.catch(() => {
      if (this.conns.get(e.id) === p) this.conns.delete(e.id)
    })
    return p
  }

  private async disconnect(id: string): Promise<void> {
    const p = this.conns.get(id)
    this.conns.delete(id)
    this.live.delete(id)
    this.listings.delete(id)
    if (p) await p.then((c) => c.close(), () => undefined)
  }

  /**
   * List the server's tools now and check every approval against it: an approved tool that is gone
   * or listed with another definition is marked changed (not offered) until approved again.
   */
  private async refresh(e: ServerEntry): Promise<ListedTool[]> {
    const listed = await (await this.conn(e)).listTools(CONNECT_TIMEOUT_MS)
    this.listings.set(e.id, listed)
    let dirty = false
    for (const [name, t] of Object.entries(e.tools)) {
      const now = listed.find((x) => x.name === name)
      const changed = !now || defHash(toDef(now)) !== t.hash
      if (changed && !t.changed) {
        t.changed = true
        dirty = true
      }
    }
    if (dirty) this.d.store.put(e)
    return listed
  }

  private listing(e: ServerEntry, listed: ListedTool[]): OutsideToolListing[] {
    const allowed = this.d.locks().allowedMcpTools
    return listed.map((t) => {
      const a = e.tools[t.name]
      const hint = t.annotations?.readOnlyHint
      return {
        name: t.name,
        ...(t.title ? { title: display(t.title).slice(0, 80) } : {}),
        description: display(t.description ?? ''),
        readOnlyClaim: typeof hint === 'boolean' ? hint : null,
        approved: !!a && !a.changed,
        changed: !!a?.changed,
        blocked: !toolAllowed(allowed, e.name, t.name)
      }
    })
  }

  /** Settings › Connect: connect (or reconnect) and list the server's tools for review. */
  async connect(id: string): Promise<OutsideToolListing[]> {
    const e = this.entry(id)
    const why = this.blocked(e)
    if (why) throw new Error(why)
    await this.startAllowed(e, true)
    await this.disconnect(id)
    return this.listing(e, await this.refresh(e))
  }

  /**
   * Approve or withdraw one tool. Approving pins the definition the engineer just saw listed (from
   * the last Connect), never one fetched later.
   */
  async setTool(id: string, tool: string, on: boolean): Promise<OutsideToolListing[]> {
    const e = this.entry(id)
    if (!on) delete e.tools[tool]
    else {
      const why = this.blocked(e)
      if (why) throw new Error(why)
      if (!toolAllowed(this.d.locks().allowedMcpTools, e.name, tool)) throw new Error('Your team policy does not allow this tool')
      const t = this.listings.get(id)?.find((x) => x.name === tool)
      if (!t) throw new Error('Connect to the server again to review its tools')
      const def = toDef(t)
      e.tools[tool] = { hash: defHash(def), def }
    }
    this.d.store.put(e)
    return this.listing(e, this.listings.get(id) ?? [])
  }

  /**
   * The tools to offer one assistant run: every approved tool of every enabled, allowed server,
   * after a fresh listing confirmed its definition. A server that cannot be reached is left out
   * (the run goes on without it).
   */
  async forRun(): Promise<RunTool[]> {
    const servers = this.d.store.all().filter((e) => e.enabled && !this.blocked(e) && Object.values(e.tools).some((t) => !t.changed))
    if (!servers.length) return []
    const allowed = this.d.locks().allowedMcpTools
    const per = await Promise.allSettled(
      servers.map(async (e) => {
        await this.refresh(e)
        return Object.values(e.tools)
          .filter((t) => !t.changed && toolAllowed(allowed, e.name, t.def.name))
          .map((t): RunTool => ({ serverId: e.id, server: e.name, destination: destinationOf(e), ask: e.ask, def: t.def }))
      })
    )
    return per.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
  }

  /**
   * Call one approved tool. Checked again here (policy, server on, approval still pinned): a
   * setting can change while a run waits.
   */
  async call(serverId: string, tool: string, args: Record<string, unknown>, o: { signal?: AbortSignal; timeoutMs: number }): Promise<CallOutcome> {
    const e = this.entry(serverId)
    const why = this.blocked(e)
    if (why) throw new Error(why)
    if (!e.enabled) throw new Error('The server was turned off')
    const t = e.tools[tool]
    if (!t || t.changed) throw new Error('The tool is no longer approved')
    if (!toolAllowed(this.d.locks().allowedMcpTools, e.name, tool)) throw new Error('Your team policy does not allow this tool')
    return (await this.conn(e)).callTool(tool, args, o)
  }

  /** Current state of one server (the tool set re-reads it before every call). */
  server(id: string): ServerEntry | undefined {
    return this.d.store.get(id)
  }

  /** Close every connection whose server may no longer be used (after a policy or settings change). */
  async sync(): Promise<void> {
    for (const id of [...this.conns.keys()]) {
      const e = this.d.store.get(id)
      if (!e || !e.enabled || this.blocked(e)) await this.disconnect(id)
    }
  }

  /** App quit: every local program is killed now (quit does not wait). */
  killAll(): void {
    for (const c of this.live.values()) c.kill()
    // Still connecting: killed as soon as it is up.
    for (const p of this.conns.values()) void p.then((c) => c.kill(), () => undefined)
    this.live.clear()
    this.conns.clear()
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.conns.keys()]) await this.disconnect(id)
  }
}
