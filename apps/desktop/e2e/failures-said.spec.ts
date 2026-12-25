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
