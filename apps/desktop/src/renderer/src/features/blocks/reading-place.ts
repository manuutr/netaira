/**
 * Where the traceroute/ping reading note sits (ReadingNote.tsx). Pure, so it is unit-tested
 * without xterm. Pixels are in the terminal host's coordinates, like the block toolbar.
 *
 * The note is right-aligned with the block toolbar, starting on the first output row of the block
 * (the device's `Type escape sequence to abort.` / `Tracing the route to …` lines, which are
 * short). It never covers text: its width is what the covered rows leave free on their right.
 */
export interface NoteGrid {
  /** Pixel x of column 0 and y of the top viewport row, in the host's coordinates. */
  left: number
  top: number
  cellW: number
  cellH: number
  /** The host's inner width. */
  width: number
  /** Buffer row at the top of the viewport, and the number of rows shown. */
  viewportY: number
  rows: number
}

export interface NotePlacement {
  top: number
  right: number
  /** The note's width: no wider than the covered rows leave free, nor than NOTE_MAX_WIDTH. */
  width: number
  /** Terminal rows the note spans (a long finding wraps onto more than one). */
  rows: number
}

/** Right inset, as the block toolbar's. */
export const NOTE_RIGHT = 16
const GAP = 16
/** Narrower than this and the note would be a column of fragments: it moves down or is not shown. */
export const NOTE_MIN_WIDTH = 180
/** A comfortable line length for a sentence, on a wide pane. */
export const NOTE_MAX_WIDTH = 640
/** Horizontal room a line needs besides its text: the padding, the dot and its gap. */
export const NOTE_CHROME = 28
/** Rows the note may move down to find room, past its first allowed row. */
const SEARCH_ROWS = 24

/** Visual lines a text of `w` px takes in a column of `col` px (a margin for word breaks). */
const linesFor = (w: number, col: number): number => Math.max(1, Math.ceil(w / Math.max(1, col * 0.92)))

/**
 * The note's place for a block whose output may hold it from buffer row `from` (its first output
 * row, or the first row below the block toolbar) to row `last`. `widths` are the findings' text
 * widths in px; a finding wraps when the room is narrower. `textEnd(y)` is the length of buffer
 * row y's text (trailing blanks trimmed). It takes the first rows, moving down at most a few,
 * whose text leaves room for the whole note; `extra` adds rows when the rendered note turned out
 * taller than estimated. Null when no rows in view leave room.
 */
export function placeNote(g: NoteGrid, from: number, last: number, widths: number[], textEnd: (y: number) => number, extra = 0): NotePlacement | null {
  const bottom = Math.min(last, g.viewportY + g.rows - 1)
  const first = Math.max(from, g.viewportY)
  for (let start = first; start <= Math.min(bottom, first + SEARCH_ROWS); start++) {
    let rows = Math.max(1, widths.length)
    // Fewer free columns can mean more wrapped lines, which can mean more rows to keep clear.
    for (let pass = 0; pass < 6; pass++) {
      const end = start + rows - 1
      if (end > bottom) break
      let cols = 0
      for (let y = start; y <= end; y++) cols = Math.max(cols, textEnd(y))
      const free = Math.floor(g.width - NOTE_RIGHT - (g.left + cols * g.cellW) - GAP)
      if (free < NOTE_MIN_WIDTH) break
      const width = Math.min(free, NOTE_MAX_WIDTH)
      const need = widths.reduce((n, w) => n + linesFor(w, width - NOTE_CHROME), 0) + extra
      if (need <= rows) return { top: Math.round(g.top + (start - g.viewportY) * g.cellH), right: NOTE_RIGHT, width, rows }
      rows = need
    }
  }
  return null
}

/**
 * The first row the note may use when the block's toolbar shows (it is taller than a row). The
 * toolbar sits on the prompt row, above the block, or (prompt on the top row and a long command)
 * just below the command; when the prompt is scrolled away, on the top row.
 */
export function rowBelowToolbar(promptRow: number, cmdRows: number, viewportY: number, cellH: number, toolbarH: number): number {
  const rows = Math.ceil(toolbarH / cellH)
  if (promptRow < viewportY) return viewportY + rows
  if (promptRow === viewportY) return promptRow + cmdRows + rows
  return promptRow + rows
}
