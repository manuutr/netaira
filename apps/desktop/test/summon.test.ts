import { describe, expect, it } from 'vitest'
import type { AgentSuggestion } from '@shared/types'
import { CLI_FENCE, extractCommandBlocks } from '@shared/cli-extract'
import { deriveChips, LAST_MAX, removeLastChip, type ChipInput } from '../src/renderer/src/features/summon/chips'
import { DOUBLE_TAP_MS, TAP_IDLE, tapStep, type TapEvent, type TapKey, type TapState } from '../src/renderer/src/features/summon/doubletap'
import { cardCommands, MAX_ROWS, withoutCliFences, withoutCliFencesLive } from '../src/renderer/src/features/summon/commands'

/** docs/design/SUMMON.md: Ask Netaira's context chips, its double-tap trigger and its command rows. */

const base: ChipInput = {
  device: { name: 'core-sw1', mode: 'priv', platform: 'Cisco IOS' },
  selectionLines: 0,
  readOnly: false,
  removed: []
}

describe('summon context chips', () => {
  it('shows the device with its CLI mode and platform', () => {
    const chips = deriveChips(base)
    expect(chips).toEqual([{ id: 'device', label: 'core-sw1 · priv · Cisco IOS', removable: true, tone: 'neutral', title: 'core-sw1 · priv · Cisco IOS' }])
  })

  it('leaves out what is not known yet', () => {
    expect(deriveChips({ ...base, device: { name: 'r1' } })[0]!.label).toBe('r1')
  })

  it('adds the selection and the last command, marking an error', () => {
    const chips = deriveChips({ ...base, selectionLines: 3, last: { command: 'show ip bgp sumary', error: true } })
    expect(chips.map((c) => c.label)).toEqual(['core-sw1 · priv · Cisco IOS', '3 lines selected', 'Last: show ip bgp sumary (error)'])
    expect(deriveChips({ ...base, selectionLines: 1 })[1]!.label).toBe('1 line selected')
    expect(deriveChips({ ...base, last: { command: 'show version', error: false } })[1]!.label).toBe('Last: show version')
  })

  it('cuts a long command but keeps it whole in the title', () => {
    const long = 'show running-config interface GigabitEthernet1/0/48 | include description'
    const last = deriveChips({ ...base, last: { command: long, error: false } })[1]!
    expect(last.label.length).toBeLessThanOrEqual(LAST_MAX + 'Last: '.length)
    expect(last.label.endsWith('…')).toBe(true)
    expect(last.title).toBe(`Last: ${long}`)
  })

  it('never offers terminal context without a connected tab (a general question)', () => {
    const chips = deriveChips({ ...base, device: undefined, selectionLines: 4, last: { command: 'show clock', error: false } })
    expect(chips).toEqual([])
  })

  it('shows read-only and an unknown platform as chips that cannot be removed', () => {
    const chips = deriveChips({ ...base, readOnly: true, device: { name: 'r1', platformUnknown: true } })
    expect(chips.map((c) => [c.id, c.removable, c.tone])).toEqual([
      ['device', true, 'neutral'],
      ['readonly', false, 'neutral'],
      ['platform', false, 'warn']
    ])
    expect(chips[2]!.label).toBe('Platform unknown — Aira can’t run commands')
  })

  it('drops removed chips; Backspace removes the last removable one', () => {
    const input = { ...base, selectionLines: 2, last: { command: 'show clock', error: false }, readOnly: true }
    let removed = removeLastChip(deriveChips(input), [])
    expect(removed).toEqual(['last'])
    removed = removeLastChip(deriveChips({ ...input, removed }), removed)
    expect(removed).toEqual(['last', 'selection'])
    removed = removeLastChip(deriveChips({ ...input, removed }), removed)
    expect(deriveChips({ ...input, removed }).map((c) => c.id)).toEqual(['readonly'])
    // Nothing removable left: unchanged.
    expect(removeLastChip(deriveChips({ ...input, removed }), removed)).toEqual(removed)
  })
})

describe('double-tap detector', () => {
  const run = (events: TapEvent[], key: TapKey = 'Control') => {
    let s: TapState = TAP_IDLE
    const fired: number[] = []
    events.forEach((e, i) => {
      const r = tapStep(s, e, key)
      s = r.state
      if (r.fire) fired.push(i)
    })
    return fired
  }
  const down = (t: number, key = 'Control', m: Partial<Record<'ctrl' | 'shift' | 'alt' | 'meta', boolean>> = {}, repeat = false): TapEvent => ({
    type: 'down',
    key,
    repeat,
    ctrl: key === 'Control',
    shift: false,
    alt: false,
    meta: key === 'Meta',
    ...m,
    t
  })
  const up = (t: number, key = 'Control'): TapEvent => ({ type: 'up', key, t })

  it('fires on the release that completes two quick taps', () => {
    expect(run([down(0), up(60), down(150), up(210)])).toEqual([3])
  })

  it('needs the second press within the window', () => {
    expect(run([down(0), up(60), down(DOUBLE_TAP_MS + 1), up(DOUBLE_TAP_MS + 60)])).toEqual([])
    // ...but that late press can start a new double tap.
    expect(run([down(0), up(60), down(400), up(450), down(500), up(560)])).toEqual([5])
  })

  it('does not count a held key (auto-repeat, or a long press)', () => {
    expect(run([down(0), down(30, 'Control', {}, true), down(60, 'Control', {}, true), up(80), down(150), up(200)])).toEqual([3 + 2])
    expect(run([down(0), up(DOUBLE_TAP_MS + 50), down(DOUBLE_TAP_MS + 100), up(DOUBLE_TAP_MS + 150)])).toEqual([])
  })

  it('resets on any other key between the taps (Ctrl+C is not a tap)', () => {
    expect(run([down(0), down(20, 'c', { ctrl: true }), up(40, 'c'), up(60), down(120), up(160)])).toEqual([])
    expect(run([down(0), up(40), down(80, 'a', { ctrl: false }), down(120), up(160)])).toEqual([])
  })

  it('ignores the modifier pressed with another modifier', () => {
    expect(run([down(0, 'Control', { shift: true }), up(40), down(80), up(120)])).toEqual([])
  })

  it('resets on a pointer press or blur', () => {
    expect(run([down(0), up(40), { type: 'reset' }, down(80), up(120)])).toEqual([])
  })

  it('uses ⌘ on macOS, and Ctrl does not trigger it there', () => {
    expect(run([down(0, 'Meta'), up(50, 'Meta'), down(120, 'Meta'), up(170, 'Meta')], 'Meta')).toEqual([3])
    expect(run([down(0), up(50), down(120), up(170)], 'Meta')).toEqual([])
  })
})

describe('summon command rows', () => {
  const answer = 'The neighbor is down.\n\n```cli\ncore-sw1#show ip bgp summary\nshow ip bgp neighbors 10.0.0.2\nrouter bgp 65001\n```\n\nOutput excerpt:\n\n```\nNeighbor V AS\n```'
  const sug = (id: string, commands: string[], kind: AgentSuggestion['kind'], reason = ''): AgentSuggestion => ({ id, commands, kind, reason })

  it('extracts only ```cli fences, without the prompt, never output excerpts', () => {
    expect(extractCommandBlocks(answer, { lang: CLI_FENCE })).toEqual([['show ip bgp summary', 'show ip bgp neighbors 10.0.0.2', 'router bgp 65001']])
    // Suggest mode (no lang): every fence, plus RUN: lines.
    expect(extractCommandBlocks(answer + '\nRUN: `show clock`')).toEqual([['show ip bgp summary', 'show ip bgp neighbors 10.0.0.2', 'router bgp 65001'], ['Neighbor V AS'], ['show clock']])
  })

  it('offers Run only for what the guard classified as a read; Insert for the rest', () => {
    const items = [sug('a', ['show ip bgp summary'], 'read'), sug('b', ['show ip bgp neighbors 10.0.0.2'], 'read'), sug('c', ['router bgp 65001'], 'config')]
    const rows = cardCommands(answer, items, { readOnly: false, connected: true })
    expect(rows).toEqual([
      { command: 'show ip bgp summary', insert: true, run: 'a', kind: 'read' },
      { command: 'show ip bgp neighbors 10.0.0.2', insert: true, run: 'b', kind: 'read' },
      { command: 'router bgp 65001', insert: true, kind: 'config' }
    ])
  })

  it('never offers Run without a classification from main (tool-calling run with no suggestions)', () => {
    const rows = cardCommands(answer, undefined, { readOnly: false, connected: true })
    expect(rows.every((r) => r.insert && !r.run)).toBe(true)
  })

  it('read-only mode: Insert only for reads, and Run still for reads', () => {
    const items = [sug('a', ['show ip bgp summary'], 'read'), sug('c', ['router bgp 65001'], 'config')]
    const rows = cardCommands(answer, items, { readOnly: true, connected: true })
    expect(rows.find((r) => r.command === 'show ip bgp summary')).toMatchObject({ insert: true, run: 'a' })
    expect(rows.find((r) => r.command === 'router bgp 65001')).toMatchObject({ insert: false, why: expect.stringMatching(/Read-only/) })
    // Unclassified lines are not inserted in read-only mode either.
    expect(cardCommands(answer, undefined, { readOnly: true, connected: true }).every((r) => !r.insert)).toBe(true)
  })

  it('blocked commands get neither, with the guard reason', () => {
    const rows = cardCommands('```cli\nreload\n```', [sug('x', ['reload'], 'blocked', 'denied by policy')], { readOnly: false, connected: true })
    expect(rows).toEqual([{ command: 'reload', insert: false, kind: 'blocked', why: 'denied by policy' }])
  })

  it('a disruptive exec command is Insert only, never Run', () => {
    const rows = cardCommands('```cli\nclear ip bgp *\n```', [sug('d', ['clear ip bgp *'], 'disruptive')], { readOnly: false, connected: true })
    expect(rows[0]).toMatchObject({ insert: true, kind: 'disruptive' })
    expect(rows[0]!.run).toBeUndefined()
  })

  it('nothing is offered without a connected terminal', () => {
    const rows = cardCommands(answer, [sug('a', ['show ip bgp summary'], 'read')], { readOnly: false, connected: false })
    expect(rows.every((r) => !r.insert && !r.run)).toBe(true)
  })

  it('dedupes, caps the rows, and falls back to main\'s list in suggest mode', () => {
    const many = '```cli\n' + Array.from({ length: 10 }, (_, i) => `show interface Gi0/${i}`).join('\n') + '\nshow interface Gi0/0\n```'
    expect(cardCommands(many, undefined, { readOnly: false, connected: true })).toHaveLength(MAX_ROWS)
    const plain = 'Run this:\n\n```\nshow clock\n```'
    expect(cardCommands(plain, [sug('s', ['show clock'], 'read')], { readOnly: false, connected: true })).toEqual([{ command: 'show clock', insert: true, run: 's', kind: 'read' }])
  })

  it('the finished answer drops its ```cli fences (they become rows) and keeps the rest', () => {
    const shown = withoutCliFences(answer)
    expect(shown).not.toContain('router bgp')
    expect(shown).toContain('The neighbor is down.')
    expect(shown).toContain('Neighbor V AS')
  })

  it('while streaming, an open ```cli fence stays out of the card too', () => {
    const intro = 'The neighbor is down.\n\n'
    expect(withoutCliFencesLive(intro + '```')).toBe('The neighbor is down.')
    expect(withoutCliFencesLive(intro + '```cl')).toBe('The neighbor is down.')
    expect(withoutCliFencesLive(intro + '```cli\nrouter bgp 65001\n nei')).toBe('The neighbor is down.')
    expect(withoutCliFencesLive(intro + '```\nNeighbor V AS')).toContain('Neighbor V AS')
    expect(withoutCliFencesLive(answer)).toBe(withoutCliFences(answer))
  })
})
