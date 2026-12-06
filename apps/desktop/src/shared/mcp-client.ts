import { isLoopbackEndpoint, parseEndpoint } from './ollama'
import type { PolicyLocks } from './policy'

/**
 * Outside tools (competitor gap G4): MCP servers the engineer adds in Settings › Assistant, whose
 * tools Aira may call once the engineer has enabled each one. Pure types and rules, shared by main
 * (enforcement) and the renderer (what the Settings section shows). Nothing here holds a secret.
 */

export type OutsideTransport = 'http' | 'stdio'

/** One approved tool, as Settings lists it. `changed`: the server changed its definition since it was approved. */
export interface OutsideApprovedTool {
  name: string
  changed: boolean
}

/** A saved server, as the renderer sees it: no token, no env values. */
export interface OutsideServerInfo {
  id: string
  name: string
  transport: OutsideTransport
  /** http: the URL as shown (no query string). */
  url?: string
  /** stdio: the program and its arguments, exactly as the engineer typed them. */
  command?: string
  args?: string[]
  /** stdio: the names of the environment variables set for it (values are sealed, never shown). */
  envKeys: string[]
  hasToken: boolean
  /** Tools are offered to Aira (off: the process is stopped and nothing is offered). */
  enabled: boolean
  /** Every call waits for Approve in the assistant panel. */
  ask: boolean
  /** stdio, or an http server on a loopback address. */
  local: boolean
  /** Why the team policy or the local-only setting keeps this server off, or null. */
  blocked: string | null
  tools: OutsideApprovedTool[]
}

/** A tool as the server lists it now, for the engineer to review (Settings › Connect). */
export interface OutsideToolListing {
  name: string
  title?: string
  /** The description exactly as Aira is offered it (cleaned and cut; names masked for the model). */
  description: string
  /** The input schema as Aira is offered it, pretty-printed. */
  schema: string
  /** The server's own read-only claim (MCP `readOnlyHint`). Shown, never trusted. */
  readOnlyClaim: boolean | null
  approved: boolean
  /** Approved before, and the definition is not the one approved. */
  changed: boolean
  /** The team policy's `allowedMcpTools` leaves it out. */
  blocked: boolean
}

export interface OutsideServerSave {
  /** Absent: a new server. */
  id?: string
  name: string
  transport: OutsideTransport
  url?: string
  /** A newly typed bearer token; absent keeps the saved one; '' removes it. */
  token?: string
  command?: string
  args?: string[]
  /** stdio env: a value absent keeps the saved value of that key; a key not listed is removed. */
  env?: { key: string; value?: string }[]
}

/** Calls to outside tools per assistant run. */
export const MAX_OUTSIDE_CALLS_PER_RUN = 10

/** The URL as shown, logged and audited: origin and path, never a query string or userinfo. */
export function displayUrl(url: string): string {
  const u = parseEndpoint(url)
  return u ? `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}` : url.split('?')[0]!.slice(0, 300)
}

/** Where a server's calls go: its URL, or the local program. */
export function destinationOf(s: Pick<OutsideServerInfo, 'transport' | 'url' | 'command'>): string {
  return s.transport === 'stdio' ? `local program ${s.command ?? ''}`.trim() : displayUrl(s.url ?? '')
}

/** A local program, or an http server on this machine (localhost, 127.0.0.0/8, ::1). */
export function isLocalServer(s: Pick<OutsideServerInfo, 'transport' | 'url'>): boolean {
  return s.transport === 'stdio' || isLoopbackEndpoint(s.url ?? '')
}

const glob = (pattern: string): RegExp => new RegExp('^' + pattern.trim().split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i')

/**
 * The policy's `allowedMcpServers`: a pattern (`*` matches anything) matches the server's name, its
 * URL (origin and path, no query) or, for a local program, its command as typed or its file name.
 */
export function serverAllowed(patterns: readonly string[] | null, s: Pick<OutsideServerInfo, 'name' | 'transport' | 'url' | 'command'>): boolean {
  if (!patterns) return true
  // Only what the user cannot rename binds: the URL, or a program named by its absolute path. The
  // server's name is the user's own label, and a bare program name is whatever PATH finds first.
  const subjects: string[] = []
  // `https://host/*` covers the bare `https://host` too (displayUrl drops a lone trailing slash).
  if (s.transport === 'http' && s.url) subjects.push(displayUrl(s.url), `${displayUrl(s.url).replace(/\/$/, '')}/`)
  if (s.transport === 'stdio' && s.command && isAbsoluteProgram(s.command)) subjects.push(s.command)
  return patterns.some((p) => subjects.some((x) => glob(p).test(x)))
}

/** `/usr/bin/x`, `C:\\x.exe` or `\\\\server\\x`: a program named by its full path, not looked up on PATH. */
export function isAbsoluteProgram(command: string): boolean {
  // A `..` segment would let `/opt/ipf/*` cover `/opt/ipf/../../tmp/x`.
  return /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(command) && !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(command)
}

/** The policy's `allowedMcpTools`: `server/tool` patterns, `*` matching anything (`netbox/` then `*`, or `get_*` tools of any server). */
export function toolAllowed(patterns: readonly string[] | null, server: string, tool: string): boolean {
  return !patterns || patterns.some((p) => glob(p).test(`${server}/${tool}`))
}

/** Why outside tools are off for everyone (policy), or null. */
export function outsideToolsBlockedBy(l: Pick<PolicyLocks, 'aiDisabled' | 'mcpClientDisabled'>): string | null {
  if (l.mcpClientDisabled) return 'Your team policy turns off outside tools.'
  if (l.aiDisabled) return 'Your team policy turns the assistant off.'
  return null
}

/**
 * Why this server may not be used, or null: the policy (off, not in `allowedMcpServers`), or the
 * assistant is kept on this machine (policy `assistantLocalOnly`, or the user's local-only setting)
 * and the server is not local.
 */
export function serverBlockedBy(
  l: Pick<PolicyLocks, 'aiDisabled' | 'mcpClientDisabled' | 'allowedMcpServers' | 'assistantLocalOnly'>,
  settings: { aiLocalOnly?: boolean },
  s: Pick<OutsideServerInfo, 'name' | 'transport' | 'url' | 'command'>
): string | null {
  const off = outsideToolsBlockedBy(l)
  if (off) return off
  if (!serverAllowed(l.allowedMcpServers, s)) return 'Your team policy does not allow this server.'
  // A local program can itself send data anywhere (mcp-remote, a cloud server run by npx): under the
  // policy's local-only, only a program the policy lists by its full path is local enough.
  if (l.assistantLocalOnly && s.transport === 'stdio' && !l.allowedMcpServers)
    return 'Your team policy keeps the assistant on this machine: a program can be used only when the policy lists its full path (allowedMcpServers).'
  if (!isLocalServer(s)) {
    if (l.assistantLocalOnly) return 'Your team policy keeps the assistant on this machine: only local servers (a program, or an address on this computer) can be used.'
    if (settings.aiLocalOnly) return 'Local only is on: only local servers (a program, or an address on this computer) can be used.'
  }
  return null
}

/**
 * The tool name Aira sees: `mcp__<server>__<tool>`, in the characters every provider accepts
 * ([a-zA-Z0-9_-]) and at most 64 long. Names that come out the same are told apart by the caller
 * (`uniqueToolNames`); a name is never parsed back (main keeps the map).
 */
export function outsideToolName(server: string, tool: string): string {
  const slug = (s: string, max: number) => s.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, max) || 'x'
  return `mcp__${slug(server, 20)}__${slug(tool, 64)}`.slice(0, 64)
}

/** Model-facing names for (server, tool) pairs, in order: a repeated name gets `_2`, `_3` … (still ≤ 64). */
export function uniqueToolNames(pairs: readonly { server: string; tool: string }[]): string[] {
  const used = new Set<string>()
  return pairs.map(({ server, tool }) => {
    const base = outsideToolName(server, tool)
    let name = base
    for (let n = 2; used.has(name); n++) name = base.slice(0, 64 - String(n).length - 1) + '_' + n
    used.add(name)
    return name
  })
}
