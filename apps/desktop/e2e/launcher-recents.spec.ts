import { MOD, expect, test } from './fixtures'

test('the launcher is one input plus recent sessions, not the saved list the tree shows (P1-6)', async ({ hop }) => {
  const { page } = hop
  const launcher = page.locator('[data-launcher]')
  const input = launcher.locator('input')
  await expect(input).toBeFocused()
  // Nothing connected yet: no list at rest, only the connection actions.
  await expect(launcher.locator('[data-launcher-group] h3')).toHaveText(['Connection actions'])
  await expect(launcher.getByRole('button', { name: /dist-eos1/ })).toHaveCount(0)
  // Typing still searches every saved session: the glass field grows into its results.
  await input.fill('dist')
  await expect(launcher.getByRole('option', { name: /dist-eos1/ })).toBeVisible()
  await expect(launcher.getByRole('option', { name: /dist-eos1/ })).toContainText('Sessions')

  // After a connection, an empty split's launcher lists it under Recent (at most five).
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+D`)
  const pane = page.locator('[data-launcher]')
  await expect(pane.locator('input')).toBeFocused()
  await expect(pane.locator('[cmdk-group-heading]').first()).toHaveText('Recent')
  await expect(pane.getByRole('option', { name: /^core-sw1\b/ })).toHaveCount(1)
  await expect(pane.getByRole('option', { name: /dist-eos1/ })).toHaveCount(0)
})
