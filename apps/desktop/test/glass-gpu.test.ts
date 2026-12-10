import { readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isKitContext } from '../src/renderer/src/design/glass-gpu'

/**
 * design/glass-gpu.ts refuses WebGL2 to the Liquid Glass kit on software WebGL by the options the kit
 * passes. That only holds while every kit renderer asks for `premultipliedAlpha: true` and xterm's
 * WebGL renderer never does: re-check both after vendoring a new kit or updating xterm.
 */
const kit = join(__dirname, '../src/renderer/src/components/liquid-glass')
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx?$/.test(f) ? [join(dir, f)] : []))

describe('the glass GPU gate', () => {
  it('matches every WebGL2 context the kit asks for', () => {
    const calls = files(kit).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/getContext\(\s*['"]webgl2['"]\s*,\s*\{([^}]*)\}/g)].map((m) => ({ f, opts: m[1] ?? '' })))
    expect(calls.length).toBeGreaterThanOrEqual(4)
    for (const c of calls) expect(c.opts, c.f).toMatch(/premultipliedAlpha:\s*true/)
    // No other way into WebGL2 in the kit (a variable for the options would escape the check above).
    const all = files(kit).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/getContext\(\s*['"]webgl2['"]/g)])
    expect(all.length).toBe(calls.length)
  })

  it("never matches xterm's WebGL renderer", () => {
    const req = createRequire(import.meta.url)
    const src = readFileSync(req.resolve('@xterm/addon-webgl'), 'utf8')
    expect(src).toContain('getContext("webgl2"')
    expect(src).not.toMatch(/premultipliedAlpha:\s*(!0|true)/)
  })

  it('reads the options', () => {
    expect(isKitContext('webgl2', { alpha: true, premultipliedAlpha: true })).toBe(true)
    expect(isKitContext('webgl2', { antialias: false, depth: false, preserveDrawingBuffer: true })).toBe(false)
    expect(isKitContext('webgl2', undefined)).toBe(false)
    expect(isKitContext('2d', { premultipliedAlpha: true })).toBe(false)
  })
})
