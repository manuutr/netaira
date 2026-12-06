import { describe, expect, it } from 'vitest'
import { cellRung, negated, rungOf } from '../src/renderer/src/lib/status-ladder'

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
