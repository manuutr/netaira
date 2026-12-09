import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SPRINGS, describeSpring, springEasing } from '../src/renderer/src/design/spring'

// The tokens (springs, durations) live in styles/tokens.css; the reduced-motion rules in styles.css.
const css = ['styles/tokens.css', 'styles.css'].map((f) => readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', f), 'utf8')).join('\n')
const motionCss = readFileSync(join(__dirname, '..', 'src', 'renderer', 'src', 'styles', 'motion.css'), 'utf8')

describe('motion tokens (VISUAL-DIRECTION.md, Motion vocabulary)', () => {
  it('reduced motion stops every animation and lets only colour and opacity ease, both for the OS setting and the app setting', () => {
    const os = /@media \(prefers-reduced-motion: reduce\) \{\n  \*, \*::before, \*::after \{([\s\S]*?)\n  \}/.exec(css)?.[1] ?? ''
    const app = /\[data-reduce-motion\] \*, \[data-reduce-motion\] \*::before, \[data-reduce-motion\] \*::after \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    for (const block of [os, app]) {
      expect(block).toMatch(/animation:\s*none !important/)
      const props = /transition-property:\s*([^;]+?)\s*!important/.exec(block)?.[1] ?? ''
      expect(props.split(/,\s*/).sort()).toEqual(['background-color', 'border-color', 'color', 'fill', 'opacity', 'outline-color', 'stroke', 'text-decoration-color'])
      expect(block).not.toMatch(/0\.01ms/)
    }
    // Unlayered: an !important in @layer base would beat the cross-fade exceptions.
    const base = css.slice(css.indexOf('@layer base {'), css.indexOf('\n}\n', css.indexOf('@layer base {')))
    expect(base).not.toMatch(/prefers-reduced-motion/)
  })

  it('under reduced motion, surfaces that appear and leave cross-fade in 120 ms instead of moving', () => {
    for (const prefix of ['', '[data-reduce-motion] ']) {
      expect(css).toContain(`${prefix}:is(.hop-pop, .hop-fade):not([data-state=closed]) { animation: rm-fade-in var(--dur-fast) linear !important; }`)
      expect(css).toContain(`${prefix}:is(.hop-pop, .hop-fade)[data-state=closed] { animation: rm-fade-out var(--dur-exit) linear forwards !important; }`)
    }
    // From nothing, or from where an interrupted exit had got to (design/exit-from.ts, --enter-o).
    expect(css).toMatch(/@keyframes rm-fade-in \{ from \{ opacity: var\(--enter-o, 0\); \} \}/)
  })

  it('surface transitions use the micro, standard and large durations, plus the overlay set', () => {
    const durs = [...css.matchAll(/--dur-[a-z-]+:\s*(\d+)ms/g)].map((m) => Number(m[1]))
    expect(durs.length).toBeGreaterThanOrEqual(4)
    // 100 press and popover exit, 140 dialog exit, 150 popover entrance and scrim, 160 collapsible close.
    expect(new Set(durs)).toEqual(new Set([100, 120, 140, 150, 160, 200, 320]))
    for (const m of css.matchAll(/(?:fade|pop)-(?:in|out) (\d+)ms/g)) {
      expect(Number(m[1])).toBeGreaterThanOrEqual(120)
      expect(Number(m[1])).toBeLessThanOrEqual(320)
    }
  })

  it('the spring tokens are what design/spring.ts samples, and keep their damping and response', () => {
    for (const [name, spring] of Object.entries(SPRINGS)) {
      const { easing, duration } = springEasing(spring)
      expect(css, name).toContain(`--spring-${name}: ${easing};`)
      expect(css, name).toContain(`--spring-${name}-duration: ${duration}ms;`)
    }
    const r = (n: keyof typeof SPRINGS) => describeSpring(SPRINGS[n])
    expect(r('snappy').ratio).toBeCloseTo(1, 1)
    expect(r('snappy').response).toBeCloseTo(0.25, 2)
    expect(r('smooth').ratio).toBeCloseTo(1, 1)
    expect(r('smooth').response).toBeCloseTo(0.35, 2)
    expect(r('sheet').ratio).toBeCloseTo(0.9, 1)
    expect(r('sheet').response).toBeCloseTo(0.4, 2)
    expect(r('release').ratio).toBeCloseTo(0.8, 1)
    expect(r('release').response).toBeCloseTo(0.3, 2)
  })

  it('a spring easing starts at 0, ends at 1, and only the release spring overshoots past 0.5 %', () => {
    for (const name of Object.keys(SPRINGS) as (keyof typeof SPRINGS)[]) {
      const values = [...springEasing(name).easing.matchAll(/(-?\.?\d[\d.]*)(?: [\d.]+%)?(?:,|\))/g)].map((m) => Number(m[1]))
      expect(values[0]).toBe(0)
      expect(values.at(-1)).toBe(1)
      expect(Math.max(...values) > 1.005, name).toBe(name === 'release')
    }
  })

  it('nothing loops at rest: the connected dot is still, and only work indicators spin', () => {
    expect(css).toMatch(/\.connection-alive \{ animation: none; \}/)
    expect(css).not.toMatch(/@keyframes breathe/)
    // The one-shot connect ring, not a loop.
    expect(motionCss).toMatch(/\[data-burst\]::after \{[\s\S]*?animation: status-burst var\(--spring-smooth-duration\)[^;]*;/)
    expect(motionCss).not.toMatch(/status-burst[^;]*infinite/)
  })

  it('the dock and sidebar have no CSS keyframes left: their move is the spring in view-transition.ts', () => {
    expect(motionCss).not.toMatch(/vt-dock-in|vt-sidebar-in/)
    expect(motionCss).toMatch(/::view-transition-new\(hop-dock\):only-child[\s\S]*?\{ animation: none; \}/)
  })
})
