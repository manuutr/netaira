import { describe, expect, it } from 'vitest'
import type { ParseResult } from '@netaira/parsers'
import { compareCells, diffTables, displayOrder, emptyColumns, identity, ParseHistory, toDelimited } from '../src/renderer/src/lib/table'

const t = (rows: string[][], keys?: string[]): ParseResult => ({
  template: 'cisco_ios_show_ip_interface_brief.textfsm',
  ntcPlatform: 'cisco_ios',
  headers: ['INTERFACE', 'IP_ADDRESS', 'STATUS', 'PROTO'],
  rows,
  ...(keys ? { keys } : {})
})

describe('changed since last run', () => {
  it('marks new rows, changed cells and removed rows by the identifying column', () => {
    const prev = t([
      ['Gi1/0/1', '10.0.0.1', 'up', 'up'],
      ['Gi1/0/2', 'unassigned', 'up', 'up'],
      ['Gi1/0/3', 'unassigned', 'down', 'down']
    ])
    const cur = t([
      ['Gi1/0/1', '10.0.0.1', 'up', 'up'],
      ['Gi1/0/2', 'unassigned', 'down', 'down'],
      ['Gi1/0/4', '10.0.4.1', 'up', 'up']
    ])
    const d = diffTables(prev, cur)
    expect(d.comparable).toBe(true)
    expect(d.status).toEqual(['same', 'changed', 'new'])
    expect([...d.cells[1]!]).toEqual([2, 3])
    expect(d.before[1]).toEqual(prev.rows[1])
    expect(d.removed).toEqual([['Gi1/0/3', 'unassigned', 'down', 'down']])
  })

  it('uses the template Key values when it has them', () => {
    const a = t([['x', '1', 'up', 'up']], ['IP_ADDRESS'])
    expect(identity(a, a)).toEqual([1])
  })

  it('falls back to the first two columns when no column is unique', () => {
    const a = t([
      ['same', '1', 'up', 'up'],
      ['same', '2', 'up', 'up'],
      ['same', '2', 'down', 'up']
    ])
    expect(identity(a, a)).toEqual([0, 1])
  })

  it('is not comparable across templates or without a previous run', () => {
    expect(diffTables(undefined, t([['a', 'b', 'c', 'd']])).comparable).toBe(false)
    expect(diffTables({ ...t([]), template: 'other' }, t([['a', 'b', 'c', 'd']])).comparable).toBe(false)
  })
})

describe('parse history', () => {
  it('keeps the last runs per session + command and returns the previous one', () => {
    const h = new ParseHistory()
    const k = ParseHistory.key('s1', 'show ip  interface brief', 'tpl')
    expect(k).toBe(ParseHistory.key('s1', 'SHOW IP INTERFACE BRIEF', 'tpl'))
    expect(h.push(k, t([]), 1)).toBeUndefined()
    expect(h.push(k, t([['a', 'b', 'c', 'd']]), 2)?.at).toBe(1)
    for (let i = 0; i < 10; i++) h.push(k, t([]), 10 + i)
    expect(h.runs(k)).toHaveLength(5)
    h.clear('s1')
    expect(h.runs(k)).toHaveLength(0)
  })
})

describe('export', () => {
  it('quotes CSV and neutralises spreadsheet formulas from device text', () => {
    const csv = toDelimited(['A', 'B'], [['x,y', '=HYPERLINK("http://evil")'], ['-5', '--'], [['l1', 'l2'], '@SUM(1)']], ',')
    expect(csv.split('\n')).toEqual(['A,B', '"x,y","\'=HYPERLINK(""http://evil"")"', '-5,--', '"l1, l2",\'@SUM(1)'])
    expect(toDelimited(['A'], [['a\tb']], '\t')).toBe('A\na b')
  })
  it('sorts interface names naturally', () => {
    expect(['Gi1/0/10', 'Gi1/0/2', 'Gi1/0/1'].sort(compareCells)).toEqual(['Gi1/0/1', 'Gi1/0/2', 'Gi1/0/10'])
  })
})

describe('display order (round 8)', () => {
  const ios = ['LOCAL_AS', 'ADDRESS_FAMILY', 'BGP_NEIGHBOR', 'BGP_VERSION', 'NEIGHBOR_AS', 'MESSAGES_RECEIVED', 'MESSAGES_SENT', 'TABLE_VERSION', 'INPUT_QUEUE', 'OUTPUT_QUEUE', 'UP_DOWN', 'STATE_OR_PREFIXES_RECEIVED']
  const all = (h: string[]) => h.map((_, i) => i)
  it('puts a BGP neighbor, its AS, up/down and state first', () => {
    const o = displayOrder(ios, all(ios)).map((i) => ios[i])
    expect(o.slice(0, 4)).toEqual(['BGP_NEIGHBOR', 'NEIGHBOR_AS', 'UP_DOWN', 'STATE_OR_PREFIXES_RECEIVED'])
    expect(o).toHaveLength(ios.length)
  })
  it('works for the NX-OS/EOS names and keeps hidden columns out', () => {
    const eos = ['ROUTER_ID', 'LOCAL_AS', 'VRF', 'BGP_NEIGH', 'NEIGH_AS', 'MSG_RCVD', 'UP_DOWN', 'STATE', 'STATE_PFXRCD']
    const o = displayOrder(eos, [0, 3, 4, 6, 8]).map((i) => eos[i])
    expect(o).toEqual(['BGP_NEIGH', 'NEIGH_AS', 'UP_DOWN', 'STATE_PFXRCD', 'ROUTER_ID'])
  })
  it('keeps a Device column first', () => {
    const h = ['Device', 'LOCAL_AS', 'BGP_NEIGH', 'NEIGH_AS', 'UP_DOWN', 'STATE_PFXRCD']
    expect(displayOrder(h, all(h)).map((i) => h[i])).toEqual(['Device', 'BGP_NEIGH', 'NEIGH_AS', 'UP_DOWN', 'STATE_PFXRCD', 'LOCAL_AS'])
  })
  it('leaves other tables alone', () => {
    const h = ['INTF', 'IPADDR', 'STATUS', 'PROTO']
    expect(displayOrder(h, all(h))).toEqual([0, 1, 2, 3])
  })
  it('finds columns empty in every row', () => {
    expect([...emptyColumns(['A', 'B', 'C'], [['1', '', 'x'], ['2', ' ', '']])]).toEqual([1])
    expect(emptyColumns(['A'], []).size).toBe(0)
  })
})
