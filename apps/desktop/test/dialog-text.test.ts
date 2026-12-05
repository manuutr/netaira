import { describe, expect, it } from 'vitest'
import { dialogList, dialogText, everyItem, MAX_DESTINATIONS, TooManyToShow } from '../src/main/dialog-text'
import { destOf, whereOf, type DestSession } from '../src/main/credential-dest'

/** Text in native dialogs (review M10) and where a stored credential goes (P8 C-L1, review H1/H2). */

describe('dialog text', () => {
  it('makes one line: control characters and line separators become spaces, runs of spaces collapse', () => {
    expect(dialogText('core\nsw1\r\n\tlab x\u0085y')).toBe('core sw1 lab x y')
    expect(dialogText('  a\x1b[31mred  ')).toBe('a [31mred')
  })

  it('drops bidi overrides and zero-width characters that could reorder or hide what is read', () => {
    // "10.0.0.1" shown, with an RLO that would make it read differently.
    expect(dialogText('‮1.0.0.01‬')).toBe('1.0.0.01')
    expect(dialogText('ev​il‍.example﻿')).toBe('evil.example')
    expect(dialogText('a⁦b⁩c؜d')).toBe('abcd')
    // Unicode tag characters (invisible) are dropped too.
    expect(dialogText('host\u{E0041}\u{E0042}')).toBe('host')
  })

  it('bounds the length with an ellipsis', () => {
    expect(dialogText('x'.repeat(200))).toHaveLength(120)
    expect(dialogText('x'.repeat(200)).endsWith('…')).toBe(true)
    expect(dialogText('abcdef', 4)).toBe('abc…')
    expect(dialogText('abcd', 4)).toBe('abcd')
  })
})

describe('every destination is listed', () => {
  it('lists each distinct item once, after cleaning, in order', () => {
    expect(everyItem(['10.0.0.1:22', '10.0.0.2:22', '10.0.0.1:22', '10.0.0.​1:22'])).toBe('• 10.0.0.1:22\n• 10.0.0.2:22')
  })

  it('refuses more than it can show rather than hiding any behind "and N more"', () => {
    const many = Array.from({ length: MAX_DESTINATIONS + 1 }, (_, i) => `10.0.${i}.1:22`)
    expect(() => everyItem(many)).toThrow(TooManyToShow)
    expect(() => everyItem(many)).toThrow(/41 different addresses/)
    expect(everyItem(many.slice(0, MAX_DESTINATIONS)).split('\n')).toHaveLength(MAX_DESTINATIONS)
    // Duplicates don't count against the limit.
    expect(() => everyItem([...many.slice(0, MAX_DESTINATIONS), ...many.slice(0, 5)])).not.toThrow()
  })

  it('other lists may stop at a few, saying how many more', () => {
    expect(dialogList(['a', 'b', 'c'], 2)).toBe('• a\n• b\nand 1 more')
    expect(dialogList(['a', 'b'], 2)).toBe('• a\n• b')
  })
})

describe('credential destination', () => {
  const hops: Record<string, { host: string; port: number }> = { j1: { host: 'Bastion.Example', port: 22 }, j2: { host: '10.9.9.9', port: 2222 } }
  const lookup = (id: string) => hops[id]
  const ssh = (jump?: string[]): DestSession => ({ protocol: 'ssh', host: ' Core-SW1.lab ', port: 22, ...(jump ? { options: { ssh: { jump } } } : {}) })

  it('is protocol, host (trimmed, any case) and port', () => {
    expect(destOf(ssh(), lookup)).toBe('ssh|core-sw1.lab|22')
    expect(destOf({ protocol: 'telnet', host: '10.0.0.1', port: 23 }, lookup)).toBe('telnet|10.0.0.1|23')
  })

  it('names every SSH jump hop in order, so a new or moved hop is a new destination', () => {
    const via = destOf(ssh(['j1', 'j2']), lookup)
    expect(via).toBe('ssh|core-sw1.lab|22|via j1@bastion.example:22,j2@10.9.9.9:2222')
    expect(destOf(ssh(['j2', 'j1']), lookup)).not.toBe(via)
    expect(destOf(ssh(['j1', 'j2']), (id) => (id === 'j2' ? { host: '10.9.9.10', port: 2222 } : lookup(id)))).not.toBe(via)
    expect(destOf(ssh(['gone']), lookup)).toBe('ssh|core-sw1.lab|22|via gone@?')
  })

  it('ignores jump settings on protocols that do not use them', () => {
    expect(destOf({ protocol: 'telnet', host: 'h', port: 23, options: { ssh: { jump: ['j1'] } } }, lookup)).toBe('telnet|h|23')
  })

  it('reads as host:port via each hop for the question, with a missing hop said plainly', () => {
    expect(whereOf(ssh(['j1', 'gone']), lookup)).toBe('Core-SW1.lab:22 via Bastion.Example:22 → (missing jump host)')
    expect(whereOf({ protocol: 'ssh', host: 'a‮b', port: 22 }, lookup)).toBe('ab:22')
  })
})
