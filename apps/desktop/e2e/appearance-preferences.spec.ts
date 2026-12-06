import { expect, MOD, test } from './fixtures'

test('high contrast and reduced motion persist and reach an open terminal', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+Comma`)
  await page.getByRole('radio', { name: 'High contrast', exact: true }).click()
  await page.getByRole('switch', { name: 'Reduce motion', exact: true }).click()
  await page.getByRole('tab', { name: 'Themes and fonts', exact: true }).click()
  await page.getByRole('switch', { name: 'Font ligatures', exact: true }).click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', '')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __netairaTest: { options(): { cursorBlink: boolean } } }).__netairaTest.options().cursorBlink)).toBe(false)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')
  await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', '')
})

test('a quiet session stops its caret blinking; typing wakes it', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const caret = page.locator('.terminal-caret').first()
  await expect(caret).toBeAttached()
  // Five seconds with nothing typed or printed (caret.ts IDLE_MS).
  await expect(caret).toHaveAttribute('data-idle', '', { timeout: 9000 })
  await page.keyboard.press('Space')
  await expect(caret).not.toHaveAttribute('data-idle', '')
})
