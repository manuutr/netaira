import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlassBudget, GLASS_MS, glassFrames, timeGlassFrames, TOO_MANY, WINDOW } from '../src/renderer/src/design/glass-budget'

describe('GlassBudget', () => {
  const run = (cost: (i: number) => number, frames = 1000) => {
    const b = new GlassBudget()
    for (let i = 0; i < frames; i++) if (b.spent(cost(i))) return i + 1
    return null
  }

  it('never steps down a machine that keeps up, or one with a hitch now and then', () => {
    expect(run(() => 2)).toBeNull()
    expect(run((i) => (i % 30 === 0 ? 90 : 5))).toBeNull()
    // One bad moment (a wake from sleep, a big collection), however long, is not a slow machine.
    expect(run((i) => (i > 100 && i < 100 + TOO_MANY ? 200 : 3))).toBeNull()
  })

  it('steps down soon on one where glass is over its share most of the time', () => {
    expect(run(() => GLASS_MS + 4)).toBe(TOO_MANY)
    expect(run((i) => (i % 4 ? 12 : 3))).toBeLessThan(WINDOW)
  })
})

describe('timeGlassFrames', () => {
  afterEach(() => void vi.unstubAllGlobals())

  it('hears of the frames that drew on a watched context, and no others', () => {
    const queue: FrameRequestCallback[] = []
    const w = { requestAnimationFrame: (cb: FrameRequestCallback) => queue.push(cb) }
    vi.stubGlobal('window', w)
    const spent: number[] = []
    const watch = timeGlassFrames((ms) => spent.push(ms))
    const drawn: unknown[][] = []
    const gl = { drawArrays: (...a: unknown[]) => void drawn.push(a) } as unknown as WebGL2RenderingContext
    watch(gl)
    const at: number[] = []
    expect(w.requestAnimationFrame((t) => void at.push(t))).toBe(1)
    w.requestAnimationFrame(() => gl.drawArrays(4, 0, 3))
    w.requestAnimationFrame(() => {})
    for (const cb of queue) cb(7)
    expect(at).toEqual([7])
    expect(drawn).toEqual([[4, 0, 3]])
    expect(spent).toHaveLength(1)
    expect(glassFrames).toHaveLength(1)
  })
})
