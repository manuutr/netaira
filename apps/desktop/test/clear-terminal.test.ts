import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/xterm'
import { describe, expect, it } from 'vitest'
import { clearTerminal } from '../src/renderer/src/lib/clear-terminal'

const write = (t: Terminal, d: string) => new Promise<void>((r) => t.write(d, r))
const text = (t: Terminal, b = t.buffer.normal) => Array.from({ length: b.length }, (_, y) => b.getLine(y)!.translateToString(true)).join('\n').trimEnd()

describe('clearTerminal', () => {
  for (const lines of [3, 200])
    for (const [enter, leave] of [['\x1b[?1049h', '\x1b[?1049l'], ['\x1b[?47h', '\x1b[?47l']] as const)
      it(`inside a full-screen program (${enter.slice(3)}) after ${lines} lines, the lines before it go too`, async () => {
        const t = new Terminal({ cols: 40, rows: 10, scrollback: 1000, allowProposedApi: true })
        const serialize = new SerializeAddon()
        t.loadAddon(serialize)
        await write(t, 'old secret line\r\n'.repeat(lines) + 'host$ less log' + enter + '\x1b[Hpage 1\r\nof the log')
        clearTerminal(t)
        expect(text(t)).toBe('host$ less log')
        expect(serialize.serialize({ scrollback: 1000 })).not.toContain('secret')
        // Resized while the program runs, as the panels around it change.
        t.resize(30, 14)
        await write(t, 'more' + leave)
        expect(t.buffer.active.type).toBe('normal')
        expect(t.buffer.active.baseY).toBe(0)
        if (enter.includes('1049')) expect([t.buffer.active.cursorY, t.buffer.active.cursorX]).toEqual([0, 14])
        await write(t, '\r\nhost$ '.repeat(30) + 'end')
        expect(text(t)).toContain('host$ end')
        expect(text(t)).not.toContain('secret')
      })

  it('at a prompt it is xterm\'s own clear', async () => {
    const t = new Terminal({ cols: 40, rows: 10, scrollback: 1000, allowProposedApi: true })
    await write(t, 'old\r\n'.repeat(50) + 'sw1#')
    clearTerminal(t)
    expect(text(t)).toBe('sw1#')
  })

  for (const inside of [false, true])
    it(`scrolled back before${inside ? ' a full-screen program' : ''}: the view follows new output again`, async () => {
      const t = new Terminal({ cols: 40, rows: 10, scrollback: 1000, allowProposedApi: true })
      await write(t, 'old\r\n'.repeat(50) + 'host$ ')
      t.scrollLines(-20)
      if (inside) await write(t, '\x1b[?1049h\x1b[Hpage 1\r\nof the log')
      clearTerminal(t)
      if (inside) await write(t, '\x1b[?1049l')
      await write(t, 'new\r\n'.repeat(50))
      expect(t.buffer.active.viewportY).toBe(t.buffer.active.baseY)
    })
})
