import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { Terminal } from '@xterm/xterm'
import { describe, expect, it, vi } from 'vitest'
import { pauseHiddenDraws, type RenderServiceLike } from '../src/renderer/src/lib/xterm-paused'

function fake() {
  const draw = vi.fn()
  const rs: RenderServiceLike = {
    _isPaused: false, _needsFullRefresh: false, _needsSelectionRefresh: false,
    _selectionState: { start: undefined, end: undefined, columnSelectMode: false },
    handleSelectionChanged: draw,
    _pausedResizeTask: { set: (t) => t(), flush: () => {} }
  }
  pauseHiddenDraws({ _core: { _renderService: rs } } as unknown as Terminal)
  return { rs, draw }
}

describe('pauseHiddenDraws', () => {
  it('draws a selection on screen as xterm does', () => {
    const { rs, draw } = fake()
    rs.handleSelectionChanged([0, 1], [4, 1], false)
    expect(draw).toHaveBeenCalledWith([0, 1], [4, 1], false)
  })

  it('off screen it draws nothing and leaves the newest selection for the catch-up draw', () => {
    const { rs, draw } = fake()
    rs._isPaused = true
    rs.handleSelectionChanged([0, 1], [4, 1], false)
    rs.handleSelectionChanged([0, 2], [4, 2], true)
    expect(draw).not.toHaveBeenCalled()
    expect(rs._selectionState).toEqual({ start: [0, 2], end: [4, 2], columnSelectMode: true })
    expect(rs._needsSelectionRefresh && rs._needsFullRefresh).toBe(true)
  })

  it('off screen a resize waits for the terminal to be shown, the newest one only, once', () => {
    const { rs } = fake()
    const done: string[] = []
    rs._pausedResizeTask.set(() => done.push('80x24'))
    rs._pausedResizeTask.set(() => done.push('120x40'))
    expect(done).toEqual([])
    rs._pausedResizeTask.flush()
    rs._pausedResizeTask.flush()
    expect(done).toEqual(['120x40'])
  })

  it('leaves an xterm it does not know alone', () => {
    expect(() => pauseHiddenDraws({} as Terminal)).not.toThrow()
  })

  // The shim is silent when the internals move: this says so when xterm is updated.
  it('the installed xterm still has the internals it uses', () => {
    const pkg = createRequire(import.meta.url).resolve('@xterm/xterm/package.json')
    const src = readFileSync(join(dirname(pkg), 'src/browser/services/RenderService.ts'), 'utf8')
    for (const s of ['_isPaused: boolean', '_needsFullRefresh: boolean', '_needsSelectionRefresh: boolean', '_selectionState', '_pausedResizeTask.set(', '_pausedResizeTask.flush()', 'public handleSelectionChanged(']) expect(src).toContain(s)
  })
})
