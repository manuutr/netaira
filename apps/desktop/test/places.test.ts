import { describe, expect, it } from 'vitest'
import { folderLabel, folderOptions, placeOf } from '../src/renderer/src/lib/places'

const f = (id: string, name: string, parentId: string | null = null) => ({ id, name, parentId })
const s = (id: string, name: string, folderId: string | null, host = `10.0.0.${id}`) => ({ id, name, folderId, host })

describe('folderLabel: as much of the path as tells two folders apart', () => {
  const folders = [f('e', 'EMEA'), f('a', 'FRA1', 'e'), f('b', 'PAR1', 'e'), f('a1', 'Access', 'a'), f('b1', 'Access', 'b'), f('t', 'Access'), f('ab', 'Floor 1', 'a1'), f('bb', 'Floor 1', 'b1'), f('c', 'Core', 'a')]
  const of = (id: string) => folderLabel(folders.find((x) => x.id === id)!, folders)
  it('a name only one folder has stays short', () => expect(of('c')).toBe('Core'))
  it('the nearest parent that differs, not the whole path', () => {
    expect(of('a1')).toBe('FRA1 / Access')
    expect(of('b1')).toBe('PAR1 / Access')
    expect(of('t')).toBe('Access (top level)')
    expect(of('ab')).toBe('FRA1 / Access / Floor 1')
  })
  it('listed in the order they read', () => expect(folderOptions([f('2', 'PAR1'), f('3', 'Access', '1'), f('1', 'FRA1'), f('4', 'Access', '2')]).map((x) => x.label)).toEqual(['FRA1', 'FRA1 / Access', 'PAR1', 'PAR1 / Access']))
  it('no two labels are the same while the paths differ, and a loop of parents ends', () => {
    expect(new Set(folders.map((x) => folderLabel(x, folders))).size).toBe(folders.length)
    const loop = [f('x', 'A', 'y'), f('y', 'A', 'x')]
    expect(folderLabel(loop[0]!, loop)).toContain('A')
  })
  it('stays quick with thousands of folders of one name', () => {
    const many = Array.from({ length: 4000 }, (_, i) => [f(`p${i}`, `Site ${i}`), f(`c${i}`, 'Access', `p${i}`)]).flat()
    const t = performance.now()
    expect(many.map((x) => folderLabel(x, many)).at(-1)).toBe('Site 3999 / Access')
    expect(performance.now() - t).toBeLessThan(1000)
  })
})

describe('placeOf: only for a name two sessions have', () => {
  const folders = [f('a', 'FRA1'), f('b', 'PAR1')]
  const sessions = [s('1', 'sw1', 'a'), s('2', 'sw1', 'b'), s('3', 'sw2', 'a'), s('4', 'sw3', 'a'), s('5', 'sw3', 'a'), s('6', 'sw1', null)]
  const at = (id: string) => placeOf(id, sessions, folders)
  it('its folder; its address when they share that too', () => {
    expect([at('1'), at('2'), at('6')]).toEqual(['FRA1', 'PAR1', 'top level'])
    expect(at('3')).toBeUndefined()
    expect([at('4'), at('5')]).toEqual(['10.0.0.4', '10.0.0.5'])
    expect(at('gone')).toBeUndefined()
  })
})
