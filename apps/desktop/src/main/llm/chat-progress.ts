import type { ChatProgress } from '@shared/workspace-chat'
import { untrustedText } from '../agent/untrusted'
import type { TurnRequest } from './types'

/** At most this much reasoning text is forwarded per question (the panel shows the tail). */
const MAX_THINKING = 64 * 1024

/**
 * A one-shot chat's (workspace, capture) live progress for its window: reasoning text as it
 * streams, once when the answer starts, and a heartbeat at most once a second while the provider
 * sends anything (for the silence notice). The answer itself is not forwarded here: the capture
 * chat's arrives whole, and the workspace chat streams its own (agent/answer-stream.ts).
 */
export function chatProgress(send: ((e: ChatProgress) => void) | undefined): Pick<TurnRequest, 'onText' | 'onThinking' | 'onActivity'> {
  if (!send) return { onText: () => {}, onThinking: () => {} }
  let writing = false, beat = 0, thought = 0
  return {
    onThinking: (d) => {
      if (thought >= MAX_THINKING || !d) return
      const text = untrustedText(d.slice(0, MAX_THINKING - thought)).text
      thought += text.length
      if (text) send({ kind: 'thinking', text })
    },
    onText: (d) => {
      if (writing || !d.trim()) return
      writing = true
      send({ kind: 'writing' })
    },
    onActivity: () => {
      const now = Date.now()
      if (now - beat < 1000) return
      beat = now
      send({ kind: 'activity' })
    }
  }
}
