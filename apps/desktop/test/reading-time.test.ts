import { describe, expect, it } from 'vitest'
import { readingTime } from '../src/renderer/src/lib/notify'

describe('how long a message stays', () => {
  it('a few words 4 s, an error or a button 8 s, a long reason longer, never past 15 s', () => {
    expect(readingTime('success', 'Copied')).toBe(4000)
    expect(readingTime('error', 'Could not save session', 'database is locked')).toBe(8000)
    expect(readingTime('default', 'Saved core-sw1', undefined, true)).toBe(8000)
    expect(readingTime('error', 'Could not back up', 'x'.repeat(150))).toBeGreaterThan(12_000)
    expect(readingTime('info', 'x'.repeat(900))).toBe(15_000)
  })
  it('stays until dismissed: work in progress, and an error with a button', () => {
    expect(readingTime('loading', 'Reading…')).toBe(Infinity)
    expect(readingTime('error', 'Could not connect', '', true)).toBe(Infinity)
  })
})
