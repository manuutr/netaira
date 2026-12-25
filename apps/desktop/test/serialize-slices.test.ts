import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/xterm'
import { describe, expect, it } from 'vitest'
import { SlicedSerializer } from '../src/renderer/src/lib/serialize-slices'

/** Every escape the save has to carry, in an order made from `seed`: colours, flags, wide and joined characters, wraps, erases, cursor moves. */
function noise(seed: number, lines: number): string {
  let x = seed
  const r = (n: number) => (x = (x * 1103515245 + 12345) & 0x7fffffff) % n
  const parts = [
    () => 'interface GigabitEthernet1/0/' + r(48),
    () => `\x1b[${30 + r(8)}m`, () => `\x1b[${40 + r(8)}m`, () => `\x1b[38;5;${r(256)}m`, () => `\x1b[48;2;${r(256)};${r(256)};${r(256)}m`,
    () => `\x1b[${[0, 1, 2, 3, 4, 5, 7, 8, 9, 53][r(10)]}m`, () => '\x1b[0m',
    () => '漢字テスト', () => 'e\u0301 👩‍🚀', () => ' '.repeat(r(30)), () => 'x'.repeat(r(150)),
    () => '\x1b[K', () => `\x1b[${1 + r(20)}C`, () => `\x1b[${1 + r(9)}X`, () => '\t'
  ]
  let out = ''
  for (let i = 0; i < lines; i++) {
    for (let k = r(9); k > 0; k--) out += parts[r(parts.length)]!()
    out += '\r\n'
  }
  return out
}

async function terminal(data: string, cols = 60, rows = 12, scrollback = 400) {
  const term = new Terminal({ cols, rows, scrollback, allowProposedApi: true })
  const addon = new SerializeAddon()
  term.loadAddon(addon)
  await new Promise<void>((done) => term.write(data, done))
  return { term, addon }
}

/** One row a slice: a joint at every row. */
function sliced(term: Terminal, scrollback: number) {
  const s = new SlicedSerializer(term, scrollback)
  let slices = 1
  let text = s.next(0)
  while (text === null) {
    text = s.next(0)
    slices++
  }
  return { text, slices }
}

describe('SlicedSerializer writes what SerializeAddon writes, byte for byte', () => {
  it('noise of every kind, sliced at every row', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const { term, addon } = await terminal(noise(seed, 300))
      const { text, slices } = sliced(term, 200)
      expect(slices).toBeGreaterThan(200)
      expect(text === addon.serialize({ scrollback: 200 }), `seed ${seed}`).toBe(true)
    }
  })

  it.each([
    ['an empty terminal', ''],
    ['less than a screen, the cursor moved up', 'one\r\ntwo\r\nthree\x1b[2A\x1b[5C'],
    ['the alternate screen', noise(3, 100) + '\x1b[?1049h\x1b[Htop - 12:00\r\n' + noise(4, 6)],
    ['modes a device left on', 'x\x1b[?1h\x1b[?2004h\x1b[4h\x1b[?6h\x1b[?1002h\x1b[?7l'],
    ['a colour still open at the end', 'a\r\n'.repeat(50) + '\x1b[1;31mred']
  ])('%s', async (_name, data) => {
    const { term, addon } = await terminal(data)
    expect(sliced(term, 5000).text).toBe(addon.serialize({ scrollback: 5000 }))
  })

  it('after a resize that wrapped the rows again', async () => {
    const { term, addon } = await terminal(noise(9, 200))
    term.resize(37, 20)
    expect(sliced(term, 5000).text).toBe(addon.serialize({ scrollback: 5000 }))
  })
})
