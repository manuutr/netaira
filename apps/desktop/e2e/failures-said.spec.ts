import { expect, MOD, openSettings, test } from './fixtures'

test('an action or a button that fails says so, and a shortcut that was not saved goes back', async ({ hop }) => {
  const { app, page } = hop
  await app.evaluate(({ ipcMain }) => {
    for (const c of ['settings:update', 'keymap:set', 'mcp:revoke', 'sessions:saveFolder']) {
      ipcMain.removeHandler(c)
      ipcMain.handle(c, () => { throw new Error('database is locked') })
    }
  })
  const toast = (text: string) => page.locator('#toast-region').getByText(text)
  // From the palette: an action that handles nothing itself.
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Turn off output highlighting')
  await page.keyboard.press('Enter')
  await expect(toast('Could not run “Turn off output highlighting”')).toBeVisible()
  await expect(toast('database is locked').first()).toBeVisible()

  // A shortcut removed but not saved is still there.
  const dlg = await openSettings(page)
  await dlg.getByRole('tab', { name: 'Keyboard', exact: true }).click()
  await dlg.getByPlaceholder('Filter actions or keys').fill('split right')
  const remove = dlg.getByRole('button', { name: /^Remove shortcut for/ }).first()
  const name = (await remove.getAttribute('aria-label'))!
  await remove.click()
  await expect(toast('Could not save the shortcut')).toBeVisible()
  await expect(dlg.getByRole('button', { name, exact: true })).toBeVisible()
})

test('Esc while a form is saving leaves it open: a save that fails has its text and its reason', async ({ hop }) => {
  const { app, page } = hop
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('credentials:save')
    ipcMain.handle('credentials:save', async () => { await new Promise((r) => setTimeout(r, 900)); throw new Error('database is locked') })
  })
  const settings = await openSettings(page)
  await settings.getByRole('tab', { name: 'Credentials' }).click()
  await settings.getByRole('button', { name: /New profile|Add profile|New credential/ }).first().click()
  const form = page.getByRole('dialog', { name: 'New credential profile' })
  await form.locator('input').first().fill('lab admin')
  await form.getByRole('button', { name: 'Add profile' }).click()
  await page.keyboard.press('Escape')
  await expect(form.getByText('database is locked')).toBeVisible()
  await expect(form.locator('input').first()).toHaveValue('lab admin')
})
