/** Names that start the same for this long are cut to the same text in a narrow list. */
const LONG = 10
/** The kept part never takes a whole narrow row. */
const MOST = 12

/**
 * For each name that starts like another one, the range [from, to) that tells it apart: the word
 * where it differs from its closest neighbour ("scl-dc4-access-007.corp.net" → "-007"). Such names
 * are cut before and after that range; all others at the end, as always (review F22).
 */
export function tellingParts(names: readonly string[]): Map<string, [number, number]> {
  const sorted = [...new Set(names)].map((name) => ({ name, low: name.toLowerCase() })).sort((a, b) => (a.low < b.low ? -1 : a.low > b.low ? 1 : 0))
  const shared = (a: string, b: string) => {
    let i = 0
    while (i < a.length && a[i] === b[i]) i++
    return i
  }
  const out = new Map<string, [number, number]>()
  let before = 0
  sorted.forEach(({ name, low }, i) => {
    const next = sorted[i + 1]
    const after = next ? shared(low, next.low) : 0
    const at = Math.min(Math.max(before, after), name.length - 1)
    before = after
    if (at < LONG) return
    let from = at
    while (from > 0 && at - from < MOST - 1 && !/[-_. /:]/.test(name[from]!)) from--
    let to = at + 1
    while (to < name.length && to - from < MOST && !/[. /:]/.test(name[to]!)) to++
    out.set(name, [from, to])
  })
  return out
}
