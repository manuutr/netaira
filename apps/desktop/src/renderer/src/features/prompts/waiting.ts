import type { PromptRequest } from '@shared/types'
import type { Tab } from '../../store'

/** A question opens this long after the last character typed in a terminal, never in the middle of a command. A reconnect's question, which nobody just asked for, waits for other fields too. */
export const QUIET_MS = 600

/** Where typed characters go somewhere: a terminal, or a field that is not one. */
export function typingIn(target: EventTarget | null): 'terminal' | 'field' | null {
  const el = target as HTMLElement | null
  if (el?.classList?.contains('xterm-helper-textarea')) return 'terminal'
  return el?.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el?.tagName ?? '') ? 'field' : null
}

/**
 * Whether a sign-in question has to wait for its tab to be focused. A dropped session that comes back
 * asks on its own, often while someone works on another device: the dialog took the keyboard, and the
 * rest of a command (then Enter) went to the wrong device as its password. A connection just opened
 * was asked for, so its question shows at once.
 */
export function waitsForTab(req: PromptRequest, tabs: readonly Pick<Tab, 'tabId' | 'state'>[], activeTabId: string | null): boolean {
  if (!req.tabId || req.tabId === activeTabId) return false
  return tabs.some((t) => t.tabId === req.tabId && t.state === 'reconnecting')
}
