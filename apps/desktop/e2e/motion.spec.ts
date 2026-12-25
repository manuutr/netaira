import type { Page } from '@playwright/test'
import { MOD, expect, test } from './fixtures'

interface Motion { animations: string[]; transitions: string[]; scripted: string[][] }

/**
 * Record what starts moving from now on: CSS animations (by name), transitions (by property) and
 * Web Animations started from script (by the properties their keyframes move).
 */
const watch = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __motion: Motion }
    w.__motion = { animations: [], transitions: [], scripted: [] }
    document.addEventListener('transitionrun', (e) => w.__motion.transitions.push((e as TransitionEvent).propertyName), true)
    document.addEventListener('animationstart', (e) => w.__motion.animations.push((e as AnimationEvent).animationName), true)
    const animate = Element.prototype.animate
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
      const frames = Array.isArray(keyframes) ? keyframes : keyframes ? [keyframes] : []
      w.__motion.scripted.push([...new Set(frames.flatMap((f) => Object.keys(f)))].filter((k) => !['offset', 'easing', 'composite'].includes(k)))
      return animate.call(this, keyframes, options)
    }
  })
const seen = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __motion: Motion }
    return { ...w.__motion, running: document.getAnimations().filter((a) => a.playState === 'running').length }
  })

/** Open and close the surfaces that animate: the palette, a dialog, a menu, a side panel. */
async function exercise(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+K`)
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press(`${MOD}+Comma`)
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await expect(dlg).toBeVisible()
  // Hover a nav row (a colour transition when motion is allowed).
  await dlg.getByRole('tab', { name: 'Keyboard' }).hover()
  await dlg.getByRole('tab', { name: 'Keyboard' }).click()
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()
  await page.getByRole('treeitem', { name: /Lab \(simulator\)/ }).first().click({ button: 'right' })
  await expect(page.getByRole('menu')).toBeVisible()
  // Phase 6 surfaces: the overrides dialog from that menu, the Themes tab, the first-run steps.
  await page.getByRole('menuitem', { name: 'Overrides for this folder…' }).click()
  const ov = page.getByRole('dialog', { name: /Overrides for/ })
  await expect(ov).toBeVisible()
  await ov.locator('[data-override="termFontSize"]').getByRole('switch').click()
  await ov.getByRole('button', { name: 'Cancel' }).click() // Esc would ask: a value changed
  await expect(ov).toBeHidden()
  await page.keyboard.press(`${MOD}+Comma`)
  await dlg.getByRole('tab', { name: 'Themes and fonts' }).click()
  await expect(dlg.locator('[data-setting-key="themeLibrary"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()
  const steps = page.locator('[data-first-run]')
  if (await steps.isVisible()) await steps.getByRole('button', { name: 'Skip', exact: true }).click()
  await page.keyboard.press(`${MOD}+I`)
  await page.waitForTimeout(300)
}

test('reduced motion: the palette, a dialog, a menu and a panel only cross-fade (opacity and colour, nothing moves or loops)', async ({ hop }) => {
  const { page } = hop
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  await watch(page)
  await exercise(page)
  await page.waitForTimeout(300)
  const s = await seen(page)
  // The only keyframe animations are the 120 ms cross-fades, and they did run (not vacuous).
  expect(s.animations.filter((n) => n !== 'rm-fade-in' && n !== 'rm-fade-out')).toEqual([])
  expect(s.animations).toContain('rm-fade-in')
  // Transitions: colour and opacity only (a hover still eases), never a transform or a size.
  const colour = ['color', 'background-color', 'border-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'outline-color', 'text-decoration-color', 'fill', 'stroke', 'opacity']
  expect(s.transitions.filter((p) => !colour.includes(p))).toEqual([])
  // Script-driven motion (the dock's cross-fade, row fades): opacity only.
  expect(s.scripted.filter((keys) => keys.some((k) => k !== 'opacity'))).toEqual([])
  // Nothing is left running: no loop at rest.
  expect(s.running).toBe(0)
})

test('without reduced motion the same surfaces do animate, at the 120 and 200 ms chrome durations (the test above is not vacuous)', async ({ hop }) => {
  const { page } = hop
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await watch(page)
  await page.keyboard.press(`${MOD}+K`)
  const durations = await page.evaluate(() =>
    document.getAnimations().map((a) => Number((a.effect as KeyframeEffect | null)?.getTiming().duration ?? 0))
  )
  await page.keyboard.press('Escape')
  await exercise(page)
  const s = await seen(page)
  expect(s.animations.length + s.transitions.length).toBeGreaterThan(0)
  for (const d of durations) expect([120, 200]).toContain(d)
  // Moves, not only fades: the overlays scale and slide, the dock sweeps in on a clip.
  expect(s.transitions.some((p) => p === 'scale' || p === 'translate' || p === 'transform') || s.animations.some((n) => /popover-in|dialog-in|palette-in/.test(n))).toBe(true)
})

test('the tab indicator slides on the smooth spring and settles on the selected tab; reduced motion moves it at once', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await hop.connect('dist-eos1')
  const spring = await page.evaluate(() => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--spring-smooth-duration').trim()
    return parseFloat(v) * (v.endsWith('ms') ? 1 : 1000)
  })
  expect(spring).toBe(550)
  for (const [tabName, reduce] of [['core-sw1', false], ['dist-eos1', true]] as const) {
    await page.emulateMedia({ reducedMotion: reduce ? 'reduce' : 'no-preference' })
    const tab = page.getByRole('tab', { name: tabName, exact: true })
    const measurement = await tab.evaluate(async (button) => {
      ;(button as HTMLElement).click()
      await new Promise(requestAnimationFrame)
      const face = document.querySelector<HTMLElement>('[data-selection-face="tab"]')!
      const animation = face.getAnimations().find((a) => a.id === 'netaira-layout')
      const duration = Number(animation?.effect?.getTiming().duration ?? 0)
      const easing = String(animation?.effect?.getTiming().easing ?? '')
      await animation?.finished
      return { duration, easing, offset: Math.abs(face.getBoundingClientRect().top - button.getBoundingClientRect().top) }
    })
    expect(measurement.duration).toBe(reduce ? 0 : spring)
    if (!reduce) expect(measurement.easing).toMatch(/^linear\(/)
    expect(measurement.offset).toBeLessThanOrEqual(1)
  }
})

test('opening and closing Aira clips a connected terminal without animating layout dimensions', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const settled = () => page.evaluate(() => document.visibilityState === 'visible' && !document.documentElement.dataset.vt)
  await expect.poll(settled).toBe(true)
  const main = page.locator('[data-vt-main]')
  const width = (await main.boundingBox())!.width
  await watch(page)
  for (const count of [1, 2]) {
    await page.keyboard.press(`${MOD}+I`)
    await expect.poll(async () => (await seen(page)).scripted.filter((keys) => keys.includes('translate') && keys.includes('clipPath')).length).toBe(count)
    await expect.poll(settled).toBe(true)
  }
  for (const keys of (await seen(page)).scripted.filter((keys) => keys.includes('clipPath'))) {
    expect(keys).not.toContain('width')
    expect(keys).not.toContain('height')
  }
  // Within a pixel: Aira's divider (1 px) comes and goes, and the panels round in whole pixels.
  expect(Math.abs((await main.boundingBox())!.width - width)).toBeLessThan(1)
})

test('the assistant dock slides in as one spring motion pushing the terminal and, toggled mid-way, turns back from where it is', async ({ hop }) => {
  const { page } = hop
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const dock = page.locator('.assistant-dock')
  // The dock slides only in a visible window, and a toggle while another View Transition is
  // capturing joins that one instead of starting its own: wait for both before each first press.
  const settled = () => page.evaluate(() => document.visibilityState === 'visible' && !document.documentElement.dataset.vt)
  await expect.poll(settled).toBe(true)
  if ((await dock.getAttribute('data-shown')) === 'true') {
    await page.keyboard.press(`${MOD}+I`)
    await expect(dock).toHaveAttribute('data-shown', 'false')
    await expect.poll(settled).toBe(true)
  }
  type Move = { target: string; first: Keyframe; duration: number; progress: number }
  await page.evaluate(() => {
    const w = window as unknown as { __dock: Move[] }
    w.__dock = []
    // Hold the opening at 150 ms and the closing at 100 ms of their own clocks, so each toggle lands
    // mid-way however slow the runner is. Rate 0 keeps them 'running', which is what the app reads.
    const holdAt = [150, 100]
    const animate = Element.prototype.animate
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
      const o = typeof options === 'object' ? options : {}
      const target = o.pseudoElement?.includes('hop-dock') ? o.pseudoElement : o.id === 'hop-panel-live' ? 'live' : null
      const a = animate.call(this, keyframes, options)
      if (target && Array.isArray(keyframes)) {
        const at = holdAt.shift()
        if (at !== undefined) {
          a.currentTime = at
          a.playbackRate = 0
        }
        w.__dock.push({ target, first: keyframes[0]!, duration: Number(o.duration), progress: Number(a.effect?.getComputedTiming().progress) })
      }
      return a
    }
  })
  const moves = () => page.evaluate(() => (window as unknown as { __dock: Move[] }).__dock)
  // How far off its place the card starts, in % of its width (panelFrame: calc(X% + Ypx)).
  const hiddenAt = (m: Move) => Number(/calc\(([\d.-]+)%/.exec(String(m.first['transform']))?.[1])
  // Open, close while held at 150 ms, reopen while the close is held at 100 ms.
  await page.keyboard.press(`${MOD}+I`)
  await expect.poll(async () => (await moves()).length).toBe(1)
  await page.keyboard.press(`${MOD}+I`)
  await expect.poll(async () => (await moves()).length).toBe(2)
  await page.keyboard.press(`${MOD}+I`)
  await expect.poll(async () => (await moves()).length).toBe(3)
  const [opening, closing, reopening] = await moves()
  // Opening: the new image, from just past the window edge, on the smooth spring.
  expect(opening!.target).toBe('::view-transition-new(hop-dock)')
  expect(String(opening!.first['transform'])).toBe('translateX(calc(100.000% + 8.000px))')
  expect(opening!.duration).toBe(550)
  // Closing mid-way: the live panel was held where it was on screen and captured there, so the old
  // image starts in place (offset 0), not snapped fully open or closed.
  expect(closing!.target).toBe('::view-transition-old(hop-dock)')
  const openAtClose = opening!.progress
  expect(openAtClose).toBeGreaterThan(0.4)
  expect(hiddenAt(closing!)).toBe(0)
  // Reopening mid-close: the live panel slides back from where it was, with no new snapshot.
  expect(reopening!.target).toBe('live')
  expect(hiddenAt(reopening!)).toBeCloseTo((1 - openAtClose * (1 - closing!.progress)) * 100, 3)
  expect(hiddenAt(reopening!)).toBeGreaterThan((1 - openAtClose) * 100)
  expect(hiddenAt(reopening!)).toBeLessThan(100)
  await expect(dock).toHaveAttribute('data-shown', 'true')
  await expect.poll(() => dock.evaluate((el) => (el as HTMLElement).style.transform + '|' + el.getAnimations().length)).toBe('|0')
})

test('the preload marks the OS on <html> before the app runs (the font stack follows it)', async ({ hop }) => {
  const { page } = hop
  expect(await page.evaluate(() => document.documentElement.dataset.os)).toBe(process.platform)
  const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily)
  if (process.platform === 'darwin') expect(family).toMatch(/^-apple-system/)
  else if (process.platform === 'win32') expect(family).toMatch(/^"Segoe UI Variable Text"/)
  else expect(family).toMatch(/^"Inter Variable"/)
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFeatureSettings)).not.toMatch(/tnum/)
})

test('the motion primitives on the design page appear, grow, fold and cross-fade, then settle', async ({ hop }) => {
  const { page } = hop
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => { location.hash = '#/design' })
  const demo = page.locator('section', { hasText: 'Motion and controls' }).first()
  await demo.scrollIntoViewIfNeeded()
  const ids = () => page.evaluate(() => document.getAnimations().map((a) => a.id).filter(Boolean))

  // Presence: mounts and rises in; dismissed, it fades and unmounts.
  await demo.getByRole('button', { name: 'Show notice' }).click()
  await expect(demo.locator('[data-demo=presence]')).toBeVisible()
  await demo.getByRole('button', { name: 'Dismiss notice' }).click()
  await expect(demo.locator('[data-demo=presence]')).toHaveCount(0)

  // Auto height: the box glides to its content's height and ends exactly there.
  const box = demo.locator('[data-demo=auto-height]').locator('..')
  const before = await box.evaluate((el) => el.getBoundingClientRect().height)
  await demo.getByRole('button', { name: 'More lines' }).click()
  expect(await ids()).toContain('hop-auto-height')
  await expect.poll(async () => (await ids()).includes('hop-auto-height')).toBe(false)
  expect(await box.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(before + 10)

  // Disclosure: opens (aria-expanded, body shown), folds away again.
  const summary = demo.getByRole('button', { name: 'Advanced' })
  await summary.click()
  await expect(summary).toHaveAttribute('aria-expanded', 'true')
  await expect(demo.getByRole('textbox')).toBeVisible()
  await summary.click()
  await expect(summary).toHaveAttribute('aria-expanded', 'false')
  await expect(demo.getByRole('textbox')).toBeHidden()

  // CrossFade: the new words show at once, the old ones leave within the fade.
  await demo.getByRole('button', { name: 'Next state' }).click()
  await expect(demo.getByText('Connecting…')).toBeVisible()
  await expect(demo.getByText('Not connected')).toHaveCount(0)

  // Checkbox: a real checkbox; the label is the target.
  const agent = demo.getByRole('checkbox', { name: /Use my SSH agent/ })
  await expect(agent).toBeChecked()
  await demo.getByText('Use my SSH agent').click()
  await expect(agent).not.toBeChecked()

  // disabledReason: read through aria-describedby.
  await expect(demo.getByRole('button', { name: 'Add session' })).toHaveAccessibleDescription('Enter a host')
  // Nothing keeps running once it has settled.
  await expect.poll(async () => (await ids()).filter((id) => id.startsWith('hop-')).length).toBe(0)
})
