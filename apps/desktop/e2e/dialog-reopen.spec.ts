import { expect, MOD, test, waitForWorkspace } from './fixtures'

/**
 * The backdrop leaves the page before the dialog does. Reopened in between, the dialog was kept and
 * the backdrop was new, so it lay over the dialog: everything was dimmed and nothing took a click.
 */
test('a dialog opened again while it closes is in front of its backdrop, with the focus in it', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await page.addStyleTag({ content: ':root { --dur-dialog-exit: 3000ms !important; --dur-exit: 50ms !important; }' })
  const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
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
  await expect(page.locator('.hop-dialog[data-state=open]')).toHaveCount(0)
})
