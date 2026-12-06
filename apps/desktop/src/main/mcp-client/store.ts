import { createHash, randomUUID } from 'node:crypto'
import type { SecretCipher } from '../db/repo'
import type { OutsideTransport } from '@shared/mcp-client'

/**
 * Saved outside MCP servers (Settings › Assistant › Outside tools), in one settings row of their own
 * (never exported, synced or backed up: an imported file must not bring a program to start or an
 * approval with it).
 *
 * Secrets: the bearer token and every stdio environment value are AES-GCM under the vault's data
 * key, the AAD bound to the server and the field, so a sealed value copied to another entry does
 * not decrypt. They are opened only in main, for a connection, and never returned over IPC.
 *
 * Approvals: each enabled tool keeps the definition the engineer approved (name, description,
 * input schema) and its hash. The model is offered that stored definition, and only while the
 * server still lists the same one (service.ts compares on every connect).
 */

const KEY = 'mcp_client_servers'
const aad = (id: string, field: string) => `setting:mcp_client:${id}:${field}`

/** A tool definition as approved: what is hashed, stored and offered to the model. */
export interface ToolDef {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface ApprovedTool {
  hash: string
  def: ToolDef
  /** The server listed a different definition since the approval: not offered until approved again. */
  changed?: boolean
}

export interface ServerEntry {
  id: string
  name: string
  transport: OutsideTransport
  url?: string
  command?: string
  args?: string[]
  /** Sealed values (base64), by variable name. */
  env?: Record<string, string>
  /** Sealed bearer token (base64). */
  token?: string
  enabled: boolean
  ask: boolean
  tools: Record<string, ApprovedTool>
  /** stdio: `stdioIdentity` of the program, arguments and environment the engineer confirmed starting (a dialog in main). */
  startOk?: string
  /** stdio: what was confirmed (env values sealed as saved), to say what changed when asked again. */
  started?: { command: string; args: string[]; env: Record<string, string> }
}

/** What a local program is: its command, arguments and (sealed) environment. A start is confirmed for exactly this. */
export function stdioIdentity(e: Pick<ServerEntry, 'command' | 'args' | 'env'>): string {
  return createHash('sha256').update(stableJson([e.command ?? '', e.args ?? [], e.env ?? {}]), 'utf8').digest('hex')
}

interface SettingsRepo {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string | null): void
}

/** JSON with object keys sorted at every level: the same definition always hashes the same. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`
  if (v && typeof v === 'object')
    return `{${Object.keys(v as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  return JSON.stringify(v) ?? 'null'
}

/** The pin of one tool definition: SHA-256 over its name, description and input schema. */
export function defHash(d: ToolDef): string {
  return createHash('sha256').update(stableJson({ name: d.name, description: d.description, inputSchema: d.inputSchema }), 'utf8').digest('hex')
}

export class OutsideServerStore {
  constructor(
    private readonly repo: SettingsRepo,
    private readonly cipher: SecretCipher
  ) {}

  all(): ServerEntry[] {
    const raw = this.repo.getSetting(KEY)
    if (!raw) return []
    try {
      const j = JSON.parse(raw) as unknown
      return Array.isArray(j) ? (j as ServerEntry[]).filter((e) => e && typeof e.id === 'string' && (e.transport === 'http' || e.transport === 'stdio')) : []
    } catch {
      return []
    }
  }

  get(id: string): ServerEntry | undefined {
    return this.all().find((e) => e.id === id)
  }

  private write(list: ServerEntry[]): void {
    this.repo.setSetting(KEY, list.length ? JSON.stringify(list) : null)
  }

  /** Replace one entry (by id) or add it. */
  put(e: ServerEntry): void {
    const list = this.all()
    const i = list.findIndex((x) => x.id === e.id)
    if (i >= 0) list[i] = e
    else list.push(e)
    this.write(list)
  }

  remove(id: string): void {
    this.write(this.all().filter((e) => e.id !== id))
  }

  newId(): string {
    return randomUUID()
  }

  async seal(id: string, field: string, value: string): Promise<string> {
    return (await this.cipher.encrypt(Buffer.from(value, 'utf8'), aad(id, field))).toString('base64')
  }

  async open(id: string, field: string, sealed: string): Promise<string> {
    return (await this.cipher.decrypt(Buffer.from(sealed, 'base64'), aad(id, field))).toString('utf8')
  }

  /** The bearer token, opened (main only). */
  async token(e: ServerEntry): Promise<string | undefined> {
    return e.token ? this.open(e.id, 'token', e.token) : undefined
  }

  /** The stdio environment, opened (main only). */
  async env(e: ServerEntry): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(e.env ?? {})) out[k] = await this.open(e.id, `env:${k}`, v)
    return out
  }

  /** Session-only vault start: secrets saved last run are under a key that no longer exists. */
  dropEphemeralSecrets(): void {
    const list = this.all()
    for (const e of list) {
      delete e.token
      // The program would start with another environment than the one approved: approvals and the start confirmation go.
      if (e.env && Object.keys(e.env).length) {
        e.env = {}
        e.tools = {}
        delete e.startOk
        delete e.started
      }
    }
    if (list.length) this.write(list)
  }
}
