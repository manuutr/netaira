import { describe, expect, it } from 'vitest'
import { rowSlots, rowWindow } from '../src/renderer/src/lib/row-window'

describe('row window', () => {
  it('covers the view with room to spare, at every scroll position', () => {
    const count = 840, h = 28, view = 500
    for (let top = 0; top <= count * h - view; top += 37) {
      const [a, b] = rowWindow(top, view, h, count)
      expect(a * h).toBeLessThanOrEqual(top)
      expect(b * h).toBeGreaterThanOrEqual(Math.min(count * h, top + view))
      expect(b - a).toBeLessThan(90)
    }
  })
  it('survives a scroll position past the end (a list that just got shorter)', () => {
    const [a, b] = rowWindow(50_000, 500, 28, 120)
    expect(a).toBeLessThan(b)
    expect(b).toBe(120)
  })
  it('gaps and rows add up to the whole list, and kept rows are drawn once', () => {
    const slots = rowSlots(300, [100, 140], [0, 120, 299, -1, 900])
    expect(slots.reduce((n, s) => n + ('gap' in s ? s.gap : 1), 0)).toBe(300)
    const rows = slots.flatMap((s) => ('row' in s ? [s.row] : []))
    expect(rows).toEqual([0, ...Array.from({ length: 40 }, (_, i) => 100 + i), 299])
  })
})
