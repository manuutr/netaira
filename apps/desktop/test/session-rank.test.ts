import { editedSince, endpointOf, viaJump } from '../src/renderer/src/lib/endpoint'
import { describe, expect, it } from 'vitest'
import { quickMatches } from '../src/renderer/src/lib/quickconnect'
import { nameScore } from '../src/renderer/src/lib/name-score'
import { findable, loose, NAMED, ranked, sessionScore, sessionsForWords, tabScore, wordsScore } from '../src/renderer/src/lib/session-rank'

const session = (name: string, host = '192.0.2.7') => ({ id: 'sw1sw1', name, host, port: 22, username: 'admin', protocol: 'ssh', platform: 'iosxe', tags: ['campus'] }) as unknown as NonNullable<Parameters<typeof findable>[0]>
const best = (q: string, names: string[]) => [...names].sort((a, b) => nameScore(b, q) - nameScore(a, q))

describe('finding a session by name', () => {
  it('the exact name comes first, whatever the order', () => {
    for (const names of [['sw10', 'sw1', 'core-sw1', 'sw100'], ['core-sw1', 'sw100', 'sw10', 'sw1']]) expect(best('SW1 ', names)[0]).toBe('sw1')
    expect(best('core-sw1', ['core-sw1 (telnet)', 'core-sw12', 'core-sw1'])[0]).toBe('core-sw1')
  })
  it('then a whole word, the start of the name, the start of a word, anywhere; the shorter first', () => {
    expect(best('sw1', ['asw1b', 'core-sw12', 'sw10', 'core-sw1', 'sw1000'])).toEqual(['core-sw1', 'sw10', 'sw1000', 'core-sw12', 'asw1b'])
  })
  it('the exact address comes before a longer one, and below an exact name', () => {
    const score = (q: string, name: string, host: string) => sessionScore(q, findable(session(name, host)))
    for (const q of ['10.77.0.1', 'admin@10.77.0.1']) {
      expect(score(q, 'wan-b', '10.77.0.1')).toBeGreaterThan(NAMED)
      expect(score(q, 'wan-a', '10.77.0.10')).toBeLessThan(NAMED)
      expect(score(q, 'wan-a', '10.77.0.10')).toBeGreaterThan(0)
    }
    expect(score('10.77.0.1', '10.77.0.1', '192.0.2.1')).toBe(1)
  })
  it('an address that is not saved finds nothing; a part of one, as written, does', () => {
    const f = findable(session('scl-acc-26', '10.22.5.141'))
    for (const q of ['10.21.1.254', '10.20.300.1', '172.16.0.1', '10.22.5.14.1', 'admin@10.21.1.2', '10.25', '2001:db8::1', 'scl 10.21']) expect(sessionScore(q, f), q).toBe(0)
    for (const q of ['10.22', '22.5.141', 'admin@10.22', '10.22.5.141:22', 'scl 10.22', '10.22 acc-26', 'campus 10.22']) {
      expect(sessionScore(q, f), q).toBeGreaterThan(0)
      expect(sessionScore(q, f), q).toBeLessThan(1)
    }
    expect(sessionScore('10.22', findable(session('site-10.22.9', '192.0.2.1')))).toBeGreaterThan(NAMED)
  })
  it('the start of an address comes before the same digits inside another', () => {
    const score = (q: string, host: string) => sessionScore(q, findable(session('x', host)))
    for (const [q, near, far] of [['10.1.1', '10.1.1.5', '10.10.1.1'], ['10.1.1.', '10.1.1.5', '110.1.1.7'], ['10.1', '10.1.9.9', '10.10.9.9'], ['1.5', '10.1.1.5', '10.1.11.5'], ['admin@10.1.1', '10.1.1.5', '10.1.10.5'], ['x 10.1.1', '10.1.1.5', '10.10.1.1']] as const) {
      expect(score(q, near), q).toBeGreaterThan(score(q, far))
      expect(score(q, near), q).toBeLessThan(NAMED)
      expect(score(q, far), q).toBeGreaterThan(0)
    }
    expect(sessionScore('10.9.9.9:22', findable(session('x', '10.9.9.9')))).toBeGreaterThan(NAMED)
  })
  it('a tag or folder that looks like an address is found', () => {
    const f = { ...findable(session('x')), rest: ['17.9', 'aa:bb', '10.30 Lima'] }
    for (const q of ['17.9', 'aa:bb', '10.30', '10.30 lima']) expect(sessionScore(q, f), q).toBeGreaterThan(0)
    expect(sessionScore('17.8', f)).toBe(0)
  })
  it('words are found in any order, as written', () => {
    const f = { ...findable(session('x')), rest: ['10.30 Lima'] }
    expect(sessionScore('lima 10.30', f)).toBeGreaterThan(0)
    expect(sessionScore('lima 10.30', f)).toBe(sessionScore('10.30 lima', f))
    expect(sessionScore('lima 10.31', f)).toBe(0)
    expect(loose('folder 10.30 Lima', 'lima 10.30')).toBeGreaterThan(0)
    // The reviewer's case: the whole word first, so Enter never opens sw10 for sw1, whatever the list's order.
    const score = (q: string, name: string) => sessionScore(q, findable(session(name)))
    for (const [q, right, wrong] of [['lima sw1', 'sw1 Lima', 'core-sw10 Lima'], ['lima sw1', 'sw1 Lima', 'sw10 Lima'], ['lima 10.3', '10.3 Lima', '10.30 Lima']] as const) {
      expect(score(q, wrong), q).toBeGreaterThan(0)
      expect(score(q, right), q).toBeGreaterThan(score(q, wrong))
    }
    expect(loose('core-sw1', 'sw1 core')).toBeLessThan(loose('core-sw1', 'cs1'))
    for (const q of ['sw1 cre', 'sw1 sw2', 'eroc']) expect(loose('core-sw1', q), q).toBe(0)
  })
  it('every word typed as a whole word goes before any longer one, whatever the order, the place or the list', () => {
    const at = (name: string, more: Partial<{ host: string; tags: string[] }> = {}, title?: string) => findable({ ...session(name), tags: [], ...more } as ReturnType<typeof session>, title)
    // Wrong device, right device. The first is an open tab, with its session's name as its title.
    for (const [wrong, right] of [
      [at('sw10 Lima', {}, 'sw10 Lima'), at('sw1 Lima')],
      [at('lima-sw10'), at('sw1 Lima')],
      [at('lima-sw10'), at('sw1', { tags: ['lima'] })],
      [at('sw10 Lima', { host: 'sw10.example.net' }), at('sw1 Lima')],
      [at('lima-sw10'), at('lima-sw1')],
      [at('sw10', { tags: ['lima'] }), at('sw1-lima-dc2')],
      [at('Lima sw10'), at('sw1 Lima')],
      [at('sw10', { host: 'sw10.lima.example.net' }), at('x', { host: 'sw1.lima.example.net' })]
    ] as const)
      for (const q of ['lima sw1', 'sw1 lima', 'LIMA  sw1 ']) expect(sessionScore(q, right), `${q}: ${right.names[0]}`).toBeGreaterThan(sessionScore(q, wrong))
    // The closer name first; a bare number is never a word of the address or its port.
    for (const [q, wrong, right, verb] of [
      ['connect sw1', at('core-sw1'), at('sw1'), 'connect '],
      ['sw1 lima', at('core-sw1', { tags: ['lima'] }), at('sw1', { tags: ['lima'] }), ''],
      ['sw 10', at('sw-3', { host: '10.0.0.3' }), at('sw 100'), ''],
      ['sw 10', at('sw-3', { host: '10.0.0.3' }), at('sw-10'), ''],
      ['core 22', at('core-1'), at('core-22'), '']
    ] as const)
      expect(sessionScore(q, right, verb), `${q}: ${right.names[0]}`).toBeGreaterThan(sessionScore(q, wrong, verb))
    // The exact name and the exact address stay first.
    expect(sessionScore('lima sw1', at('lima sw1'))).toBe(1)
    expect(sessionScore('lima sw1', at('sw1 Lima'))).toBeLessThan(0.97)
    // Snippets and layouts, by name.
    expect(wordsScore('lima vlan 1', ['vlan 1 Lima'])).toBeGreaterThan(nameScore('Lima vlan 100', 'lima vlan 1'))
    expect(wordsScore('lima vlan 1', ['vlan 100 Lima'])).toBe(0)
    expect(wordsScore('sw1', ['sw1 Lima'])).toBe(0)
  })
  it('several words for a list with its own ranking: every word whole, else every word somewhere', () => {
    const list = (q: string, names: string[]) => sessionsForWords(q, names, (n) => findable(session(n)))
    expect(list('sw1', ['sw1'])).toBeNull()
    expect(list('lima sw1', ['Lima sw10', 'sw10 Lima', 'core-sw1 Lima', 'sw1 Lima', 'quito'])).toEqual(['sw1 Lima', 'core-sw1 Lima'])
    expect(list('lima sw1', ['quito', 'Lima sw10', 'sw12 Lima'])).toHaveLength(2)
    expect(list('sw1 Lima', ['sw1 Lima', 'sw10 Lima'])).toEqual(['sw1 Lima'])
    expect(list('lima zz', ['Lima sw10'])).toEqual([])
    expect(list('sh in', ['quito'])).toEqual([])
  })
  it('a whole address beside other words is that address or nothing, pasted as a command too', () => {
    const f = findable(session('edge', '10.9.9.90'))
    for (const q of ['10.9.9.9 22', 'edge 10.9.9.9', 'edge admin@10.9.9.9']) {
      expect(sessionScore(q, f), q).toBe(0)
      expect(sessionsForWords(q, [f], (x) => x), q).toEqual([])
    }
    for (const q of ['ssh admin@10.9.9.9', 'ssh 10.9.9.9', 'ssh -p 22 admin@10.9.9.9']) {
      expect(sessionScore(q, f), q).toBeLessThan(NAMED)
      expect(sessionsForWords(q, [f], (x) => x), q).toEqual([])
    }
    for (const q of ['ssh admin@10.9.9.90', 'ssh 10.9.9.90', 'ssh -p 22 admin@10.9.9.90']) {
      expect(sessionScore(q, f), q).toBe(0.97)
      expect(sessionsForWords(q, [f], (x) => x), q).toEqual([f])
    }
    expect(sessionScore('edge 10.9.9.90', f)).toBeGreaterThan(0)
  })
  it('a pasted command is its protocol and port too: never the console line on the same address', () => {
    const f = (protocol: string, port: number) => findable({ ...session('box', '10.9.9.9'), protocol, port } as ReturnType<typeof session>)
    const ssh = f('ssh', 22), line = f('telnet', 2003), telnet = f('telnet', 23)
    const list = (q: string) => sessionsForWords(q, [ssh, line, telnet], (x) => x)
    for (const [q, want] of [['ssh 10.9.9.9', ssh], ['ssh admin@10.9.9.9', ssh], ['telnet 10.9.9.9', telnet], ['telnet 10.9.9.9 2003', line], ['telnet 10.9.9.9 22', null], ['ssh -p 2222 10.9.9.9', null]] as const) {
      expect(list(q), q).toEqual(want ? [want] : [])
      for (const s of [ssh, line, telnet]) expect(sessionScore(q, s), q).toBe(s === want ? 0.97 : 0)
    }
    expect(sessionScore('ssh admin@10.9.9.9', findable(session('edge', '10.9.9.90')))).toBe(0)
  })
  it('a name that reads like a command is still found', () => {
    const core = findable({ ...session('core 2003', '10.1.1.1'), protocol: 'telnet', port: 23 } as ReturnType<typeof session>)
    expect(sessionScore('telnet core 2003', core)).toBeGreaterThanOrEqual(0.95)
    expect(sessionsForWords('telnet core 2003', [core, findable(session('core', '10.1.1.2'))], (x) => x)).toEqual([core])
    // The session it really is goes first.
    const real = findable({ ...session('console', 'core'), protocol: 'telnet', port: 2003 } as ReturnType<typeof session>)
    expect(sessionsForWords('telnet core 2003', [core, real], (x) => x)).toEqual([real, core])
    expect(sessionScore('ssh admin@core', findable({ ...session('box', 'core'), port: 2222 } as ReturnType<typeof session>))).toBe(0)
    const odd = findable({ ...session('ssh 10.0.0.7', '10.0.0.7'), port: 2222 } as ReturnType<typeof session>)
    expect(sessionScore('ssh 10.0.0.7', odd)).toBe(1)
    expect(sessionsForWords('ssh 10.0.0.7', [odd], (x) => x)).toEqual([odd])
  })
  it('a device behind a jump host is not the one a pasted command means', () => {
    const s = { ...session('customer-a', '10.0.0.1'), options: { ssh: { jump: ['j1'] } } } as unknown as ReturnType<typeof session>
    expect(sessionScore('ssh admin@10.0.0.1', findable(s))).toBe(0.9)
    expect(sessionsForWords('ssh admin@10.0.0.1', [findable(s)], (x) => x)).toEqual([])
    // Telnet ignores a jump host left from when the session was SSH.
    expect(sessionScore('telnet 10.0.0.1', findable({ ...s, protocol: 'telnet', port: 23 }))).toBe(0.97)
    // Typed as a plain address it is the saved one, as always.
    expect(sessionScore('10.0.0.1', findable(s))).toBe(0.97)
  })
  it('a tab from before its session was edited is found by its title only, below the session', () => {
    const s = { ...session('sw1', '10.9.9.9'), options: {} } as ReturnType<typeof session>
    const now = { title: 'sw1', endpoint: endpointOf(s) }, old = { title: 'sw1', endpoint: 'old' }
    expect(tabScore('10.9.9.9', now, s)).toBe(0.97)
    expect(tabScore('10.9.9.9', old, s)).toBe(0)
    expect(tabScore('ssh 10.9.9.9', old, s)).toBe(0)
    expect(tabScore('sw1', now, s)).toBe(1)
    expect(tabScore('sw1', old, s)).toBeLessThan(sessionScore('sw1', findable(s)))
    expect(tabScore('sw1', old, s)).toBeGreaterThan(0.6)
    expect(tabScore('', old, s)).toBe(1)
  })
  it('says where a tab still is after an edit, and what changed', () => {
    const jump = { ...session('bastion'), id: 'j1' }
    const s = { ...session('sw1', '10.0.0.1'), options: {} } as ReturnType<typeof session>
    const tab = { endpoint: endpointOf(s) }
    const now = (o: object) => editedSince(tab, { ...s, ...o } as typeof s, [jump])
    expect(now({ name: 'sw2', platform: 'eos' })).toBeNull()
    expect(now({ host: '10.9.9.9' })).toEqual({ from: 'admin@10.0.0.1:22', to: 'admin@10.9.9.9:22', moved: true })
    expect(now({ username: 'ops' })).toEqual({ from: 'admin@10.0.0.1:22', to: 'ops@10.0.0.1:22', moved: false })
    expect(now({ options: { ssh: { jump: ['j1'] } } })).toEqual({ from: 'admin@10.0.0.1:22', to: 'admin@10.0.0.1:22 via bastion', moved: false })
    expect(now({ protocol: 'telnet' })).toEqual({ from: 'ssh://admin@10.0.0.1:22', to: 'telnet://admin@10.0.0.1:22', moved: true })
  })
  it('an address behind jump hosts says which, and thousands of them are quick to say', () => {
    const all = Array.from({ length: 10_000 }, (_, i) => ({ ...session(`s${i}`), id: `i${i}`, options: { ssh: { jump: ['i9998', 'i9999'] } } })) as unknown as ReturnType<typeof session>[]
    expect(viaJump(all[0]!, all)).toBe(' via s9998 → s9999')
    expect(viaJump({ ...all[0]!, protocol: 'telnet' }, all)).toBe('')
    expect(viaJump({ ...all[0]!, options: { ssh: { jump: ['gone'] } } } as never, all)).toBe(' via a jump host')
    const from = performance.now()
    for (const s of all) viaJump(s, all)
    expect(performance.now() - from).toBeLessThan(100)
  })
  it('accents do not matter, and the name typed with them stays first', () => {
    const f = (name: string, tags: string[] = []) => findable({ ...session(name), tags } as ReturnType<typeof session>)
    expect(sessionScore('mexico sw1', f('México sw1'))).toBeGreaterThan(0.97)
    expect(sessionScore('méxico sw1', f('Mexico sw1'))).toBeGreaterThan(0.97)
    expect(sessionScore('méxico sw1', f('México sw1'))).toBe(1)
    expect(sessionScore('sw1 mexico', f('México sw1'))).toBeGreaterThan(sessionScore('sw1 mexico', f('México sw10')))
    expect(sessionScore('concepcion sw1', f('Concepción sw1'))).toBeGreaterThan(sessionScore('concepcion sw1', f('sw1', ['concepcion'])))
  })
  it('words found only in tags or a folder never go before a name', () => {
    const f = (name: string, tags: string[] = []) => findable({ ...session(name), tags } as ReturnType<typeof session>)
    const edge = f('edge-1', ['lima', 'core']), core = f('Lima core1')
    expect(sessionScore('lima core', core)).toBeGreaterThan(sessionScore('lima core', edge))
    expect(sessionsForWords('lima core', [edge, core], (x) => x)).toEqual([core, edge])
  })
  it('a renamed tab is found by its session name too', () => {
    expect(sessionScore('stack-1', findable(session('stack-1'), 'uplink work'))).toBe(1)
    expect(sessionScore('uplink work', findable(session('stack-1'), 'uplink work'))).toBe(1)
  })
  it('tags and loose letters match below any name; the id never counts', () => {
    const f = findable(session('core-rtr'))
    expect(sessionScore('sw1', f)).toBe(0)
    for (const q of ['campus', 'crtr']) {
      expect(sessionScore(q, f)).toBeGreaterThan(0)
      expect(sessionScore(q, f)).toBeLessThan(NAMED)
    }
    expect(sessionScore('connect core', f, 'connect ')).toBeGreaterThan(0)
  })
  it('best first, equals in their order, no match left out', () => {
    expect(ranked([{ row: 'a', score: 0 }, { row: 'b', score: 0.5 }, { row: 'c', score: 1 }, { row: 'd', score: 0.5 }]).map((r) => r.row)).toEqual(['c', 'b', 'd'])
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
