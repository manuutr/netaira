/** As often as an answer repaints while it streams (StreamingAnswer). */
export const STREAM_MS = 32

interface Streamed { type: string; runId?: string; tabId?: string; text?: string }

/**
 * A model streams a word or less per event, and each one re-rendered the conversation. Words of one
 * answer that arrive within a repaint are handed on as one event. Everything else goes through at
 * once, after the words before it: the order is the order they were sent in.
 */
export function batchStream<E extends Streamed>(apply: (e: E) => void): (e: E) => void {
  let held: E | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let last = -Infinity
  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!held) return
    const e = held
    held = null
    last = performance.now()
    apply(e)
  }
  return (e) => {
    if (e.type !== 'text' && e.type !== 'thinking') {
      flush()
      apply(e)
      return
    }
    if (held && held.type === e.type && held.runId === e.runId && held.tabId === e.tabId) held = { ...held, text: (held.text ?? '') + (e.text ?? '') }
    else {
      flush()
      held = e
    }
    // The first words, and any after a pause, are not held at all.
    const due = STREAM_MS - (performance.now() - last)
    if (due <= 0) flush()
    else timer ??= setTimeout(flush, due)
  }
}
