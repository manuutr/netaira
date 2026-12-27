import { describe, expect, it } from 'vitest'
import type { Session } from '@shared/types'
import { endpointOf } from '@shared/endpoint'
import { folderLabel, folderOptions, placeOf } from '../src/renderer/src/lib/places'

const f = (id: string, name: string, parentId: string | null = null) => ({ id, name, parentId })
const s = (id: string, name: string, folderId: string | null, host = `10.0.0.${id}`, port = 22, jump?: string[]) => ({ id, name, folderId, host, port, protocol: 'ssh', username: 'admin', options: jump ? { ssh: { jump } } : {} }) as unknown as Session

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
  it('listed as the sidebar has them: each under its parent, in the order set there', () => {
    expect(folderOptions([f('2', 'PAR1'), f('3', 'Access', '1'), f('1', 'FRA1'), f('4', 'Access', '2')]).map((x) => x.label)).toEqual(['PAR1', 'PAR1 / Access', 'FRA1', 'FRA1 / Access'])
    // A parent that is gone, or a loop of parents: still offered, once.
    expect(folderOptions([f('x', 'A', 'y'), f('y', 'B', 'x'), f('z', 'C', 'gone')]).map((x) => x.id).sort()).toEqual(['x', 'y', 'z'])
  })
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
  it('one console server: the port tells them apart, or the jump host', () => {
    const lines = [s('1', 'con', 'a', '10.0.0.5', 2001), s('2', 'con', 'a', '10.0.0.5', 2002), s('b', 'bastion', null), s('3', 'fw', 'a', '10.0.0.9'), s('4', 'fw', 'a', '10.0.0.9', 22, ['b'])]
    expect(lines.map((x) => placeOf(x.id, lines, folders))).toEqual(['10.0.0.5:2001', '10.0.0.5:2002', undefined, 'admin@10.0.0.9:22', 'admin@10.0.0.9:22 via bastion'])
  })
  it('two folders with the same path: the address', () => {
    const twins = [f('a', 'FRA1'), f('b', 'FRA1')]
    expect([s('1', 'sw1', 'a'), s('2', 'sw1', 'b')].map((x, _, all) => placeOf(x.id, all, twins))).toEqual(['10.0.0.1', '10.0.0.2'])
  })
  it('a tab still on the address from before an edit says that one', () => {
    const now = [s('1', 'sw1', 'a', '10.9.9.9')]
    expect(placeOf('1', now, folders, { endpoint: endpointOf(s('1', 'sw1', 'a')) })).toContain('10.0.0.1')
    expect(placeOf('1', now, folders, { endpoint: endpointOf(now[0]!) })).toBeUndefined()
  })
  it('stays quick with one name at thousands of sites', () => {
    const sites = Array.from({ length: 4000 }, (_, i) => f(`p${i}`, `Site ${i}`))
    const all = sites.map((x, i) => s(String(i), 'sw1', x.id))
    const t = performance.now()
    expect(all.map((x) => placeOf(x.id, all, sites)).at(-1)).toBe('Site 3999')
    expect(performance.now() - t).toBeLessThan(1000)
  })
})
