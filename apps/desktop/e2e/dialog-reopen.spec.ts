import { expect, MOD, test, waitForWorkspace } from './fixtures'

/**
 * The backdrop leaves the page before the dialog does. Reopened in between, the dialog was kept and
 * the backdrop was new, so it lay over the dialog: everything was dimmed and nothing took a click.
 */
test('a dialog opened again while it closes is in front of its backdrop, with the focus in it', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await page.addStyleTag({ content: ':root { --dur-dialog-exit: 3000ms !important; --dur-exit: 50ms !important; }' })
  const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
  const start = page.getByRole('button', { name: 'Show the device panel' })
  await start.focus()
  await page.keyboard.press(`${MOD}+M`)
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.bg-scrim')).toHaveCount(0)
  await expect(page.locator('.hop-dialog')).toHaveCount(1)
  await page.keyboard.press(`${MOD}+M`)
  await expect(page.locator('.hop-dialog')).toHaveCount(1)
  await expect(page.locator('.hop-dialog')).toHaveAttribute('data-state', 'open')
  await page.waitForTimeout(500)
  expect(await dlg.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  await dlg.getByRole('button', { name: 'Close', exact: true }).last().click({ timeout: 3000 })
  await expect(page.locator('.hop-dialog')).toHaveCount(0)
  // Back where the keyboard was before the first opening, not in the terminal.
  await expect(start).toBeFocused()
})

test('a dialog with a field that takes the focus gives it back where it was', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  const start = page.getByRole('button', { name: 'Show the device panel' })
  await start.focus()
  await page.keyboard.press(`${MOD}+M`)
  const field = page.getByRole('dialog', { name: 'Run on many devices' }).getByLabel('Show command')
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(start).toBeFocused()
  // From the terminal, back to the terminal.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.press(`${MOD}+M`)
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()
})
