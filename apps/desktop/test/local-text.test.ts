import { Terminal } from '@xterm/xterm'
import { describe, expect, it } from 'vitest'
import { LocalText } from '../src/renderer/src/features/terminal/local-text'

const COLS = 60
/** More for a longer look: LOCAL_TEXT_RUNS=2000. */
const RUNS = Number(process.env['LOCAL_TEXT_RUNS'] ?? 12)
const make = () => new Terminal({ cols: COLS, rows: 16, scrollback: 2000, allowProposedApi: true })
const flush = (t: Terminal) => new Promise<void>((r) => t.write('', r))
const tick = () => new Promise<void>((r) => setTimeout(r, 0))

/** Every line with its characters and colours, and the cursor. */
function screen(t: Terminal): string[] {
  const b = t.buffer.active
  const out = [`cursor ${b.baseY + b.cursorY},${b.cursorX}`]
  for (let y = 0; y < b.length; y++) {
    const line = b.getLine(y)!
    let s = ''
    for (let x = 0; x < COLS; x++) {
      const c = line.getCell(x)!
      const plain = !c.getChars() || c.getChars() === ' '
      s += plain && c.isBgDefault() ? ' ' : `${c.getChars() || ' '}${c.isFgDefault() && c.isBgDefault() ? '' : `<${c.getFgColor()},${c.getBgColor()}>`}`
    }
    out.push(s.trimEnd())
  }
  return out
}

function pair() {
  const t = make()
  const ref = make()
  const local = new LocalText(t, (s) => `\x1b[36m${s}\x1b[0m`, () => {})
  t.onWriteParsed(() => local.parsed())
  return {
    t, ref, local,
    device(d: string) {
      local.output(() => t.write(d))
      ref.write(d)
    },
    async same() {
      await flush(t)
      await tick()
      local.set('')
      await flush(t)
      await flush(ref)
      expect(screen(t)).toEqual(screen(ref))
    }
  }
}
const row = (t: Terminal, y = t.buffer.active.baseY + t.buffer.active.cursorY) => t.buffer.active.getLine(y)!.translateToString(true)

describe('LocalText: the typed "@ai …" on the device\'s line', () => {
  const cases: [string, string[]][] = [
    ['a carriage return, its line feed later', ['Interface up and running\r', '\nsw1# ']],
    ['a progress line redrawn in place', ['10 percent done\r', '20 percent done\r', '\nsw1# ']],
    ['the cursor moved back over text', ['one two three\x1b[8D', '\r\nsw1# ']],
    ['a colour that runs on into the next chunk', ['\x1b[31mred one ', 'red two\x1b[0m\r\nsw1# ']],
    ['a background that runs on', ['\x1b[41mbad ', 'worse\x1b[0m\r\nsw1# ']],
    ['a title cut in two', ['\x1b]0;ho', 'st: ~\x07sw1# ']],
    ['a charset sequence cut in two', ['ab\x1b(', 'Bcd\r\nsw1# ']],
    ['a private sequence cut in two', ['ab\x1b[>', '4;1mcd\r\nsw1# ']],
    ['a lone escape', ['ab\x1b', '[1Dcd\r\nsw1# ']],
    ['a chunk that ends exactly at the edge', ['x'.repeat(COLS), 'y\r\nsw1# ']],
    ['a chunk that ends just before the edge', ['x'.repeat(COLS - 3), 'yyyyyy\r\nsw1# ']],
    ['the screen cleared', ['line\r\nline\r\n', '\x1b[2J\x1b[Hsw1# ']],
    ['a pager erased', ['data\r\n --More-- ', '\b\b\b\b\b\b\b\b\b\b          \b\b\b\b\b\b\b\b\b\bmore\r\nsw1# ']]
  ]
  for (const text of ['@ai why', '@ai ' + 'a long question that wraps '.repeat(4), '@ai 端口为什么 👍 ñandú e\u0301'])
    for (const [name, chunks] of cases)
      it(`${name}, under "${text.slice(0, 14)}"`, async () => {
        const p = pair()
        p.device('sw1# ')
        await flush(p.t)
        p.local.set(text)
        for (const c of chunks) {
          await flush(p.t)
          await tick()
          p.device(c)
        }
        await p.same()
      })

  it('leaves nothing of joined emoji and separate accents typed key by key', async () => {
    for (const text of ['@ai e\u0301sta', '@ai 👩\u200d🚀 ok', '@ai ❤\ufe0f', '@ai n\u0303andu\u0301 👨\u200d👩\u200d👧']) {
      const p = pair()
      p.device('sw1# ')
      await flush(p.t)
      const chars = [...text]
      for (let n = 1; n <= chars.length; n++) {
        p.local.set(chars.slice(0, n).join(''))
        await flush(p.t)
        await tick()
      }
      await flush(p.t)
      expect(row(p.t)).toBe('sw1# ' + text)
      p.device('\r\n%LINK-3-UPDOWN: down\r\nsw1# ')
      for (let n = chars.length; n >= 1; n--) {
        p.local.set(chars.slice(0, n).join(''))
        await flush(p.t)
        await tick()
      }
      await p.same()
    }
  })

  it('moves on to the new prompt with a log message', async () => {
    const p = pair()
    p.device('sw1# ')
    await flush(p.t)
    p.local.set('@ai why')
    p.device('\r\n%LINK-3-UPDOWN: down\r\nsw1# ')
    await flush(p.t)
    await flush(p.t)
    expect(row(p.t)).toBe('sw1# @ai why')
    expect(row(p.t, 1)).toBe('%LINK-3-UPDOWN: down')
  })

  it('keeps the prompt when the terminal is cleared under a question that wraps', async () => {
    const p = pair()
    p.device('line\r\nsw1# ')
    await flush(p.t)
    p.local.set('@ai ' + 'why '.repeat(30))
    await flush(p.t)
    p.local.output(() => p.t.write('', () => p.t.clear()))
    await flush(p.ref)
    p.ref.clear()
    await flush(p.t)
    await tick()
    await flush(p.t)
    expect(row(p.t, 0)).toContain('sw1# @ai why')
    await p.same()
  })

  it('stays visible after a message that brings no new prompt, and when a colour was left open', async () => {
    const p = pair()
    p.device('sw1# ')
    await flush(p.t)
    p.local.set('@ai why')
    p.device('\r\n%LINK-3-UPDOWN: down\r\n')
    await flush(p.t)
    await flush(p.t)
    expect(row(p.t)).toBe('@ai why')
    p.device('\x1b[31mred ')
    await flush(p.t)
    await tick()
    expect(row(p.t).trim()).toBe('red')
    await new Promise((r) => setTimeout(r, 750))
    expect(row(p.t)).toBe('red @ai why')
  })

  it('never covers text to the right of the prompt or below it: it shows its end', async () => {
    // A clock at the right edge of a prompt; lines under one.
    for (const [first, room] of [['\r\ntwo\x1b[H❯ \x1b[50G12:00:00\x1b[3G', 47], ['\r\nmenu 1\r\nmenu 2\x1b[Hsw1# ', COLS - 5]] as const) {
      const p = pair()
      p.device(first)
      await flush(p.t)
      p.local.set('@ai')
      await new Promise((r) => setTimeout(r, 750))
      expect(row(p.t, 0)).toContain('@ai')
      const long = '@ai why is this port ' + 'down '.repeat(20) + 'now?'
      for (let n = 4; n < long.length + 5; n += 5) {
        p.local.set(long.slice(0, n))
        await flush(p.t)
        await tick()
      }
      const shown = row(p.t, 0).slice(p.ref.buffer.active.cursorX).slice(0, room)
      expect(shown.startsWith('…')).toBe(true)
      expect(shown.trimEnd().endsWith('now?')).toBe(true)
      p.local.set('@ai why')
      await flush(p.t)
      await tick()
      await flush(p.t)
      expect(row(p.t, 0)).toContain(' @ai why')
      await p.same()
      p.local.dispose()
    }
  }, 30_000)

  it('leaves the device\'s output as it is without it: random output, cuts and typing', async () => {
    let seed = 7
    let drawn = 0
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n
    const bits = ['Gi1/0/1 up up', '\r\n', '\r\n', '\r', '\x1b[31mdown\x1b[0m', '\x1b[1;33;44m warn ', '\x1b[0m', '\x1b[5D', '\x1b[K', '\b \b', '\x1b]0;t\x07', '\x1b(B', '\x1b7', '\x1b8', '\r\nsw1# ', 'x'.repeat(23), '端口', '\t', '\x1b[2A', '\x1b[2B', '\x1b[2J\x1b[H']
    // Not one that wraps: at the foot of the screen it scrolls, and a later cursor address means another line.
    const texts = ['@', '@ai', '@ai why', '@ai why is it', '@ai 端口 👍', '']
    for (let run = 0; run < RUNS; run++) {
      const p = pair()
      let out = 'sw1# '
      for (let i = 0; i < 40; i++) out += bits[rnd(bits.length)]!
      while (out) {
        const n = 1 + rnd(24)
        p.device(out.slice(0, n))
        out = out.slice(n)
        if (rnd(3) === 0) p.local.set(texts[rnd(texts.length)]!)
        if (rnd(2) === 0) {
          await flush(p.t)
          await flush(p.t)
        }
        // After a key, xterm parses the next write at once, inside the call.
        if (rnd(2) === 0) p.t.input('k', true)
        if (screen(p.t).join('').includes('@<6,-1>')) drawn++
      }
      await p.same()
      p.local.dispose()
    }
    expect(drawn).toBeGreaterThan(RUNS)
  }, 60_000 + RUNS * 100)
})
