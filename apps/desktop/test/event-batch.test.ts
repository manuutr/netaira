import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { batchStream, STREAM_MS } from '../src/renderer/src/features/ai/event-batch'

type E = { type: string; runId: string; tabId: string; text?: string }
const text = (t: string, tabId = 'a', type = 'text'): E => ({ type, runId: 'r', tabId, text: t })

describe('batchStream', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }))
  afterEach(() => void vi.useRealTimers())
  const setup = () => {
    const got: E[] = []
    return { got, push: batchStream<E>((e) => got.push(e)) }
  }

  it('hands the first words on at once and joins those that follow within a repaint', () => {
    const { got, push } = setup()
    for (const w of ['The ', 'link ', 'is ', 'down']) push(text(w))
    expect(got.map((e) => e.text)).toEqual(['The '])
    vi.advanceTimersByTime(STREAM_MS)
    expect(got.map((e) => e.text)).toEqual(['The ', 'link is down'])
  })

  it('keeps the order: a step, the end of a run or another kind of text comes after the words before it', () => {
    const { got, push } = setup()
    push(text('hm', 'a', 'thinking'))
    push(text('m', 'a', 'thinking'))
    push(text('So'))
    push({ type: 'step', runId: 'r', tabId: 'a' })
    push(text('x'))
    push({ type: 'done', runId: 'r', tabId: 'a' })
    expect(got.map((e) => `${e.type}:${e.text ?? ''}`)).toEqual(['thinking:hm', 'thinking:m', 'text:So', 'step:', 'text:x', 'done:'])
    vi.advanceTimersByTime(1000)
    expect(got).toHaveLength(6)
  })

  it('never joins the answers of two tabs', () => {
    const { got, push } = setup()
    push(text('1'))
    push(text('2', 'a'))
    push(text('3', 'b'))
    push(text('4', 'a'))
    vi.advanceTimersByTime(1000)
    expect(got.filter((e) => e.tabId === 'a').map((e) => e.text).join('')).toBe('124')
    expect(got.filter((e) => e.tabId === 'b').map((e) => e.text).join('')).toBe('3')
  })
})
