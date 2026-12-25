/**
 * Device output on its way into xterm. Every terminal parses on the renderer's one thread, in slices
 * of up to 12 ms each: a flooding tab nobody is looking at took as much of it as the tab being typed
 * in, and every key waited behind those slices (bench: key → echo p95 79 ms, docs/PERFORMANCE.md).
 *
 * A terminal on screen is written to at once, as before. A hidden one is too, until it has had
 * DIRECT characters in the current turn; past that it is flooding, and its output waits here, in
 * order, and is fed in portions that take about SHARE of the thread's time, shared by all hidden
 * terminals. Nothing is dropped: output counts as received only once parsed (the caller's ack), so
 * the session host pauses the device when a queue grows (session-host/tab.ts › HIGH). A terminal that
 * comes on screen gets everything it is owed first.
 */

/** One terminal's way in. */
export interface FeedTarget {
  /** On screen now. */
  visible: () => boolean
  /** Hand a chunk to xterm; `parsed` runs once xterm has parsed it. */
  write: (data: string, parsed: () => void) => void
}

/** Hidden terminals share this much of the time since their last portion: 3 ms a frame at 60 Hz. */
const SHARE = 0.18
/** One portion at most (ms): on a slow machine, where turns come late, it must not become a long task itself. */
const MAX_PORTION_MS = 8
export const TURN_MS = 16
/** A hidden terminal's output passes straight through up to this much per turn. */
export const DIRECT = 16 * 1024
/** A portion never goes below this, however slow the machine: output always moves. */
const MIN_PORTION = 4 * 1024
const MAX_PORTION = 128 * 1024

export class OutputFeed {
  private queues = new Map<string, { target: FeedTarget; chunks: string[] }>()
  /** Characters each hidden terminal was given directly since `turnStart`. */
  private direct = new Map<string, number>()
  private turnStart = -Infinity
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Characters parsed per ms, learned from each portion. */
  private rate = 8 * 1024
  private lastPortion = -Infinity
  /** The terminal whose portion xterm is parsing. */
  private feeding: string | null = null

  constructor(private readonly now: () => number = () => performance.now()) {}

  push(id: string, data: string, target: FeedTarget): void {
    const q = this.queues.get(id)
    if (q) {
      q.chunks.push(data)
      // It came on screen without telling us: catch up now, in order.
      if (target.visible()) this.drain(id)
      return
    }
    if (target.visible()) return target.write(data, () => {})
    const t = this.now()
    if (t - this.turnStart >= TURN_MS) {
      this.turnStart = t
      this.direct.clear()
    }
    const used = (this.direct.get(id) ?? 0) + data.length
    if (used <= DIRECT) {
      this.direct.set(id, used)
      return target.write(data, () => {})
    }
    this.queues.set(id, { target, chunks: [data] })
    this.schedule()
  }

  /** The terminal is on screen (or about to be read): give it everything it is owed, now. */
  drain(id: string): void {
    const q = this.queues.get(id)
    if (!q) return
    this.queues.delete(id)
    for (const c of q.chunks) q.target.write(c, () => {})
  }

  /** The terminal is gone. */
  drop(id: string): void {
    this.queues.delete(id)
    this.direct.delete(id)
    // Its xterm is disposed: the portion's callback never comes.
    if (this.feeding === id) {
      this.feeding = null
      this.schedule()
    }
  }

  /** Characters waiting for a terminal. */
  waiting(id: string): number {
    return this.queues.get(id)?.chunks.reduce((n, c) => n + c.length, 0) ?? 0
  }

  private schedule(): void {
    if (this.timer || this.feeding || !this.queues.size) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.turn()
    }, TURN_MS)
  }

  /** One turn: the terminal that has waited longest gets a portion. */
  private turn(): void {
    const next = this.queues.entries().next().value
    if (!next) return
    const [id, q] = next
    const t = this.now()
    const ms = Math.min(MAX_PORTION_MS, SHARE * Math.max(TURN_MS, t - this.lastPortion))
    this.lastPortion = t
    const max = Math.min(MAX_PORTION, Math.max(MIN_PORTION, Math.round(this.rate * ms)))
    let portion = ''
    while (q.chunks.length && (!portion || portion.length + q.chunks[0]!.length <= max)) portion += q.chunks.shift()!
    if (portion.length > max) {
      // Never between the halves of a surrogate pair.
      const cut = /[\uD800-\uDBFF]/.test(portion[max - 1]!) ? max - 1 : max
      q.chunks.unshift(portion.slice(cut))
      portion = portion.slice(0, cut)
    }
    // To the back of the line: hidden terminals take turns.
    this.queues.delete(id)
    if (q.chunks.length) this.queues.set(id, q)
    this.feeding = id
    let started = 0
    const size = portion.length
    // An empty write first: its callback marks when xterm starts on the portion, whatever it waited.
    q.target.write('', () => (started = this.now()))
    q.target.write(portion, () => {
      if (this.feeding !== id) return
      this.rate = 0.7 * this.rate + 0.3 * (size / Math.max(0.1, this.now() - started))
      this.feeding = null
      this.schedule()
    })
  }
}
