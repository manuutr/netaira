import { describe, expect, it } from 'vitest'
import type { ChangePhase, ChangeUpdate } from '../src/shared/types'
import { decisionOpen } from '../src/renderer/src/features/ai/fold'
import type { Entry } from '../src/renderer/src/features/ai/store'

const card = (state: 'pending' | 'approved' | 'rejected' | 'expired', change?: Partial<ChangeUpdate>) =>
  ({ kind: 'proposal', id: 'p', commands: [], rationale: '', state, change }) as unknown as Entry

describe('decisionOpen: what keeps the model setup out of the way', () => {
  it('a waiting card is open; a rejected or expired one, and an approved command, are not', () => {
    expect(decisionOpen(card('pending'))).toBe(true)
    for (const s of ['rejected', 'expired', 'approved'] as const) expect(decisionOpen(card(s))).toBe(false)
    expect(decisionOpen({ kind: 'error', id: 'e', text: '' })).toBe(false)
  })
  it('an applied change is open until it ends', () => {
    const open: ChangePhase[] = ['applying', 'awaiting', 'confirming', 'rolling-back']
    const ended: ChangePhase[] = ['confirmed', 'rolled-back', 'expired', 'failed']
    for (const phase of open) expect(decisionOpen(card('approved', { phase }))).toBe(true)
    for (const phase of ended) expect(decisionOpen(card('approved', { phase }))).toBe(false)
  })
  it('state unknown is open only while it offers an action', () => {
    expect(decisionOpen(card('approved', { phase: 'unknown', actions: ['confirm'] }))).toBe(true)
    expect(decisionOpen(card('approved', { phase: 'unknown', actions: [] }))).toBe(false)
    expect(decisionOpen(card('approved', { phase: 'unknown' }))).toBe(false)
  })
})
