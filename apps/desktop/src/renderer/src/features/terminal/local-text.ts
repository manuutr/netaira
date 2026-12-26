import type { Terminal } from '@xterm/xterm'

/**
 * "@ai …" as it is typed: drawn here, on the device's own line, and never sent. The device can print
 * at any moment (a late echo of the key before, a log message), so before each piece of output the
 * text is taken off, and it is drawn again once that output is parsed.
 *
 * It must never cost a character or a colour of the device's:
 * - drawn only when xterm has parsed all it was given and stands between control sequences, with
 *   nothing where the text will go, not even a coloured blank, and no colour still open; after a
 *   pause a colour no longer matters, and text that has no room shows only its end;
 * - erased by the cells it took from the column it began in, and only while it is really drawn.
 */

/** xterm's own state: its public API has no way to ask for it. */
interface Core {
  _writeBuffer?: { _writeBuffer: unknown[]; _bufferOffset: number }
  _inputHandler?: { _parser?: { currentState: number }; _curAttrData?: { fg: number; bg: number } }
  unicodeService?: { wcwidth(code: number): number }
}

/** A prompt that leaves a colour open, or has text to its right or below, gets the text after this long without output. */
const GIVE_IN_MS = 600

export class LocalText {
  private want = ''
  private drawn = ''
  /** Where the drawn text began, and where it ends: columns, and rows below the first. */
  private from = 0
  private x = 0
  private rows = 0
  /** The column the text may reach before it has to be looked at again. */
  private limit = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private lastOutput = -Infinity
  private writing = false

  constructor(
    private readonly term: Terminal,
    private readonly color: (s: string) => string,
    /** The text was drawn, or changed: the mention list follows it. */
    private readonly changed: () => void
  ) {}

  /** What should stand after the cursor now; '' takes it away. */
  set(text: string): void {
    const had = this.want
    this.want = text
    const more = this.drawn && text.startsWith(this.drawn) ? text.slice(this.drawn.length) : null
    const after = this.measure(more ?? '', this.x)
    // Out of the room it was given (about to wrap, or up against other text): look again.
    // An accent or a joiner only joins the character before it when both are written in one go.
    if (more !== null && ![...more].some((c) => this.cells(c) === 0) && (this.rows > 0 || (!after.rows && after.x <= this.limit))) this.append(more)
    else {
      this.erase()
      this.draw()
    }
    if (text !== had) this.term.write('', this.changed)
  }

  get showing(): boolean {
    return !!this.drawn
  }

  /** Every write of device output goes through here. */
  output(write: () => void): void {
    this.lastOutput = performance.now()
    // After a key xterm parses inside write(): the erase alone must not bring the text back.
    this.writing = true
    try {
      this.erase()
      write()
    } finally {
      this.writing = false
    }
    this.parsed()
  }

  /** Call when xterm has parsed something. */
  parsed(): void {
    if (!this.writing && this.want && !this.drawn && this.draw()) this.term.write('', this.changed)
  }

  dispose(): void {
    clearTimeout(this.timer)
    this.want = this.drawn = ''
  }

  private get core(): Core {
    return (this.term as unknown as { _core?: Core })._core ?? {}
  }

  private draw(): boolean {
    clearTimeout(this.timer)
    if (!this.want || this.drawn) return false
    const text = this.fitting()
    if (!text) {
      // Parsing calls back; a line that stays as it is needs the clock.
      this.timer = setTimeout(() => this.parsed(), GIVE_IN_MS)
      return false
    }
    this.from = this.x = this.term.buffer.active.cursorX
    this.rows = 0
    this.append(text)
    return true
  }

  /** What can be drawn at the cursor now: all of it, its end if other text is in the way, or nothing. */
  private fitting(): string {
    const { _writeBuffer: queue, _inputHandler: input } = this.core
    if (queue && queue._writeBuffer.length > queue._bufferOffset) return ''
    if (input?._parser && input._parser.currentState !== 0) return ''
    const { cursorX, cursorY } = this.term.buffer.active
    const { cols } = this.term
    // At the very edge the next character wraps: the cursor could not be put back.
    if (cursorX >= cols) return ''
    const pen = input?._curAttrData
    const plain = !pen || (pen.fg === 0 && pen.bg === 0)
    const paused = performance.now() - this.lastOutput >= GIVE_IN_MS
    this.limit = this.blankTo(cursorY, cursorX, paused)
    const wraps = this.measure(this.want, cursorX).rows > 0
    if (this.limit === cols && (!wraps || this.blankBelow(cursorY))) return plain || paused ? this.want : ''
    return paused ? this.end(this.want, this.limit - cursorX) : ''
  }

  /** The column up to which this row of the screen is empty from `x`: no characters, and no background unless `colored` is fine. */
  private blankTo(y: number, x: number, colored: boolean): number {
    const b = this.term.buffer.active
    const line = b.getLine(b.baseY + y)
    for (let cell = line?.getCell(x); cell && x < this.term.cols; cell = line?.getCell(++x)) {
      // Width 0: the second half of a wide character.
      if (cell.getChars().trim() || cell.getWidth() === 0) return x
      if (!colored && (!cell.isBgDefault() || cell.isInverse() || cell.isUnderline())) return x
    }
    return this.term.cols
  }

  /** The last of `text` that fits in `room` cells. */
  private end(text: string, room: number): string {
    if (this.measure(text, 0).x <= room && !this.measure(text, 0).rows) return text
    const chars = [...text]
    let from = chars.length
    for (let used = 1; from > 0; from--) {
      used += this.measure(chars[from - 1]!, 0).x
      if (used > room) break
    }
    return from < chars.length ? '…' + chars.slice(from).join('') : ''
  }

  private blankBelow(y: number): boolean {
    while (++y < this.term.rows) if (this.blankTo(y, 0, false) < this.term.cols) return false
    return true
  }

  private cells(char: string): number {
    return this.core.unicodeService?.wcwidth(char.codePointAt(0)!) ?? 1
  }

  private measure(text: string, x: number, rows = 0): { x: number; rows: number } {
    for (const c of text) {
      const w = this.cells(c)
      if (x + w > this.term.cols) {
        x = w
        rows++
      } else x += w
    }
    return { x, rows }
  }

  private append(text: string): void {
    if (!text) return
    ;({ x: this.x, rows: this.rows } = this.measure(text, this.x, this.rows))
    this.drawn += text
    this.term.write(this.color(text))
  }

  private erase(): void {
    if (!this.drawn) return
    this.drawn = ''
    const back = (this.rows ? `\x1b[${this.rows}A` : '') + `\x1b[${this.from + 1}G`
    this.term.write(back + (this.rows ? '\x1b[J' : `\x1b[${Math.max(1, this.x - this.from)}X`))
  }
}
