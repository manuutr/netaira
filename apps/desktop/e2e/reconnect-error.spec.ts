import { expect, test } from './fixtures'

test('Reconnect that fails says so in the same words from the tab menu and the palette', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await hop.app.evaluate(({ ipcMain }) => {
    let n = 0
    ipcMain.removeHandler('term:reconnect')
    ipcMain.handle('term:reconnect', () => { throw new TypeError(`No answer, try ${++n}.`) })
  })
  const notices = page.getByRole('region', { name: 'Notifications' }).getByRole('listitem')
  const failed = (n: number) => notices.filter({ hasText: 'Could not reconnect to core-sw1' }).filter({ hasText: `No answer, try ${n}.` })

  await page.getByRole('tab').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reconnect', exact: true }).click()
  await expect(failed(1)).toBeVisible()

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K')
  await page.getByRole('combobox').fill('Reconnect')
  await page.getByRole('option', { name: /^Reconnect/ }).first().click()
  await expect(failed(2)).toBeVisible()
  await expect(notices.filter({ hasText: /invoking|TypeError/ })).toHaveCount(0)
})
