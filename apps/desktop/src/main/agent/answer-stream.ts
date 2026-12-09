import { untrustedText } from './untrusted'

/** How often at most a snapshot of the answer so far goes to the window. */
const PAINT_MS = 40
/** The answer is cut here, as the finished one is. */
const MAX_TEXT = 32_000

/** Where the devices footer starts (the same opener `splitReply` cuts at, without its newline yet). */
const FOOTER = /(?:^|\n)`{3}devices(?![\w-])/i
/** A last line that could still become the footer's opener (```, ```dev…). */
const FOOTER_PREFIX = /(?:^|\n)(`{1,3}(?:d(?:e(?:v(?:i(?:c(?:e(?:s)?)?)?)?)?)?)?)?[ \t]*$/i

/** A line that is shown only once it is complete (see visibleProse). */
const UNTIL_LINE_END = /^\s*-{3,}|%\^%#|%@%@/

/**
 * The part of a streaming reply that may be shown now: the prose before the devices footer, without
 * a last line that may still turn into the footer, and without the word being written (a secret's
 * value or a frame tag can arrive in pieces: the whole word is redacted or neutralised once it is
 * complete; some lines only when the line is). `done`: the reply is complete, nothing is held back but the footer.
 */
export function visibleProse(raw: string, done = false): string {
  const text = raw.slice(0, MAX_TEXT)
  const footer = FOOTER.exec(text)
  if (footer) return text.slice(0, footer.index)
  if (done) return text
  // A line that may become the footer ends where the line before it ended: a whole word.
  const maybe = FOOTER_PREFIX.exec(text)
  if (maybe?.[1]) return text.slice(0, maybe.index)
  // Lines whose redaction depends on a closer later on the same line (a key block's END line, a
  // Huawei cipher's closing marker) wait until the line is complete. Prose with `<ip>` placeholders
  // streams on: the guard already redacts an XML secret element whose closer has not arrived.
  const line = text.slice(text.lastIndexOf('\n') + 1)
  if (UNTIL_LINE_END.test(line)) return text.slice(0, text.length - line.length)
  const word = /\S+$/.exec(text)
  return word ? text.slice(0, word.index) : text
}

/**
 * What the workspace chat shows of a reply: the same steps as the finished answer (neutralised,
 * then redacted, then trimmed), always over the whole text so far, never one delta at a time, so
 * a secret split across deltas is redacted like it is in the finished answer.
 */
export const shownAnswer = (prose: string): string => untrustedText(prose).text.trim()

/**
 * A reply streaming into the workspace chat. `write` takes the model's text as `safeProvider`
 * displays it (aliases back to the engineer's own names); `send` gets the whole answer so far,
 * sanitised, at most every 40ms, only when it changed. Nothing is sent once `signal` aborts (a
 * stopped question can't paint into the next one), and `close` drops a pending paint (the finished
 * reply follows).
 */
export function answerStream(send: (text: string) => void, signal: AbortSignal) {
  let raw = ''
  let shown = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = 0
  const paint = () => {
    timer = undefined
    if (signal.aborted) return
    last = Date.now()
    const text = shownAnswer(visibleProse(raw))
    if (!text || text === shown) return
    shown = text
    send(text)
  }
  return {
    write(delta: string) {
      if (signal.aborted || raw.length >= MAX_TEXT || !delta) return
      raw += delta
      if (timer) return
      const wait = PAINT_MS - (Date.now() - last)
      if (wait <= 0) paint()
      else timer = setTimeout(paint, wait)
    },
    close() {
      clearTimeout(timer)
      timer = undefined
    }
  }
}
