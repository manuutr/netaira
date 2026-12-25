import { afterEach, describe, expect, it, vi } from 'vitest'
import { cancelSave, pendingSaves, queueSave, type Save } from '../src/renderer/src/lib/save-queue'

afterEach(() => vi.useRealTimers())

/** A save small enough for one slice. */
const once = (fn: () => void): Save => ({ now: fn, slice: () => (fn(), 'done') })

describe('scrollback save queue', () => {
  it('runs one save per idle period, never two in the same task', async () => {
    vi.useFakeTimers()
    const order: string[] = []
    for (const id of ['a', 'b', 'c']) queueSave(id, once(() => order.push(id)), () => false)
    expect(order).toEqual([])
    await vi.advanceTimersByTimeAsync(50)
    expect(order).toEqual(['a'])
    await vi.advanceTimersByTimeAsync(50)
    expect(order).toEqual(['a', 'b'])
    await vi.advanceTimersByTimeAsync(50)
    expect(order).toEqual(['a', 'b', 'c'])
  })

  it('a newer request for the same tab replaces the pending one; cancel drops it', async () => {
    vi.useFakeTimers()
    const calls: string[] = []
    queueSave('t', once(() => calls.push('old')), () => false)
    queueSave('t', once(() => calls.push('new')), () => false)
    queueSave('gone', once(() => calls.push('gone')), () => false)
    cancelSave('gone')
    await vi.advanceTimersByTimeAsync(500)
    expect(calls).toEqual(['new'])
  })

  it('puts off a tab that is receiving output, but not forever', async () => {
    vi.useFakeTimers()
    let busy = true
    const calls: string[] = []
    queueSave('flood', once(() => calls.push('flood')), () => busy)
    queueSave('quiet', once(() => calls.push('quiet')), () => false)
    await vi.advanceTimersByTimeAsync(200)
    expect(calls).toEqual(['quiet'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(calls).toEqual(['quiet'])
    busy = false
    await vi.advanceTimersByTimeAsync(2000)
    expect(calls).toEqual(['quiet', 'flood'])
    // A tab that never goes quiet is still saved after 30 s.
    queueSave('busy', once(() => calls.push('busy')), () => true)
    await vi.advanceTimersByTimeAsync(32_000)
    expect(calls.at(-1)).toBe('busy')
  })

  it('works on a long save a slice per idle period, to its end before the next one starts', async () => {
    vi.useFakeTimers()
    const order: string[] = []
    const long = (id: string, slices: number): Save => ({ now: () => order.push(id + ' at once'), slice: () => (order.push(id), --slices ? 'more' : 'done') })
    queueSave('a', long('a', 3), () => false)
    queueSave('b', long('b', 2), () => false)
    await vi.advanceTimersByTimeAsync(100)
    expect(order).toEqual(['a', 'a'])
    expect(pendingSaves()).toBe(2) // the one under way counts
    await vi.advanceTimersByTimeAsync(500)
    expect(order).toEqual(['a', 'a', 'a', 'b', 'b'])
    expect(pendingSaves()).toBe(0)
  })

  it('a save whose terminal changed under it starts over after the others; closing its tab stops it', async () => {
    vi.useFakeTimers()
    const order: string[] = []
    const results = ['more', 'changed', 'more', 'more', 'more'] as const
    let n = 0
    queueSave('a', { now: () => {}, slice: () => (order.push('a'), results[n++]!) }, () => false)
    queueSave('b', once(() => order.push('b')), () => false)
    await vi.advanceTimersByTimeAsync(200)
    expect(order).toEqual(['a', 'a', 'b', 'a'])
    cancelSave('a')
    await vi.advanceTimersByTimeAsync(500)
    expect(order).toHaveLength(4)
  })
})
