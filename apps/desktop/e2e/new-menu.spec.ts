import { MOD, expect, test } from './fixtures'

/**
 * The title bar "+" menu: real items with their shortcuts, customised (hide and reorder) and kept
 * by main; a hidden item stays in the command palette. Plus the new default keys and empty states.
 */
test('the "+" menu starts things, shows shortcuts, and can be customised', async ({ hop }) => {
  const { page } = hop
  const plus = page.locator('[data-titlebar]').getByRole('button', { name: 'New', exact: true })
  await plus.click()
  const menu = page.getByRole('menu', { name: 'New' })
  await expect(menu).toBeVisible()
  // The menu sits inside the title bar's drag region in the DOM, and app-region is inherited: as `drag`
  // Windows and macOS hit-test it as the caption, so real clicks and hover never reach it (1.9.4).
  // Synthetic clicks skip that hit test, so check the computed value.
  for (const el of [menu, menu.getByRole('menuitem').first()])
    expect(await el.evaluate((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region') || getComputedStyle(e).getPropertyValue('app-region'))).toBe('no-drag')
  for (const label of ['New session…', 'Quick connect…', 'Serial console…', 'Fleet investigation…', 'Packet capture…', 'Open layout…', 'Workspace chat'])
    await expect(menu.getByRole('menuitem', { name: label })).toBeVisible()
  // Each item shows its own key (New session is Mod+N).
  await expect(menu.locator('[data-new-item="session.new"]')).toContainText(process.platform === 'darwin' ? '⌘N' : 'Ctrl+Shift+N')
  // Review F28: at most two long chords (Ctrl+Shift+Alt+…) beside the items; nothing is rebound.
  if (process.platform !== 'darwin') expect((await menu.getByRole('menuitem').allInnerTexts()).filter((t) => /Ctrl\+Shift\+Alt\+/.test(t))).toHaveLength(2)

  // Packet capture opens its dialog.
  await menu.getByRole('menuitem', { name: 'Packet capture…' }).click()
  await expect(page.getByRole('dialog', { name: /Packet capture/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // Hide Packet capture and move Open layout to the top.
  await plus.click()
  await page.getByRole('menuitem', { name: 'Customize this menu…' }).click()
  const dlg = page.getByRole('dialog', { name: 'Customize the + menu' })
  await dlg.locator('[data-customize-item="packets.open"] input[type=checkbox]').uncheck()
  for (let i = 0; i < 6; i++) {
    const up = dlg.getByRole('button', { name: 'Move Open layout up' })
    if (await up.isDisabled()) break
    await up.click()
  }
  await dlg.getByRole('button', { name: 'Done' }).click()

  await plus.click()
  await expect(menu.getByRole('menuitem', { name: 'Packet capture…' })).toHaveCount(0)
  await expect(menu.getByRole('menuitem').first()).toHaveText(/Open layout/)
  await page.keyboard.press('Escape')

  // Stored in main: a reload keeps it.
  await page.reload()
  await plus.click()
  await expect(menu.getByRole('menuitem').first()).toHaveText(/Open layout/)
  await expect(menu.getByRole('menuitem', { name: 'Packet capture…' })).toHaveCount(0)
  // Closed before the palette key: on the macOS runner an Escape right after the reload was lost,
  // and Mod+K then went to the open menu.
  await expect(async () => {
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden({ timeout: 1000 })
  }).toPass()

  // A hidden item is still in the palette.
  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('>Packet capture')
  await expect(page.getByRole('option', { name: /Packet capture/ })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('new default keys open layouts and the overview; empty states are one line with a key cap', async ({ hop }) => {
  const { page } = hop
  // Mod+Alt+O: Open layout. The empty state names what to do, without an icon.
  await page.keyboard.press(`${MOD}+Alt+KeyO`)
  const layouts = page.getByRole('dialog', { name: 'Layouts' })
  await expect(layouts).toBeVisible()
  await expect(layouts.locator('[data-empty-state]')).toContainText('No layouts yet.')
  await expect(layouts.locator('[data-empty-state] svg')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Launcher: a search with no match shows the shortcut for adding a host.
  const search = page.locator('[data-launcher] input').first()
  await search.fill('zzzz-nothing')
  const empty = page.locator('[data-launcher] [data-empty-state]')
  await expect(empty).toContainText('No saved session matches.')
  await expect(empty.locator('kbd')).toHaveText(process.platform === 'darwin' ? '⌘N' : 'Ctrl+Shift+N')
  await search.fill('')

  // Mod+Alt+1: the assistant's workspace chat, with honest starters.
  await page.keyboard.press(`${MOD}+Alt+Digit1`)
  const ws = page.getByRole('region', { name: 'Workspace conversation' })
  await expect(ws).toBeVisible()
  await expect(ws).not.toContainText('Log into')
  await expect(ws.getByRole('button', { name: 'Explain a protocol problem' })).toBeVisible()
})
