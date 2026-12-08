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
  /** The widest the note may be without covering the text on the rows it spans. */
  maxWidth: number
}

/** Right inset, as the block toolbar's. */
export const NOTE_RIGHT = 16
const GAP = 16
/** Narrower than this and the note would be a column of fragments: it is not shown. */
export const NOTE_MIN_WIDTH = 220

/**
 * The note's place for a block whose output may hold it from buffer row `from` (its first output
 * row, or the first row below the block toolbar) to row `last`, spanning `lines` rows.
 * `textEnd(y)` is the length of buffer row y's text (trailing blanks trimmed). Null when the rows
 * are out of view or too full of text to leave room.
 */
export function placeNote(g: NoteGrid, from: number, last: number, lines: number, textEnd: (y: number) => number): NotePlacement | null {
  // Start at the first allowed row in view; the rows it spans must be in the block and in view.
  const start = Math.max(from, g.viewportY)
  const end = start + lines - 1
  if (end > last || end >= g.viewportY + g.rows) return null
  let cols = 0
  for (let y = start; y <= end; y++) cols = Math.max(cols, textEnd(y))
  const maxWidth = Math.floor(g.width - NOTE_RIGHT - (g.left + cols * g.cellW) - GAP)
  if (maxWidth < NOTE_MIN_WIDTH) return null
  return { top: Math.round(g.top + (start - g.viewportY) * g.cellH), right: NOTE_RIGHT, maxWidth }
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
