import type { PolicyLocks } from './policy'
import type { Settings } from './types'

export const CLOUD_PROVIDERS = ['anthropic', 'openai', 'gemini'] as const
export const ACCOUNT_PROVIDERS = ['chatgpt', 'copilot'] as const
export type AccountProvider = typeof ACCOUNT_PROVIDERS[number]
/** `tools`: the model calls Netaira's device tools through the client (llm/account-clients.ts), checked live; false: suggest mode. */
export const ACCOUNTS = {
  chatgpt: { label: 'ChatGPT', client: 'Codex CLI', tools: true, command: 'codex', destination: 'ChatGPT via Codex', install: 'https://developers.openai.com/codex/cli/' },
  copilot: { label: 'GitHub Copilot', client: 'Copilot CLI', tools: true, command: 'copilot', destination: 'GitHub Copilot CLI', install: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli' }
} as const
export const isAccount = (p: string): p is AccountProvider => p === 'chatgpt' || p === 'copilot'
export const isKeyProvider = (p: string): p is CloudProvider => CLOUD_PROVIDERS.some(id => id === p)
export type AccountAction = 'start' | 'status' | 'cancel' | 'disconnect'
export type AccountState =
  | { phase: 'idle' | 'starting' | 'connected' }
  | { phase: 'authorize'; verificationUrl: string; code: string }
  | { phase: 'error'; message: string }

export const PROVIDERS = [...CLOUD_PROVIDERS, 'ollama', ...ACCOUNT_PROVIDERS] as const
export type CloudProvider = typeof CLOUD_PROVIDERS[number]
export const CLOUD = {
  anthropic: { label: 'Anthropic', host: 'api.anthropic.com', modelField: 'aiModel', defaultModel: 'claude-opus-5-5' },
  openai: { label: 'OpenAI', host: 'api.openai.com', modelField: 'openaiModel', defaultModel: 'gpt-5.4-mini' },
  gemini: { label: 'Gemini', host: 'generativelanguage.googleapis.com', modelField: 'geminiModel', defaultModel: 'gemini-4-hydrogen' }
} as const

/**
 * A model id as the user may type or pick it. It ends up as a CLI argument (`codex -m`, `copilot
 * --model`) and in request bodies, so it can never start with `-` (it would be read as a flag) and
 * holds no spaces, quotes, `=` or shell characters.
 */
export const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/
export const isModelId = (v: string): boolean => MODEL_ID_RE.test(v)

/** How hard the model thinks. `default`: Netaira sends nothing and the model decides. */
export const EFFORTS = ['low', 'medium', 'high'] as const
export type Effort = typeof EFFORTS[number]
export type EffortChoice = Effort | 'default'
export const EFFORT_LABELS: Record<EffortChoice, string> = { default: 'Model default', low: 'Low', medium: 'Medium', high: 'High' }

/**
 * Models offered before (or without) a live list. ChatGPT's are the visible entries of Codex CLI
 * 0.172's catalog (`codex debug models`); the live list replaces them when the client can give one.
 * GitHub Copilot CLI has no list command: its entries are models GitHub's supported-models page
 * documents for Copilot, written as dotted ids. GitHub documents display names, not CLI ids, so
 * these ids are not confirmed against the CLI (it takes ids case-insensitively; your plan and
 * organization decide which ones answer). Gemini's are the ids its API documentation shows.
 */
export const CURATED_MODELS: Record<typeof PROVIDERS[number], readonly { id: string; label: string }[]> = {
  anthropic: [],
  openai: [{ id: 'gpt-5.4-mini', label: 'gpt-5.4-mini' }],
  gemini: [
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' }
  ],
  ollama: [],
  chatgpt: [
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra' },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' },
    { id: 'gpt-6-luna', label: 'GPT-6-Luna' },
    { id: 'gpt-5.5', label: 'GPT-5.5' }
  ],
  copilot: [
    { id: 'claude-opus-5.5', label: 'Claude Opus 5.5' },
    { id: 'claude-haiku-5.5', label: 'Claude Haiku 5.5' },
    { id: 'claude-opus-4.8', label: 'Claude Opus 4.8' },
    { id: 'claude-sonnet-4.6', label: 'Claude Sonnet 4.6' },
    { id: 'claude-haiku-4.5', label: 'Claude Haiku 4.5' },
    { id: 'gpt-5.3-codex', label: 'GPT-5.3-Codex' }
  ]
}

/** The account model the user picked; '' is the account's own default. */
export function accountModel(p: AccountProvider, s?: Settings | null): string {
  const v = s?.accountModels?.[p] ?? ''
  return isModelId(v) ? v : ''
}

/** The reasoning effort chosen for a provider, or undefined for the model's own default. */
export function effortFor(p: typeof PROVIDERS[number], s?: Settings | null): Effort | undefined {
  const v = s?.aiEffort?.[p]
  return v && v !== 'default' && (EFFORTS as readonly string[]).includes(v) ? v : undefined
}

/**
 * How each provider receives the effort (see its adapter): Anthropic `output_config.effort`,
 * OpenAI and Gemini `reasoning_effort`, Ollama `think` (models that list "thinking"), Codex CLI
 * `model_reasoning_effort`, Copilot CLI `--effort`.
 */
export const EFFORT_FIELD: Record<typeof PROVIDERS[number], string> = {
  anthropic: 'output_config.effort', openai: 'reasoning_effort', gemini: 'reasoning_effort', ollama: 'think',
  chatgpt: 'model_reasoning_effort', copilot: '--effort'
}

export function modelFor(p: typeof PROVIDERS[number], s?: Settings | null): string {
  if (isAccount(p)) return accountModel(p, s) || 'Account default'
  if (p === 'ollama') return s?.ollamaModel ?? ''
  return s?.[CLOUD[p].modelField] ?? CLOUD[p].defaultModel
}

export function keyInfo(p: CloudProvider, s?: Settings | null) {
  return s?.cloudKeys?.[p] ?? { saved: p === 'anthropic' && !!s?.hasApiKey, last4: p === 'anthropic' ? s?.apiKeyLast4 : null }
}

export function providerName(id: string): string {
  if (isAccount(id)) return ACCOUNTS[id].label
  if (id === 'ollama') return 'Ollama'
  if (id === 'mcp') return 'Outside tool (MCP)'
  const cloud = CLOUD_PROVIDERS.find(p => p === id)
  return cloud ? CLOUD[cloud].label : id
}

/** `localOnly`: the user's "Keep the assistant on this machine" (the policy's own is in `locks`); only Ollama can qualify. */
export function providerAllowed(id: typeof PROVIDERS[number], locks: PolicyLocks | null, localOnly = false): boolean {
  if ((localOnly || locks?.assistantLocalOnly) && id !== 'ollama') return false
  return !locks || (!locks.aiDisabled && (!locks.allowedProviders || locks.allowedProviders.includes(id)) && !(isAccount(id) && locks.egressLogRequired))
}
