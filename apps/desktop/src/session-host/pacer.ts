import { PASTE_ERROR, PROMPT_WAIT_MS, splitPaste, type PaceConfig } from '@shared/paste-pace'
import type { PasteProgress } from '@shared/types'

export type { PasteProgress }

export interface PacerDeps {
  /** Write to the device. */
  write(data: string): void
  /** The device's current line is a prompt with nothing typed after it. */
  atPrompt(): boolean
  progress(p: PasteProgress): void
}

/**
 * One paced paste at a time, in the session host (so a stalled renderer does not stall or speed
 * it up): line by line, each line's characters `charMs` apart, then `lineMs` before the next line
 * and, with `waitPrompt`, until the device shows its prompt again (at most PROMPT_WAIT_MS).
 *
 * `cancel('line')` (Esc, the strip's Cancel) finishes the line being typed and sends nothing more;
 * `cancel('now')` (the user's Ctrl-C, a dropped connection) stops at once.
 */
export class PastePacer {
  private lines: string[] = []
  private sent = 0
  private char = 0
  private cfg: PaceConfig | null = null
  private timers: ReturnType<typeof setTimeout>[] = []
  private stopAfterLine = false
  /** What the device said since the paste started (for PASTE_ERROR), capped. */
  private reply = ''
  /** Between lines: what the next line still waits for. */
  private wait: { delay: boolean; prompt: boolean; sawBreak: boolean } | null = null

  constructor(private readonly deps: PacerDeps) {}

  get active(): boolean {
    return this.cfg !== null
  }

  /** The progress of the paste running now, if any. */
  status(): PasteProgress | null {
    return this.cfg ? { sent: this.sent, total: this.lines.length } : null
  }

  start(text: string, cfg: PaceConfig): void {
    this.cancel('now')
    const lines = splitPaste(text)
    if (!lines.length) return
    this.lines = lines
    this.sent = 0
    this.char = 0
    this.stopAfterLine = false
    this.wait = null
    this.reply = ''
    // Not at a recognised prompt now (a Unix shell, an unmodelled platform): no prompt would be
    // recognised later either, so this paste uses the line delay only instead of 10 s per line.
    this.cfg = cfg.waitPrompt && !this.deps.atPrompt() ? { ...cfg, waitPrompt: false } : cfg
    this.deps.progress({ sent: 0, total: lines.length })
    this.typeLine()
  }

  cancel(how: 'line' | 'now'): void {
    if (!this.cfg) return
    // Mid-line with a character delay: the line is finished first, so no half command sits at the prompt.
    if (how === 'line' && !this.wait && this.char > 0) {
      this.stopAfterLine = true
      return
    }
    this.finish(true)
  }

  /** Device output (after the tab updated its current line): a line break, then a prompt, releases the wait. */
  output(text: string): void {
    if (this.cfg && this.sent > 0) {
      this.reply = (this.reply + text).slice(-8192)
      // ANSI and CRs aside, the device rejected a line: stop there and name it.
      const clean = this.reply.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\r/g, '')
      const err = PASTE_ERROR.exec(clean)
      if (err) {
        const line = this.rejected(clean.slice(0, err.index))
        return this.finish(true, { line, text: (this.lines[line - 1] ?? '').replace(/[\r\n]+$/, '').slice(0, 200), error: err[0].trim().slice(0, 200) })
      }
    }
    const w = this.wait
    if (!w || w.prompt) return
    if (!w.sawBreak && /[\r\n]/.test(text)) w.sawBreak = true
    if (w.sawBreak && this.deps.atPrompt()) {
      w.prompt = true
      this.next()
    }
  }

  /**
   * Which sent line an error answers: the one whose echo came last before it. With a short delay
   * and no prompt wait the next line may already be out when the error arrives, so `sent` alone
   * would name the wrong line. Falls back to the last line sent.
   */
  private rejected(before: string): number {
    let best = this.sent
    let at = -1
    for (let n = 1; n <= this.sent; n++) {
      const echo = (this.lines[n - 1] ?? '').replace(/[\r\n]+$/, '').trim().slice(0, 40)
      if (echo.length < 2) continue
      const i = before.lastIndexOf(echo)
      if (i >= 0 && i >= at) {
        at = i
        best = n
      }
    }
    return best
  }

  private later(fn: () => void, ms: number): void {
    const t = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== t)
      fn()
    }, ms)
    this.timers.push(t)
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
  }

  private typeLine(): void {
    const cfg = this.cfg!
    const line = this.lines[this.sent]!
    if (cfg.charMs <= 0) {
      this.deps.write(line)
      return this.lineDone()
    }
    // One code point at a time (never half a surrogate pair); a CRLF ending goes as one key.
    const keys = Array.from(line.endsWith('\r\n') ? line.slice(0, -2) : line)
    if (line.endsWith('\r\n')) keys.push('\r\n')
    const step = () => {
      if (!this.cfg) return
      this.deps.write(keys[this.char++]!)
      if (this.char >= keys.length) return this.lineDone()
      this.later(step, cfg.charMs)
    }
    step()
  }

  private lineDone(): void {
    this.char = 0
    this.sent++
    this.deps.progress({ sent: this.sent, total: this.lines.length })
    if (this.sent >= this.lines.length) return this.finish(false)
    if (this.stopAfterLine) return this.finish(true)
    const cfg = this.cfg!
    this.wait = { delay: cfg.lineMs <= 0, prompt: !cfg.waitPrompt, sawBreak: false }
    if (cfg.lineMs > 0)
      this.later(() => {
        if (this.wait) this.wait.delay = true
        this.next()
      }, cfg.lineMs)
    if (cfg.waitPrompt)
      this.later(() => {
        if (this.wait) this.wait.prompt = true
        this.next()
      }, PROMPT_WAIT_MS)
    this.next()
  }

  private next(): void {
    const w = this.wait
    if (!w || !w.delay || !w.prompt) return
    this.wait = null
    this.clearTimers()
    this.typeLine()
  }

  private finish(cancelled: boolean, failed?: PasteProgress['failed']): void {
    if (!this.cfg) return
    this.clearTimers()
    this.reply = ''
    const p: PasteProgress = { sent: this.sent, total: this.lines.length, done: true, ...(cancelled ? { cancelled: true } : {}), ...(failed ? { failed } : {}) }
    this.cfg = null
    this.wait = null
    this.lines = []
    this.sent = 0
    this.char = 0
    this.stopAfterLine = false
    this.deps.progress(p)
  }
}
