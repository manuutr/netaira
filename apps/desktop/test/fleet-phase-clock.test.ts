import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FleetEvent } from '@shared/fleet'
import { applyFleetEvent, useFleet } from '../src/renderer/src/features/fleet/store'

/**
 * The fleet answer's status line counts its own phase (waiting, merging, writing). The phase start
 * is run state, not view state, so a dialog reopened mid-run shows the phase's time, not the run's.
 */
const ev = (e: Record<string, unknown>) => applyFleetEvent({ runId: 'r1', ...e } as unknown as FleetEvent)

describe('fleet answer phase clock', () => {
  afterEach(() => vi.useRealTimers())

  it('restarts on each phase change, survives a remount, and clears when the run ends', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    useFleet.setState({ status: 'starting', runId: 'r1', lanes: [], answer: '', phase: null })
    ev({ type: 'run', status: 'running', startedAt: 1_000_000, budget: { tokens: 400_000 }, devices: [{ name: 'core-sw1', platform: 'iosxe', excluded: false }, { name: 'edge-r1', platform: 'iosxe', excluded: false }] })
    ev({ type: 'lane', lane: 'core-sw1', status: 'running' })
    ev({ type: 'lane', lane: 'edge-r1', status: 'running' })
    expect(useFleet.getState().phase).toEqual({ key: 'waiting', since: 1_000_000 })

    // One device finishes: still waiting (on fewer devices), the clock keeps going.
    vi.advanceTimersByTime(4000)
    ev({ type: 'lane', lane: 'core-sw1', status: 'found' })
    expect(useFleet.getState().phase).toEqual({ key: 'waiting', since: 1_000_000 })

    vi.advanceTimersByTime(3000)
    ev({ type: 'lane', lane: 'edge-r1', status: 'not_found' })
    expect(useFleet.getState().phase).toEqual({ key: 'merging', since: 1_007_000 })

    vi.advanceTimersByTime(2000)
    ev({ type: 'text', text: 'BGP to ' })
    ev({ type: 'text', text: '10.0.0.2 is Idle.' })
    expect(useFleet.getState().phase).toEqual({ key: 'writing', since: 1_009_000 })

    ev({ type: 'run', status: 'done' })
    expect(useFleet.getState().phase).toBeNull()
  })
})
