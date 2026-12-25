import type { Terminal } from '@xterm/xterm'

/**
 * The history of terminals off screen, kept small. xterm holds 12 bytes for every cell of every line,
 * blank ones too, in a buffer per line: 20 tabs of 10,000 lines are over 450 MB. A line nobody looks at
 * is kept here as its text and the runs of its colours, about a tenth of that, and becomes the line it
 * was the moment anything asks for it: nothing is lost and nothing else knows (cold-lines.test.ts runs
 * packed and plain terminals side by side and compares every cell).
 *
 * Every line of a buffer is read and taken through three methods of its CircularList (get, pop,
 * recycle; xterm 6.0.0), so those are the ones wrapped, on lists that hold packed lines only.
 */

/** xterm's BufferLine (common/buffer/BufferLine.ts). */
interface Line {
  _data: Uint32Array
  _combined: Record<number, string>
  _extendedAttrs: Record<number, unknown>
  length: number
  isWrapped: boolean
}
type LineClass = new (cols: number, fill?: unknown, isWrapped?: boolean) => Line
interface Lines {
  _array: (Line | Packed | undefined)[]
  _getCyclicIndex: (i: number) => number
  length: number
  get: (i: number) => Line | undefined
  pop: () => Line | undefined
  recycle: () => Line
}
interface Core { buffers?: { normal: { lines: Lines; ybase: number } } }

const CELL = 3
const HAS_EXTENDED = 0x10000000
const WIDTH_1 = 1 << 22
/** A cell nothing was written to. */
const BLANK = WIDTH_1

const isEmpty = (o: object): boolean => {
  for (const _ in o) return false
  return true
}
/** 32 bits are two characters: a string costs a tenth of a small typed array. */
const unpair = (s: string, i: number): number => ((s.charCodeAt(i) << 16) | s.charCodeAt(i + 1)) >>> 0

/** Written once per line and reused: packing a tab must not leave its size in garbage. */
let scratch = new Uint16Array(6 * 256)
const chars = (n: number): string => String.fromCharCode.apply(null, scratch.subarray(0, n) as unknown as number[])

/** One line, as few objects as it takes. */
export class Packed {
  private constructor(
    /** Cells up to the last one that is not blank: a character each, or `content` when some need more. */
    private readonly text: string,
    private readonly content: Uint32Array | null,
    /** Runs of one colour and style: length, fg, bg. */
    private readonly runs: string,
    private readonly cols: number,
    private readonly isWrapped: boolean,
    private readonly combined: Record<number, string> | null,
    /** Runs of one underline style, or link: from, to, attributes. */
    private readonly extended: [number, number, unknown][] | null
  ) {}

  static of(line: Line): Packed {
    const d = line._data
    let used = line.length
    while (used && d[(used - 1) * CELL] === BLANK && !d[(used - 1) * CELL + 1] && !d[(used - 1) * CELL + 2]) used--
    if (scratch.length < used * 5) scratch = new Uint16Array(used * 5)
    let plain = true
    let n = 0
    let extended: [number, number, unknown][] | null = null
    let from = 0
    for (let i = 0; i < used; i++) {
      const c = d[i * CELL]!
      // One column, no joined characters, one UTF-16 unit.
      if ((c & ~0xffff) !== WIDTH_1) plain = false
      const fg = d[i * CELL + 1]!
      const bg = d[i * CELL + 2]!
      if (i + 1 === used || d[(i + 1) * CELL + 1] !== fg || d[(i + 1) * CELL + 2] !== bg) {
        scratch[n++] = i + 1 - from
        scratch[n++] = fg >>> 16
        scratch[n++] = fg
        scratch[n++] = bg >>> 16
        scratch[n++] = bg
        from = i + 1
      }
      if (bg & HAS_EXTENDED) {
        const attrs = line._extendedAttrs[i]
        const last = extended?.at(-1)
        if (last && last[1] === i && last[2] === attrs) last[1] = i + 1
        else (extended ??= []).push([i, i + 1, attrs])
      }
    }
    const runs = chars(n)
    let text = ''
    let content: Uint32Array | null = null
    if (plain) {
      for (let i = 0; i < used; i++) scratch[i] = d[i * CELL]!
      text = chars(used)
    } else {
      content = new Uint32Array(used)
      for (let i = 0; i < used; i++) content[i] = d[i * CELL]!
    }
    return new Packed(text, content, runs, line.length, line.isWrapped, isEmpty(line._combined) ? null : line._combined, extended)
  }

  line(BufferLine: LineClass): Line {
    const line = new BufferLine(0)
    const d = new Uint32Array(this.cols * CELL)
    const { runs, text, content } = this
    let i = 0
    for (let r = 0; r < runs.length; r += 5) {
      const end = i + runs.charCodeAt(r)
      const fg = unpair(runs, r + 1)
      const bg = unpair(runs, r + 3)
      for (; i < end; i++) {
        d[i * CELL] = content ? content[i]! : text.charCodeAt(i) | WIDTH_1
        d[i * CELL + 1] = fg
        d[i * CELL + 2] = bg
      }
    }
    for (; i < this.cols; i++) d[i * CELL] = BLANK
    line._data = d
    line.length = this.cols
    line.isWrapped = this.isWrapped
    if (this.combined) line._combined = { ...this.combined }
    for (const [from, to, attrs] of this.extended ?? []) for (let k = from; k < to; k++) line._extendedAttrs[k] = attrs
    return line
  }
}

let peeking = false
/** The rows peeked at last: a serializer asks for the row it is on, and its neighbours, many times. */
const recent: { packed: Packed; line: Line }[] = []

/** Read lines in `fn` without unpacking them for good. Only for reading, and only while `fn` runs. */
export function peek<T>(fn: () => T): T {
  peeking = true
  try {
    return fn()
  } finally {
    peeking = false
    recent.length = 0
  }
}

function peeked(packed: Packed, BufferLine: LineClass): Line {
  const known = recent.find((r) => r.packed === packed)
  if (known) return known.line
  const line = packed.line(BufferLine)
  if (recent.length >= 4) recent.shift()
  recent.push({ packed, line })
  return line
}

const wrapped = new WeakSet<Lines>()

function wrap(lines: Lines, BufferLine: LineClass): void {
  if (wrapped.has(lines)) return
  wrapped.add(lines)
  const { get, pop, recycle } = lines
  const whole = (v: Line | Packed | undefined): Line | undefined => (v instanceof Packed ? v.line(BufferLine) : v)
  lines.get = (i) => {
    const v = get.call(lines, i) as Line | Packed | undefined
    if (!(v instanceof Packed)) return v
    if (peeking) return peeked(v, BufferLine)
    return (lines._array[lines._getCyclicIndex(i)] = v.line(BufferLine))
  }
  lines.pop = () => whole(pop.call(lines))
  // The caller overwrites the line it gets and leaves it in the list: it must be the one in there.
  lines.recycle = () => {
    recycle.call(lines)
    return lines.get(lines.length - 1)!
  }
}

/**
 * Give a packed line's cells back now, not at some later garbage collection (hundreds of MB, 20 tabs).
 * Packing runs in a task of its own and nothing keeps a line from one task to the next.
 */
function free(line: Line): void {
  const cells = line._data
  line._data = new Uint32Array(0)
  ;(cells.buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer }).transfer?.(0)
}

/**
 * Pack the history above the screen for about `ms`. False when there was time left: all of it is
 * packed (or this xterm is not the one known here, and its lines stay as they are).
 */
export function packHistory(term: Terminal, ms: number): boolean {
  const buffer = (term as unknown as { _core?: Core })._core?.buffers?.normal
  const lines = buffer?.lines
  if (!lines || !Array.isArray(lines._array) || typeof lines._getCyclicIndex !== 'function' || typeof lines.recycle !== 'function') return false
  const until = performance.now() + ms
  let packed = 0
  for (let i = 0; i < buffer.ybase; i++) {
    const at = lines._getCyclicIndex(i)
    const line = lines._array[at]
    if (!line || line instanceof Packed) continue
    if (!(line._data instanceof Uint32Array) || !line._combined || !line._extendedAttrs) return false
    wrap(lines, line.constructor as LineClass)
    lines._array[at] = Packed.of(line)
    free(line)
    if (++packed % 8 === 0 && performance.now() >= until) return true
  }
  return false
}

// ------------------------------------------------------------------ when

const LOOK_MS = 2000
const SLICE_MS = 3
/**
 * Between two slices while someone is using the app: slices back to back held a frame for 30 ms.
 * With no key or click for a while they follow one another: spaced, packing fell behind the output
 * of 20 tabs and left about 200 MB unpacked.
 */
const GAP_MS = 12
const IN_USE_MS = 1000
/** After a key or a click its answer comes first: what it opens is drawn over the next frames. */
const HANDS_OFF_MS = 400
let touched = -Infinity
if (typeof window !== 'undefined') {
  for (const e of ['keydown', 'pointerdown'] as const) window.addEventListener?.(e, () => void (touched = performance.now()), { capture: true, passive: true })
}
/** Terminals, and whether each may be packed now (off screen, and quiet). */
const terms = new Map<Terminal, () => boolean>()
let timer: ReturnType<typeof setTimeout> | null = null

const idle = (fn: () => void): void => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 2000 })
  else setTimeout(fn, 50)
}

function look(): void {
  timer = null
  const rest = touched + HANDS_OFF_MS - performance.now()
  if (rest > 0) return void (timer = setTimeout(() => idle(look), rest))
  for (const [term, may] of terms) {
    if (may() && packHistory(term, SLICE_MS)) {
      if (performance.now() - touched > IN_USE_MS) return idle(look)
      return void (timer = setTimeout(() => idle(look), GAP_MS))
    }
  }
  if (terms.size) timer = setTimeout(() => idle(look), LOOK_MS)
}

/** Keep `term`'s history packed whenever `may()` says so. Returns the way to stop. */
export function keepPacked(term: Terminal, may: () => boolean): () => void {
  terms.set(term, may)
  timer ??= setTimeout(() => idle(look), LOOK_MS)
  return () => void terms.delete(term)
}
