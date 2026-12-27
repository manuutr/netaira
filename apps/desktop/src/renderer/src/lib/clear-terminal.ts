import type { Terminal } from '@xterm/xterm'

interface Lines { length: number; get(i: number): unknown; set(i: number, line: unknown): void; push(line: unknown): void }
interface Buffer { lines: Lines; ybase: number; ydisp: number; y: number; savedY: number; clearAllMarkers(): void; getBlankLine(attr?: undefined): unknown }
interface Core { buffers?: { normal?: Buffer }; _bufferService?: { isUserScrolling: boolean } }

/**
 * "Clear scrollback" for all that a terminal holds. xterm's own clear() takes only the screen in
 * use: inside vim or less the lines before it stay, are saved, and return when the program ends.
 */
export function clearTerminal(term: Terminal): void {
  const core = (term as unknown as { _core?: Core })._core
  if (term.buffer.active.type === 'alternate') {
    const b = core?.buffers?.normal
    // As xterm's clear(): the line with the prompt stays, on top.
    if (b && b.ybase + b.y > 0) {
      b.clearAllMarkers()
      b.lines.set(0, b.lines.get(b.ybase + b.y))
      b.lines.length = 1
      // Where the cursor goes back to when the program ends.
      b.ydisp = b.ybase = b.y = b.savedY = 0
      while (b.lines.length < term.rows) b.lines.push(b.getBlankLine())
    }
  }
  term.clear()
  // Scrolled back before: xterm would still hold the view, now at the top, as new output arrives.
  // scrollToBottom() does not end that: there is nowhere left to scroll.
  if (core?._bufferService) core._bufferService.isUserScrolling = false
}
