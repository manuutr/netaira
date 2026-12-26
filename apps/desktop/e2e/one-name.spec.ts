import { expect, MOD, test, waitForWorkspace } from './fixtures'

test('a command has the same name in the menu bar, the tab menu and the palette', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  const names = ['Files (SFTP/SCP)', 'Port forwarding', 'Back up config', 'Config backups']
  const has = async (role: 'menuitem' | 'option', name: string) => {
    const re = new RegExp('^' + name.replace(/[()]/g, '\\$&'))
    const item = role === 'menuitem' ? page.getByRole('menuitem', { name: re }).or(page.getByRole('menuitemcheckbox', { name: re })) : page.getByRole('option', { name: re })
    await expect(item.first(), `${role} ${name}`).toBeVisible()
  }
  await page.getByRole('menuitem', { name: 'Session', exact: true }).first().click()
  for (const n of names) await has('menuitem', n)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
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
