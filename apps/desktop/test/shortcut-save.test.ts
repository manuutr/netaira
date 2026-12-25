import { beforeEach, describe, expect, it, vi } from 'vitest'

const set = vi.fn(async (_: unknown) => {})
vi.stubGlobal('window', { netaira: { keymap: { get: async () => ({ a: ['Ctrl+Alt+J'], b: ['Ctrl+Alt+J'] }), set } }, addEventListener: () => {} })
vi.mock('../src/renderer/src/lib/notify', () => ({ toast: { error: () => '' } }))
const { useKeymap } = await import('../src/renderer/src/lib/actions')
const keys = () => useKeymap.getState().overrides

describe('a shortcut that could not be saved', () => {
  beforeEach(async () => { set.mockReset(); set.mockResolvedValue(undefined); await useKeymap.getState().load() })

  it('two at once, both refused: both go back', async () => {
    const before = keys()
    set.mockRejectedValue(new Error('locked'))
    await Promise.all(['a', 'b'].map((id) => useKeymap.getState().setKeys(id, undefined)))
    expect(keys()).toEqual(before)
  })

  it('one saved, the next refused: only the next goes back', async () => {
    set.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('locked'))
    await Promise.all(['a', 'b'].map((id) => useKeymap.getState().setKeys(id, undefined)))
    expect(keys()).toEqual({ b: ['Ctrl+Alt+J'] })
  })
})
