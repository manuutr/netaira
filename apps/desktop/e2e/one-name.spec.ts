import { expect, MOD, test, waitForWorkspace } from './fixtures'

test('a command has the same name in the menu bar, the tab menu and the palette', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  const names = ['Files (SFTP/SCP)', 'Port forwarding', 'Back up config', 'Config backups', 'Run on many devices', 'Send to many devices']
  const has = async (role: 'menuitem' | 'option', name: string) => {
    const re = new RegExp('^' + name.replace(/[()]/g, '\\$&'))
    const item = role === 'menuitem' ? page.getByRole('menuitem', { name: re }).or(page.getByRole('menuitemcheckbox', { name: re })) : page.getByRole('option', { name: re })
    await expect(item.first(), `${role} ${name}`).toBeVisible()
  }
  // macOS has the native menu bar.
  if (process.platform !== 'darwin') {
    await page.getByRole('menuitem', { name: 'Session', exact: true }).first().click()
    for (const n of names) await has('menuitem', n)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  await page.getByRole('tab').first().click({ button: 'right' })
  for (const n of names) await has('menuitem', n)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await page.keyboard.press(`${MOD}+K`)
  for (const n of names) {
    await page.getByRole('combobox').fill('>' + n)
    await has('option', n)
  }
})

test('the palette still finds commands by the names they had', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  for (const [old, now] of [['sftp browser', 'Files (SFTP/SCP)'], ['port forwards', 'Port forwarding'], ['back up config now', 'Back up config'], ['config history', 'Config backups'], ['compare backups', 'Config backups'], ['config backups and diff', 'Config backups']] as const) {
    await page.getByRole('combobox').fill('>' + old)
    await expect(page.getByRole('option').filter({ hasText: now }).first(), old).toBeVisible()
  }
})

test('What left this machine: an empty log says so, also while it is read again', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox').fill('>What left')
  await page.getByRole('option', { name: /What left this machine/ }).first().click()
  const dlg = page.getByRole('dialog', { name: 'What left this machine' })
  await expect(dlg.getByText('Nothing has been sent to a model yet.')).toBeVisible()
  await expect(dlg.getByTestId('egress-payload')).toHaveCount(0)
  await hop.app.evaluate(({ ipcMain }) => {
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    const real = map.get('egress:search')!
    map.set('egress:search', async (...a) => { await new Promise((r) => setTimeout(r, 1000)); return real(...a) })
  })
  await dlg.getByRole('button', { name: 'Refresh' }).click()
  await page.waitForTimeout(300)
  await expect(dlg.getByTestId('egress-payload')).toHaveCount(0)
  await dlg.getByLabel('Search requests').fill('nothing-like-this')
  await expect(dlg.getByText('No request matches.')).toBeVisible()
})
