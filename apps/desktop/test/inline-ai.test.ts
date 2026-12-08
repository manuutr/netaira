import { beforeEach, describe, expect, it } from 'vitest'
import { canShow, claim, dismiss, hintsEnabled, quietAt, release, resetHints, setHintsEnabled, TYPING_QUIET_MS, used } from '../src/renderer/src/lib/hints'
import { errorChipAt, selectionChipAt, selectionEnd, selectionQualifies, viewRow, type Grid } from '../src/renderer/src/features/inline/anchor'

/** docs/design/LIVENESS-AI.md features 7–9: the hint governor and where the inline chips sit. */
describe('hint governor', () => {
  beforeEach(() => resetHints())
  const T = 1_000_000

  it('holds one passive hint per tab; another kind waits until it is released', () => {
    expect(canShow('a', 'error', 0, T)).toBe(true)
    expect(claim('a', 'error')).toBe(true)
    expect(canShow('a', 'catch-up', 0, T)).toBe(false)
    expect(claim('a', 'catch-up')).toBe(false)
    // Another tab is independent; the same kind may re-claim its own slot.
    expect(claim('b', 'catch-up')).toBe(true)
    expect(claim('a', 'error')).toBe(true)
    release('a', 'error')
    expect(claim('a', 'catch-up')).toBe(true)
  })

  it('never holds back the selection chip: it answers the user, not the output', () => {
    expect(claim('a', 'error')).toBe(true)
    expect(canShow('a', 'selection', 0, T)).toBe(true)
    expect(claim('a', 'selection')).toBe(true)
  })

  it('stays quiet while the user types, and says when to look again', () => {
    const typed = T - 200
    expect(canShow('a', 'error', typed, T)).toBe(false)
    expect(quietAt(typed)).toBe(typed + TYPING_QUIET_MS)
    expect(canShow('a', 'error', typed, quietAt(typed))).toBe(true)
  })

  it('a dismissal cools the kind down for 10 minutes; three switch it off', () => {
    claim('a', 'error')
    dismiss('a', 'error', T)
    expect(canShow('a', 'error', 0, T + 9 * 60_000)).toBe(false)
    expect(canShow('a', 'error', 0, T + 10 * 60_000 + 1)).toBe(true)
    // Other kinds are not affected.
    expect(canShow('a', 'selection', 0, T)).toBe(true)
    dismiss('a', 'error', T + 20 * 60_000)
    dismiss('a', 'error', T + 40 * 60_000)
    expect(canShow('a', 'error', 0, T + 10 * 3_600_000)).toBe(false)
  })

  it('a dismissal frees the slot; using a hint resets its dismissal count', () => {
    claim('a', 'error')
    dismiss('a', 'error', T)
    expect(claim('a', 'selection')).toBe(true)
    used('a', 'selection')
    dismiss('a', 'error', T + 20 * 60_000)
    claim('a', 'error')
    used('a', 'error')
    // Two dismissals were wiped by the use: one more is not enough to switch it off.
    dismiss('a', 'error', T + 40 * 60_000)
    expect(canShow('a', 'error', 0, T + 60 * 60_000)).toBe(true)
  })

  it('the setting turns every hint off; turning it on again starts fresh', () => {
    claim('a', 'error')
    dismiss('a', 'error', T)
    setHintsEnabled(false)
    expect(hintsEnabled()).toBe(false)
    expect(canShow('a', 'selection', 0, T)).toBe(false)
    setHintsEnabled(true)
    // The cooldown went with the dismissal counts.
    expect(canShow('a', 'error', 0, T + 1)).toBe(true)
  })
})

describe('inline chip anchors', () => {
  // 80×24 grid of 8×17 cells starting at (10, 34) in a 700×450 pane, scrolled to row 100.
  const g: Grid = { left: 10, top: 34, cellW: 8, cellH: 17, width: 700, height: 450, viewportY: 100, rows: 24 }

  it('knows which buffer rows are on screen', () => {
    expect(viewRow(g, 99)).toBeNull()
    expect(viewRow(g, 100)).toBe(0)
    expect(viewRow(g, 123)).toBe(23)
    expect(viewRow(g, 124)).toBeNull()
  })

  it('the error chip sits after the error text, centred on its row', () => {
    // "% Invalid input detected at '^' marker." is 39 characters, on screen row 5.
    expect(errorChipAt(g, 105, 39, 112, 22)).toEqual({ top: Math.round(34 + 5 * 17 - 2.5), left: 10 + 39 * 8 + 12, side: 'right' })
  })

  it('the error chip moves to the right edge when the text runs long, and hides off screen', () => {
    const at = errorChipAt(g, 105, 78, 112, 22)!
    expect(at.left).toBe(700 - 112 - 8)
    expect(errorChipAt(g, 99, 10, 112, 22)).toBeNull()
    expect(errorChipAt(g, 130, 10, 112, 22)).toBeNull()
  })

  it('the selection chip opens below the end of the selection, or above it at the bottom edge', () => {
    expect(selectionChipAt(g, 110, 20, 104, 22)).toEqual({ top: 34 + 11 * 17 + 2, left: 10 + 20 * 8, side: 'bottom' })
    const last = selectionChipAt(g, 123, 20, 104, 22)!
    expect(last.side).toBe('top')
    expect(last.top).toBe(34 + 23 * 17 - 22 - 2)
    // Never past the right edge of the pane.
    expect(selectionChipAt(g, 110, 79, 104, 22)!.left).toBe(700 - 104 - 4)
    expect(selectionChipAt(g, 50, 0, 104, 22)).toBeNull()
  })
})

describe('where the selection chip anchors', () => {
  const lengths: Record<number, number> = { 10: 40, 11: 60, 12: 0 }
  const len = (y: number) => lengths[y] ?? 0
  it('under the last selected character, not out at the pane edge after a drag past the text', () => {
    expect(selectionEnd({ start: { x: 0, y: 10 }, end: { x: 120, y: 11 } }, len)).toEqual({ y: 11, x: 60 })
    expect(selectionEnd({ start: { x: 0, y: 10 }, end: { x: 30, y: 11 } }, len)).toEqual({ y: 11, x: 30 })
  })
  it('a whole line ending at column 0 of the next row anchors on the line itself', () => {
    expect(selectionEnd({ start: { x: 0, y: 10 }, end: { x: 0, y: 11 } }, len)).toEqual({ y: 10, x: 40 })
  })
  it('never before where the selection starts on its row', () => {
    expect(selectionEnd({ start: { x: 50, y: 12 }, end: { x: 70, y: 12 } }, len)).toEqual({ y: 12, x: 50 })
  })
})

describe('which selections get the chip', () => {
  const len = (y: number) => [40, 12, 0][y] ?? 0
  const pos = (sx: number, sy: number, ex: number, ey: number) => ({ start: { x: sx, y: sy }, end: { x: ex, y: ey } })

  it('a word or a short fragment does not', () => {
    expect(selectionQualifies('Gi1/0/2', pos(0, 0, 7, 0), len)).toBe(false)
    expect(selectionQualifies('   ', pos(0, 0, 3, 0), len)).toBe(false)
    expect(selectionQualifies('anything', undefined, len)).toBe(false)
  })

  it('about 20 characters or more does', () => {
    expect(selectionQualifies('connected 1 a-full a-1000', pos(10, 0, 35, 0), len)).toBe(true)
  })

  it('a whole short line or several lines do', () => {
    expect(selectionQualifies('Vlan1 is down', pos(0, 1, 80, 1), len)).toBe(true)
    expect(selectionQualifies('Vlan1 is down', pos(0, 1, 0, 2), len)).toBe(true)
    expect(selectionQualifies('up\nup', pos(30, 0, 2, 1), len)).toBe(true)
    // Part of a line, not from its start.
    expect(selectionQualifies('is down', pos(6, 1, 13, 1), len)).toBe(false)
  })
})
