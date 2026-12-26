import type { Terminal } from '@xterm/xterm'

interface Lines { length: number; get(i: number): unknown; set(i: number, line: unknown): void; push(line: unknown): void }
interface Buffer { lines: Lines; ybase: number; ydisp: number; y: number; savedY: number; clearAllMarkers(): void; getBlankLine(attr?: undefined): unknown }

/**
 * "Clear scrollback" for all that a terminal holds. xterm's own clear() takes only the screen in
 * use: inside vim or less the lines before it stay, are saved, and return when the program ends.
 */
export function clearTerminal(term: Terminal): void {
  if (term.buffer.active.type === 'alternate') {
    const b = (term as unknown as { _core?: { buffers?: { normal?: Buffer } } })._core?.buffers?.normal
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
}
