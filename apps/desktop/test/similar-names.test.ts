import { describe, expect, it } from 'vitest'
import { tellingParts } from '../src/renderer/src/lib/similar-names'

const kept = (names: string[]) => Object.fromEntries([...tellingParts(names)].map(([n, [a, b]]) => [n, n.slice(a, b)]))

describe('names that start the same', () => {
  it('keeps the word that differs, wherever it is', () => {
    expect(kept(['scl-dc4-access-001.corp.example.net', 'scl-dc4-access-002.corp.example.net', 'scl-dc4-access-012.corp.example.net'])).toEqual({
      'scl-dc4-access-001.corp.example.net': '-001', 'scl-dc4-access-002.corp.example.net': '-002', 'scl-dc4-access-012.corp.example.net': '-012'
    })
    expect(kept(['core-switch-01.rack-b12.example.net', 'core-switch-01.rack-b13.example.net'])).toEqual({
      'core-switch-01.rack-b12.example.net': '-b12', 'core-switch-01.rack-b13.example.net': '-b13'
    })
  })
  it('leaves short names, and names nothing else resembles, alone', () => {
    expect(kept(['core-sw1', 'core-sw2', 'core-sw1 (telnet)', 'a-long-name-on-its-own.example.net', ''])).toEqual({})
  })
  it('a name that is the start of another keeps its last word', () => {
    expect(kept(['Santiago-Access', 'santiago-access-2'])).toEqual({ 'Santiago-Access': '-Access', 'santiago-access-2': '-2' })
  })
  it('the kept part stays short, and holds the difference', () => {
    const a = 'x'.repeat(30) + 'A' + 'y'.repeat(30), b = 'x'.repeat(30) + 'B' + 'y'.repeat(30)
    const k = kept([a, b])
    expect(k[a]).toMatch(/A/)
    expect(k[b]).toMatch(/B/)
    expect(k[a]!.length).toBeLessThanOrEqual(12)
  })
})
