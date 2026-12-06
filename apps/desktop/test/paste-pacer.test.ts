import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clampPace, isPaced, paceOf, PROMPT_WAIT_MS, splitPaste, type PaceConfig } from '@shared/paste-pace'
import { PastePacer, type PasteProgress } from '../src/session-host/pacer'

function make(atPrompt = () => false) {
  const writes: { at: number; d: string }[] = []
  const progress: PasteProgress[] = []
  const prompt = { at: atPrompt }
  const pacer = new PastePacer({ write: (d) => writes.push({ at: Date.now(), d }), atPrompt: () => prompt.at(), progress: (p) => progress.push(p) })
  return { pacer, writes, progress, prompt, text: () => writes.map((w) => w.d).join('') }
}
const cfg = (c: Partial<PaceConfig>): PaceConfig => ({ lineMs: 0, charMs: 0, waitPrompt: false, ...c })

describe('paste pace helpers', () => {
  it('splits lines keeping each ending byte for byte, and a last line without one', () => {
    expect(splitPaste('a\rb\r\nc\nd')).toEqual(['a\r', 'b\r\n', 'c\n', 'd'])
    expect(splitPaste('one\r')).toEqual(['one\r'])
    expect(splitPaste('\r\r')).toEqual(['\r', '\r'])
    expect(splitPaste('')).toEqual([])
  })

  it('clamps anything into a valid config; defaults are off', () => {
    expect(clampPace({ lineMs: 99_999, charMs: -4, waitPrompt: 'yes' })).toEqual({ lineMs: 5000, charMs: 0, waitPrompt: false })
    expect(clampPace(null)).toEqual({ lineMs: 0, charMs: 0, waitPrompt: false })
    expect(clampPace({ lineMs: 12.6, charMs: Number.NaN })).toEqual({ lineMs: 13, charMs: 0, waitPrompt: false })
    expect(paceOf({ pasteLineDelayMs: 200, pasteCharDelayMs: 5, pasteWaitPrompt: true })).toEqual({ lineMs: 200, charMs: 5, waitPrompt: true })
    expect(isPaced(paceOf({}))).toBe(false)
    expect(isPaced(cfg({ charMs: 1 }))).toBe(true)
  })
})

describe('PastePacer', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
  })
  afterEach(() => vi.useRealTimers())

  it('sends line by line with the line delay, in order, with progress', () => {
    const { pacer, writes, progress } = make()
    pacer.start('show clock\rshow version\rshow ip int brief\r', cfg({ lineMs: 500 }))
    expect(writes).toEqual([{ at: 0, d: 'show clock\r' }])
    expect(pacer.active).toBe(true)
    vi.advanceTimersByTime(499)
    expect(writes).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(writes.map((w) => [w.at, w.d])).toEqual([[0, 'show clock\r'], [500, 'show version\r']])
    vi.advanceTimersByTime(500)
    expect(writes.map((w) => w.d)).toEqual(['show clock\r', 'show version\r', 'show ip int brief\r'])
    expect(progress).toEqual([
      { sent: 0, total: 3 },
      { sent: 1, total: 3 },
      { sent: 2, total: 3 },
      { sent: 3, total: 3 },
      { sent: 3, total: 3, done: true }
    ])
    expect(pacer.active).toBe(false)
    // Nothing more after the last line (no trailing delay, no stray timers).
    vi.advanceTimersByTime(10_000)
    expect(writes).toHaveLength(3)
  })

  it('types characters apart with the character delay; the next line waits for the line delay', () => {
    const { pacer, writes } = make()
    pacer.start('ab\r\ncd', cfg({ charMs: 10, lineMs: 100 }))
    // "a" at once, "b" at 10, the CRLF as one key at 20.
    vi.advanceTimersByTime(20)
    expect(writes.map((w) => [w.at, w.d])).toEqual([[0, 'a'], [10, 'b'], [20, '\r\n']])
    vi.advanceTimersByTime(99)
    expect(writes).toHaveLength(3)
    vi.advanceTimersByTime(1)
    expect(writes.at(-1)).toEqual({ at: 120, d: 'c' })
    vi.advanceTimersByTime(10)
    expect(writes.map((w) => w.d).join('')).toBe('ab\r\ncd')
    expect(pacer.active).toBe(false)
  })

  it('never splits a surrogate pair when typing characters apart', () => {
    const { pacer, writes } = make()
    pacer.start('x😀\ry', cfg({ charMs: 5 }))
    vi.advanceTimersByTime(100)
    expect(writes.map((w) => w.d)).toEqual(['x', '😀', '\r', 'y'])
  })

  it('waits for a line break and then the prompt before the next line', () => {
    let screen = 'core-sw1(config)#'
    const { pacer, writes, prompt } = make()
    prompt.at = () => /core-sw1\(config\)#$/.test(screen)
    pacer.start('interface Gi1/0/1\rdescription uplink\r', cfg({ waitPrompt: true }))
    expect(writes).toHaveLength(1)
    // The echo of the line itself sits on the prompt line: not a new prompt yet.
    pacer.output('interface Gi1/0/1')
    vi.advanceTimersByTime(1000)
    expect(writes).toHaveLength(1)
    // The device answers with a new prompt after a line break.
    screen = 'core-sw1(config-if)#'
    prompt.at = () => /core-sw1\(config-if\)#$/.test(screen)
    pacer.output('\r\ncore-sw1(config-if)#')
    expect(writes.map((w) => w.d)).toEqual(['interface Gi1/0/1\r', 'description uplink\r'])
  })

  it('with both, the next line needs the prompt and the line delay', () => {
    const { pacer, writes } = make(() => true)
    pacer.start('a\rb\r', cfg({ waitPrompt: true, lineMs: 300 }))
    pacer.output('\r\nR1#')
    expect(writes).toHaveLength(1)
    vi.advanceTimersByTime(300)
    expect(writes).toHaveLength(2)
  })

  it('falls back after the prompt timeout when no prompt comes', () => {
    const { pacer, writes, prompt } = make(() => true)
    pacer.start('copy run start\rshow clock\r', cfg({ waitPrompt: true, lineMs: 200 }))
    prompt.at = () => false
    pacer.output('\r\nDestination filename [startup-config]? ')
    vi.advanceTimersByTime(PROMPT_WAIT_MS - 1)
    expect(writes).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(writes.map((w) => [w.at, w.d])).toEqual([[0, 'copy run start\r'], [PROMPT_WAIT_MS, 'show clock\r']])
  })

  it('not at a recognised prompt when the paste starts: the line delay only, never 10 s per line', () => {
    const { pacer, writes } = make(() => false)
    pacer.start('ls\rpwd\r', cfg({ waitPrompt: true, lineMs: 100 }))
    vi.advanceTimersByTime(100)
    expect(writes.map((w) => [w.at, w.d])).toEqual([[0, 'ls\r'], [100, 'pwd\r']])
  })

  it('a cancel during the last line is a finished paste, not a stopped one', () => {
    const { pacer, progress } = make()
    pacer.start('ab\rcd\r', cfg({ charMs: 10 }))
    vi.advanceTimersByTime(40) // into "cd"
    pacer.cancel('line')
    vi.advanceTimersByTime(100)
    expect(progress.at(-1)).toEqual({ sent: 2, total: 2, done: true })
  })

  it('cancel between lines sends nothing more and reports it', () => {
    const { pacer, writes, progress } = make()
    pacer.start('1\r2\r3\r4\r', cfg({ lineMs: 100 }))
    vi.advanceTimersByTime(100)
    pacer.cancel('line')
    vi.advanceTimersByTime(10_000)
    expect(writes.map((w) => w.d)).toEqual(['1\r', '2\r'])
    expect(progress.at(-1)).toEqual({ sent: 2, total: 4, done: true, cancelled: true })
    expect(pacer.active).toBe(false)
  })

  it('cancel mid-line finishes that line first; Ctrl-C (now) stops at once', () => {
    const a = make()
    a.pacer.start('abc\rdef\r', cfg({ charMs: 10, lineMs: 50 }))
    vi.advanceTimersByTime(10) // "a", "b" sent
    a.pacer.cancel('line')
    expect(a.pacer.active).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(a.text()).toBe('abc\r')
    expect(a.progress.at(-1)).toEqual({ sent: 1, total: 2, done: true, cancelled: true })

    const b = make()
    b.pacer.start('abc\rdef\r', cfg({ charMs: 10 }))
    vi.advanceTimersByTime(10)
    b.pacer.cancel('now')
    vi.advanceTimersByTime(1000)
    expect(b.text()).toBe('ab')
    expect(b.progress.at(-1)).toEqual({ sent: 0, total: 2, done: true, cancelled: true })
  })

  it('a prompt-wait timeout timer left over from a cancelled paste does not fire into the next one', () => {
    const { pacer, writes } = make(() => true)
    pacer.start('a\rb\r', cfg({ waitPrompt: true }))
    pacer.cancel('line')
    pacer.start('c\rd\r', cfg({ lineMs: 20_000 }))
    vi.advanceTimersByTime(PROMPT_WAIT_MS)
    expect(writes.map((w) => w.d)).toEqual(['a\r', 'c\r'])
  })

  it('stops at the first line the device rejects and says which (ENGINEER-NATIVE)', () => {
    const { pacer, writes, progress } = make()
    pacer.start('interface Gi1/0/2\rswitchport mode trunkk\rno shutdown\r', cfg({ lineMs: 500 }))
    vi.advanceTimersByTime(500)
    expect(writes.map((w) => w.d)).toEqual(['interface Gi1/0/2\r', 'switchport mode trunkk\r'])
    pacer.output('switchport mode trunkk\r\n                               ^\r\n')
    pacer.output("% Invalid input detected at '^' marker.\r\n\r\ncore-sw1(config-if)#")
    expect(pacer.active).toBe(false)
    expect(progress.at(-1)).toEqual({ sent: 2, total: 3, done: true, cancelled: true, failed: { line: 2, text: 'switchport mode trunkk', error: "% Invalid input detected at '^' marker." } })
    vi.advanceTimersByTime(10_000)
    expect(writes).toHaveLength(2)
  })

  it('names the line the error answers even when the next one is already out', () => {
    const { pacer, writes, progress } = make()
    pacer.start('interface Gi1/0/2\rswitchport mode trunkk\rno shutdown\rdescription x\r', cfg({ lineMs: 50 }))
    pacer.output('interface Gi1/0/2\r\nR1(config-if)#')
    vi.advanceTimersByTime(50)
    pacer.output('switchport mode trunkk\r\n')
    vi.advanceTimersByTime(50)
    expect(writes).toHaveLength(3)
    // The error for line 2 arrives after line 3 went out.
    pacer.output("% Invalid input detected at '^' marker.\r\n")
    expect(progress.at(-1)?.failed).toEqual({ line: 2, text: 'switchport mode trunkk', error: "% Invalid input detected at '^' marker." })
  })

  it('stops on % Ambiguous and % Incomplete too', () => {
    for (const reply of ['% Ambiguous command:  "sh i"', '% Incomplete command.']) {
      const { pacer, progress } = make()
      pacer.start('a\rb\r', cfg({ lineMs: 100 }))
      pacer.output('a\r\n' + reply + '\r\n')
      expect(progress.at(-1)).toMatchObject({ done: true, failed: { line: 1, error: reply } })
    }
  })

  it('a clean reply does not stop it', () => {
    const { pacer, writes } = make()
    pacer.start('a\rb\r', cfg({ lineMs: 100 }))
    pacer.output('a\r\nR1(config)#')
    vi.advanceTimersByTime(100)
    expect(writes.map((w) => w.d)).toEqual(['a\r', 'b\r'])
  })
})
