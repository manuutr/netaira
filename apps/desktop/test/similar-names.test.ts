import { describe, expect, it } from 'vitest'
import { tellingParts } from '../src/renderer/src/lib/similar-names'

const kept = (names: string[]) => Object.fromEntries([...tellingParts(names)].map(([n, r]) => [n, r.map(([a, b]) => n.slice(a, b)).join('…')]))

describe('names that start the same', () => {
  it('keeps the word that differs', () => {
    expect(kept(['scl-dc4-access-001.corp.net', 'scl-dc4-access-002.corp.net', 'scl-dc4-access-012.corp.net'])).toEqual({
      'scl-dc4-access-001.corp.net': 'scl-dc…-001', 'scl-dc4-access-002.corp.net': 'scl-dc…-002', 'scl-dc4-access-012.corp.net': 'scl-dc…-012'
    })
  })
  it('keeps every place that differs, not only the closest', () => {
    const names = ['001', '002'].flatMap((n) => ['lima', 'quito'].map((s) => `scl-dc4-access-stack-${n}.${s}.corp.net`))
    expect(Object.values(kept(names))).toEqual(['scl-dc…-001.lima', 'scl-dc…-001.quito', 'scl-dc…-002.lima', 'scl-dc…-002.quito'])
  })
  it('what is kept is never the same for two names (a made-up inventory)', () => {
    const names = ['scl', 'santiago'].flatMap((city) => ['dc4', 'dc5'].flatMap((dc) => ['access', 'distribution', 'firewall'].flatMap((role) => ['001', '002', '010', '011'].flatMap((n) => ['', '-a', '-b', '.lima.corp.net'].map((end) => `${city}-${dc}-${role}-${n}${end}`)))))
    const k = Object.values(kept(names))
    expect(k.length).toBeGreaterThan(names.length * 0.9)
    // A name that is the start of others ends where they go on: one more character tells them apart.
    const whole = Object.entries(kept(names)).map(([n, v]) => v + (n.endsWith(v.split('…').at(-1)!) ? '$' : ''))
    expect(new Set(whole).size).toBe(whole.length)
  })
  it('leaves short names, names nothing else resembles, right-to-left names and emoji alone', () => {
    expect(kept(['core-sw1', 'core-sw2', 'a-long-name-on-its-own.example.net', '', 'מתג ראשי בניין צפון', 'מתג ראשי בניין דרום', 'core-switch-🇨🇱-1', 'core-switch-🇨🇱-2'])).toEqual({})
  })
  it('a name that differs in too many places is cut at the end', () => {
    const long = 'x'.repeat(12)
    const names = ['a', 'b'].flatMap((a) => ['a', 'b'].flatMap((b) => ['a', 'b'].map((c) => `${long}-${a}${long}-${b}${long}-${c}${long}-end`)))
    for (const v of Object.values(kept(names))) expect(v.replaceAll('…', '').length).toBeLessThanOrEqual(26)
  })
  it('stays quick with thousands of names', () => {
    const names = Array.from({ length: 10_000 }, (_, i) => `scl-dc4-access-stack-${String(i).padStart(5, '0')}.corp.example.net`)
    const t = performance.now()
    expect(tellingParts(names).size).toBe(names.length)
    expect(performance.now() - t).toBeLessThan(1000)
  })
})
