import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '@shared/types'

/**
 * UX audit F16: "New conversation" hides the thread at once and offers Undo. Main forgets the
 * conversation only when the undo window ends, or before the tab's next run; Undo restores the
 * whole thread to the same tab and device, never anywhere else.
 */

const reset = vi.fn(async () => {})
const run = vi.fn(async () => ({ runId: 'run-2' }))
vi.stubGlobal('window', {
  netaira: { agent: { run, reset, onEvent: () => () => {}, cancel: async () => {}, decide: async () => {} }, workspaceChat: { onProgress: () => () => {} } },
  addEventListener: () => {},
  removeEventListener: () => {}
})
type ToastOpts = { id?: string; duration?: number; action?: { label: string; onClick: () => void }; onAutoClose?: () => void; onDismiss?: () => void }
const shown: { title: unknown; opts: ToastOpts }[] = []
const dismissed: unknown[] = []
vi.mock('../src/renderer/src/lib/notify', () => ({
  toast: Object.assign((title: unknown, opts: ToastOpts) => shown.push({ title, opts }), { dismiss: (id: unknown) => dismissed.push(id) })
}))

const { useUi } = await import('../src/renderer/src/store')
const { useAi, clearPending, CLEAR_UNDO_MS, wireAgentEvents } = await import('../src/renderer/src/features/ai/store')

const thread = () => ({
  entries: [
    { kind: 'user' as const, id: 'u1', text: 'why is bgp down?' },
    { kind: 'assistant' as const, id: 'a1', text: 'The peer is Idle.', thinking: '' }
  ],
  usage: { used: 10, budget: 100, inputTokens: 8, outputTokens: 2, costUsd: null },
  lastRun: { ms: 1200, steps: 1, entryId: 'a1' }
})

describe('new conversation with undo', () => {
  beforeEach(() => {
    reset.mockClear()
    run.mockClear()
    shown.length = 0
    dismissed.length = 0
    useUi.setState({ settings: { aiConfigured: true, hasApiKey: true } as Settings, tabs: [{ tabId: 't1', sessionId: 's1', title: 'core-sw1', state: 'connected' }, { tabId: 't2', sessionId: 's2', title: 'dist-eos1', state: 'connected' }] })
    useAi.setState({ byTab: { t1: thread(), t2: { entries: [{ kind: 'user', id: 'x', text: 'other device' }] } } })
  })

  it('hides the thread, keeps main\'s conversation, and Undo brings back exactly what was there', () => {
    const before = useAi.getState().byTab['t1']
    useAi.getState().clear('t1')
    expect(useAi.getState().byTab['t1']!.entries).toEqual([])
    expect(reset).not.toHaveBeenCalled()
    expect(shown).toHaveLength(1)
    expect(shown[0]!.title).toBe('Conversation cleared')
    expect(shown[0]!.opts).toMatchObject({ id: 'ai-clear:t1', duration: CLEAR_UNDO_MS, action: { label: 'Undo' } })
    expect(CLEAR_UNDO_MS).toBe(8000)

    shown[0]!.opts.action!.onClick()
    expect(useAi.getState().byTab['t1']).toBe(before)
    expect(clearPending('t1')).toBe(false)
    expect(reset).not.toHaveBeenCalled()
    // The other device's conversation was never touched.
    expect(useAi.getState().byTab['t2']!.entries).toHaveLength(1)
  })

  it('makes the clear final when the toast ends, so main forgets it', async () => {
    useAi.getState().clear('t1')
    shown[0]!.opts.onAutoClose!()
    await vi.waitFor(() => expect(reset).toHaveBeenCalledWith('t1'))
    expect(useAi.getState().undoClear('t1')).toBe(false)
    expect(useAi.getState().byTab['t1']!.entries).toEqual([])
  })

  it('forgets the old conversation in main before the next question is sent', async () => {
    useAi.getState().clear('t1')
    await useAi.getState().ask('t1', 'new question')
    expect(reset).toHaveBeenCalledWith('t1')
    expect(reset.mock.invocationCallOrder[0]!).toBeLessThan(run.mock.invocationCallOrder[0]!)
    expect(dismissed).toContain('ai-clear:t1')
    // Undo can no longer bring the old thread over the new one.
    expect(useAi.getState().undoClear('t1')).toBe(false)
    expect(useAi.getState().byTab['t1']!.entries.map((e) => e.id)).not.toContain('u1')
  })

  it('never restores into another device: a tab that now shows another session gets nothing back', () => {
    useAi.getState().clear('t1')
    useUi.setState({ tabs: [{ tabId: 't1', sessionId: 's9', title: 'other', state: 'connected' }] })
    expect(useAi.getState().undoClear('t1')).toBe(false)
    expect(useAi.getState().byTab['t1']!.entries).toEqual([])
    expect(reset).toHaveBeenCalledWith('t1')
  })

  it('a closed tab makes its clear final', async () => {
    wireAgentEvents()
    useAi.getState().clear('t1')
    useUi.setState({ tabs: [{ tabId: 't2', sessionId: 's2', title: 'dist-eos1', state: 'connected' }] })
    await vi.waitFor(() => expect(reset).toHaveBeenCalledWith('t1'))
    expect(clearPending('t1')).toBe(false)
  })

  it('does nothing while a run is on', () => {
    useAi.setState({ byTab: { t1: { ...thread(), runId: 'run-1' } } })
    useAi.getState().clear('t1')
    expect(useAi.getState().byTab['t1']!.entries).toHaveLength(2)
    expect(shown).toHaveLength(0)
  })
})
