import { describe, expect, it } from 'vitest'
import { quickMatches } from '../src/renderer/src/lib/quickconnect'
import { byName, nameScore, sessionScore } from '../src/renderer/src/lib/session-rank'

const best = (q: string, names: string[]) => [...names].sort((a, b) => nameScore(b, q) - nameScore(a, q))

describe('finding a session by name', () => {
  it('the exact name comes first, whatever the order', () => {
    for (const names of [['sw10', 'sw1', 'core-sw1', 'sw100'], ['core-sw1', 'sw100', 'sw10', 'sw1']]) expect(best('SW1 ', names)[0]).toBe('sw1')
    expect(best('core-sw1', ['core-sw1 (telnet)', 'core-sw12', 'core-sw1'])[0]).toBe('core-sw1')
  })
  it('then a whole word, the start of the name, the start of a word, anywhere; the shorter first', () => {
    expect(best('sw1', ['asw1b', 'core-sw12', 'sw10', 'core-sw1', 'sw1000'])).toEqual(['core-sw1', 'sw10', 'sw1000', 'core-sw12', 'asw1b'])
  })
  it('an address or loose letters match below any name; the id never counts', () => {
    const rest = ['admin@10.0.0.5', 'iosxe']
    expect(byName('host:sw1sw1', 'sw1', ['edge-r1', ...rest])).toBe(0)
    expect(byName('x', '10.0.0.5', ['edge-r1', ...rest])).toBeGreaterThan(0)
    expect(byName('x', 'csw', ['core-sw1', ...rest])).toBeGreaterThan(0)
    expect(byName('x', 'csw', ['core-sw1', ...rest])).toBeLessThan(nameScore('abcsw1', 'csw'))
    expect(sessionScore('core-sw1', 'connect core', rest, 'connect core-sw1')).toBeGreaterThan(0)
  })
  it('names in other scripts have words too', () => {
    expect(nameScore('Ñuñoa sw1', 'ñuñoa')).toBeGreaterThan(0.9)
    expect(nameScore('Peñalolén', 'al')).toBeLessThan(0.7)
  })
  it('quick connect shows the exact name even after four others', () => {
    const s = (name: string) => ({ name, host: '10.0.0.1', username: 'admin' }) as Parameters<typeof quickMatches>[1][number]
    expect(quickMatches('sw1', ['sw10', 'sw11', 'sw12', 'sw13', 'sw1'].map(s), []).sessions.map((x) => x.name)).toEqual(['sw1', 'sw10', 'sw11', 'sw12'])
  })
})
