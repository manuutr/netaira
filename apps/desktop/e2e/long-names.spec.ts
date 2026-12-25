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

test('many tags: two whole rows and a count; the tag in the filter stays in view', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const tags = Array.from({ length: 14 }, (_, i) => `rack-${i + 1}`)
    await window.netaira.sessions.save({ ...sessions.find((s) => s.name === 'dist-eos1')!, tags })
  })
  await page.reload()
  await showSessions(page)
  const filter = page.getByRole('group', { name: 'Filter by tag' })
  const all = filter.getByRole('button', { name: 'Show all 14 tags' })
  // rack-2 before rack-10.
  await expect(filter.locator('[aria-pressed]')).toHaveText(Array.from({ length: 14 }, (_, i) => `rack-${i + 1}`))
  await all.click()
  await filter.getByRole('button', { name: 'rack-14', exact: true }).click()
  await expect(page.getByText('1 match', { exact: true })).toBeVisible()
  await filter.getByRole('button', { name: 'Show fewer' }).click()
  await expect(filter.locator('[aria-pressed]').first()).toHaveText('rack-14')
  await expect(filter.getByRole('button', { name: 'rack-14', exact: true })).toBeInViewport()
  await filter.getByRole('button', { name: 'Clear' }).click()
  await expect(filter.locator('[aria-pressed=true]')).toHaveCount(0)
})

test('too many devices: the dialogs say so where the devices would be, and the last picks go', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'dist-eos1')!
    for (let i = 0; i < 70; i++) await window.netaira.sessions.save({ ...rest, name: `leaf-${i}`, tags: i < 2 ? ['many', 'few'] : ['many'] })
  })
  await page.reload()
  await showSessions(page)
  // Go to session keeps its best match in view while the list gets shorter and longer.
  await page.keyboard.press(`${MOD}+P`)
  await page.keyboard.type('leaf-4', { delay: 20 })
  await expect(page.getByRole('option').first()).toBeInViewport()
  await expect(page.getByRole('option').first()).toContainText('leaf-4')
  await page.keyboard.press('Escape')

  await page.keyboard.press(`${MOD}+Shift+M`)
  const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
  await dlg.getByRole('textbox', { name: 'Show command' }).fill('show version')
  await dlg.getByRole('option', { name: '#few' }).click()
  await expect(dlg.getByTestId('multi-count')).toHaveText('2 devices')
  await dlg.getByRole('option', { name: '#many' }).click()
  await expect(dlg.getByRole('alert')).toHaveText(/^That is 70 devices; one run reaches at most 64/)
  await expect(dlg.getByText('No devices picked')).toHaveCount(0)
  await expect(dlg.getByText('leaf-1', { exact: true })).toHaveCount(1) // in the picker only
  await expect(dlg.getByRole('button', { name: /^Preview/ })).toBeDisabled()
  await dlg.getByRole('option', { name: '#many' }).click()
  await expect(dlg.getByTestId('multi-count')).toHaveText('2 devices')
  await expect(dlg.getByRole('alert')).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Check these devices')
  await page.keyboard.press('Enter')
  const check = page.getByRole('dialog', { name: 'Check these devices' })
  await check.getByRole('option', { name: '#many' }).click()
  await expect(check.getByRole('alert')).toHaveText(/^That is 70 devices; one check reads at most 32/)
})
