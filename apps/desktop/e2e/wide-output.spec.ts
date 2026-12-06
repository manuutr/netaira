import { expect, MOD, showSessions, sizeWindow, test } from './fixtures'

test('fixed-width table survives a narrow pane, wrap toggle and return to the wide pane', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show interfaces status\r')
  await expect.poll(hop.termText).toContain('Duplex')
  await showSessions(page)
  await sizeWindow(hop.app, page, 1000, 680)
  await page.keyboard.press(`${MOD}+I`)
  const grid = page.locator('.terminal-grid:visible')
  // Round 3: the panel narrowed the pane below the table, so it wraps (prompt and left edge in view)…
  const fit = page.getByRole('button', { name: 'Fit columns' })
  await expect(fit).toBeVisible()
  await expect.poll(() => grid.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  // …and Fit columns is one click away: the table keeps its columns and scrolls sideways.
  await fit.click()
  const wrap = page.getByRole('button', { name: /columns · Wrap/ })
  await expect(wrap).toBeVisible()
  await expect.poll(() => grid.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect.poll(hop.termText).toMatch(/Port[^\n]+Duplex[^\n]+Type/)
  await wrap.click()
  await expect(fit).toBeVisible()
  await expect.poll(() => grid.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await fit.click()
  await expect.poll(hop.termText).toMatch(/Port[^\n]+Duplex[^\n]+Type/)
  await page.keyboard.press(`${MOD}+I`)
  await sizeWindow(hop.app, page, 1440, 900)
  await expect(wrap).toBeHidden()
  await expect(fit).toBeHidden()
})

test('a long log line with double spaces is not kept as a table, so the canvas stays sharp', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  // FortiOS `execute log display` shape: one line, thousands of columns, double spaces inside.
  const line = Array.from({ length: 120 }, (_, i) => `date=2026-12-0${i % 9}  logid="0100044546"  type="event"`).join('  ')
  await page.keyboard.insertText(line)
  await expect.poll(hop.termText).toContain('logid="0100044546"')
  await page.waitForTimeout(300)
  // Before the fix this preserved thousands of columns and the WebGL canvas outgrew Chromium's limit.
  const cols = await page.getByRole('button', { name: /columns · Wrap/ }).textContent({ timeout: 500 }).catch(() => null)
  if (cols) expect(Number(cols.match(/\d+/)?.[0])).toBeLessThanOrEqual(512)
  const widths = await page.locator('.terminal-grid:visible canvas').evaluateAll((cs) => cs.map((c) => (c as HTMLCanvasElement).width))
  for (const w of widths) expect(w).toBeLessThanOrEqual(16_000)
  // A restore after minimize refits; it must not grow the grid either.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await page.waitForTimeout(300)
  await expect(page.getByRole('button', { name: /^\d{4,} columns/ })).toHaveCount(0)
})
