import { expect, MOD, test, waitForWorkspace } from './fixtures'

test('every command in the palette has an icon, not the stand-in', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  // Split and with text selected, so the commands for both are listed too.
  await page.keyboard.press(`${MOD}+D`)
  await page.locator('[data-launcher] input').fill('dist-eos1')
  await page.keyboard.press('Enter')
  await expect(page.locator('.xterm:visible')).toHaveCount(2)
  await expect.poll(hop.termText).toMatch(/dist-eos1#\s*$/)
  await page.locator('.xterm:visible').last().click({ button: 'right', position: { x: 200, y: 200 } })
  await page.getByRole('menuitem', { name: 'Select all' }).click()
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox').fill('>')
  await expect(page.getByRole('option', { name: 'Clear scrollback' })).toBeAttached()
  for (const name of ['Focus next pane', 'Explain selection']) await expect(page.getByRole('option', { name })).toBeAttached()
  const icons = await page.getByRole('option').evaluateAll((els) => els.map((e) => ({ name: e.textContent ?? '', icon: e.querySelector('svg')?.getAttribute('class') ?? '' })))
  expect(icons.length).toBeGreaterThan(60)
  expect(icons.filter((i) => !i.icon || /chevron-right|circle-help/.test(i.icon)).map((i) => i.name)).toEqual([])
})
