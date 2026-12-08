import { beforeEach, describe, expect, it } from 'vitest'
import { NOTE_MAX_WIDTH, NOTE_MIN_WIDTH, NOTE_RIGHT, placeNote, rowBelowToolbar, type NoteGrid } from '../src/renderer/src/features/blocks/reading-place'
import { useBlocks } from '../src/renderer/src/features/blocks/store'

/** engineer-daily-gaps E3: where the traceroute/ping reading note sits, and its per-tab store. */
const grid: NoteGrid = { left: 12, top: 40, cellW: 8, cellH: 17, width: 1200, viewportY: 100, rows: 40 }
const short = () => 30

describe('placeNote', () => {
  const free = (cols: number) => 1200 - NOTE_RIGHT - (12 + cols * 8) - 16

  it('starts on the first output row, right-aligned with the toolbar, one row per short finding', () => {
    const at = placeNote(grid, 105, 120, [300, 200], short)!
    expect(at.top).toBe(40 + 5 * 17)
    expect(at.right).toBe(NOTE_RIGHT)
    expect(at.rows).toBe(2)
    expect(at.width).toBe(Math.min(free(30), NOTE_MAX_WIDTH))
  })

  it('never covers text: the longest covered row sets the room, and a long finding wraps', () => {
    const ends: Record<number, number> = { 105: 30, 106: 100 }
    const at = placeNote(grid, 105, 120, [300, 200], (y) => ends[y] ?? 0)!
    expect(at.width).toBe(free(100))
    // 900 px of text in a 640 px note: two lines, so three rows in all.
    const wrapped = placeNote(grid, 105, 120, [900, 200], short)!
    expect(wrapped.rows).toBe(3)
  })

  it('moves down to rows with room, and is hidden when none in view have it', () => {
    const ends: Record<number, number> = { 105: 130, 106: 130 }
    expect(placeNote(grid, 105, 120, [300], (y) => ends[y] ?? 30)!.top).toBe(40 + 7 * 17)
    expect(placeNote(grid, 105, 120, [300], () => 130)).toBeNull()
    expect(free(130)).toBeLessThan(NOTE_MIN_WIDTH)
  })

  it('reserves extra rows when the rendered note was taller than estimated', () => {
    expect(placeNote(grid, 105, 120, [300], short, 2)!.rows).toBe(3)
  })

  it('follows scrolling: starts at the top row when the block began above it', () => {
    expect(placeNote(grid, 90, 120, [300], short)!.top).toBe(40)
  })

  it('starts below the block toolbar, which is taller than a row', () => {
    // 30 px toolbar over 17 px rows: two rows.
    expect(rowBelowToolbar(110, 1, 100, 17, 30)).toBe(112)
    // Prompt on the top row: the toolbar may sit just below a long command.
    expect(rowBelowToolbar(100, 2, 100, 17, 30)).toBe(104)
    // Prompt scrolled away: the toolbar is on the top row.
    expect(rowBelowToolbar(90, 1, 100, 17, 30)).toBe(102)
  })

  it('is hidden when its rows run past the block or out of view', () => {
    expect(placeNote(grid, 105, 105, [300, 300], short)).toBeNull()
    expect(placeNote(grid, 139, 150, [300, 300], short)).toBeNull()
    expect(placeNote(grid, 141, 150, [300], short)).toBeNull()
  })
})

describe('reading store', () => {
  beforeEach(() => useBlocks.getState().dropTab('t'))

  it('keeps a reading per block and drops it with the tab', () => {
    useBlocks.getState().setReading('t', 3, { kind: 'ping', findings: [{ kind: 'ping', tone: 'ok', text: '5 of 5 replies (100%).' }] })
    expect(useBlocks.getState().readings['t']?.[3]?.kind).toBe('ping')
    useBlocks.getState().dropTab('t')
    expect(useBlocks.getState().readings['t']).toBeUndefined()
  })

  it('keeps at most 100 readings per tab, the newest', () => {
    for (let i = 1; i <= 105; i++) useBlocks.getState().setReading('t', i, { kind: 'ping', findings: [] })
    const ids = Object.keys(useBlocks.getState().readings['t']!).map(Number)
    expect(ids).toHaveLength(100)
    expect(Math.min(...ids)).toBe(6)
  })
})
