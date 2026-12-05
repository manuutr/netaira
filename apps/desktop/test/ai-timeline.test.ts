import { describe, expect, it } from 'vitest'
import type { Entry } from '../src/renderer/src/features/ai/store'
import { groupSteps, keepsOpen, timelineSummary } from '../src/renderer/src/features/ai/timeline'

const step = (id: string, command: string, status: 'ok' | 'running' | 'blocked' | 'error' = 'ok', durationMs = 400): Extract<Entry, { kind: 'step' }> => ({ kind: 'step', id, command, status, cmdKind: 'read', durationMs })

describe('timelineSummary', () => {
  it('a controller step names the controller, not the tab device; mixed targets name none', () => {
    expect(timelineSummary([{ command: 'Cisco APIC endpoint', status: 'ok', cmdKind: 'read', target: 'apic-lab' }], 'core-sw1')).toBe('Read Cisco APIC endpoint on apic-lab')
    expect(timelineSummary([{ command: 'show ip route', status: 'ok', cmdKind: 'read' }, { command: 'Cisco APIC endpoint', status: 'ok', cmdKind: 'read', target: 'apic-lab' }], 'core-sw1')).toBe('Read 2 commands')
  })

  it('one read names the command and the device', () => expect(timelineSummary([step('a', 'show ip bgp summary')], 'core-sw1')).toBe('Read show ip bgp summary on core-sw1 · 0.4s'))
  it('several reads are counted, with their total time', () => expect(timelineSummary([step('a', 'show version'), step('b', 'show clock', 'ok', 800)], 'core-sw1')).toBe('Read 2 commands on core-sw1 · 1.2s'))
  it('a blocked or failed step is never counted in the summary', () => {
    expect(timelineSummary([step('a', 'show version'), step('b', 'reload', 'blocked')], 'R1')).toBe('Read show version on R1 · 0.4s')
    expect(timelineSummary([step('b', 'reload', 'blocked')], 'R1')).toBe('')
  })
  it('keepsOpen: only ok and running may fold', () => {
    expect(keepsOpen({ status: 'ok' })).toBe(false)
    expect(keepsOpen({ status: 'running' })).toBe(false)
    for (const s of ['blocked', 'refused', 'error', 'timeout', 'capped'] as const) expect(keepsOpen({ status: s })).toBe(true)
  })
})

describe('groupSteps', () => {
  const user: Entry = { kind: 'user', id: 'u', text: 'q' }
  const text: Entry = { kind: 'assistant', id: 't', text: 'Let me look.', thinking: '' }
  it('consecutive steps become one group; text between them starts a new one', () => {
    const items = groupSteps([user, step('a', 'x'), step('b', 'y'), text, step('c', 'z')], new Set())
    expect(items.map((i) => (i.kind === 'steps' ? i.steps.map((s) => s.id).join('+') : i.entry.id))).toEqual(['u', 'a+b', 't', 'c'])
    expect(items[1]!.index).toBe(1)
  })
  it('hidden steps (an approved card shows them) drop out', () => {
    const items = groupSteps([user, step('a', 'x'), step('b', 'y')], new Set(['a']))
    expect(items.map((i) => (i.kind === 'steps' ? i.steps.map((s) => s.id).join('+') : i.entry.id))).toEqual(['u', 'b'])
  })
})
