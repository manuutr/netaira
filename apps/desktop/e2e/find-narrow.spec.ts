import { expect, MOD, sizeWindow, test } from './fixtures'

test('Find fits its pane: the whole field shows in a narrow split', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1000, 660)
  await hop.connect('core-sw1')
  const bar = page.getByRole('search', { name: 'Find in scrollback' })
  const field = page.getByRole('textbox', { name: 'Find in scrollback' })
  await page.keyboard.press(`${MOD}+F`)
  await expect(field).toBeFocused()
  // With room: the field at its usual width, everything on one row.
  await expect.poll(async () => Math.round((await field.boundingBox())!.width)).toBeGreaterThan(195)
  expect((await bar.boundingBox())!.height).toBeLessThan(40)
  await page.keyboard.press('Escape')
  for (const panes of [2, 3]) {
    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill('>Split right')
    await page.keyboard.press('Enter')
    await expect(page.getByPlaceholder('Search sessions or enter user@host')).toBeFocused()
    await page.keyboard.type('core-sw1')
    await page.keyboard.press('Enter')
    await expect(page.locator('.xterm:visible')).toHaveCount(panes)
    await expect.poll(() => hop.termText()).toMatch(/core-sw1#\s*$/)
    await page.keyboard.press(`${MOD}+F`)
    await expect(field).toBeFocused()
    await expect
      .poll(async () => {
        const pane = await bar.evaluate((e) => e.parentElement!.getBoundingClientRect().toJSON() as DOMRect)
        const all = await bar.locator('input, button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect))
        return all.length === 6 && all[0]!.width >= 90 && all.every((r) => r.left >= pane.left && r.right <= pane.right)
      })
      .toBe(true)
    if (panes === 2) expect((await bar.boundingBox())!.height).toBeLessThan(40)
    await page.keyboard.type('core')
    await expect(bar).toContainText(/of/)
    await expect(bar.locator('..').getByRole('button', { name: 'Attach', exact: true })).toHaveCount(0) // a match is not a selection to attach
    await page.screenshot({ path: test.info().outputPath(`find-${panes}.png`) })
    await page.keyboard.press('Escape')
  }
})
