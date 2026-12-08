/**
 * Fixed probe results for documentation addresses beyond the lab's default route, so traceroute
 * and ping reading (engineer-daily-gaps E3) can be seen and tested on any IOS device:
 *
 * - `traceroute 198.51.100.7`: hop 3 drops one probe of three (ICMP rate limiting on that router)
 *   and hop 4 answers from two addresses (ECMP), then the destination answers every probe.
 * - `ping 198.51.100.9`: the far end drops echoes in a fixed `!.!!.` pattern.
 *
 * Deterministic: the same command always prints the same lines. Every other target is unchanged.
 */

/** A traceroute through the provider with one rate-limited hop and one ECMP hop. */
export const RATE_LIMITED_TARGET = '198.51.100.7'
/** A ping target that loses the 2nd and 5th echo of every five. */
export const LOSSY_PING_TARGET = '198.51.100.9'

/** One hop: each probe as `[address, ms]`, or null when the probe timed out. */
export type ScriptedHop = { addr: string; label?: string; probes: (number | null)[] }[]

/** The hops after the device's own next hop (hop 1), or undefined for an unscripted target. */
export function scriptedTrace(target: string): ScriptedHop[] | undefined {
  if (target !== RATE_LIMITED_TARGET) return undefined
  return [
    [{ addr: '203.0.113.1', label: '[MPLS: Label 24005 Exp 0]', probes: [4, 3, 3] }],
    [{ addr: '203.0.113.22', probes: [5, null, 6] }],
    [{ addr: '198.51.100.65', probes: [7] }, { addr: '198.51.100.69', probes: [8] }, { addr: '198.51.100.65', probes: [7] }],
    [{ addr: RATE_LIMITED_TARGET, probes: [9, 9, 10] }]
  ]
}

/** IOS lines for one scripted hop (ECMP addresses go on indented lines, as IOS prints them). */
export function iosHopLines(n: number, hop: ScriptedHop): string[] {
  return hop.map((part, i) => {
    const head = i === 0 ? String(n).padStart(3) : '   '
    const probes = part.probes.map((p) => (p === null ? '*' : `${p} msec`)).join(' ')
    return `${head} ${part.addr}${part.label ? ` ${part.label}` : ''} ${probes}`
  })
}

/** The echo pattern for a lossy target (repeated to the count), or undefined. */
export function scriptedPing(target: string): string | undefined {
  return target === LOSSY_PING_TARGET ? '!.!!.' : undefined
}
