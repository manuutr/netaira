import { expect, test } from './fixtures'

test('the pane strip names the device’s own config mode; Authenticated as fades; read-only names its scope (ENGINEER-NATIVE P1-1, P1-2, P2-2)', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const strip = page.locator('[data-connection-strip]')
  await expect(strip).toContainText('Authenticated as admin')
  // The read-only switch is the app's automation scope, in neutral, never the session's mode.
  const ro = page.getByTestId('read-only-status')
  await expect(ro).toHaveText('Aira read-only')
  await expect(ro).not.toHaveClass(/text-accent|text-ok/)

  await page.keyboard.type('configure terminal\r', { delay: 15 })
  await expect(strip.locator('[data-strip-mode]')).toHaveText('config')
  await page.keyboard.type('interface gi1/0/2\r', { delay: 15 })
  await expect(strip.locator('[data-strip-mode]')).toHaveText('config-if')
  await expect(strip.locator('[data-strip-mode]')).toHaveClass(/text-warn/)
  // The connect step is news for a few seconds, then the strip is quiet.
  await expect(strip).not.toContainText('Authenticated as admin', { timeout: 10_000 })
  // The popover keeps it, with the address and the device's mode.
  await page.getByTestId('session-item').click()
  const pop = page.getByRole('dialog', { name: /Session.*details, core-sw1/ })
  await expect(pop.locator('[data-session-row=mode]')).toContainText('Configuration · config-if')
  await expect(pop.locator('[data-session-row=login]')).toContainText('Authenticated as admin')
  await page.keyboard.press('Escape')
  await page.locator('.xterm-helper-textarea').first().focus()
  await page.keyboard.type('end\r', { delay: 15 })
  await expect(strip.locator('[data-strip-mode]')).toHaveCount(0)
})
