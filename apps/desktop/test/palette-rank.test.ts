import { defaultFilter } from 'cmdk'
import { describe, expect, it } from 'vitest'
import { endpointOf } from '../src/renderer/src/lib/endpoint'
import { ACTION, askScore, closedSessions, looksLikeTarget, rowTitle, wordScore } from '../src/renderer/src/features/palette/rank'

describe('palette lists (G1, G13)', () => {
  it('lists an open device once: it leaves Devices for Open connections', () => {
    const sessions = ['a', 'b', 'c'].map((id) => ({ id, host: id, port: 22, protocol: 'ssh', username: '', options: {} })) as unknown as Parameters<typeof closedSessions>[0]
    expect(closedSessions(sessions, [{ sessionId: 'b' }, { sessionId: 'b' }]).map((s) => s.id)).toEqual(['a', 'c'])
    expect(closedSessions(sessions, []).map((s) => s.id)).toEqual(['a', 'b', 'c'])
    // Edited since: the tab is on the old address, so the session is still one to open.
    expect(closedSessions(sessions, [{ sessionId: 'b', endpoint: 'old' }]).map((s) => s.id)).toEqual(['a', 'b', 'c'])
    expect(closedSessions(sessions, [{ sessionId: 'b', endpoint: 'old' }, { sessionId: 'b', endpoint: endpointOf(sessions[1]!) }]).map((s) => s.id)).toEqual(['a', 'c'])
  })

  it('keeps Ask Aira for a real question and always below every other match', () => {
    expect(askScore('')).toBe(0)
    expect(askScore('x')).toBe(0)
    expect(askScore('why is bgp down')).toBeGreaterThan(0)
    // Below the bare quick-connect guess (0.05) and any real cmdk match.
    expect(askScore('why is bgp down')).toBeLessThan(0.05)
  })

  it('an exact command or device name outranks Ask Aira, so Enter runs the obvious match', () => {
    for (const [value, q] of [['action Show Aira ai.toggle', 'Show Aira'], ['tab core-sw1 t1', 'core-sw1'], ['session core-sw1 s1', 'core-sw1'], ['action Split right pane.split', 'split']] as const)
      expect(defaultFilter(value, q)).toBeGreaterThan(askScore(q))
  })
})

describe('palette word matching (engineer-native P1-8)', () => {
  // Real titles and keywords from the action registry.
  const rows: [string, string[]][] = [
    ['Investigate across devices…', 'fleet agent global multi device debug investigate coordinator workers lanes bgp ospf'.split(' ')],
    ['Browse persona templates', 'persona template gallery bot assistant style bgp vpn mop'.split(' ')],
    ['Focus the next area (toolbar, connections, sessions, terminal, files, assistant)', []],
    ['Focus the previous area', []],
    ['Config backups…', []],
    ['Workspace tour', []],
    ['Show getting started', []],
    ['Watch a command…', 'watch repeat poll monitor refresh interval changes'.split(' ')],
    ['Wait for the prompt between lines', ['paste', 'pacing', 'prompt']],
    ['Terminal palettes', ['browse', 'preset', 'theme']]
  ]
  const hits = (q: string) => rows.filter(([t, k]) => wordScore(t, q, k) > 0).map(([t]) => t)

  it('"bgp" finds only commands that name BGP, not scattered b…g…p subsequences', () => {
    expect(hits('bgp')).toEqual(['Investigate across devices…', 'Browse persona templates'])
  })

  it('"ospf" finds only its keyword hit', () => {
    expect(hits('ospf')).toEqual(['Investigate across devices…'])
  })

  it('"int" needs a word that starts with it', () => {
    expect(hits('int')).toEqual(['Watch a command…'])
    expect(wordScore('Show running interfaces', 'int')).toBeGreaterThan(0)
    expect(wordScore('Paint the terminal', 'int')).toBe(0)
  })

  it('a title that starts with the query outranks a title-word hit, which outranks a keyword hit', () => {
    const start = wordScore('Split right', 'split')
    const word = wordScore('Close split', 'split')
    const keyword = wordScore('Investigate across devices…', 'bgp', rows[0]![1])
    expect(start).toBeGreaterThan(word)
    expect(word).toBeGreaterThan(keyword)
    expect(keyword).toBeGreaterThan(askScore('bgp'))
  })

  it('every typed word must match: "show getting" yes, "show bgp" no', () => {
    expect(hits('show getting')).toEqual(['Show getting started'])
    expect(hits('show bgp')).toEqual([])
  })

  it('reads the title out of a row value', () => {
    expect(rowTitle(`${ACTION}Split right pane.splitRight`)).toBe('Split right')
    expect(rowTitle('setting Font ligatures termLigatures', 'setting ')).toBe('Font ligatures')
  })

  it('offers quick connect only for text with ".", "@" or ":"', () => {
    for (const t of ['bgp', 'int', 'ospf', 'core-sw1', 'show', 'ssh lima']) expect(looksLikeTarget(t)).toBe(false)
    for (const t of ['10.0.0.1', 'admin@core-sw1', 'core-sw1:2222', 'telnet://ts1', 'sw1.lab', 'ssh -p 2222 core']) expect(looksLikeTarget(t)).toBe(true)
  })
})
