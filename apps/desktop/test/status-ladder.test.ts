import { describe, expect, it } from 'vitest'
import { cellRung, ladderSpans, negated, rowRung, rungOf } from '../src/renderer/src/lib/status-ladder'

describe('status ladder (ENGINEER-NATIVE)', () => {
  it.each([
    ['up', 'ok'], ['connected', 'ok'], ['Established', 'ok'], ['FULL', 'ok'], ['FWD', 'ok'],
    ['Active', 'warn'], ['Connect', 'warn'], ['OpenSent', 'warn'], ['EXSTART', 'warn'], ['BLK', 'warn'],
    ['suspended', 'severe'], ['flapping', 'severe'],
    ['down', 'danger'], ['err-disabled', 'danger'], ['notconnect', 'neutral'], ['Idle', 'danger'],
    ['administratively down', 'neutral'], ['admin down', 'neutral'], ['disabled', 'neutral'], ['Idle (Admin)', 'neutral'], ['shutdown', 'neutral']
  ] as const)('%s is %s', (word, rung) => {
    expect(rungOf(word)).toBe(rung)
  })

  it('leaves words that are not states alone', () => {
    expect(rungOf('GigabitEthernet1/0/1')).toBeUndefined()
    expect(rungOf('YES')).toBeUndefined()
  })

  it('reads table cells, including a BGP prefix count as Established', () => {
    expect(cellRung('administratively down')).toBe('neutral')
    expect(cellRung('12', 'State/PfxRcd')).toBe('ok')
    expect(cellRung('12', 'MsgRcvd')).toBeUndefined()
    expect(cellRung('')).toBeUndefined()
  })

  it('knows a negated status', () => {
    const line = 'is not directly connected'
    expect(negated(line, line.indexOf('connected'))).toBe(true)
    const nam = 'No Active Message Discriminator.'
    expect(negated(nam, nam.indexOf('Active'))).toBe(true)
    const up = 'Gi1/0/1 is up, line protocol is up'
    expect(negated(up, up.lastIndexOf('up'))).toBe(false)
  })
})

describe('ladderSpans', () => {
  it('colours whole status words in a line, phrases first, negation plain', () => {
    const spans = ladderSpans('Gi1/0/5   desk 3F-14   disabled  10  administratively down  uplink up')
    expect(spans.filter((s) => s.rung).map((s) => [s.text, s.rung])).toEqual([['disabled', 'neutral'], ['administratively down', 'neutral'], ['up', 'ok']])
    expect(spans.map((s) => s.text).join('')).toBe('Gi1/0/5   desk 3F-14   disabled  10  administratively down  uplink up')
    expect(ladderSpans('is not connected').filter((s) => s.rung)).toEqual([])
    expect(ladderSpans('')).toEqual([{ text: '' }])
  })

  it('a port that is administratively down or disabled has a neutral protocol in tables (round 3)', () => {
    const h = ['Interface', 'IP-Address', 'OK?', 'Method', 'Status', 'Protocol']
    expect(rowRung('down', 'Protocol', ['Gi1/0/2', 'unassigned', 'YES', 'unset', 'administratively down', 'down'], h)).toBe('neutral')
    expect(rowRung('down', 'Protocol', ['Gi1/0/4', 'unassigned', 'YES', 'unset', 'down', 'down'], h)).toBe('danger')
    expect(rowRung('up', 'Protocol', ['Gi1/0/1', 'unassigned', 'YES', 'unset', 'up', 'up'], h)).toBe('ok')
    // The TextFSM field names the table uses.
    const t = ['INTERFACE', 'IP_ADDRESS', 'STATUS', 'PROTO']
    expect(rowRung('down', 'PROTO', ['Gi1/0/2', 'unassigned', 'administratively down', 'down'], t)).toBe('neutral')
    expect(rowRung('down', 'PROTOCOL_STATUS', ['Et1', 'disabled', 'down'], ['INTERFACE', 'LINK_STATUS', 'PROTOCOL_STATUS'])).toBe('neutral')
    expect(rowRung('down', 'PROTO', ['Gi1/0/4', 'unassigned', 'down', 'down'], t)).toBe('danger')
    expect(rowRung('administratively down', 'Status', ['Gi1/0/2', 'unassigned', 'YES', 'unset', 'administratively down', 'down'], h)).toBe('neutral')
  })
})
