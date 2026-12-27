/** Names that start the same for this long can be cut to the same text in a narrow list. */
const LONG = 10
/** How much of the start always counts as kept. */
const HEAD = 6
/** Shorter gaps are not worth an ellipsis. */
const GAP = 4
/** The last kept word, whole up to this. */
const WORD = 12
/** More than this can't stay in a narrow row: such a name is cut at the end. */
const MOST = 26
const SEP = /[-_. /:]/
/** Cut in pieces, right-to-left text changes its order and an emoji can break. */
const WHOLE = /[\u0590-\u08ff\ufb1d-\ufefc\ud800-\udfff]/

export type Range = readonly [number, number]

/**
 * For each name that starts like another one, the ranges to keep when it doesn't fit: its start and
 * every place where it differs from a similar name ("scl-dc4-access-stack-007.lima.corp.net" →
 * "scl-dc", "-007.lima"). Two names always differ inside what is kept, so they never look the same
 * while it is all drawn. Names not in the map are cut at the end (review F22).
 */
export function tellingParts(names: readonly string[]): Map<string, readonly Range[]> {
  const sorted = [...new Set(names)].filter((n) => !WHOLE.test(n)).map((name) => ({ name, low: name.toLowerCase() })).sort((a, b) => (a.low < b.low ? -1 : a.low > b.low ? 1 : 0))
  const shared = (a: string, b: string) => {
    let i = 0
    while (i < a.length && a[i] === b[i]) i++
    return i
  }
  // How much each name shares with the one before it.
  const common = sorted.map(({ low }, i) => (i ? shared(sorted[i - 1]!.low, low) : 0))
  const places = sorted.map(() => new Set<number>())
  // In sorted order, what a name shares with those further away only gets shorter: the open
  // lengths are exactly where it differs from any of them.
  const sweep = (order: number[], shareWith: (i: number) => number) => {
    const open: number[] = []
    for (const i of order) {
      const c = shareWith(i)
      while (open.length && open.at(-1)! >= c) open.pop()
      if (c > 0) open.push(c)
      for (const p of open) places[i]!.add(p)
    }
  }
  const order = sorted.map((_, i) => i)
  sweep(order, (i) => common[i]!)
  sweep([...order].reverse(), (i) => common[i + 1] ?? 0)

  const out = new Map<string, readonly Range[]>()
  sorted.forEach(({ name }, i) => {
    const at = [...places[i]!].map((p) => Math.min(p, name.length - 1)).filter((p) => p >= HEAD).sort((a, b) => a - b)
    if (!at.length || at.at(-1)! < LONG) return
    const kept: [number, number][] = [[0, HEAD]]
    at.forEach((p, k) => {
      let from = p
      while (from > 0 && p - from < WORD - 1 && !SEP.test(name[from]!)) from--
      // An earlier word only as far as it tells apart ("-distribution" → "-dis"); the last one whole.
      let to = p + 1
      const end = k === at.length - 1 ? from + WORD : p + 3
      while (to < Math.min(end, name.length) && !/[. /:]/.test(name[to]!)) to++
      const prev = kept.at(-1)!
      if (from - prev[1] < GAP) prev[1] = Math.max(prev[1], to)
      else kept.push([from, to])
    })
    if (kept.reduce((n, [a, b]) => n + b - a, 0) <= MOST) out.set(name, kept)
  })
  return out
}
