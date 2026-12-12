import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// app-region is inherited, so a popup rendered inside the title bar (the "+" menu) would inherit `drag` and
// Windows/macOS would hit-test it as the window caption: no hover, no clicks (1.9.4). e2e clicks skip that hit
// test, so this guards the rule that keeps every popup out of the drag region.
describe('popups never drag the window', () => {
  const css = readFileSync(join(__dirname, '../src/renderer/src/styles.css'), 'utf8')
  const rule = [...css.matchAll(/([^{}]+)\{([^{}]*app-region:\s*no-drag[^{}]*)\}/g)].find((m) => m[1]!.includes('[data-glass-popup]'))

  it('has a no-drag rule for popups', () => {
    expect(rule).toBeTruthy()
    expect(rule![2]).toMatch(/-webkit-app-region:\s*no-drag/)
  })

  it.each(['[data-glass-popup]', '[popover]', '[role=menu]', '[role=listbox]', '[role=dialog]'])('covers %s', (sel) => {
    expect(rule![1]).toContain(sel)
  })
})
