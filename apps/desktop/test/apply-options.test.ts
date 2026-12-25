import type { ITerminalOptions } from '@xterm/xterm'
import { expect, it } from 'vitest'
import { applyOptions } from '../src/renderer/src/features/terminal/theme'

it('applyOptions sets only the options that differ: an equal theme is not a change', () => {
  const set: string[] = []
  const options = new Proxy<ITerminalOptions>({ fontSize: 13, theme: { background: '#000' } }, { set: (o, k, v) => (set.push(String(k)), Reflect.set(o, k, v)) })
  applyOptions({ options }, { fontSize: 13, theme: { background: '#000' } })
  expect(set).toEqual([])
  applyOptions({ options }, { fontSize: 14, theme: { background: '#111' }, cursorBlink: true })
  expect(set).toEqual(['fontSize', 'theme', 'cursorBlink'])
  expect(options.theme).toEqual({ background: '#111' })
})
