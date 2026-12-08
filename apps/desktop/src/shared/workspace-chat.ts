import type { AgentImage } from './images'

export const WORKSPACE_QUESTION_MAX = 4000

export interface WorkspaceDeviceSuggestion {
  sessionId: string
  name: string
  reason: string
  /** A diagnostic question for the operator to take into the selected device chat. */
  question: string
}

export interface WorkspaceChatReply {
  text: string
  devices: WorkspaceDeviceSuggestion[]
}

/**
 * A one-shot chat's live progress (workspace and capture conversations): reasoning text as it
 * streams, the answer starting, and a heartbeat while the provider sends anything.
 */
/**
 * A one-shot chat's live progress. `answer` (workspace chat only): the whole answer so far, as it
 * will be shown (names, redaction, no devices footer); each one replaces the last.
 */
export type ChatProgress = { kind: 'thinking'; text: string } | { kind: 'writing' } | { kind: 'activity' } | { kind: 'answer'; text: string }

export interface WorkspaceChatApi {
  /** `images`: at most 4, as in a device question (shared/images.ts). */
  ask(req: { question: string; images?: AgentImage[] }): Promise<WorkspaceChatReply>
  cancel(): Promise<void>
  reset(): Promise<void>
  onProgress(cb: (e: ChatProgress) => void): () => void
}
