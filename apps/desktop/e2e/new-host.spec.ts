import { expect, MOD, test, treeRow } from './fixtures'

test('a new host typed as user@host:port fills its fields, and one Enter after adding connects it', async ({ hop }) => {
  const { page, sims } = hop
  await page.keyboard.press(`${MOD}+N`)
  const form = page.getByRole('dialog', { name: 'New session' })
  await expect(form.getByLabel('Host', { exact: true })).toBeFocused()
  await page.keyboard.type(`admin@127.0.0.1:${sims.ios.port}`)
  await page.keyboard.press('Tab')
  await expect(form.getByLabel('Host', { exact: true })).toHaveValue('127.0.0.1')
  await expect(form.getByLabel('Port', { exact: true })).toHaveValue(String(sims.ios.port))
  await expect(form.getByLabel('Username', { exact: true })).toHaveValue('admin')
  await form.getByLabel('Name', { exact: true }).fill('edge-sw9')
  await page.keyboard.press('Enter')
  await expect(form).toHaveCount(0)
  await expect(treeRow(page, 'edge-sw9')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.getByRole('dialog', { name: /Sign in to/ }).locator('input').fill('admin')
  await page.keyboard.press('Enter')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
})
