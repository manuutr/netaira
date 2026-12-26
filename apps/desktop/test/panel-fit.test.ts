import { describe, expect, it } from 'vitest'
import { fitWidths } from '../src/renderer/src/lib/panel-sizes'

const SIDEBAR = { want: 260, min: 180 }
const AIRA = { want: 380, min: 300 }

describe('fitWidths', () => {
  it('gives every panel its width while the terminals have room, however wide the window', () => {
    for (const total of [1160, 1440, 3840]) expect(fitWidths(total, [SIDEBAR, AIRA])).toEqual([260, 380])
  })
  it('squeezes evenly, only by what the terminals miss', () => {
    expect(fitWidths(1080, [SIDEBAR, AIRA])).toEqual([220, 340])
  })
  it('never below a minimum', () => {
    expect(fitWidths(700, [SIDEBAR, AIRA])).toEqual([180, 300])
    expect(fitWidths(300, [{ want: 180, min: 180 }])).toEqual([180])
    expect(fitWidths(300, [])).toEqual([])
  })
})
