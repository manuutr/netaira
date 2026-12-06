import type { CloudProvider, AccountProvider } from './providers'
/**
 * Team policy (docs/POLICY.md): what the renderer learns about it. Pure types, no Node APIs.
 * The policy itself is loaded, validated and enforced in main.
 */

export type PolicyProvider = AccountProvider | CloudProvider | 'ollama'

/** Settings and limits a policy fixes; the UI shows "Managed by policy" on each. */
export interface PolicyLocks {
  /** Read-only mode is forced on. */
  readOnly: boolean
  /** Providers the user may connect; null: any. */
  allowedProviders: PolicyProvider[] | null
  /** Ollama servers allowed (exact origins); null: any. */
  allowedOllamaEndpoints: string[] | null
  /**
   * The assistant may only use on-device models (Ollama at a loopback address; shared/local-only.ts).
   * True when the policy sets `assistantLocalOnly`, or when its provider rules already allow nothing
   * else (Ollama only, every allowed server loopback). The status bar shows "Local only".
   */
  assistantLocalOnly: boolean
  /** The built-in TFTP server cannot be started (docs/design/TFTP.md § 8). */
  tftpDisabled: boolean
  /** The TFTP server may serve files but never receive them. */
  tftpReceiveDisabled: boolean
  /** The local MCP server cannot be turned on (`disableMcpServer`; see `mcpBlockedBy`). */
  mcpServerDisabled: boolean
  /** Aira cannot call outside MCP tools (`disableMcpClient`; shared/mcp-client.ts). */
  mcpClientDisabled: boolean
  /** Outside MCP servers allowed (name, URL or command patterns); null: any the engineer adds. */
  allowedMcpServers: string[] | null
  /** Outside tools allowed (`server/tool` patterns); null: any the engineer enables. */
  allowedMcpTools: string[] | null
  /** Local documents are off (`disableDocuments`): no library, and `search_documents` is never offered. */
  documentsDisabled: boolean
  /** Extra blocked command patterns, per platform key ("all" applies everywhere). */
  blockedCommands: Record<string, string[]>
  fleetMaxConcurrency: number | null
  fleetMaxTokenBudget: number | null
  /** Per-run token budget cap for the chat assistant. */
  runMaxTokenBudget: number | null
  /** The "what left this machine" log can't be turned off, and a request is not sent if it can't be logged. */
  egressLogRequired: boolean
  /** AI is off (an invalid policy fails closed). */
  aiDisabled: boolean
  /** No update checks at all, "Check now" included (D8: the only phone-home). */
  updatesDisabled: boolean
  /** The update channel is fixed; null: the user picks. */
  updateChannel: UpdateChannel | null
  /** Crash reports cannot be turned on. */
  crashReportsDisabled: boolean
  /** Crash reports, when a user opts in, go to this DSN (a self-hosted Sentry or GlitchTip); null: the user's or the built-in one. */
  crashReportDsn: string | null
  /** Images can't be attached to assistant questions (the policy's `assistantImages: false`). */
  assistantImagesDisabled: boolean
  /** Only the built-in personas, as shipped (the policy's `personas: "builtin"`): custom and edited ones are ignored. */
  builtinPersonasOnly: boolean
}

export type UpdateChannel = 'stable' | 'beta'

export type PolicyInfo =
  | { state: 'none'; source: string | null; locks: PolicyLocks }
  | { state: 'active'; source: string; name: string | null; message: string | null; locks: PolicyLocks }
  /** The file exists but is not a valid policy: read-only on, AI off. */
  | { state: 'invalid'; source: string; error: string; locks: PolicyLocks }

export const NO_LOCKS: PolicyLocks = {
  readOnly: false,
  allowedProviders: null,
  allowedOllamaEndpoints: null,
  assistantLocalOnly: false,
  tftpDisabled: false,
  tftpReceiveDisabled: false,
  mcpServerDisabled: false,
  mcpClientDisabled: false,
  allowedMcpServers: null,
  allowedMcpTools: null,
  documentsDisabled: false,
  blockedCommands: {},
  fleetMaxConcurrency: null,
  fleetMaxTokenBudget: null,
  runMaxTokenBudget: null,
  egressLogRequired: false,
  aiDisabled: false,
  updatesDisabled: false,
  updateChannel: null,
  crashReportsDisabled: false,
  crashReportDsn: null,
  assistantImagesDisabled: false,
  builtinPersonasOnly: false
}

export const MANAGED_BY_POLICY = 'Managed by policy'

/**
 * Why the local MCP server must stay off, or null. An outside agent sends device output to a model
 * Netaira does not choose and cannot log, so every policy that limits or records where the
 * assistant's data goes also keeps the server off.
 */
export function mcpBlockedBy(l: PolicyLocks): string | null {
  if (l.mcpServerDisabled) return 'Your team policy turns off agent access.'
  if (l.aiDisabled) return 'Your team policy turns the assistant off.'
  if (l.assistantLocalOnly) return 'Your team policy keeps the assistant on this machine; an outside agent\'s model cannot be checked.'
  if (l.allowedProviders) return 'Your team policy limits which providers may be used; an outside agent\'s model cannot be checked.'
  if (l.egressLogRequired) return 'Your team policy requires a log of what leaves this machine; an outside agent\'s requests cannot be logged.'
  return null
}
