import { MOD, allowSoftwareGlass, expect, showSessions, sizeWindow, test, treeRow } from './fixtures'

/** Real inventories have FQDNs: the name is what tells two devices apart, so it gives way last. */
const NAME = 'fra1-dc-core-switch-01.rack-b12.emea.corp.example.net'

test('long names: the switcher shows them whole; a narrow sidebar drops the platform badge first', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1100, 700)
  await page.evaluate(async (name) => {
    const { sessions } = await window.netaira.sessions.list()
    await window.netaira.sessions.save({ ...sessions.find((s) => s.name === 'dist-eos1')!, name, host: 'fra1-dc-core-switch-01.rack-b12.emea.corp.example.net' })
  }, NAME)
  await page.reload()
  await showSessions(page)
  const row = treeRow(page, NAME)
  await expect(row).toBeVisible()
  await expect(row.locator('.platform-chip')).toBeHidden()
  await page.keyboard.press(`${MOD}+P`)
  const name = page.getByRole('dialog').getByRole('option', { name: new RegExp(NAME) }).locator('span', { hasText: NAME }).first()
  await expect(name).toBeVisible()
  expect(await name.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
})

test('with glass on, an override switch does not touch the value beside it', async ({ hop }) => {
  const { page } = hop
  await allowSoftwareGlass(page)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Overrides for this session')
  await page.keyboard.press('Enter')
  const row = page.getByRole('dialog').locator('[data-override]').first()
  const sw = row.locator('[data-glass-toggle]')
  await expect(sw).toBeVisible()
  const gap = await row.evaluate((r) => r.children[2]!.getBoundingClientRect().left - r.querySelector('[data-glass-toggle] canvas, [data-glass-toggle] [role=switch]')!.getBoundingClientRect().right)
  expect(gap).toBeGreaterThan(4)
})
