import { expect, MOD, test, waitForWorkspace } from './fixtures'

test('typing a session\'s exact name selects it in every list, not one that starts the same', async ({ hop }) => {
  const { page } = hop
  // Many similar names, stored before the exact one: with random ids, some used to win.
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    for (const name of ['c1-sw10', 'c1-sw11', 'c1-sw12', 'c1-sw13', 'c1-sw14', 'c1-sw1 (telnet)', 'c1-sw1']) await window.netaira.sessions.save({ ...rest, name })
  })
  await page.reload()
  await waitForWorkspace(page)
  const type = async (field: ReturnType<typeof page.locator>) => {
    await expect(field).toBeFocused()
    await page.keyboard.type('c1-sw1', { delay: 15 })
  }
  const first = page.getByRole('dialog').locator('[cmdk-item][data-selected=true]')

  await page.keyboard.press(`${MOD}+K`)
  await type(page.getByRole('combobox', { name: 'Command palette' }))
  await expect(first).toHaveText(/^c1-sw1 127/)
  await page.keyboard.press('Escape')

  await page.keyboard.press(`${MOD}+P`)
  await type(page.getByPlaceholder('Go to session…'))
  await expect(first).toHaveText(/^c1-sw1admin@/)
  await page.keyboard.press('Escape')

  await page.keyboard.press(`${MOD}+O`)
  await type(page.getByRole('textbox', { name: 'Quick connect' }))
  await expect(page.getByRole('group', { name: 'Saved sessions' }).getByRole('button').first()).toHaveText(/^c1-sw1admin@/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // An empty pane, and Enter: the device that opens is the one typed.
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Split right')
  await page.keyboard.press('Enter')
  await type(page.getByPlaceholder('Search sessions or enter user@host'))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'core-sw1 + c1-sw1', exact: true })).toBeVisible()
})
