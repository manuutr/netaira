/**
 * Paste pacing (SecureCRT's Line Send Delay / Character Send Delay): some network CLIs drop
 * characters when a multi-line paste arrives faster than they read it. The session host sends such
 * a paste line by line (session-host/pacer.ts); these are the shared limits and helpers.
 */

export interface PaceConfig {
  /** Wait after each line, in ms (0–5000). */
  lineMs: number
  /** Wait between characters, in ms (0–100). */
  charMs: number
  /** Send the next line only once the device shows a prompt again (or PROMPT_WAIT_MS passed). */
  waitPrompt: boolean
}

export const PACE_LIMITS = { lineMs: 5000, charMs: 100 } as const

export const PACE_OFF: PaceConfig = { lineMs: 0, charMs: 0, waitPrompt: false }

/**
 * "Wait for the prompt": the longest a line waits for the device's prompt before the next one goes
 * anyway (a command that prints no prompt, a question like "Destination filename?"). The line
 * delay still applies on top.
 */
export const PROMPT_WAIT_MS = 10_000

const int = (v: unknown, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0)

/** Any value, clamped into a valid config (anything malformed reads as off). */
export function clampPace(v: unknown): PaceConfig {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return { lineMs: int(o['lineMs'], PACE_LIMITS.lineMs), charMs: int(o['charMs'], PACE_LIMITS.charMs), waitPrompt: o['waitPrompt'] === true }
}

/** The settings (or a session's effective settings) as a pace config. */
export const paceOf = (s: { pasteLineDelayMs?: number; pasteCharDelayMs?: number; pasteWaitPrompt?: boolean }): PaceConfig =>
  clampPace({ lineMs: s.pasteLineDelayMs, charMs: s.pasteCharDelayMs, waitPrompt: s.pasteWaitPrompt })

/**
 * A device reply that means a pasted line did not take (IOS-family, EOS, NX-OS wording): a paced
 * paste stops here instead of typing the rest of the configuration around the hole.
 */
export const PASTE_ERROR = /^\s*% ?(?:Invalid input|Ambiguous command|Incomplete command)[^\r\n]*/m

export const isPaced = (p: PaceConfig): boolean => p.lineMs > 0 || p.charMs > 0 || p.waitPrompt

/**
 * Split pasted text into lines, each keeping its own line ending byte for byte (`\r`, `\n` or
 * `\r\n`); a last line without one is kept as is (typed at the prompt, not run).
 */
export function splitPaste(text: string): string[] {
  return text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? []
}
