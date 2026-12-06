import { expect, MOD, test } from './fixtures'

/**
 * Adding a Meraki entry (preview): no address and no certificate, a region, an API key profile,
 * then organization and network. The host is fixed in code, so this stops before main reads the
 * organizations (that would reach Meraki's cloud); the read and save are covered by unit tests.
 */
test('the Meraki form asks for a region and key profile, not an address or certificate', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.credentials.save({ name: 'meraki-ro', username: 'meraki', kind: 'password', secret: 'not-a-real-key' }))
  await page.keyboard.press(`${MOD}+Comma`)
  await page.getByRole('tab', { name: 'Assistant' }).click()
  await page.getByRole('button', { name: 'Add controller…' }).click()
  const add = page.getByRole('region', { name: 'Add controller' })
  await add.getByRole('combobox', { name: 'Controller type' }).click()
  await page.getByRole('option', { name: 'Meraki' }).click()
  await expect(add.getByLabel('Address')).toHaveCount(0)
  await expect(add.getByRole('button', { name: 'Show certificate' })).toHaveCount(0)
  await expect(add.getByRole('combobox', { name: 'Meraki dashboard region' })).toHaveText(/api\.meraki\.com/)
  await expect(add.getByRole('button', { name: 'Read organizations' })).toBeDisabled()
  await add.getByLabel('Name').fill('meraki-branches')
  await add.getByRole('combobox', { name: 'Credential profile' }).click()
  await page.getByRole('option', { name: /meraki-ro/ }).click()
  await expect(add.getByRole('button', { name: 'Read organizations' })).toBeEnabled()
  await expect(add.getByRole('button', { name: 'Save' })).toBeDisabled()
  await expect(add).toContainText('It cannot list the organization')
  await add.screenshot({ path: test.info().outputPath('meraki-add.png') })
})
