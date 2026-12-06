import { describe, expect, it } from 'vitest'
import { cellRung, ladderSpans, negated, rungOf } from '../src/renderer/src/lib/status-ladder'

describe('status ladder (ENGINEER-NATIVE)', () => {
  it.each([
    ['up', 'ok'], ['connected', 'ok'], ['Established', 'ok'], ['FULL', 'ok'], ['FWD', 'ok'],
    ['Active', 'warn'], ['Connect', 'warn'], ['OpenSent', 'warn'], ['EXSTART', 'warn'], ['BLK', 'warn'],
    ['suspended', 'severe'], ['flapping', 'severe'],
    ['down', 'danger'], ['err-disabled', 'danger'], ['notconnect', 'danger'], ['Idle', 'danger'],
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
})
