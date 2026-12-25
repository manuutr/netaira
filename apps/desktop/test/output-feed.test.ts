import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIRECT, OutputFeed, TURN_MS, type FeedTarget } from '../src/renderer/src/lib/output-feed'

/** An xterm stand-in: parses in order, a tick later, at 8 K characters per ms. */
function term(visible = false) {
  const t = { shown: visible, text: '', acked: 0, dead: false }
  const target: FeedTarget = {
    visible: () => t.shown,
    write: (d, parsed) => {
      t.text += d
      setTimeout(() => {
        if (t.dead) return
        t.acked += d.length
        parsed()
      }, Math.ceil(d.length / 8192))
    }
  }
  return { t, target }
}
const numbered = (n: number, size = 8 * 1024) => Array.from({ length: n }, (_, i) => `${i}:`.padEnd(size, '.'))

describe('OutputFeed', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }))
  afterEach(() => void vi.useRealTimers())

  it('writes to a visible terminal at once, however much', () => {
    const feed = new OutputFeed()
    const { t, target } = term(true)
    const chunks = numbered(100)
    for (const c of chunks) feed.push('a', c, target)
    expect(t.text).toBe(chunks.join(''))
  })

  it('passes ordinary output of a hidden terminal straight through', () => {
    const feed = new OutputFeed()
    const { t, target } = term()
    feed.push('a', 'core-sw1#', target)
    expect(t.text).toBe('core-sw1#')
  })

  it('feeds a hidden flood in portions: in order, complete, and a little per turn', async () => {
    const feed = new OutputFeed()
    const { t, target } = term()
    const chunks = numbered(64)
    for (const c of chunks) feed.push('a', c, target)
    expect(t.text.length).toBe(DIRECT)
    await vi.advanceTimersByTimeAsync(TURN_MS * 2)
    expect(t.text.length).toBeLessThan(DIRECT + 3 * 70 * 1024)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(t.text).toBe(chunks.join(''))
    expect(t.acked).toBe(t.text.length)
    expect(feed.waiting('a')).toBe(0)
  })

  it('a terminal coming on screen gets what it was owed, before anything newer', () => {
    const feed = new OutputFeed()
    const { t, target } = term()
    const chunks = numbered(20)
    for (const c of chunks) feed.push('a', c, target)
    t.shown = true
    feed.drain('a')
    feed.push('a', 'after', target)
    expect(t.text).toBe(chunks.join('') + 'after')
  })

  it('hidden floods take turns, and one closed mid-portion does not stop the other', async () => {
    const feed = new OutputFeed()
    const a = term()
    const b = term()
    for (const c of numbered(16)) feed.push('a', c, a.target)
    for (const c of numbered(16)) feed.push('b', c, b.target)
    await vi.advanceTimersByTimeAsync(TURN_MS + 1) // a's portion is with xterm
    a.t.dead = true
    feed.drop('a')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(b.t.text).toBe(numbered(16).join(''))
  })

  it('never cuts a surrogate pair in two', async () => {
    const feed = new OutputFeed()
    const parts: string[] = []
    const target: FeedTarget = { visible: () => false, write: (d, parsed) => (d && parts.push(d), setTimeout(parsed, 50)) }
    const text = 'x' + '😀'.repeat(60_000)
    feed.push('a', text, target)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(parts.join('')).toBe(text)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(encodeURIComponent.bind(null, p)).not.toThrow()
  })
})
