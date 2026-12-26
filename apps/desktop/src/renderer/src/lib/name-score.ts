/**
 * How well a name answers what was typed, 0 to 1; 0 is no match in the name. The exact name comes
 * first, always: Enter must not open "sw10" for "sw1". Then a whole word of the name, its start, the
 * start of a word, anywhere; among equals the shorter name, which is closer to it.
 */
export function nameScore(name: string, typed: string): number {
  const n = name.toLowerCase()
  const q = typed.trim().toLowerCase()
  if (!q || !n.includes(q)) return 0
  if (n === q) return 1
  const edge = (c: string | undefined) => c === undefined || /[^\p{L}\p{N}]/u.test(c)
  let best = 0.6
  for (let i = n.indexOf(q); i >= 0; i = n.indexOf(q, i + 1)) {
    const starts = edge(n[i - 1]) || edge(q[0])
    best = Math.max(best, starts && (edge(n[i + q.length]) || edge(q.at(-1))) ? 0.9 : i === 0 ? 0.8 : starts ? 0.7 : 0.6)
  }
  return best + (0.05 * q.length) / n.length
}
