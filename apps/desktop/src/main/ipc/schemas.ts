import { ENVIRONMENTS } from '@shared/environment'
import { PROVIDERS, CLOUD_PROVIDERS, ACCOUNT_PROVIDERS, EFFORTS, MODEL_ID_RE } from '@shared/providers'
import { SESSION_PLATFORMS } from '@netaira/guard'
import { z } from 'zod'
import { parseOrigin } from '@shared/ollama'
import { parseDsn } from '@shared/privacy'
import { isOpReference, OP_REFERENCE_MAX } from '@shared/onepassword'
import { SESSION_COLORS } from '@shared/types'
import { LIMITS, SET_ID } from '@shared/highlight-rules'
import { PERSONA_LIMITS, personaProblem, validAvatar } from '@shared/persona'
import { IMAGE_LIMITS, IMAGE_MEDIA_TYPES, MAX_IMAGE_BASE64 } from '@shared/images'

/** Every IPC payload from the renderer is validated here before main acts on it. */
const id = z.string().min(1).max(64)
const name = z.string().trim().min(1).max(120)
const tag = z.string().trim().min(1).max(40).regex(/^[^\s,]+$/, 'no spaces or commas')
const tags = z.array(tag).max(32)
const color = z.enum(SESSION_COLORS).nullable()
const ids = z.array(id).min(1).max(5000)

const serialSettings = z
  .object({
    baudRate: z.number().int().min(50).max(4_000_000),
    dataBits: z.union([z.literal(5), z.literal(6), z.literal(7), z.literal(8)]),
    parity: z.enum(['none', 'even', 'odd', 'mark', 'space']),
    stopBits: z.union([z.literal(1), z.literal(1.5), z.literal(2)]),
    flow: z.enum(['none', 'rtscts', 'xonxoff']),
    breakMs: z.number().int().min(10).max(10_000)
  })

/** A saved port forward (shared/files.ts ForwardSpec). */
const fwdHost = z
  .string()
  .trim()
  .max(255)
  .refine((v) => !/[\s/\\]/.test(v), 'invalid address')
const forwardSpec = z.strictObject({
  id: z.string().min(1).max(80),
  kind: z.enum(['L', 'R', 'D']),
  bindHost: fwdHost,
  bindPort: z.number().int().min(0).max(65535),
  destHost: fwdHost.optional(),
  destPort: z.number().int().min(1).max(65535).optional(),
  autoStart: z.boolean().optional(),
  label: z.string().max(80).optional()
})
  .refine((f) => f.kind === 'D' || (!!f.destHost && !!f.destPort), 'L and R forwards need a destination')

/**
 * A session's fields. Not strict on its own: export and sync files (ImportPayload) are parsed with
 * it, and a file written by another version may carry fields this one doesn't know.
 */
export const SessionFields = z.object({
  id: id.optional(),
  name,
  folderId: id.nullable(),
  host: z.string().trim().min(1).max(255),
  // Serial sessions keep the device path in `host` and use port 0.
  port: z.number().int().min(0).max(65535),
  protocol: z.enum(['ssh', 'telnet', 'raw', 'serial']),
  platform: z.enum(SESSION_PLATFORMS),
  username: z.string().max(120),
  credentialId: id.nullable(),
  logToFile: z.boolean(),
  notes: z.string().max(4000),
  options: z
    .object({
      environment: z.enum(ENVIRONMENTS).optional(),
      serial: serialSettings.optional(),
      ssh: z
        .object({
          jump: z.array(id).max(8).optional(),
          useAgent: z.boolean().optional(),
          agentForward: z.boolean().optional(),
          legacyAlgorithms: z.boolean().optional(),
          forwards: z.array(forwardSpec).max(32).optional()
        })
        .optional()
    })
    .default({}),
  tags: tags.optional(),
  color: color.optional(),
  favorite: z.boolean().optional()
})
/**
 * `sessions:save` (P8 I1): strict. The session editor sends back the Session it was opened with, so
 * the read-only fields main itself fills in are accepted and dropped; any other key is refused.
 */
export const SessionInput = SessionFields.extend({ lastConnectedAt: z.unknown().optional(), ephemeral: z.unknown().optional(), detected: z.unknown().optional() })
  .strict()
  .transform(({ lastConnectedAt: _l, ephemeral: _e, detected: _d, ...s }) => s)

export type SessionInputValue = z.output<typeof SessionInput>
export const SessionPatch = z
  .object({
    folderId: id.nullable(),
    platform: z.enum(SESSION_PLATFORMS),
    username: z.string().max(120),
    credentialId: id.nullable(),
    color,
    favorite: z.boolean(),
    /** null clears it. */
    environment: z.enum(ENVIRONMENTS).nullable(),
    addTags: tags,
    removeTags: tags
  })
  .partial()
  .strict()
export const BulkUpdate = z.strictObject({ ids, patch: SessionPatch })
export type SessionPatchValue = z.output<typeof SessionPatch>
export const MoveMany = z.strictObject({
  items: z.strictObject({ sessionIds: z.array(id).max(5000), folderIds: z.array(id).max(5000) }),
  folderId: id.nullable()
})
/**
 * Quick connect: only what the quick-connect box can express. No credential, jump host, logging,
 * notes or SSH options: a renderer can't use an unsaved session to reach a stored secret or a file.
 */
export const QuickConnectInput = z.strictObject({
  name,
  host: z.string().trim().min(1).max(255),
  port: z.number().int().min(0).max(65535),
  protocol: z.enum(['ssh', 'telnet', 'raw', 'serial']),
  platform: z.enum(SESSION_PLATFORMS),
  username: z.string().max(120),
  options: z.strictObject({ serial: serialSettings.strict().optional() }).default({})
})
export const RemoveMany = z.strictObject({ sessionIds: z.array(id).max(5000), folderIds: z.array(id).max(5000) })
export const SetNotes = z.strictObject({ id: z.string().min(1).max(80), notes: z.string().max(4000), from: z.string().optional() })
export const SetPlatform = z.strictObject({ id: z.string().min(1).max(80), platform: z.enum(SESSION_PLATFORMS) })
export const SaveEphemeral = z.strictObject({ id, patch: z.strictObject({ name, folderId: id.nullable() }) })

export const FolderInput = z.strictObject({ id: id.optional(), name, parentId: id.nullable() })

const credentialKind = z.enum(['password', 'key', 'agent', 'prompt'])

/** A typed password never holds NUL: that byte marks a stored 1Password reference (main/secrets/stored-ref.ts). */
const typedPassword = z.string().max(65_536).refine((s) => !s.includes('\u0000'), 'A password cannot contain a NUL character')

/** A 1Password secret reference: op://Vault/Item[/Section]/field, documented characters only. Never an option. */
export const OpReference = z.string().max(OP_REFERENCE_MAX).refine(isOpReference, 'Use a 1Password secret reference like op://Vault/Item/password')

export const ReplacePasswords = z.strictObject({
  ids: z.array(id).min(1).max(200),
  password: z.string().min(1).max(65_536).refine((s) => !s.includes('\u0000'), 'A password cannot contain a NUL character')
})

export const CredentialInput = z.strictObject({
  id: id.optional(),
  name,
  username: z.string().max(120),
  kind: credentialKind,
  secret: typedPassword.optional(),
  passphrase: z.string().max(1024).optional(),
  keyToken: z.string().uuid().optional(),
  secretRef: OpReference.optional()
})
  .refine((c) => c.secretRef === undefined || (c.kind === 'password' && c.secret === undefined), 'A 1Password reference replaces the password of a password profile')

export const AccountRequest = z.strictObject({ provider: z.enum(ACCOUNT_PROVIDERS), action: z.enum(['start', 'status', 'cancel', 'disconnect']) })
export const AiProvider = z.enum(PROVIDERS)
/** An Ollama server: an http(s) origin only (no path, query or fragment: review L2), no credentials. */
export const Endpoint = z
  .string()
  .trim()
  .max(300)
  .url()
  .refine((u) => parseOrigin(u) !== null, 'must be an http(s) origin (scheme, host and port) without credentials, path or query')
/** A model id that becomes a CLI argument or a request field: never a flag (no leading '-'), safe characters only. */
export const ModelId = z.string().regex(MODEL_ID_RE, 'letters, digits and . _ : / @ + - only, not starting with -')
export const EffortChoice = z.enum(['default', ...EFFORTS])
export const ModelListRequest = z.strictObject({ provider: z.enum(PROVIDERS) })

export const OllamaModelName = z.string().trim().min(1).max(200).regex(/^[\w.:/@-]+$/, 'letters, digits and . : / @ - _ only')
export const AiTestRequest = z.strictObject({
  provider: AiProvider,
  // A model id only (it reaches URLs, request bodies and client arguments); '' is an account's default.
  model: z.string().trim().pipe(ModelId.or(z.literal(''))),
  key: z.string().trim().min(1).max(512).optional(),
  endpoint: Endpoint.optional(),
  insecureAck: z.boolean().optional()
})
  .refine((r) => r.model !== '' || (ACCOUNT_PROVIDERS as readonly string[]).includes(r.provider), { path: ['model'], message: 'Enter a model id.' })

/**
 * One assistant persona (shared/persona.ts). Its text reaches the system prompt (after the fixed
 * rules), so it is bounded and free of control characters; the avatar is a built-in id or a small
 * PNG checked by signature and size. Main also re-checks stored personas when it reads them.
 */
export const PersonaSchema = z.strictObject({
  id: z.string().max(48).regex(/^(?:builtin:[a-z]{1,20}|user:[0-9a-f-]{36})$/),
  name: z.string().trim().min(1).max(PERSONA_LIMITS.name),
  avatar: z.string().max(64 + Math.ceil((PERSONA_LIMITS.avatarBytes * 4) / 3)).refine(validAvatar, 'must be a built-in avatar or a PNG of at most 96×96 px and 24 KB'),
  about: z.string().max(PERSONA_LIMITS.about),
  templateId: z.string().max(28).regex(/^builtin:[a-z]{1,20}$/).optional()
})
  .superRefine((p, ctx) => {
    const problem = personaProblem(p)
    if (problem) ctx.addIssue({ code: 'custom', message: problem })
  })
export const PersonaList = z
  .array(PersonaSchema)
  .max(PERSONA_LIMITS.count)
  .refine((list) => new Set(list.map((p) => p.id)).size === list.length, 'persona ids must be unique')

export const SettingsPatch = z
  .object({
    theme: z.enum(['dark', 'light', 'system', 'contrast']),
    reduceMotion: z.boolean(),
    termSmoothCaret: z.boolean(),
    termLigatures: z.boolean(),
    aiReadOnly: z.boolean(),
    aiLocalOnly: z.boolean(),
    mcpServer: z.boolean(),
    iosxeRevertTimer: z.boolean(),
    mcpPort: z.number().int().min(1024).max(65535),
    aiProvider: AiProvider,
    openaiModel: z.string().trim().pipe(ModelId),
    geminiModel: z.string().trim().pipe(ModelId),
    aiModel: ModelId,
    accountModels: z.object({ chatgpt: ModelId.or(z.literal('')), copilot: ModelId.or(z.literal('')) }).partial().strict(),
    aiEffort: z.object(Object.fromEntries(PROVIDERS.map((p) => [p, EffortChoice])) as Record<(typeof PROVIDERS)[number], typeof EffortChoice>).partial().strict(),
    ollamaEndpoint: Endpoint,
    ollamaModel: OllamaModelName.or(z.literal('')),
    ollamaInsecureAck: Endpoint.or(z.literal('')),
    aiIntroDismissed: z.boolean(),
    assistantPersonas: PersonaList,
    assistantPersonaId: z.string().max(48).regex(/^(?:builtin:[a-z]{1,20}|user:[0-9a-f-]{36})$/),
    // 5k is the policy's own floor (policy.ts); settings.ts clamps a user's budget up to MIN_RUN_TOKEN_BUDGET.
    aiRunTokenBudget: z.number().int().min(5_000).max(4_000_000),
    egressLog: z.boolean(),
    commandTimeoutMs: z.number().int().min(1000).max(300_000),
    outputCapBytes: z.number().int().min(4096).max(16 * 1024 * 1024),
    // logDir is not here (review H3): main sets it only from its own folder dialog (settings:chooseLogDir).
    keepAliveSec: z.number().int().min(0).max(3600),
    filesOnConnect: z.boolean(),
    autoReconnect: z.boolean(),
    termHighlight: z.boolean(),
    termHighlightSets: z.array(z.string().regex(SET_ID)).max(LIMITS.sets + 1),
    termAutocomplete: z.boolean(),
    pasteLineDelayMs: z.number().int().min(0).max(5000),
    pasteCharDelayMs: z.number().int().min(0).max(100),
    pasteWaitPrompt: z.boolean(),
    termFontFamily: z.string().max(200).regex(/^[\w\s"',.-]*$/, 'letters, spaces, quotes and commas only'),
    termFontSize: z.number().min(8).max(32),
    termLineHeight: z.number().min(1).max(2),
    termCursorStyle: z.enum(['bar', 'block', 'underline']),
    termCursorBlink: z.boolean(),
    termScrollback: z.number().int().min(500).max(200_000),
    termTheme: z.string().regex(/^[a-z0-9-]{1,40}$/),
    termRestoreScrollback: z.boolean(),
    reopenLastLayout: z.boolean(),
    termScreenReader: z.boolean(),
    a11yOfferAnswered: z.boolean(),
    notifyApprovals: z.boolean(),
    notifyDisconnects: z.boolean(),
    notifyFinished: z.boolean(),
    updateAutoCheck: z.boolean(),
    updateChannel: z.enum(['stable', 'beta']),
    crashReports: z.boolean(),
    crashReportDsn: z
      .string()
      .max(300)
      .refine((v) => v === '' || !!parseDsn(v), 'must be a Sentry DSN: https://<public key>@<host>/<project id>'),
    privacyReviewed: z.boolean(),
    logTemplate: z.string().min(1).max(200),
    logTimestamps: z.boolean(),
    logRotateDaily: z.boolean()
  })
  .partial()
  .strict()

export const Dims = z.object({ cols: z.number().int().min(10).max(1000), rows: z.number().int().min(2).max(500) })
export const Id = id
/** One attached image: main checks the bytes again (llm/images.ts: magic bytes, size, dimensions). */
export const AgentImage = z.strictObject({
  mediaType: z.enum(IMAGE_MEDIA_TYPES),
  data: z.string().min(4).max(MAX_IMAGE_BASE64).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'base64 without a data: prefix')
})
export const AgentRequest = z.strictObject({
  tabId: id,
  prompt: z.string().trim().min(1).max(8000),
  selection: z.string().max(200_000).optional(),
  summon: z.boolean().optional(),
  images: z.array(AgentImage).min(1).max(IMAGE_LIMITS.perMessage).optional()
})
export const Move = z.strictObject({ sessionId: id, folderId: id.nullable() })
const KeyValue = z.string().trim().min(1).max(512).nullable()
export const ApiKey = z.union([KeyValue, z.strictObject({ provider: z.enum(CLOUD_PROVIDERS), key: KeyValue })])
export const Limit = z.number().int().min(1).max(5000).optional()
export const TermOpen = z.strictObject({
  tabId: z.string().uuid(),
  sessionId: id,
  cols: z.number().int().min(10).max(1000),
  rows: z.number().int().min(2).max(500),
  password: z.string().max(1024).optional()
})
export const PromptAnswer = z.strictObject({
  id,
  value: z.union([z.boolean(), z.string().max(4096), z.array(z.string().max(4096)).max(20), z.null()])
})
export const ScrollbackSave = z.strictObject({ sessionId: id, data: z.string().max(16 * 1024 * 1024) })
export const OptionalId = id.optional()
export const HostPort = z.strictObject({ host: z.string().min(1).max(255), port: z.number().int().min(0).max(65535) })
export const TermReconnect = z.strictObject({ tabId: id, password: z.string().max(1024).optional() })
/** Plan a change: the shape only; main validates the lines like a proposal (PlanInput) and guards each one. */
export const PlanRequest = z.strictObject({
  tabId: id,
  commands: z.array(z.string().max(4096)).min(1).max(200),
  rollback: z.array(z.string().max(4096)).max(200),
  verify: z.array(z.strictObject({ command: z.string().max(4096), expect: z.string().max(4096) })).max(32),
  rationale: z.string().max(4000)
})
export const Decide = z.strictObject({ proposalId: id, approve: z.boolean(), ack: z.string().max(255).optional(), lines: z.array(z.number().int().min(0).max(49)).max(50).optional() })
/** Confirm or roll back an applied change (Proposals v2). */
export const ChangeAction = z.strictObject({ proposalId: id, action: z.enum(['confirm', 'rollback', 'by-hand']) })

// ------------------------------------------------------------------ vault
const masterPassword = z.string().min(1).max(1024)
export const Password = masterPassword
export const VaultSetMode = z.strictObject({ mode: z.enum(['keychain', 'master', 'session']), password: masterPassword.optional(), current: masterPassword.optional() })
export const ChangePassword = z.strictObject({ current: masterPassword, next: masterPassword })
export const Minutes = z.number().int().min(0).max(24 * 60)
export const AutoLock = z.strictObject({ minutes: Minutes, current: masterPassword.optional() })

// ------------------------------------------------------------------ export / import / sync
export const ExportRequest = z.strictObject({ passphrase: z.string().min(8).max(1024), includeSecrets: z.boolean() })
export const ImportPreviewRequest = z.strictObject({ token: z.string().uuid(), passphrase: z.string().min(1).max(1024) })
export const ImportApply = z.strictObject({ token: z.string().uuid(), mode: z.enum(['merge', 'replace']) })
export const Token = z.string().uuid()
export const SyncEnable = z.strictObject({ dirToken: z.string().uuid(), passphrase: z.string().min(8).max(1024), includeSecrets: z.boolean() })

// ------------------------------------------------------------------ session import
export const ImportPick = z.strictObject({
  source: z.enum(['securecrt', 'mobaxterm', 'putty', 'ssh-config', 'csv']),
  mode: z.enum(['file', 'dir', 'default']).default('file')
})
const csvField = z.enum(['name', 'host', 'port', 'protocol', 'username', 'folder', 'platform', 'tags', 'notes', 'baud'])
export const ImportPlanRequest = z.strictObject({
  token: z.string().uuid(),
  targetFolderId: id.nullable(),
  keepFolders: z.boolean(),
  csv: z.strictObject({ mapping: z.partialRecord(csvField, z.number().int().min(0).max(500)), hasHeader: z.boolean() }).optional()
})
export const ImportApplyRequest = z.strictObject({
  token: z.string().uuid(),
  targetFolderId: id.nullable(),
  keepFolders: z.boolean(),
  rows: z.array(z.number().int().min(0)).max(100_000),
  remove: z.array(id).max(100_000),
  platforms: z.record(z.string().regex(/^[0-9]+$/), z.enum(SESSION_PLATFORMS))
})
export const NetBoxFetch = z.strictObject({
  url: z.string().trim().min(1).max(2048),
  flavor: z.enum(['netbox', 'nautobot']),
  filter: z.string().max(2000),
  token: z.string().trim().max(512).optional()
})

const stamp = z.number().int().min(0).optional()

/** An export file is untrusted input: every record is validated like an IPC payload. */
export const ImportPayload = z.object({
  format: z.literal('hopline-data'),
  version: z.literal(1),
  exportedAt: z.number(),
  includesSecrets: z.boolean(),
  // updatedAt (ms): when the item last changed on the writing machine; folder sync compares it
  // with tombstones. Missing in files from before 0.3.
  folders: z.array(z.object({ id, name, parentId: id.nullable(), sort: z.number().int().default(0), updatedAt: stamp })).max(50_000),
  sessions: z.array(SessionFields.extend({ id, updatedAt: stamp })).max(100_000),
  credentials: z
    .array(
      z.object({
        id,
        name,
        username: z.string().max(120),
        kind: credentialKind,
        keyType: z.string().max(100).nullable().default(null),
        keyFingerprint: z.string().max(200).nullable().default(null),
        keyEncrypted: z.boolean().default(false),
        secret: z.string().max(65_536).optional(),
        passphrase: z.string().max(1024).optional(),
        updatedAt: stamp
      })
    )
    .max(10_000),
  tombstones: z
    .array(z.object({ type: z.enum(['session', 'folder', 'credential']), id, deletedAt: z.number().int().min(0) }))
    .max(200_000)
    .default([]),
  settings: z.record(z.string(), z.unknown()).default({}),
  knownHosts: z
    .array(
      z.object({
        host: z.string().min(1).max(255),
        port: z.number().int().min(0).max(65535),
        fingerprint: z.string().min(1).max(200),
        keyType: z.string().max(100).default(''),
        source: z.enum(['tofu', 'import', 'user']).default('import'),
        addedAt: z.number().default(0)
      })
    )
    .max(200_000)
})

/**
 * The TFTP server (docs/design/TFTP.md). No path field anywhere: the folder is main's own (review B2).
 * Addresses are strict dotted quads; main also checks the bind against the machine's interfaces.
 */
const tftpIpv4 = z
  .string()
  .max(15)
  .regex(/^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/, 'an IPv4 address like 10.0.0.1')
export const TftpStart = z.strictObject({
  iface: z.string().min(1).max(64),
  address: tftpIpv4,
  port: z.number().int().min(0).max(65535),
  allow: z.array(tftpIpv4).min(1).max(16),
  receive: z.boolean(),
  minutes: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)]),
  wildcardToken: z.string().regex(/^[0-9a-f]{32}$/).optional()
})
export const TftpTabId = z.string().min(1).max(80)
