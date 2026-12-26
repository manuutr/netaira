import { expect, MOD, test, waitForWorkspace } from './fixtures'

test('every command in the palette has an icon of its own, not the stand-in', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox').fill('>')
  await expect(page.getByRole('option', { name: 'Clear scrollback' })).toBeAttached()
  const icons = await page.getByRole('option').evaluateAll((els) => els.map((e) => ({ name: e.textContent ?? '', icon: e.querySelector('svg')?.getAttribute('class') ?? '' })))
  expect(icons.length).toBeGreaterThan(60)
  expect(icons.filter((i) => !i.icon || /chevron-right|circle-help/.test(i.icon)).map((i) => i.name)).toEqual([])
})
