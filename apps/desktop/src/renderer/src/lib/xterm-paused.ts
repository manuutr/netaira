import type { Terminal } from '@xterm/xterm'

/** The parts of xterm's RenderService (6.0.0) used here. */
export interface RenderServiceLike {
  _isPaused: boolean
  _needsFullRefresh: boolean
  _needsSelectionRefresh: boolean
  _selectionState: { start: unknown; end: unknown; columnSelectMode: boolean }
  handleSelectionChanged: (start: unknown, end: unknown, columnSelectMode: boolean) => void
  _pausedResizeTask: { set: (task: () => void) => void; flush: () => void }
}

/**
 * xterm draws nothing while its terminal is off screen, with two holes that repaint all rows of a
 * hidden terminal, measuring glyphs that have no size there (so every cell is a forced layout):
 * - every scrolled line asks for a selection redraw: every frame of a flood;
 * - a resize, or a change of renderer, is put off to the next idle moment, not to when it is shown.
 * Off screen both are only remembered; xterm's own catch-up draw applies them when it is shown again.
 */
export function pauseHiddenDraws(term: Terminal): void {
  const rs = (term as unknown as { _core?: { _renderService?: RenderServiceLike } })._core?._renderService
  // Another xterm version: leave it as it is (slower, never wrong).
  if (!rs || typeof rs._isPaused !== 'boolean' || typeof rs._needsSelectionRefresh !== 'boolean' || !rs._selectionState || typeof rs.handleSelectionChanged !== 'function' || !rs._pausedResizeTask) return
  const draw = rs.handleSelectionChanged.bind(rs)
  rs.handleSelectionChanged = (start, end, columnSelectMode) => {
    if (!rs._isPaused) return draw(start, end, columnSelectMode)
    Object.assign(rs._selectionState, { start, end, columnSelectMode })
    rs._needsSelectionRefresh = true
    rs._needsFullRefresh = true
  }
  let resize: (() => void) | null = null
  rs._pausedResizeTask = {
    set: (task) => (resize = task),
    flush: () => {
      const task = resize
      resize = null
      task?.()
    }
  }
}
