import { expect, test } from './fixtures'

test('Clear scrollback with the vault locked: the saved history does not come back after unlocking', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.vault.setMode({ mode: 'master', password: 'correct horse battery 9' }))

  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Version[\s\S]*core-sw1#\s*$/)
  const id = await page.evaluate(async () => (await window.netaira.sessions.list()).sessions.find((s) => s.name === 'core-sw1')!.id)
  const saved = () => page.evaluate(async (id) => (await window.netaira.scrollback.load(id))?.data ?? null, id)
  await page.evaluate(async (id) => window.netaira.scrollback.save(id, 'an old Version line\r\n'), id)
  await expect.poll(saved).toContain('Version')

  await page.evaluate(() => window.netaira.vault.lock())
  await expect.poll(() => page.evaluate(async () => (await window.netaira.vault.status()).locked)).toBe(true)
  await page.locator('.xterm:visible').first().click({ button: 'right', position: { x: 300, y: 200 } })
  await page.getByRole('menuitem', { name: 'More', exact: true }).hover()
  await page.getByRole('menuitem', { name: 'Clear scrollback' }).click()
  await expect.poll(hop.termText).not.toContain('Version')
  await page.waitForTimeout(300)

  await page.evaluate(() => window.netaira.vault.unlock('correct horse battery 9'))
  await expect.poll(() => page.evaluate(async () => (await window.netaira.vault.status()).locked)).toBe(false)
  expect((await saved()) ?? '').not.toContain('Version')
})
