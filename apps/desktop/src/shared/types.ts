import type { OutsideServerInfo, OutsideServerSave, OutsideToolListing } from './mcp-client'
import type { SessionEnvironment } from './environment'
import type { ControllerCert, ControllerCheck, ControllerInfo, ControllerInput, MerakiChoice, MerakiRegion } from './controllers'
import type { DocumentInfo, DocumentSource } from './documents'
import type { FortiApiCert, FortiApiCheck, FortiApiInfo, PanosApiCert, PanosApiCheck, PanosApiInfo } from './vendor-api'
import type { AccountAction, AccountProvider, AccountState, CloudProvider, Effort, EffortChoice } from './providers'
import type { FleetEvent, FleetInfo, FleetMentionRequest, FleetMentionResult, FleetScopePreview, FleetScopeSpec, FleetStartRequest } from './fleet'
import type { CommandPlan, CommandRunResult, Keymap, MultiEvent, MultiPreview, MultiPreviewRequest, MultiStartRequest, ResolvedTarget, Snippet, SnippetInput, TargetSpec } from './productivity'
import type { BackupResult, BackupRetention, BackupSchedule, BackupScheduleInput, BackupText, BackupVersion } from './backups'
/**
 * Types shared by main, preload and renderer. Nothing here may carry a secret:
 * passwords, private keys and the API key exist only in the main process.
 */
import type { Classification, Platform, SessionPlatform } from '@netaira/guard'
import type { EgressDetail, EgressQuery, EgressRow, EgressSearch, EgressStats } from './egress'
import type { PolicyInfo } from './policy'
import type { Persona } from './persona'
import type { AgentImage } from './images'
import type { CrashStatus, RendererError, InstallResult, RestartResult, UpdateStatus } from './privacy'
import type { ForwardApi, ForwardSpec, TransferApi } from './files'
import type { TftpApi } from './tftp'

export type { Platform, SessionPlatform, Classification }

/** What auto-detect learned about a device (set by main on connect, never by the renderer). */
export interface PlatformDetection {
  version?: string
  model?: string
  /** 0..1 */
  confidence: number
  at: number
}
export type Protocol = 'ssh' | 'telnet' | 'raw' | 'serial'

export interface SerialSettings {
  baudRate: number
  dataBits: 5 | 6 | 7 | 8
  parity: 'none' | 'even' | 'odd' | 'mark' | 'space'
  stopBits: 1 | 1.5 | 2
  flow: 'none' | 'rtscts' | 'xonxoff'
  /** BREAK length for Send Break (ROMMON, password recovery). */
  breakMs: number
}

/** Protocol-specific settings, stored as JSON. Unknown keys are dropped on save. */
export interface SessionOptions {
  /** Production makes automated sends read-only on this session; Staging and Lab are labels (shared/environment.ts). */
  environment?: SessionEnvironment
  serial?: SerialSettings
  ssh?: {
    /** Jump hosts, first hop first: ids of other SSH sessions. */
    jump?: string[]
    /** Authenticate with the local SSH agent (OpenSSH, Pageant, 1Password). */
    useAgent?: boolean
    agentForward?: boolean
    /** Offer legacy algorithms (group1 DH, ssh-dss, CBC) after modern ones. Default on. */
    legacyAlgorithms?: boolean
    /** Port forwards (-L/-R/-D) for this session; see shared/files.ts. */
    forwards?: ForwardSpec[]
  }
}

export const SERIAL_DEFAULTS: SerialSettings = { baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 1, flow: 'none', breakMs: 300 }

export interface Folder {
  id: string
  name: string
  parentId: string | null
  sort: number
}

/** Accent colors a session can carry (tab stripe, tree marker). Names, not hex: themes pick the shade. */
export const SESSION_COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
export type SessionColor = (typeof SESSION_COLORS)[number]

export interface Session {
  id: string
  name: string
  folderId: string | null
  host: string
  port: number
  protocol: Protocol
  /** `auto` until the first connect identifies the device; the guard refuses everything until then. */
  platform: SessionPlatform
  username: string
  credentialId: string | null
  logToFile: boolean
  notes: string
  options: SessionOptions
  /** Free-form labels ("core", "prod", "dc1"), lowercase, unique. */
  tags: string[]
  color: SessionColor | null
  /** Pinned to the Favorites section of the tree. */
  favorite: boolean
  /** Set by main when a tab for this session reaches "connected". Never written by the renderer. */
  lastConnectedAt: number | null
  /** Set by main when auto-detect identified the platform. Never written by the renderer. */
  detected?: PlatformDetection | null
  /**
   * Quick-connect session that lives only in main's memory until saved ("Save as session").
   * Never stored, never listed by sessions.list().
   */
  ephemeral?: boolean
}

/** Tree fields are optional: omitted ones keep their stored value (or the default for a new session). */
export type SessionInput = Omit<Session, 'id' | 'tags' | 'color' | 'favorite' | 'lastConnectedAt' | 'ephemeral' | 'detected'> & {
  id?: string
  tags?: string[]
  color?: SessionColor | null
  favorite?: boolean
}

/** What quick connect sends for an unsaved session: no credential, jump host, logging or notes. */
export type QuickSessionInput = Pick<SessionInput, 'name' | 'host' | 'port' | 'protocol' | 'platform' | 'username'> & { options: { serial?: SerialSettings } }

/** Bulk edit: every present field is applied to every listed session in one transaction. */
export interface SessionPatch {
  folderId?: string | null
  platform?: SessionPlatform
  username?: string
  credentialId?: string | null
  color?: SessionColor | null
  favorite?: boolean
  /** Added to each session's tags (deduplicated). */
  addTags?: string[]
  removeTags?: string[]
  /** Environment for every listed session; null clears it. */
  environment?: SessionEnvironment | null
}

export type CredentialKind = 'password' | 'key' | 'agent' | 'prompt'

/**
 * A credential profile as the renderer sees it: metadata only, never the secret itself.
 * - password: a stored password (or none: asked on connect)
 * - key: a private key (OpenSSH, PEM or PPK) plus an optional stored passphrase
 * - agent: the local SSH agent (OpenSSH, Pageant, 1Password)
 * - prompt: username only; the password is asked for every time
 */
/** A serial tab's modem-control lines, as last set on the port. `error`: why the last change was refused. */
export interface SerialLines {
  dtr: boolean
  rts: boolean
  /** BREAK is being sent. */
  brk: boolean
  error?: string
}

/** A paced multi-line paste (session-host/pacer.ts): lines sent of total; `done` once it ended. */
export interface PasteProgress {
  sent: number
  total: number
  done?: boolean
  cancelled?: boolean
  /** The paste stopped because the device rejected a line (ENGINEER-NATIVE: stop at the first error). */
  failed?: { line: number; text: string; error: string }
}

export interface CredentialInfo {
  id: string
  name: string
  username: string
  kind: CredentialKind
  /** A password or private key is stored. */
  hasSecret: boolean
  hasPassphrase: boolean
  /** Password profiles: the password is read from 1Password on connect (the vault holds only the reference). */
  from1Password: boolean
  /** Key profiles: "ssh-ed25519", "ssh-rsa"… */
  keyType: string | null
  /** Key profiles: "SHA256:…" of the public key (null when it can only be read with the passphrase). */
  keyFingerprint: string | null
  /** The stored key is encrypted and needs a passphrase (stored or asked on connect). */
  keyEncrypted: boolean
  /** Sessions that use this profile. */
  usedBy: number
}

/** Renderer → main when creating/updating a credential. Secrets flow one way only. */
export interface CredentialInput {
  id?: string
  name: string
  username: string
  kind: CredentialKind
  /** Password, or a pasted private key. Omit to keep the stored one; '' removes it. */
  secret?: string
  /** Key passphrase. Omit to keep; '' removes it (asked on connect). */
  passphrase?: string
  /** A key file picked with credentials.importKey (main read it; the renderer never sees the key). */
  keyToken?: string
  /** Password profiles: read the password from this 1Password reference (op://Vault/Item/field) on connect, instead of `secret`. */
  secretRef?: string
}

/** A private key file main read and parsed. The key itself stays in main behind `token`. */
export interface KeyImportInfo {
  token: string
  file: string
  format: 'openssh' | 'pem' | 'ppk2' | 'ppk3'
  keyType: string
  fingerprint: string | null
  encrypted: boolean
  comment: string
}

export type ConnState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'down'

export interface SessionVitals {
  steps: string[]
  connectedAt?: number
  /** Reconnecting: when the next attempt starts (epoch ms). The strip's countdown, the one place it shows. */
  retryAt?: number
  /** Reconnecting: how long this wait is in total (ms), for the countdown ring. */
  retryWait?: number
  /** Down after every automatic reconnect attempt failed: how many, and since when (the pane's panel). */
  gaveUp?: { attempts: number; since: number }
  rxAt?: number
  txAt?: number
  echoRtt?: number
  sampledAt?: number
}

export interface TabInfo {
  tabId: string
  sessionId: string
  state: ConnState
  detail?: string
  logPath?: string
  /** Where the tab connects to (shared/endpoint), as main knows it: a session edited since points elsewhere. */
  endpoint?: string
  /** The device was tagged Production when the tab connected. Counts only once the session was edited to point elsewhere. */
  production?: boolean
  /** Set on the state change where an established connection ended on its own (desktop notification). */
  dropped?: boolean
}

/**
 * How the data key that encrypts every secret is protected (D5):
 * keychain = OS keychain (safeStorage); master = master password (scrypt); session = memory only.
 */
export type VaultMode = 'keychain' | 'master' | 'session'

export interface VaultInfo {
  mode: VaultMode
  /** Master mode: the key is not in memory. Stored secrets can't be used until unlocked. */
  locked: boolean
  /** False on first run without a keyring: the user hasn't picked master password or session-only yet. */
  chosen: boolean
  keychainAvailable: boolean
  /** Secrets were sealed by a keychain that no longer answers. Nothing is deleted. */
  keychainBroken: boolean
  /** Linux: "gnome_libsecret", "kwallet", "basic_text"…; "dpapi" or "keychain" elsewhere. */
  backend: string
  /** Master mode: lock after this many idle minutes (0: never). */
  autoLockMin: number
  /** Secrets survive a restart. */
  persistent: boolean
}

export interface Settings {
  /** 'system' follows the OS (prefers-color-scheme). */
  theme: 'dark' | 'light' | 'system' | 'contrast'
  reduceMotion: boolean
  termSmoothCaret: boolean
  termLigatures: boolean
  /** Global AI read-only switch. When on, the agent can only run read-only commands. */
  aiReadOnly: boolean
  /** Agent access: the local MCP server for outside agents (127.0.0.1 only; off by default). */
  mcpServer: boolean
  /** IOS-XE changes use the device revert timer instead of the archive alone (opt-in; not yet checked on a device). */
  iosxeRevertTimer: boolean
  /** Its port on 127.0.0.1. */
  mcpPort: number
  /**
   * "Keep the assistant on this machine": only on-device models (Ollama at a loopback address) are
   * used; main refuses every other provider and endpoint. Forced on by a policy's `assistantLocalOnly`.
   */
  aiLocalOnly: boolean
  aiProvider: AiProviderId
  /** Anthropic model id. */
  aiModel: string
  openaiModel?: string
  geminiModel?: string
  /** The model a subscription client asks for ('' or missing: the account's default). */
  accountModels?: Partial<Record<AccountProvider, string>>
  /** Reasoning effort per provider (missing or 'default': the model decides). */
  aiEffort?: Partial<Record<AiProviderId, EffortChoice>>
  connectedAccounts?: Partial<Record<AccountProvider, boolean>>
  cloudKeys?: Partial<Record<CloudProvider, { saved: boolean; last4: string | null }>>
  /** Derived in main: an Anthropic key is stored (or set in the environment). The key itself never leaves main. */
  hasApiKey: boolean
  /** Derived in main: the last 4 characters of the stored key, for "Saved · ••••abcd". Null if unknown. */
  apiKeyLast4: string | null
  /** Ollama server for local models (air-gapped networks). */
  ollamaEndpoint: string
  /** Ollama model name ("qwen3:8b"); empty until one is picked. */
  ollamaModel: string
  /**
   * The remote plain-http Ollama endpoint the user acknowledged as unencrypted (exactly that
   * string; empty if none). Main refuses a non-loopback http endpoint unless it equals this.
   */
  ollamaInsecureAck: string
  /** Derived in main: the selected provider has what it needs to run (a key, or a picked local model). */
  aiConfigured: boolean
  /** The first-run card in the empty assistant panel was dismissed. */
  aiIntroDismissed: boolean
  /**
   * The user's assistant personas: their own and edited copies of built-ins (shared/persona.ts).
   * Shapes tone, name and focus only; placed after the fixed rules in the system prompt.
   */
  assistantPersonas: Persona[]
  /** The active persona's id (default `builtin:aira`). */
  assistantPersonaId: string
  /** Token budget for one assistant run (input-equivalent tokens, as fleet/budget.ts meters them). */
  aiRunTokenBudget: number
  /** Keep the "what left this machine" log (every model request, as sent; encrypted, local). */
  egressLog: boolean
  commandTimeoutMs: number
  outputCapBytes: number
  logDir: string
  /** Log file name with SecureCRT-style tokens (%S session, %H host, %Y-%M-%D, %h%m%s…). */
  logTemplate: string
  /** Prefix each logged line with a timestamp. */
  logTimestamps: boolean
  /** Start a new log file at midnight. */
  logRotateDaily: boolean
  keepAliveSec: number
  filesOnConnect: boolean
  autoReconnect: boolean
  /** Color interfaces, addresses, states and errors in terminal output (display only). */
  termHighlight: boolean
  /** Highlight rule sets in use (ids, shared/highlight-rules.ts). Painted only while termHighlight is on. */
  termHighlightSets: string[]
  /** Ghost-text completion and command hints at the device prompt (cli-model, never sends anything itself). */
  termAutocomplete: boolean
  /** Multi-line pastes: wait this long after each line, in ms (0–5000; 0 = off). */
  pasteLineDelayMs: number
  /** Multi-line pastes: wait this long between characters, in ms (0–100; 0 = off). */
  pasteCharDelayMs: number
  /** Multi-line pastes: send the next line only once the device shows its prompt again. */
  pasteWaitPrompt: boolean
  /** Extra font family tried before the bundled JetBrains Mono. Empty: bundled font. */
  termFontFamily: string
  termFontSize: number
  termLineHeight: number
  termCursorStyle: 'bar' | 'block' | 'underline'
  termCursorBlink: boolean
  /** Lines kept per tab. */
  termScrollback: number
  /** Terminal color theme id ("auto" follows the app theme). */
  termTheme: string
  /** Save each session's terminal history (encrypted) and show it again on the next connect. */
  termRestoreScrollback: boolean
  /** Open the last saved layout (its tabs, splits and sessions) when the app starts. */
  reopenLastLayout: boolean
  /**
   * Screen reader mode: xterm exposes its rows to assistive technology and new output is announced
   * through a polite, throttled live region. Offered when the OS reports a screen reader.
   */
  termScreenReader: boolean
  /** The "Screen reader detected" offer was answered (either way); not asked again. */
  a11yOfferAnswered: boolean
  /** Desktop notification when an approval waits and the window is not focused. */
  notifyApprovals: boolean
  /** Desktop notification when a session drops without the user closing it. */
  notifyDisconnects: boolean
  /** Opt-in desktop notification when an assistant run of 30 s or more, or a fleet run, finishes and the window is not focused. */
  notifyFinished: boolean
  /** Check for updates on start and every few hours (D8: the only thing Netaira sends on its own). */
  updateAutoCheck: boolean
  updateChannel: 'stable' | 'beta'
  /** Opt-in crash reports (D7), scrubbed before they leave. Off by default. */
  crashReports: boolean
  /** A Sentry or GlitchTip DSN for crash reports; empty: the one built into this release (if any). */
  crashReportDsn: string
  /** The first-run privacy screen was seen and answered. Nothing is checked or sent before that. */
  privacyReviewed: boolean
}

/** Fields computed by main; a settings patch can't set them. */
export type DerivedSettings = 'connectedAccounts' | 'cloudKeys' | 'hasApiKey' | 'apiKeyLast4' | 'aiConfigured'
export type SettingsPatch = Partial<Omit<Settings, DerivedSettings>>

// ------------------------------------------------------------------ AI providers

export type AiProviderId = AccountProvider | CloudProvider | 'ollama'

export const ANTHROPIC_MODELS: readonly { id: string; label: string; note: string }[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'Most capable · default' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'Faster, lower cost' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'Fastest, lowest cost' }
]
export const DEFAULT_OLLAMA_ENDPOINT = 'http://127.0.0.1:11434'

/**
 * Test (or connect) a provider. For Anthropic, `key` is a newly pasted key; without it main uses
 * the stored one. The key travels renderer → main once and is never returned.
 */
export interface AiTestRequest {
  provider: AiProviderId
  model: string
  key?: string
  endpoint?: string
  /** Ollama: the user acknowledged that this (remote, plain-http) endpoint is unencrypted. */
  insecureAck?: boolean
}

export type AiTestCode =
  | 'ok'
  | 'no_key'
  | 'invalid_key'
  | 'no_credits'
  | 'no_access'
  | 'model_not_found'
  | 'rate_limit'
  | 'overloaded'
  | 'network'
  | 'vault_locked'
  | 'no_tools'
  | 'bad_endpoint'
  | 'insecure_endpoint'
  /** The team policy refuses this provider or server (docs/POLICY.md). */
  | 'policy'
  | 'other'

export interface AiTestResult {
  ok: boolean
  code: AiTestCode
  /** One line for the user: "Connected to Claude Opus 5.5" or what to do about the error. */
  message: string
  /** Display name of the model that answered. */
  modelLabel?: string
  /** Ollama: the model has no tool calling, so the assistant runs in suggest mode with it. */
  suggestMode?: boolean
  /** After a successful connect: the saved settings. */
  settings?: Settings
}

export interface OllamaModel {
  name: string
  sizeBytes: number
  parameterSize?: string
  family?: string
  /** From /api/show capabilities; null if the server is too old to say. False: suggest mode. */
  tools: boolean | null
  /** The model's context length (/api/show model_info `<arch>.context_length`); null if unknown. */
  contextLength: number | null
  /** The `num_ctx` Netaira will run it with (the context length, capped). */
  numCtx: number
  /** /api/show lists "thinking": the effort control applies (Ollama's `think`). */
  thinking?: boolean
  /** /api/show lists "vision": the model reads images. */
  vision?: boolean
}

/** Health of the connected provider (Trust UX): what answers, and how the model will be used. */
export interface AiHealth {
  ok: boolean
  provider: AiProviderId
  /** "api.anthropic.com" or the Ollama host:port. */
  destination: string
  /** Loopback Ollama: prompts stay on this machine. */
  local: boolean
  model: string
  message: string
  /** Ollama server version. */
  version?: string
  /** False: suggest mode (the model proposes commands as text; you run each one). */
  tools?: boolean | null
  contextLength?: number | null
  numCtx?: number
  latencyMs?: number
  /** The team policy refuses this provider or server. */
  policy?: string
  /** Ollama: the model takes `think`. */
  thinking?: boolean
  /** Ollama: /api/show lists "vision" (the model reads images). */
  vision?: boolean
  /** Why the check failed, as a code (the trust bar words it; never parsed from `message`). */
  code?: AiTestCode
}

/** One model a picker offers. `efforts`: the levels the model accepts, when the provider says. */
export interface ModelChoice {
  id: string
  label: string
  efforts?: Effort[]
  /** The provider says the model shares no reasoning summary unless asked to think harder (Codex: default summary "none"). */
  quietThinking?: boolean
}
/** `live`: the provider's own list; `curated`: Netaira's (no list, or it could not be read: `note` says why). */
export type ModelList = { source: 'live' | 'curated'; models: ModelChoice[]; note?: string }

/**
 * Model discovery. A failure carries one fixed category and a fixed message chosen in main: never
 * text from the server's response (L4).
 */
export type OllamaModelsError = 'invalid_url' | 'unreachable' | 'timeout' | 'http_error' | 'not_ollama' | 'policy'
export type OllamaModelsResult =
  | { ok: true; models: OllamaModel[]; remote: boolean; insecure: boolean }
  | { ok: false; code: AiTestCode; error: OllamaModelsError; message: string }

// ------------------------------------------------------------------ AI agent

export type StepStatus = 'running' | 'ok' | 'blocked' | 'refused' | 'timeout' | 'error' | 'capped'

/** Agent event without routing info, as produced inside the agent. */
export type AgentEventBody =
  | { type: 'thinking'; runId: string; text: string }
  | { type: 'text'; runId: string; text: string }
  | { type: 'step'; runId: string; stepId: string; command: string; status: StepStatus; kind?: Classification['kind'] | 'outside-tool'; reason?: string; durationMs?: number; bytes?: number; preview?: string
      /** F5b: the local filter, as a label ("grep /down/ · last 30 lines"). */
      filter?: string
      /** What the filter kept ("showing last 30 of 2,410 lines"), or why it failed. */
      filterNote?: string
      /** Where the step ran when it is not the tab's device: a saved controller's name. */
      target?: string
      /** `search_documents`: the passages found, for the answer's source list (built in main, never from model text). */
      sources?: DocumentSource[] }
  | {
      type: 'proposal'
      runId: string
      proposalId: string
      commands: string[]
      rationale: string
      /** The platform's own lines around the change (configure terminal … end, configure … commit and-quit). */
      wrapper?: { before: string[]; after: string[]; abort?: string[]; /** Lines wait in a candidate until commit (Junos, EOS sessions…); otherwise each takes effect as typed (IOS). */ candidate?: boolean }
      /** The guard marks a line disruptive: the user approves by typing `confirm` (the device hostname). */
      disruptive?: { reasons: string[]; confirm: string }
      /** A single exec command (reload, clear …), not a configuration change. */
      exec?: boolean
      /** Why Netaira asks before running a read-only command (a ping to a name: a DNS lookup). */
      notice?: string
      /** Indexes of `commands` the command trees do not model ("Netaira doesn't recognise this command"). */
      unknown?: number[]
      /** Proposals v2: the lines that undo the change (shown; run on rollback when there is no device net). */
      rollback?: string[]
      /** Read-only commands run after the change, each with what the assistant expects to see. */
      verify?: { command: string; expect: string }[]
      /** The safety net armed on approval (or the rollback lines when the platform has none). */
      net?: ChangeNet
      /**
       * Lines that contain a long run of recent device output (an injection signal): per section,
       * the line index and the command whose output it appeared in.
       */
      copied?: { section: 'commands' | 'rollback' | 'verify'; index: number; from: string }[]
      /** Indexes of `commands` that enter a sub-mode, with the indexes of the lines typed in it (deselect together). */
      groups?: { head: number; members: number[] }[]
      /**
       * G3: the running config of the interface stanzas this change touches, read (guarded, redacted)
       * before the card, for its before and after. `error`: it could not be read; the card shows the plain lines.
       */
      current?: { stanzas: { head: string; command: string; lines: string[] }[] } | { error: string }
      /** A change plan the user wrote (Plan a change), not the assistant's proposal. */
      authored?: boolean
      /**
       * An outside tool call waiting for Approve (Settings › Outside tools, "Ask before each call"):
       * `commands` are the tool and the arguments exactly as they will be sent to `destination`.
       * Nothing runs on the device; read-only mode does not disarm it.
       */
      outside?: { server: string; destination: string }
    }
  /** A pending proposal closed in main (decided, timed out or cancelled); the card must stop offering a decision. */
  | { type: 'proposal-closed'; runId: string; proposalId: string; reason: 'timeout' | 'cancelled' | 'decided' }
  /**
   * Proposals v2: the life of an approved change after the approval (arm, apply, verify, then the
   * user's confirm or rollback, or the device's own rollback when its timer expires). It can arrive
   * after the run ended, so it names its tab.
   */
  | ({ type: 'change'; runId: string; tabId: string; proposalId: string } & ChangeUpdate)
  | { type: 'done'; runId: string; error?: string }
  /** Per-run token budget (Trust UX): input-equivalent tokens used of the run's budget (fleet/budget.ts units). */
  | { type: 'usage'; runId: string; used: number; budget: number; inputTokens: number; outputTokens: number; costUsd: number | null; closing?: boolean }
  /** Suggest mode: the model proposed these commands as text; each runs only when the user clicks it. */
  | { type: 'suggestions'; runId: string; items: AgentSuggestion[] }
  /** The run is on a model without tool calling: it can only suggest commands. */
  | { type: 'mode'; runId: string; suggest: boolean }
  /**
   * One model request started or ended. Between the two the panel watches for silence (no event
   * for 45 s: "No response from …"); a device command or a card waiting for the user never counts.
   * `model`: the one the provider reported when it did (`reported`), else the one selected ('' for
   * an account's default). `effort`: the effort sent, when one was chosen.
   */
  | { type: 'turn'; runId: string; state: 'start' | 'end'; provider: string; model: string; effort?: Effort; reported?: boolean }
  /** The provider sent something during a request (a streamed event, a client's progress line): at most once a second. */
  | { type: 'activity'; runId: string }

/** A command the model proposed in suggest mode, classified by the guard in main. The renderer only sends its id back. */
export interface AgentSuggestion {
  id: string
  /** The line(s) as they will run. Several only for a block of configuration lines (one proposal). */
  commands: string[]
  kind: 'read' | 'config' | 'disruptive' | 'blocked'
  /** The guard's reason (shown for anything that is not a read). */
  reason: string
  /**
   * A configuration group with a disruptive line (`shutdown` under an interface): still one proposal
   * (`kind: 'config'`, the card asks for the typed hostname), labelled disruptive, not "config".
   */
  disruptive?: true
}

/** The safety net of a change (ARCHITECTURE §6.3). `kind: 'rollback-lines'`: the platform has none. */
export interface ChangeNet {
  kind: 'commit-confirmed' | 'session-timer' | 'checkpoint' | 'archive' | 'revert-timer' | 'rollback-lines'
  label: string
  /** What happens without a confirmation, in one sentence. */
  detail: string
  /** The device rolls back by itself after this many minutes (timer nets). */
  minutes?: number
}

export type ChangePhase =
  /** Arming the net and applying the lines. */
  | 'applying'
  /** Applied and verified; waiting for the user's confirm or rollback. */
  | 'awaiting'
  /** Confirm or rollback in progress. */
  | 'confirming'
  | 'rolling-back'
  | 'confirmed'
  | 'rolled-back'
  /** The device's timer expired and it rolled the change back by itself. */
  | 'expired'
  /** Not applied (arming failed, a line failed on a candidate platform, refused). */
  | 'failed'
  /**
   * Netaira cannot tell the device's state (a commit that did not finish, an unreadable timer
   * check, an action whose result it could not verify): "state unknown — check the device". With
   * `actions` the change is still open (Confirm / Roll back check the device first); without, it is
   * closed and nothing more is sent for it.
   */
  | 'unknown'

/** What the user can do with an applied change. `by-hand`: they rolled it back on the device themselves; Netaira only records it. */
export type ChangeAction = 'confirm' | 'rollback' | 'by-hand'

export interface ChangeUpdate {
  phase: ChangePhase
  /** One line for the card (what happened, what is left on the device). */
  message?: string
  net?: ChangeNet
  /** Epoch ms when a timer net rolls back by itself. */
  deadline?: number
  /** The verify commands' redacted output, as run after the change. */
  verify?: { command: string; expect: string; status: StepStatus; output: string }[]
  /** The assistant's judgement of the verify output. */
  judgement?: { verified: boolean; summary: string }
  /** The lines the apply stopped at (partial). */
  partial?: boolean
  /** The user may still confirm or roll back. */
  actions?: ChangeAction[]
  /** Once the change is final (no action left): what main knows for the change record. */
  record?: ChangeRecordFacts
}

/**
 * The facts of a finished change that only main knows, for "Copy change record" (the card adds
 * the reason, net, checks and outcome message it already holds). Lines and names are as approved;
 * the renderer redacts everything again when it writes the Markdown.
 */
export interface ChangeRecordFacts {
  /** The hostname the change was bound to (the prompt's), else the session name. */
  device: string
  session: string
  platform: string
  environment?: SessionEnvironment
  /** Who proposed it: Aira, Aira in suggest mode, the engineer's plan, or an outside agent (MCP). */
  source: 'agent' | 'suggest' | 'plan' | 'mcp'
  approver: string
  approvedAt: number
  /** The ticked lines, in order. */
  approved: string[]
  /** Lines on the card the user left unticked. */
  skipped: string[]
  /**
   * What reached the device: `all`, `partial` (the first `applied` lines are live), `discarded`
   * (typed into a candidate, then discarded), `none` (nothing typed), `uncertain` (a commit did not
   * report back: it may be live).
   */
  applied: 'all' | 'partial' | 'discarded' | 'none' | 'uncertain'
  /** The approved lines the device accepted. */
  appliedLines: string[]
  /** The line the device rejected. */
  stoppedAt?: string
  /** IOS-XE: the archive file taken before the change. */
  snapshot?: string
  /** When the change reached this final state, and who decided (absent: the device or Netaira). */
  decidedAt: number
  decidedBy?: string
  /** The user says they undid it on the device; Netaira did not check. */
  byHand?: boolean
  /** The audit rows of this change, in order. */
  auditIds: number[]
}

/** Auto-detect progress for one tab (main → renderer, channel `term:platform`). */
export interface PlatformEvent {
  tabId: string
  sessionId: string
  state: 'detecting' | 'detected' | 'unknown'
  platform?: Platform
  version?: string
  model?: string
  /** Unknown: why (never reached a prompt, the probe did not tell). */
  reason?: string
}

/** Every event carries its tab so the renderer can route it before it knows the runId. */
export type AgentEvent = AgentEventBody & { tabId: string }

/**
 * Where a clicked desktop notification points (main → the window that owns it, `app:reveal`). It
 * only navigates: the window activates the tab or opens the fleet view.
 */
export interface RevealTarget {
  what: 'approval' | 'disconnect' | 'answer' | 'fleet'
  tabId?: string
}

export interface AgentRequest {
  tabId: string
  prompt: string
  /** Optional selected terminal text for "Explain this output". */
  selection?: string
  /**
   * Asked from the summon bar (docs/design/SUMMON.md): the model is asked to put commands for the
   * user in ```cli fences, and main classifies them as clickable suggestions (Run for reads only).
   */
  summon?: boolean
  /**
   * Images attached to the question (at most 4, prepared in the renderer: downscaled and
   * re-encoded). Main checks each again (llm/images.ts) and refuses a model that can't read them.
   */
  images?: AgentImage[]
}

/** The one-time chaining of the rows that existed before the chain (the 1.5 upgrade). */
export interface AuditChainGenesis {
  /** When the upgrade chained them (ms). */
  at: number
  rows: number
  /** The newest row chained then; rows after it were chained when written. */
  lastId: number
}

/** "Verify integrity": the chain recomputed from the first row (main/db/audit.ts). */
export type AuditVerifyResult =
  | { ok: true; rows: number; head: string; lastId: number | null; genesis: AuditChainGenesis | null }
  | { ok: false; rows: number; brokenId: number; problem: string; genesis: AuditChainGenesis | null }

export type AuditExportFormat = 'jsonl' | 'md'

export interface AuditExportResult {
  /** Null: the save dialog was cancelled. */
  file: string | null
  rows: number
  head: string | null
  verified: boolean
}

export interface AuditRow {
  id: number
  ts: number
  sessionName: string
  host: string
  /**
   * `app`: Netaira itself (the auto-detect probe), never on behalf of the model. `snippet`: a
   * snippet or button-bar button the user ran. `multi`: send-to-many and multi-device runs.
   * `backup`: a config backup capture. `transfer`: SFTP/SCP file operations; `forward`: port forwards.
   * `fleet`: a fleet run (F10): a worker's command, a refusal, or the scope's topology walk.
   * `tftp`: the built-in TFTP server (start, stop, transfers, refusals; docs/design/TFTP.md).
   */
  source: 'agent' | 'plan' | 'mcp' | 'outside-tool' | 'user' | 'app' | 'snippet' | 'multi' | 'backup' | 'transfer' | 'forward' | 'fleet' | 'capture' | 'safety-net' | 'neighbors' | 'change-check' | 'watch' | 'find-host' | 'tftp'
  command: string
  kind: string
  decision: 'executed' | 'blocked' | 'refused' | 'rejected' | 'timeout' | 'capped' | 'error' | 'inserted' | 'cancelled' | 'verified' | 'not-verified' | 'confirmed' | 'rolled-back' | 'expired' | 'unknown'
  reason: string
  approver: string | null
  durationMs: number | null
  bytes: number | null
  redactions: number | null
  /** Fleet runs: the run id and the lane (the device's session name). Null for every other source. */
  runId?: string | null
  lane?: string | null
}

export interface KnownHost {
  host: string
  port: number
  fingerprint: string
  keyType: string
  source: 'tofu' | 'import' | 'user'
  addedAt: number
}

export interface KnownHostsImport {
  added: number
  alreadyKnown: number
  /** Hosts whose imported key differs from one Netaira already trusts: left untouched. */
  conflicts: { host: string; port: number }[]
  hashed: number
  skipped: number
  file: string
}

// ------------------------------------------------------------------ interactive prompts

/**
 * Questions a connection asks the user mid-flight. Answers go back through prompts.answer. A changed
 * host key is not one of them: main asks that natively, where the window can't answer (review H1).
 */
export type HostPrompt =
  | { kind: 'keyboard-interactive'; host: string; name: string; instructions: string; prompts: { prompt: string; echo: boolean }[] }
  | { kind: 'secret'; host: string; secret: 'password' | 'passphrase'; label: string }

export interface PromptRequest {
  id: string
  tabId?: string
  sessionName?: string
  prompt: HostPrompt
  /** 1 for a first ask; higher when the device rejected the previous answer. */
  attempt: number
  /** Why this is asked again ("Wrong password. Try again (attempt 2 of 3)."). */
  error?: string
}

/** keyboard-interactive → string[]; secret → string. null cancels. */
export type PromptAnswer = boolean | string | string[] | null

// ------------------------------------------------------------------ export, import, folder sync (D3)

export interface ExportCounts {
  folders: number
  sessions: number
  credentials: number
  /** Credentials whose password, key or passphrase is in the file. */
  secrets: number
  knownHosts: number
  settings: boolean
}

export interface ExportResult {
  file: string
  counts: ExportCounts
}

/** A picked .netaira file, before the passphrase is entered. */
export interface ImportFile {
  token: string
  file: string
  createdAt: number
}

export interface ImportPreview {
  token: string
  file: string
  createdAt: number
  exportedAt: number
  includesSecrets: boolean
  counts: ExportCounts
  /** Same id here already: merge overwrites these with the file's version. */
  updates: { folders: number; sessions: number; credentials: number }
  /** Sessions with the same name and host as a local one under another id ("name (host)"). */
  duplicates: string[]
  /** The file trusts a different key than this machine: merge keeps the local key. */
  hostKeyConflicts: { host: string; port: number }[]
  /** Not in the file: replace deletes these. */
  localOnly: { folders: number; sessions: number; credentials: number; knownHosts: number }
  /**
   * "Retargeted (credentials removed)": sessions here that the file points at another host, port,
   * protocol or jump host, or gives agent forwarding. Their stored credential is detached.
   */
  retargeted: string[]
  /** Sessions the file connects with a credential stored here that they don't use here yet. */
  credentialAttached: string[]
  /** Host keys the file trusts for hosts it introduces or retargets: never imported (asked on first connect). */
  hostKeysWithheld: number
  /** Preferences that are applied (appearance only). */
  settingsApplied: string[]
  /** Preferences in the file that are never imported (security-relevant, machine-specific or unknown). */
  settingsIgnored: string[]
  /** Folder sync: local items the other machine deleted since; the merge removes them. */
  deletions: string[]
}

export interface ImportResult {
  mode: 'merge' | 'replace'
  folders: number
  sessions: number
  credentials: number
  knownHosts: number
  hostKeyConflicts: number
  settings: boolean
  /** Sessions whose credential was detached because the file retargeted them. */
  retargeted: number
  hostKeysWithheld: number
  /** Folder sync: items removed because the other machine deleted them. */
  deleted: number
}

export interface SyncStatus {
  enabled: boolean
  dir: string | null
  file: string | null
  includeSecrets: boolean
  lastWriteAt: number | null
  lastImportAt: number | null
  /** A sync file written elsewhere (newer than what this machine has seen). */
  incoming: { mtime: number } | null
  /** Writes wait while the vault is locked (the sync passphrase is in the vault). */
  paused: boolean
  error: string | null
}

// ------------------------------------------------------------------ session import (other tools, NetBox)

/** Where sessions come from. SecureCRT covers both the Sessions folder and the XML export. */
export type SessionImportSource = 'securecrt' | 'mobaxterm' | 'putty' | 'ssh-config' | 'csv' | 'netbox'

/** CSV columns the importer can map. Passwords are never mapped. */
export type CsvColumnField = 'name' | 'host' | 'port' | 'protocol' | 'username' | 'folder' | 'platform' | 'tags' | 'notes' | 'baud'

export interface SessionImportWarning {
  /** The record the warning is about: a session name, file, row or device. */
  item: string
  message: string
}

export type SessionImportStatus = 'new' | 'changed' | 'unchanged' | 'conflict'

/** One imported session in the preview. Never carries a password (the importers drop them). */
export interface SessionImportRow {
  /** Stable across re-plans of the same import: what `apply` refers to. */
  index: number
  status: SessionImportStatus
  name: string
  /** Where it lands: target folder, then the source folder when "keep source folders" is on. */
  folderPath: string[]
  host: string
  port: number
  protocol: Protocol
  username: string
  /** Null: the source did not say and no guess was made. */
  platform: Platform | null
  /** The platform was guessed from the name: confirm it. */
  platformGuessed: boolean
  /** The preview must ask for a platform ('missing') or should offer to confirm one ('guessed'). */
  platformPrompt: 'missing' | 'guessed' | null
  tags: string[]
  /** Jump hosts by session path, first hop first. */
  jump: string[]
  /** Changed / unchanged / some conflicts: the session already here. */
  existing?: { id: string; name: string; folderPath: string[] }
  /** Changed: which fields, as display text. */
  changes?: { field: string; from: string; to: string }[]
  /** Conflict: why the user has to decide (importing it anyway adds a separate session). */
  conflict?: { reason: 'ambiguous' | 'duplicate-in-import' | 'same-target'; message: string }
  /**
   * Changed: the update sends a saved credential somewhere new (another host, port, protocol or jump
   * chain, or a jump host other sessions connect through). Left unticked; main asks before applying it.
   */
  credentialMoves?: true
}

/** Re-sync: a session that came from this source but is gone from it now. Removed only when ticked. */
export interface SessionImportGoneRow {
  sessionId: string
  name: string
  folderPath: string[]
  host: string
}

export interface SessionImportOptions {
  /** Folder the import goes into (null: top level). */
  targetFolderId: string | null
  /** Recreate the source's folders below the target. */
  keepFolders: boolean
}

/** What main parsed, as a diff against what is here. The parsed data itself stays in main behind `token`. */
export interface SessionImportPlan {
  token: string
  source: SessionImportSource
  /** What was read: a file name, a folder, or the NetBox URL. */
  label: string
  /** A NetBox re-sync from the saved source. */
  resync: boolean
  rows: SessionImportRow[]
  gone: SessionImportGoneRow[]
  /** Folders the import would create, as paths. */
  newFolders: string[][]
  warnings: SessionImportWarning[]
  options: SessionImportOptions
  /** CSV only: the columns, so the user can map them when the header wasn't recognised. */
  csv?: {
    /** Positions, with the header text only when it is a recognised column title (never cell data). */
    columns: { index: number; header: string }[]
    hasHeader: boolean
    /** No host column was found: the preview must ask for a mapping. */
    needsMapping: boolean
    mapping: Partial<Record<CsvColumnField, number>>
  }
}

export interface SessionImportApply extends SessionImportOptions {
  token: string
  /** Row indexes to import (new and conflict rows are added, changed rows updated). */
  rows: number[]
  /** Re-sync: ids from `gone` to delete. */
  remove: string[]
  /** Platform per row index, for rows without one or with a guessed one. */
  platforms: Record<string, SessionPlatform>
}

export interface SessionImportOutcome {
  created: number
  updated: number
  removed: number
  /** Distinct folders the imported sessions are in (not counting the top level). */
  folders: number
  newFolders: number
  /** Jump hosts that could not be set because the jump session was not imported. */
  skippedJumps: number
  warnings: SessionImportWarning[]
}

/** The saved NetBox/Nautobot source for re-sync. The token stays in the vault. */
export interface NetBoxSource {
  url: string
  flavor: 'netbox' | 'nautobot'
  /** Query string of NetBox filters, e.g. "site=ams1&status=active". */
  filter: string
  targetFolderId: string | null
  keepFolders: boolean
  hasToken: boolean
  lastSyncAt: number | null
}

export interface NetBoxFetchRequest {
  url: string
  flavor: 'netbox' | 'nautobot'
  filter: string
  /** Omit to use the token saved in the vault. A new one is saved once a fetch succeeds. */
  token?: string
}

// ------------------------------------------------------------------ preload API

export interface SerialPortInfo {
  path: string
  label: string
  manufacturer?: string
  serialNumber?: string
  isUsb: boolean
}

/** The window frame, for the title bar: platform controls and traffic-light padding. */
export interface FrameState {
  platform: string
  maximized: boolean
  fullScreen: boolean
}

/** Help › About. */
export interface AppInfo {
  name: string
  version: string
  electron: string
  chrome: string
  node: string
  v8: string
  os: string
  license: string
}

export interface NetairaApi {
  /** Dev-build e2e run: side effects on the user's machine (clipboard) stay in memory. */
  testMode: boolean
  /** Phase 6: onboarding, per-host overrides, custom themes (shared/ux.ts), the bundled lab and deep links. */
  ux: {
    onboarding: { get(): Promise<import('./ux').OnboardingState>; set(s: import('./ux').OnboardingState): Promise<import('./ux').OnboardingState> }
    overrides: { get(): Promise<import('./ux').OverrideStore>; set(s: import('./ux').OverrideStore): Promise<import('./ux').OverrideStore> }
    /** Saved layouts (Layouts in the UI), validated in main. */
    layouts: {
      get(): Promise<import('./ux').LayoutStore>
      set(s: import('./ux').LayoutStore): Promise<import('./ux').LayoutStore>
      /** The layout to reopen at launch: once per app run, only with "Reopen last layout on launch" on. */
      launch(): Promise<import('./ux').SavedLayout | null>
    }
    /** The title bar "+" menu's order and hidden items (shared/ux.ts NEW_MENU_ITEMS), validated in main. */
    newMenu: {
      get(): Promise<import('./ux').NewMenuPrefs>
      set(m: import('./ux').NewMenuPrefs): Promise<import('./ux').NewMenuPrefs>
    }
    themes: {
      get(): Promise<import('./ux').CustomTheme[]>
      set(list: import('./ux').CustomTheme[]): Promise<import('./ux').CustomTheme[]>
      /** Main's file picker, then parse (.json or .itermcolors). Null when cancelled. Nothing is stored. */
      import(): Promise<import('./theme-file').ThemeDraft | null>
      /** Main's save dialog; false when cancelled. */
      export(t: import('./ux').CustomTheme): Promise<boolean>
    }
    /** Highlight rule sets (shared/highlight-rules.ts); patterns are validated in main on every write. */
    rules: {
      get(): Promise<import('./highlight-rules').HighlightRuleSet[]>
      set(list: import('./highlight-rules').HighlightRuleSet[]): Promise<import('./highlight-rules').HighlightRuleSet[]>
      /** Main's file picker, then validate; new ids, nothing stored. Null when cancelled. */
      import(): Promise<import('./highlight-rules').HighlightRuleSet[] | null>
      /** Main's save dialog; false when cancelled. */
      export(sets: import('./highlight-rules').HighlightRuleSet[]): Promise<boolean>
    }
    /** Main's file picker, then the persona schema with a fresh `user:` id. Null when cancelled. Nothing is stored. */
    importPersona(): Promise<Persona | null>
    /** `netaira://settings/<section>/<key>` from the OS, validated in main. */
    onDeepLink(cb: (link: import('./settings-registry').DeepLink) => void): () => void
    /** A desktop notification was clicked: go to what it was about (navigation only, never a decision). */
    onReveal(cb: (target: RevealTarget) => void): () => void
  }
  /** Available in the development build only. */
  lab?: {
    info(): Promise<{ running: boolean; sessionIds: string[] }>
    /** Start the bundled simulator lab on loopback and point the lab's sessions at it. */
    start(): Promise<{ running: boolean; sessionIds: string[] }>
  }
  scrollback: {
    /** Serialized xterm contents for a session (encrypted at rest). No-op without a secure keychain. */
    save(sessionId: string, data: string): Promise<void>
    load(sessionId: string): Promise<{ data: string; savedAt: number } | null>
    clear(sessionId?: string): Promise<void>
    /** Main asks every tab to save now (window close, quit); resolve once the saves were sent. */
    onFlush(cb: () => Promise<void> | void): () => void
  }
  knownHosts: {
    list(): Promise<KnownHost[]>
    remove(host: string, port: number): Promise<void>
    /** Import ~/.ssh/known_hosts (fixed path, read in main). */
    importOpenSsh(): Promise<KnownHostsImport>
  }
  /** Network controllers (Catalyst Center, APIC, Meraki) Aira may ask read-only questions. */
  controllers: {
    list(): Promise<ControllerInfo[]>
    /** Connect and read the certificate. Sends nothing. */
    probe(host: string, port: number): Promise<ControllerCert>
    /** Trust `pin` (the one probe just showed), log in once with the credential profile, then save. */
    save(input: ControllerInput): Promise<{ info: ControllerInfo; check: ControllerCheck }>
    remove(id: string): Promise<void>
    /** Meraki: the organizations the profile's API key can read (main uses the key; it never comes here). */
    merakiOrgs(region: MerakiRegion, credentialId: string): Promise<MerakiChoice[]>
    /** Meraki: one organization's networks, to pick the one Aira may ask about. */
    merakiNetworks(region: MerakiRegion, credentialId: string, orgId: string): Promise<MerakiChoice[]>
  }
  /** Local documents Aira may search (Settings › Assistant › Documents). Files are chosen in main's picker. */
  documents: {
    list(): Promise<DocumentInfo[]>
    /** Opens the file picker in main and indexes the files chosen. */
    add(): Promise<{ added: DocumentInfo[]; skipped: { name: string; reason: string }[] }>
    remove(id: string): Promise<void>
    reindex(id: string): Promise<DocumentInfo>
    /** Show the document's file in the system file manager. */
    reveal(id: string): Promise<void>
  }
  /** FortiOS REST API access for a saved FortiGate session (read-only assistant questions). */
  fortiApi: {
    info(sessionId: string): Promise<FortiApiInfo | null>
    /** Connect to the session's host and port and read its certificate. Sends nothing. */
    probe(sessionId: string, port: number): Promise<FortiApiCert>
    /** Trust `pin` (the one probe just showed) and check the token; stored only if the check passes. */
    save(req: { sessionId: string; port: number; pin: string; token?: string }): Promise<{ info: FortiApiInfo; check: FortiApiCheck }>
    forget(sessionId: string): Promise<void>
  }
  /** PAN-OS XML API access for a saved Palo Alto session (read-only assistant questions). The key never comes back. */
  panosApi: {
    info(sessionId: string): Promise<PanosApiInfo | null>
    /** Connect to the session's host and port and read its certificate. Sends nothing. */
    probe(sessionId: string, port: number): Promise<PanosApiCert>
    /** Trust `pin` and check the key with `show system info`; stored only if the check passes. */
    save(req: { sessionId: string; port: number; pin: string; token?: string }): Promise<{ info: PanosApiInfo; check: PanosApiCheck }>
    forget(sessionId: string): Promise<void>
  }
  serial: { list(): Promise<SerialPortInfo[]> }
  prompts: {
    onAsk(cb: (req: PromptRequest) => void): () => void
    /** The prompt was answered elsewhere or timed out. */
    onDone(cb: (id: string) => void): () => void
    answer(id: string, value: PromptAnswer): Promise<void>
  }
  sessions: {
    list(): Promise<{ folders: Folder[]; sessions: Session[] }>
    save(s: SessionInput): Promise<Session>
    remove(id: string): Promise<void>
    saveFolder(f: { id?: string; name: string; parentId: string | null }): Promise<Folder>
    removeFolder(id: string): Promise<void>
    move(sessionId: string, folderId: string | null): Promise<void>
    /** Move sessions and folders in one go (drag and drop). Folders never move into themselves. */
    moveMany(items: { sessionIds: string[]; folderIds: string[] }, folderId: string | null): Promise<void>
    bulkUpdate(ids: string[], patch: SessionPatch): Promise<Session[]>
    /** Quick connect: an unsaved session main knows about until its last tab closes. */
    createEphemeral(s: QuickSessionInput): Promise<Session>
    /** Delete sessions and folders in one transaction (saved terminal history goes too). */
    removeMany(items: { sessionIds: string[]; folderIds: string[] }): Promise<void>
    /** Persist a quick-connect session under the same id, so the open tab keeps working. */
    saveEphemeral(id: string, patch: { name: string; folderId: string | null }): Promise<Session>
    /** Set (or correct) the platform of a saved or quick-connect session; open tabs use it at once. */
    setPlatform(id: string, platform: SessionPlatform): Promise<Session>
    /** `from`: the notes this text was edited from. When others were saved since, nothing is written and the session comes back with those. */
    setNotes(id: string, notes: string, from?: string): Promise<Session>
    /** Another window changed sessions, folders, credentials or settings. */
    onChange(cb: () => void): () => void
  }
  credentials: {
    /** Metadata only: never a password, key or passphrase. */
    list(): Promise<CredentialInfo[]>
    save(c: CredentialInput): Promise<CredentialInfo>
    replacePasswords(ids: string[], password: string): Promise<number>
    /** The 1Password reference a password profile reads from (not a secret), or null. Needs the vault unlocked. */
    reference(id: string): Promise<string | null>
    /** Main runs `op read` and drops the value: only whether it worked comes back. */
    test1Password(reference: string): Promise<{ ok: true } | { ok: false; message: string }>
    remove(id: string): Promise<void>
    /** Main shows a file picker, reads and parses the key, and keeps it; null if cancelled. */
    importKey(): Promise<KeyImportInfo | null>
  }
  vault: {
    status(): Promise<VaultInfo>
    /** The password crosses to main once and is never stored or returned. */
    unlock(password: string): Promise<VaultInfo>
    lock(): Promise<VaultInfo>
    setMode(req: { mode: VaultMode; password?: string; current?: string }): Promise<VaultInfo>
    changePassword(current: string, next: string): Promise<VaultInfo>
    /** Master mode needs the current master password; main confirms turning it off. */
    setAutoLock(minutes: number, current?: string): Promise<VaultInfo>
    /** Broken keychain: try to unseal the data key again. */
    retryKeychain(): Promise<VaultInfo>
    /** Broken keychain: give up on it and start over with a master password (stored secrets are lost; main confirms). */
    resetToMaster(password: string): Promise<VaultInfo>
    /** User activity (throttled by the caller): pushes auto-lock back. */
    touch(): void
    onChange(cb: (v: VaultInfo) => void): () => void
    /** Main needs a stored secret while locked (connecting, reconnecting). */
    onUnlockRequest(cb: () => void): () => void
    /** The user declined to unlock: pending connects go on without stored secrets. */
    skipUnlock(): Promise<void>
  }
  data: {
    /** Main asks where to save (and confirms when secrets are included). Null if cancelled. */
    exportFile(req: { passphrase: string; includeSecrets: boolean }): Promise<ExportResult | null>
    pickImport(): Promise<ImportFile | null>
    previewImport(token: string, passphrase: string): Promise<ImportPreview>
    applyImport(token: string, mode: 'merge' | 'replace'): Promise<ImportResult>
    cancelImport(token: string): Promise<void>
  }
  sync: {
    status(): Promise<SyncStatus>
    /** Main shows a folder picker. */
    pickDir(): Promise<{ dirToken: string; dir: string } | null>
    enable(req: { dirToken: string; passphrase: string; includeSecrets: boolean }): Promise<SyncStatus>
    disable(): Promise<SyncStatus>
    syncNow(): Promise<SyncStatus>
    /** Decrypt the newer sync file with the stored passphrase; apply with data.applyImport. */
    previewIncoming(): Promise<ImportPreview>
    onStatus(cb: (s: SyncStatus) => void): () => void
  }
  importer: {
    /**
     * Main shows the native picker for `source` ('dir': SecureCRT's Sessions folder; 'default': the
     * standard location, ~/.ssh/config), reads and parses it. Null if cancelled.
     */
    pick(source: Exclude<SessionImportSource, 'netbox'>, mode?: 'file' | 'dir' | 'default'): Promise<SessionImportPlan | null>
    fetchNetBox(req: NetBoxFetchRequest): Promise<SessionImportPlan>
    /** Fetch again from the saved NetBox source; sessions gone from it are listed in `gone`. */
    resyncNetBox(): Promise<SessionImportPlan>
    /** Re-plan with another target folder, folder mode or CSV column mapping. */
    plan(token: string, options: SessionImportOptions & { csv?: { mapping: Partial<Record<CsvColumnField, number>>; hasHeader: boolean } }): Promise<SessionImportPlan>
    apply(req: SessionImportApply): Promise<SessionImportOutcome>
    cancel(token: string): Promise<void>
    netBoxSource(): Promise<NetBoxSource | null>
    /** Delete the saved source and its token. */
    forgetNetBox(): Promise<void>
  }
  term: {
    open(tabId: string, sessionId: string, cols: number, rows: number, password?: string): Promise<TabInfo>
    write(tabId: string, data: string): void
    /** A confirmed multi-line paste: the session host paces it when the tab's paste pacing is on. */
    paste(tabId: string, data: string): void
    /** Stop a paced paste after the line being sent. */
    cancelPaste(tabId: string): void
    /** A paced paste's progress (lines sent of total; `done` when it ended). */
    onPaste(cb: (tabId: string, p: PasteProgress) => void): () => void
    resize(tabId: string, cols: number, rows: number): void
    /** Flow control: tell the session host `n` characters of output have been rendered. */
    ack(tabId: string, n: number): void
    sendBreak(tabId: string): void
    setSignals(tabId: string, s: { dtr?: boolean; rts?: boolean }): void
    /** Serial tabs: DTR, RTS and BREAK as the port has them (status bar). */
    onVitals(cb: (tabId: string, sample: SessionVitals) => void): () => void
    onSignals(cb: (tabId: string, lines: SerialLines) => void): () => void
    close(tabId: string): Promise<void>
    reconnect(tabId: string, password?: string): Promise<TabInfo | undefined>
    onData(cb: (tabId: string, data: string) => void): () => void
    onState(cb: (info: TabInfo) => void): () => void
    /** Auto-detect progress and results. */
    onPlatform(cb: (e: PlatformEvent) => void): () => void
  }
  /** Command blocks: re-run goes through main's guard (a read runs via the executor; anything else is only inserted). */
  blocks: {
    rerun(tabId: string, command: string): Promise<{ action: 'ran'; status: 'ok' | 'timeout' | 'capped' | 'error'; error?: string } | { action: 'insert'; command: string; reason: string }>
  }
  agent: {
    run(req: AgentRequest): Promise<{ runId: string }>
    cancel(runId: string): Promise<void>
    /**
     * `ack`: the hostname typed to approve a disruptive proposal. `lines`: the indexes of the
     * proposal's lines the user ticked (all when omitted); main re-checks the subset.
     */
    decide(proposalId: string, approve: boolean, ack?: string, lines?: number[]): Promise<void>
    /** Confirm or roll back an applied change (the user only; the model never confirms). */
    change(proposalId: string, action: ChangeAction): Promise<void>
    reset(tabId: string): Promise<void>
    /** Suggest mode: run a command the model suggested, by its id (main holds the command). */
    runSuggestion(suggestionId: string): Promise<{ runId: string }>
    /** Plan a change: the user's own lines, rollback and verify, through the same checks, card and safety net (no model). */
    plan(req: ChangePlanRequest): Promise<{ runId: string }>
    onEvent(cb: (e: AgentEvent) => void): () => void
  }
  /** Agent access: the local MCP server for outside agents. */
  /** Outside tools: MCP servers whose approved tools Aira may call (Settings › Assistant). No secret comes back. */
  mcpClient: {
    list(): Promise<OutsideServerInfo[]>
    save(input: OutsideServerSave): Promise<OutsideServerInfo>
    remove(id: string): Promise<void>
    setServer(id: string, patch: { enabled?: boolean; ask?: boolean }): Promise<OutsideServerInfo>
    /** Connect (starting a local program if it is one) and list its tools for review. */
    connect(id: string): Promise<OutsideToolListing[]>
    /** Approve (pin the definition just listed) or withdraw one tool. */
    setTool(id: string, tool: string, on: boolean): Promise<OutsideToolListing[]>
  }
  mcp: {
    status(): Promise<McpStatus>
    /** Make a new token and copy the client setup line (with it) to the clipboard. The old token stops working. */
    newToken(client: 'claude' | 'json'): Promise<McpStatus>
    revoke(): Promise<McpStatus>
    onStatus(cb: (s: McpStatus) => void): () => void
  }
  /** "What left this machine": every model request as sent (encrypted, local). */
  egress: {
    list(q?: EgressQuery): Promise<EgressRow[]>
    /** Like `list`, and says whether the payloads were searched too (not while the vault is locked). */
    search(q?: EgressQuery): Promise<EgressSearch>
    get(id: number): Promise<EgressDetail | null>
    stats(): Promise<EgressStats>
    /** Write rows (all when `ids` is empty) as JSON Lines to a file chosen in main's save dialog. */
    exportTo(ids?: number[]): Promise<{ file: string | null; rows: number }>
  }
  /** The team policy (docs/POLICY.md), as loaded in main. */
  policy: {
    info(): Promise<PolicyInfo>
  }
  /** Auto-update (Phase 7). Never restarts while a session is open. */
  updates: {
    status(): Promise<UpdateStatus>
    /** "Check now": works with automatic checks off, never against the team policy. */
    check(): Promise<UpdateStatus>
    /** Install now and restart: refused in main while any session is open. */
    restart(): Promise<RestartResult>
    /** The Update button (notify mode): download the installer and check it against the release checksums. */
    fetch(): Promise<UpdateStatus>
    /** Open the downloaded installer; refused while any session is open when it closes Netaira. */
    install(): Promise<InstallResult>
    onStatus(cb: (s: UpdateStatus) => void): () => void
  }
  /** Opt-in crash reports (D7). */
  crash: {
    status(): Promise<CrashStatus>
    /** A synthetic error through the real pipeline; never crashes a process. */
    test(): Promise<{ ok: boolean; status: number | null; id: string | null }>
    /** A renderer error; main drops it unless reports are on, and scrubs it. */
    report(e: RendererError & { kind: 'exception' | 'rejection' | 'render' }): Promise<void>
    /** Main asks for confirmation itself before sending a native dump. */
    sendDump(id: string): Promise<{ ok: boolean; reason?: 'off' | 'missing' | 'cancelled' | 'failed' }>
    deleteDump(id: string): Promise<boolean>
    /** Delete every native dump on this machine; returns how many. */
    deleteAllDumps(): Promise<number>
  }
  audit: {
    list(limit?: number): Promise<AuditRow[]>
    /** Recompute the hash chain in main (batched; a large log takes a moment). */
    verify(): Promise<AuditVerifyResult>
    /** Verify, then save the whole log through main's save dialog. */
    exportTo(format: AuditExportFormat): Promise<AuditExportResult>
  }
  workspaceChat: import('./workspace-chat').WorkspaceChatApi
  packets: import('./packets').PacketsApi
  device: import('./device-reads').DeviceReadsApi
  watch: import('./device-reads').WatchApi
  /** Check across a change window's devices (main/productivity/multi-check.ts). */
  multiCheck: import('./device-reads').MultiCheckApi
  /** SFTP/SCP file transfers (shared/files.ts). */
  transfer: TransferApi
  /** Port forwarding per tab (shared/files.ts). */
  forward: ForwardApi
  /** The built-in TFTP server (docs/design/TFTP.md). */
  tftp: TftpApi
  /** Config backups. Config text is always redacted; there is no restore (nothing is pushed to a device). */
  backups: {
    list(sessionId?: string): Promise<BackupVersion[]>
    get(id: string): Promise<BackupText>
    take(sessionIds: string[]): Promise<BackupResult[]>
    /** The running config now (captured through the guard, audited, not stored). */
    live(sessionId: string): Promise<BackupText>
    /** The device was renamed: back it up once more, accepting exactly this new name (audited). */
    acceptRename(sessionId: string, hostname: string): Promise<BackupResult>
    remove(id: string): Promise<void>
    /** Write a version to a file chosen in main's save dialog. Redacted unless `includeSecrets` (main confirms). */
    exportVersion(id: string, includeSecrets: boolean): Promise<{ file: string | null }>
    schedules(): Promise<(BackupSchedule & { sessions: number })[]>
    saveSchedule(s: BackupScheduleInput): Promise<BackupSchedule>
    removeSchedule(id: string): Promise<void>
    retention(): Promise<BackupRetention>
    setRetention(r: BackupRetention): Promise<BackupRetention>
    onChanged(cb: () => void): () => void
  }
  ai: {
    /** Make a minimal real request with these settings; nothing is saved. */
    account(provider: AccountProvider, action: AccountAction): Promise<AccountState>
    test(req: AiTestRequest): Promise<AiTestResult>
    /** Test, and on success save the provider, model and key (Anthropic) or endpoint (Ollama). */
    connect(req: AiTestRequest): Promise<AiTestResult>
    /** Models installed on an Ollama server, with tool-calling support. */
    ollamaModels(endpoint: string): Promise<OllamaModelsResult>
    /** The models a provider offers (its live list when it has one, else Netaira's curated list). Never Ollama: see ollamaModels. */
    models(provider: AiProviderId): Promise<ModelList>
    /** Health of the connected provider (no tokens spent). */
    health(): Promise<AiHealth>
  }
  links: {
    /** Open an http(s) link in the OS browser (main refuses anything else). Ask the user first. */
    open(url: string): Promise<void>
  }
  /** Assistive technology (docs/ACCESSIBILITY.md). */
  a11y: {
    /** The OS reports an active screen reader (Electron's accessibilitySupportEnabled). */
    screenReader(): Promise<boolean>
    onScreenReader(cb: (on: boolean) => void): () => void
  }
  /** The frameless window's own controls (Windows and Linux) and its state. */
  frame: {
    state(): Promise<FrameState>
    minimize(): Promise<void>
    toggleMaximize(): Promise<FrameState>
    /** Same as the OS close: asks first when sessions are open. */
    close(): Promise<void>
    onState(cb: (s: FrameState) => void): () => void
  }
  /** The application menu (shared/menu.ts): the native macOS menu, the dock, the jump list. */
  menu: {
    /** What the menu shows now (labels, enabled, checked, keys, recent sessions, tabs). Display only. */
    setState(snapshot: import('./menu').MenuSnapshot): Promise<void>
    /** A native menu, the dock or the jump list chose a command. The renderer re-checks and runs it. */
    onCommand(cb: (c: { id: string; arg?: string }) => void): () => void
  }
  /** App-level commands main carries out (window, zoom, help links, quit) and the About details. */
  app: {
    command(id: import('./menu').MainCommand): Promise<void>
    info(): Promise<AppInfo>
    /** File › Save output as…: main asks where (its own dialog) and writes the text there. */
    saveOutput(name: string, text: string): Promise<string | null>
    /** A finished change's record (a `.md` name): main's own save dialog, then main writes it. */
    saveChangeRecord(name: string, text: string): Promise<string | null>
  }
  settings: {
    get(): Promise<Settings>
    /** Not the log folder: that is chosen in main's folder dialog (chooseLogDir). */
    update(patch: Omit<SettingsPatch, 'logDir'>): Promise<Settings>
    /** Main's folder dialog; null when cancelled. */
    chooseLogDir(): Promise<Settings | null>
    setApiKey(key: string | null, provider?: CloudProvider): Promise<Settings>
  }
  /** Rebound shortcuts (Settings → Keyboard). */
  keymap: {
    get(): Promise<Keymap>
    set(km: Keymap): Promise<Keymap>
  }
  /** Snippets and the button bar. Bodies are filled and classified in main; the renderer sends ids and values. */
  snippets: {
    list(): Promise<Snippet[]>
    save(s: SnippetInput): Promise<Snippet>
    remove(id: string): Promise<void>
    reorder(ids: string[]): Promise<Snippet[]>
    /** Classify a run snippet for a tab: what will run, and what it needs (confirmation, typed hostname). */
    prepare(snippetId: string, tabId: string, vars: Record<string, string>): Promise<CommandPlan>
    /** Run (approve) or decline a prepared plan. */
    run(planId: string, approve: boolean, ack?: string): Promise<CommandRunResult>
    /** Insert snippet: the filled line to type at the prompt (no Enter). */
    insert(snippetId: string, tabId: string, vars: Record<string, string>): Promise<{ text: string; kind: string; reason: string }>
  }
  /** Send-to-many and multi-device runs. Targets are resolved and every line classified in main. */
  multi: {
    info(): Promise<{ parser: boolean; maxTargets: number; maxConcurrency: number }>
    resolve(targets: TargetSpec): Promise<ResolvedTarget[]>
    preview(req: MultiPreviewRequest): Promise<MultiPreview>
    start(req: MultiStartRequest): Promise<{ runId: string }>
    cancel(runId: string): Promise<void>
    /** Leave a preview without starting it (a configuration preview is audited as declined). */
    decline(previewId: string): Promise<void>
    onEvent(cb: (e: MultiEvent) => void): () => void
  }
  /** Fleet agent (F10, read-only investigation). Scopes are resolved and stored in main; runs start by scope id. */
  fleet: {
    info(): Promise<FleetInfo>
    scope(spec: FleetScopeSpec): Promise<FleetScopePreview>
    /** "@ai … @edge-r1": resolve the mentions in the user's text (saved sessions only) and, when they all resolve, the scope preview. */
    mentions(req: FleetMentionRequest): Promise<FleetMentionResult>
    start(req: FleetStartRequest): Promise<{ runId: string }>
    cancel(runId: string): Promise<void>
    /** Stop one lane of a run (the rest goes on). */
    cancelLane(runId: string, lane: string): Promise<boolean>
    onEvent(cb: (e: FleetEvent) => void): () => void
  }
}

/** Plan a change (the user's own MOP for one device): main checks every line like a proposal. */
export interface ChangePlanRequest {
  tabId: string
  commands: string[]
  rollback: string[]
  verify: { command: string; expect: string }[]
  rationale: string
}

/** Agent access: the local MCP server's state (Settings › Assistant, status bar). */
export interface McpStatus {
  /** The user's switch (forced off by a limiting policy). */
  enabled: boolean
  listening: boolean
  port: number
  url: string
  /** A token exists (only its digest is stored; it is shown once, on the clipboard). */
  hasToken: boolean
  /** Why a policy keeps it off, or null. */
  blocked: string | null
  /** Why it could not listen (port in use …), or null. */
  error: string | null
}
