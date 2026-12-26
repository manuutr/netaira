import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/xterm'
import { describe, expect, it } from 'vitest'
import { Packed, packHistory, peek } from '../src/renderer/src/lib/cold-lines'

type Raw = { _data: Uint32Array; _combined: Record<number, string>; _extendedAttrs: Record<number, unknown>; length: number; isWrapped: boolean }
const list = (t: Terminal) => (t as unknown as { _core: { buffers: { normal: { lines: { _array: unknown[]; length: number; get: (i: number) => Raw } } } } })._core.buffers.normal.lines
const packedIn = (t: Terminal) => list(t)._array.filter((l) => l instanceof Packed).length
const write = (t: Terminal, d: string) => new Promise<void>((r) => t.write(d, r))

/** Everything a line holds, cell by cell (joined characters and styles only where the cell says so). */
function cells(t: Terminal): string[] {
  const lines = list(t)
  return peek(() => Array.from({ length: lines.length }, (_, y) => {
    const l = lines.get(y)
    let s = `${l.length} ${l.isWrapped} `
    for (let x = 0; x < l.length; x++) {
      const [c, fg, bg] = [l._data[x * 3]!, l._data[x * 3 + 1]!, l._data[x * 3 + 2]!]
      s += `${c},${fg},${bg}${c & 0x200000 ? l._combined[x] : ''}${bg & 0x10000000 ? JSON.stringify(l._extendedAttrs[x]) : ''};`
    }
    return s
  }))
}

function random(seed: number) {
  let x = seed
  return (n: number) => (x = (x * 1103515245 + 12345) & 0x7fffffff) % n
}

/** A chunk of device output with everything a cell can hold, and the controls that move lines about. */
function output(r: (n: number) => number): string {
  const parts = [
    () => 'interface GigabitEthernet1/0/' + r(48), () => 'ÀÿĀ│─✓', () => '漢字テスト', () => 'e\u0301👩‍🚀', () => '\ud83d\ude00', () => 'x'.repeat(r(150)), () => ' '.repeat(r(30)),
    () => `\x1b[${30 + r(8)}m`, () => `\x1b[38;5;${r(256)};48;2;${r(256)};${r(256)};${r(256)}m`, () => `\x1b[${[1, 2, 3, 4, 7, 8, 9, 53][r(8)]}m`, () => '\x1b[0m',
    () => `\x1b[4:${1 + r(5)}m\x1b[58;5;${r(256)}m`, () => `\x1b]8;;https://example.com/${r(9)}\x1b\\link\x1b]8;;\x1b\\`, () => '\x1b[1"q', () => '\x1b[0"q',
    () => '\x1b[K', () => `\x1b[${1 + r(20)}C`, () => `\x1b[${1 + r(9)}X`, () => `\x1b[${1 + r(9)}@`, () => `\x1b[${1 + r(9)}P`,
    () => `\x1b[${1 + r(5)}A`, () => `\x1b[${1 + r(3)}L`, () => `\x1b[${1 + r(3)}M`, () => `\x1b[${1 + r(3)}S`, () => `\x1b[${1 + r(3)}T`, () => '\x1b[2J', () => '\t'
  ]
  let s = ''
  for (let i = 0; i < 40; i++) {
    for (let k = r(6); k > 0; k--) s += parts[r(parts.length)]!()
    s += '\r\n'
  }
  return s
}

describe('packed history', () => {
  it('a packed terminal and a plain one stay the same, cell by cell, whatever is done to them', async () => {
    let packs = 0
    for (let seed = 1; seed <= 30; seed++) {
      const make = () => new Terminal({ cols: 70, rows: 15, scrollback: 150, allowProposedApi: true })
      const [plain, cold] = [make(), make()]
      const r = random(seed)
      const both = async (f: (t: Terminal) => unknown) => { await f(plain); await f(cold) }
      for (let step = 0; step < 25; step++) {
        const what = r(12)
        if (what < 6) { const d = output(r); await both((t) => write(t, d)) }
        else if (what < 8) { const [c, w] = [20 + r(120), 5 + r(30)]; await both((t) => t.resize(c, w)) }
        else if (what === 8) await both((t) => t.scrollLines(-r(100)))
        else if (what === 9) { const n = 50 + r(200); await both((t) => (t.options.scrollback = n)) }
        else if (what === 10 && r(4) === 0) await both((t) => (r(2), t.clear()))
        else if (what === 11 && r(6) === 0) await both((t) => t.reset())
        if (r(3)) { packHistory(cold, 1e9); packs += packedIn(cold) }
        expect(cells(cold), `seed ${seed}, step ${step}`).toEqual(cells(plain))
      }
      plain.dispose()
      cold.dispose()
    }
    expect(packs).toBeGreaterThan(10_000) // the comparison is not vacuous
  }, 60_000) // much work, not a speed check: about 5 s on the Windows runner

  it('packs all history but not the screen, a slice at a time', async () => {
    const t = new Terminal({ cols: 80, rows: 10, scrollback: 1000, allowProposedApi: true })
    await write(t, Array.from({ length: 500 }, (_, i) => `line ${i}\r\n`).join(''))
    expect(packHistory(t, 0)).toBe(true)
    expect(packedIn(t)).toBe(32)
    expect(packHistory(t, 1e9)).toBe(false)
    expect(packedIn(t)).toBe(t.buffer.normal.baseY)
  })

  it('reading a line unpacks that line; peeking (a save) unpacks none and reads the same', async () => {
    const t = new Terminal({ cols: 80, rows: 10, scrollback: 1000, allowProposedApi: true })
    const addon = new SerializeAddon()
    t.loadAddon(addon)
    await write(t, output(random(7)).repeat(8))
    const before = addon.serialize()
    packHistory(t, 1e9)
    const n = packedIn(t)
    expect(peek(() => addon.serialize())).toBe(before)
    expect(packedIn(t)).toBe(n)
    t.buffer.normal.getLine(3)!.translateToString()
    expect(packedIn(t)).toBe(n - 1)
    expect(addon.serialize()).toBe(before)
  })

  it('leaves an xterm it does not know alone', () => {
    expect(packHistory({} as Terminal, 10)).toBe(false)
  })
})
