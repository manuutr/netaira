import type { Terminal } from '@xterm/xterm'

/** The parts of xterm's RenderService (6.0.0) used here. */
export interface RenderServiceLike {
  _isPaused: boolean
  _needsFullRefresh: boolean
  _needsSelectionRefresh: boolean
  _selectionState: { start: unknown; end: unknown; columnSelectMode: boolean }
  handleSelectionChanged: (start: unknown, end: unknown, columnSelectMode: boolean) => void
}

/**
 * xterm draws nothing while its terminal is off screen, with one hole: every scrolled line asks for a
 * selection redraw, and that one repaints all rows of a hidden terminal (measuring glyphs that have no
 * size there), every frame of a flood. Off screen, the selection is only remembered; xterm's own
 * catch-up draw applies it when the terminal is shown again.
 */
export function pauseSelectionDraws(term: Terminal): void {
  const rs = (term as unknown as { _core?: { _renderService?: RenderServiceLike } })._core?._renderService
  // Another xterm version: leave it as it is (slower, never wrong).
  if (!rs || typeof rs._isPaused !== 'boolean' || typeof rs._needsSelectionRefresh !== 'boolean' || !rs._selectionState || typeof rs.handleSelectionChanged !== 'function') return
  const draw = rs.handleSelectionChanged.bind(rs)
  rs.handleSelectionChanged = (start, end, columnSelectMode) => {
    if (!rs._isPaused) return draw(start, end, columnSelectMode)
    Object.assign(rs._selectionState, { start, end, columnSelectMode })
    rs._needsSelectionRefresh = true
    rs._needsFullRefresh = true
  }
}
