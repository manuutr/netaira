import { describe, expect, it } from 'vitest'
import { hiddenWithContext, MAX_HIDDEN, notHidden } from '../src/renderer/src/lib/gl-contexts'

describe('contexts of hidden terminals', () => {
  it('the longest hidden lets go first; one shown again or hidden anew is not the oldest', () => {
    const freed: string[] = []
    const hide = (id: string) => hiddenWithContext(id, () => freed.push(id))
    expect(MAX_HIDDEN).toBe(3)
    for (const id of ['a', 'b', 'c']) hide(id)
    expect(freed).toEqual([])
    hide('a')
    hide('d')
    expect(freed).toEqual(['b'])
    notHidden('c')
    hide('e')
    expect(freed).toEqual(['b'])
    hide('f')
    expect(freed).toEqual(['b', 'a'])
  })
})
