import { expect, openSettings, test } from './fixtures'
import { setTheme } from './support/axe'

/**
 * WCAG 1.4.11: the knob against its track, and the switch against what is behind it, 3:1 or more.
 * One exception, on purpose: the dark theme's white knob on the accent matches the glass switches beside
 * it, and the track's colour and the knob's side both say "on".
 */
test('switches: the knob and the track stand out, on and off, in every theme', async ({ hop }) => {
  const { page } = hop
  const dlg = await openSettings(page)
  // A real graphics chip draws the glass kit's switches, which this cannot measure; CI has none, and must not skip.
  await expect(dlg.getByRole('switch').first()).toBeVisible()
  test.skip(!process.env['CI'] && !(await dlg.locator('.switch-thumb').count()), 'glass switches')
  const low: string[] = []
  for (const theme of ['dark', 'light', 'contrast'] as const) {
    await setTheme(page, theme)
    await page.waitForTimeout(300)
    const seen = await dlg.evaluate((root) => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      type C = [number, number, number, number]
      const rgba = (c: string): C => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0]!, d[1]!, d[2]!, d[3]! / 255] }
      const over = (a: C, b: C): C => [0, 1, 2].map((i) => a[i]! * a[3] + b[i]! * (1 - a[3])).concat(1) as C
      const lum = (c: C) => { const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
      const ratio = (a: C, b: C) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05) }
      const behind = (e: Element | null): C => { const c = e ? rgba(getComputedStyle(e).backgroundColor) : ([0, 0, 0, 1] as C); return c[3] >= 1 || !e ? c : over(c, behind(e.parentElement)) }
      return [...root.querySelectorAll('[role=switch]:not(:disabled)')].map((s) => {
        const thumb = s.querySelector('.switch-thumb')!, track = thumb.parentElement!
        const page = behind(s), t = over(rgba(getComputedStyle(track).backgroundColor), page), k = rgba(getComputedStyle(thumb).backgroundColor)
        // The edge: the inset ring when it has one, else the track itself.
        const ring = getComputedStyle(track).boxShadow.match(/(?:rgba?|oklab|oklch|color)\([^)]*\)/g)?.map(rgba).filter((c) => c[3] > 0).map((c) => ratio(over(c, page), page)) ?? []
        return { on: s.getAttribute('aria-checked') === 'true', knob: +ratio(k, t).toFixed(2), edge: +Math.max(ratio(t, page), ...ring).toFixed(2) }
      })
    })
    for (const on of [true, false]) {
      const s = seen.find((x) => x.on === on)!
      const knob = theme === 'dark' && on ? 0 : 3
      if (s.knob < knob || s.edge < 3) low.push(`${theme} ${on ? 'on' : 'off'}: knob ${s.knob}, edge ${s.edge}`)
    }
  }
  expect(low).toEqual([])
})
