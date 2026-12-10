import { describe, expect, it } from 'vitest'
import { avoidShift, parseTranslate } from '../src/renderer/src/lib/toast-avoid'

// A 1440×900 window: the toast stack rests bottom right (16 px in, 84 px up), 356 px wide.
const stack = { left: 1068, right: 1424, top: 744, bottom: 816 }

describe('toasts step aside from open popovers and dialogs (second pass, item 5)', () => {
  it('stays put when nothing overlaps', () => {
    expect(avoidShift(stack, [])).toEqual({ x: 0, y: 0 })
    expect(avoidShift(stack, [{ left: 200, right: 700, top: 100, bottom: 500 }])).toEqual({ x: 0, y: 0 })
    expect(avoidShift(null, [{ left: 0, right: 1440, top: 0, bottom: 900 }])).toEqual({ x: 0, y: 0 })
  })

  it('moves left of a status-bar popover when that fits, clear of it', () => {
    const confirm = { left: 1150, right: 1430, top: 700, bottom: 870 }
    const s = avoidShift(stack, [confirm])
    expect(s.y).toBe(0)
    expect(stack.right + s.x).toBeLessThanOrEqual(confirm.left - 8)
  })

  it('moves up above a wide dialog when there is no room beside it', () => {
    const dialog = { left: 40, right: 1400, top: 560, bottom: 860 }
    const s = avoidShift(stack, [dialog])
    expect(s.x).toBe(0)
    expect(stack.bottom + s.y).toBeLessThanOrEqual(dialog.top - 8)
  })

  it('never leaves the window: a surface that fills it pins the stack to the top, above its footer', () => {
    const tall = { left: 0, right: 1440, top: 20, bottom: 880 }
    const s = avoidShift(stack, [tall])
    expect(stack.top + s.y).toBe(8)
  })

  it('clears every surface it touches, and goes up when the left has no room', () => {
    const right = { left: 1150, right: 1430, top: 700, bottom: 870 }
    const beside = { left: 700, right: 1140, top: 600, bottom: 880 }
    const both = avoidShift(stack, [right, beside])
    expect(stack.right + both.x).toBeLessThanOrEqual(700 - 8)
    const wide = { left: 10, right: 1140, top: 600, bottom: 880 }
    const up = avoidShift(stack, [right, wide])
    expect(up.x).toBe(0)
    expect(stack.bottom + up.y).toBeLessThanOrEqual(600 - 8)
  })

  it('does not slide left into a surface it did not touch', () => {
    const right = { left: 1150, right: 1430, top: 700, bottom: 870 }
    const elsewhere = { left: 500, right: 900, top: 740, bottom: 820 }
    const s = avoidShift(stack, [right, elsewhere])
    expect(s.x).toBe(0)
    expect(stack.bottom + s.y).toBeLessThanOrEqual(700 - 8)
  })
})

describe('parseTranslate', () => {
  it('reads the computed translate the stack has mid-move', () => {
    expect(parseTranslate('none')).toEqual({ x: 0, y: 0 })
    expect(parseTranslate('')).toEqual({ x: 0, y: 0 })
    expect(parseTranslate('-192.131px')).toEqual({ x: -192.131, y: 0 })
    expect(parseTranslate('-120px 4.5px')).toEqual({ x: -120, y: 4.5 })
  })
})
