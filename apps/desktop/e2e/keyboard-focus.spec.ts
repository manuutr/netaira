import { MOD, expect, openSettings, test } from './fixtures'

/** The keyboard always shows where it is, and every field says what it is for. */
test('the privacy questions show a focus ring', async ({ hop }) => {
  const { page } = hop
  const dlg = await openSettings(page)
  await dlg.getByRole('tab', { name: 'Updates & privacy' }).click()
  const first = dlg.getByRole('button', { name: 'What leaves this machine?' })
  await expect(first).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused({ timeout: 100 })
  }).toPass({ timeout: 10_000 })
  await expect(first).toHaveCSS('outline-style', 'solid')
})

test('a text prompt names its field after its question', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Save layout as')
  await page.keyboard.press('Enter')
  const field = page.getByRole('dialog').getByRole('textbox')
  await expect(field).toBeFocused()
  await expect(field).toHaveAccessibleName(/layout/i)
})
