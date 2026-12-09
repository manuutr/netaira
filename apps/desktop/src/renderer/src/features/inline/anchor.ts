/**
 * Where the inline AI chips sit over the terminal grid (docs/design/LIVENESS-AI.md, features 7 and
 * 8). Pure, so it is unit-tested without xterm. All values are pixels in the terminal pane's own
 * coordinates (the element the chips are absolutely positioned in), except rows and columns.
 */
export interface Grid {
  /** Pixel x of column 0 and y of the top viewport row. */
  left: number
  top: number
  cellW: number
  cellH: number
  /** Width and height of the pane. */
  width: number
  height: number
  /** Buffer row at the top of the viewport, and the number of rows shown. */
  viewportY: number
  rows: number
}

export interface Placement {
  top: number
  left: number
  /** The side of the anchor the chip opens on (the popover motion slides from it). */
  side: 'right' | 'bottom' | 'top'
}

const GAP = 12
const EDGE = 8

/** The viewport row of buffer row `y`, or null when it is scrolled out of view. */
export function viewRow(g: Grid, y: number): number | null {
  const r = y - g.viewportY
  return r >= 0 && r < g.rows ? r : null
}

/**
 * The error chip: on the error line, just after its text, vertically centred on the row. When the
 * text runs too close to the right edge, the chip sits at the right edge of the same row instead.
 * Null when the line is out of view.
 */
export function errorChipAt(g: Grid, y: number, endCol: number, chipW: number, chipH: number): Placement | null {
  const r = viewRow(g, y)
  if (r === null) return null
  const top = g.top + r * g.cellH + (g.cellH - chipH) / 2
  const after = g.left + endCol * g.cellW + GAP
  const maxLeft = g.width - chipW - EDGE
  return { top: Math.round(top), left: Math.round(Math.max(EDGE, Math.min(after, maxLeft))), side: 'right' }
}

/**
 * The selection chip: just below the end of the selection, starting at its end column. It opens
 * above the row instead when the row is the last one that fits. Null when the end is out of view.
 */
export function selectionChipAt(g: Grid, endY: number, endCol: number, chipW: number, chipH: number): Placement | null {
  const r = viewRow(g, endY)
  if (r === null) return null
  const left = Math.max(EDGE / 2, Math.min(g.left + endCol * g.cellW, g.width - chipW - EDGE / 2))
  const below = g.top + (r + 1) * g.cellH + 2
  if (below + chipH <= g.height - EDGE / 2) return { top: Math.round(below), left: Math.round(left), side: 'bottom' }
  return { top: Math.round(Math.max(EDGE / 2, g.top + r * g.cellH - chipH - 2)), left: Math.round(left), side: 'top' }
}

/**
 * Where the selection's text ends, for the chip: xterm's end is exclusive and can sit past the
 * text (a drag to the pane's edge) or at column 0 of the row after (a whole line). The chip goes
 * under the last selected character, not out at the pane's edge or a row too low.
 */
export function selectionEnd(
  pos: { start: { x: number; y: number }; end: { x: number; y: number } },
  lineLength: (y: number) => number
): { y: number; x: number } {
  const y = pos.end.x === 0 && pos.end.y > pos.start.y ? pos.end.y - 1 : pos.end.y
  const end = y === pos.end.y ? pos.end.x : Infinity
  const from = y === pos.start.y ? pos.start.x : 0
  return { y, x: Math.max(from, Math.min(end, lineLength(y))) }
}

/** A selection big enough to offer the chip: whole line(s), or at least ~20 characters. */
export const MIN_SELECTION_CHARS = 20

/**
 * Whether a selection is worth the chip. `pos` uses xterm's selection model: 0-based buffer rows,
 * `end.x` exclusive. `lineLength(y)` is the row's text length with trailing blanks trimmed.
 */
export function selectionQualifies(
  text: string,
  pos: { start: { x: number; y: number }; end: { x: number; y: number } } | undefined,
  lineLength: (y: number) => number
): boolean {
  const body = text.trim()
  if (!body || !pos) return false
  if (body.length >= MIN_SELECTION_CHARS) return true
  // Two or more rows with real text in them: the user took lines, not a word.
  if (body.includes('\n')) return true
  // One whole row (triple-click, or a drag from the margin past the text's end).
  if (pos.start.y === pos.end.y) {
    const len = lineLength(pos.start.y)
    return len > 0 && pos.start.x === 0 && pos.end.x >= len
  }
  // Ends at column 0 of the next row: the whole of the start row from its first column.
  return pos.end.y === pos.start.y + 1 && pos.end.x === 0 && pos.start.x === 0
}
