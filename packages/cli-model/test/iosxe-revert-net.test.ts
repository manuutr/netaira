import { describe, expect, it } from 'vitest'
import { IOSXE_REVERT_NET, iosxeRevertBind, iosxeRevertCleared, iosxeRevertState, netLineAllowed, safetyNet } from '../src'

// The documented sample (Cisco command reference, show archive config rollback timer).
const PENDING = (min = 2, user = 'console') => `Time configured(or reconfigured): 22:50:48 UTC Sat Feb 21 2009\nTimer type: absolute timer\nTimer value: ${min} min\nUser: ${user}\n`

describe('IOS-XE revert timer net (from the documentation only)', () => {
  it('is opt-in: the archive net stays the default', () => {
    expect(safetyNet('iosxe')?.kind).toBe('archive')
    expect(safetyNet('iosxe', { iosxeRevertTimer: true })?.kind).toBe('revert-timer')
    expect(safetyNet('nxos', { iosxeRevertTimer: true })?.kind).toBe('checkpoint')
  })

  it('binds to the documented fields of the timer just armed', () => {
    expect(iosxeRevertBind(PENDING(5, 'admin'), 5)).toBe('absolute|5 min|admin')
    expect(iosxeRevertBind(PENDING(2), 5)).toBeNull()
    expect(iosxeRevertBind(PENDING(5).replace('absolute timer', 'idle timer'), 5)).toBeNull()
    expect(iosxeRevertBind('', 5)).toBeNull()
    expect(iosxeRevertBind('% Invalid input detected at \'^\' marker.', 5)).toBeNull()
    expect(iosxeRevertBind(PENDING(5).replace(/User: .*\n/, ''), 5)).toBeNull()
  })

  it('state is pending only for the bound timer; everything else is unknown, never confirmed or rolled back', () => {
    const token = iosxeRevertBind(PENDING(5, 'admin'), 5)!
    expect(iosxeRevertState(PENDING(5, 'admin'), token)).toBe('pending')
    expect(iosxeRevertState(PENDING(5, 'other'), token)).toBe('unknown')
    expect(iosxeRevertState(PENDING(10, 'admin'), token)).toBe('unknown')
    expect(iosxeRevertState('', token)).toBe('unknown')
    expect(iosxeRevertState('No timer configured', token)).toBe('unknown')
    expect(iosxeRevertState(PENDING(5, 'admin'), '')).toBe('unknown')
  })

  it('cleared needs a complete read with no timer field, no error and no pager', () => {
    expect(iosxeRevertCleared('', true)).toBe(true)
    expect(iosxeRevertCleared('', false)).toBe(false)
    expect(iosxeRevertCleared(PENDING(), true)).toBe(false)
    expect(iosxeRevertCleared('% Invalid input detected at \'^\' marker.', true)).toBe(false)
    expect(iosxeRevertCleared('% Incomplete command.', true)).toBe(false)
    expect(iosxeRevertCleared(' --More-- ', true)).toBe(false)
  })

  it('treats any % answer to confirm or revert as failed', () => {
    const failed = (t: string) => IOSXE_REVERT_NET.actionFailed!.some((r) => r.test(t))
    expect(failed('%No Rollback Confirmed Change pending')).toBe(true)
    expect(failed('% Invalid input detected')).toBe(true)
    expect(failed('')).toBe(false)
  })

  it('the session host accepts only the fixed revert lines, in exec mode', () => {
    for (const l of ['configure terminal revert timer 5', 'configure confirm', 'configure revert now', 'archive config', 'configure replace flash:archive/sw1-3 force'])
      expect(netLineAllowed('iosxe', l, 'exec')).toBe(true)
    for (const l of ['configure terminal revert timer 31', 'configure terminal revert idle 5', 'configure revert timer 5', 'configure terminal revert timer 5 ; reload'])
      expect(netLineAllowed('iosxe', l, 'exec')).toBe(false)
    expect(netLineAllowed('iosxe', 'configure confirm', 'config')).toBe(false)
    expect(netLineAllowed('ios', 'configure confirm', 'exec')).toBe(false)
    expect(netLineAllowed('nxos', 'configure revert now', 'exec')).toBe(false)
  })

  it('arms in the session enter line, with the minutes main validated', () => {
    expect(IOSXE_REVERT_NET.session('netaira-0a1b2c3d', 7).enter).toEqual(['configure terminal revert timer 7'])
    expect(IOSXE_REVERT_NET.rollbackCleared!('flash:archive/sw1-3')).toEqual(['configure replace flash:archive/sw1-3 force'])
    expect(IOSXE_REVERT_NET.rollbackCleared!('tftp://x/y')).toEqual([])
  })
})
