import { expect, allowSoftwareGlass, MOD, test, waitForWorkspace } from './fixtures'
import type { Page } from '@playwright/test'

/** A busy machine: every animation frame comes this much later. The macOS runner of 2026-12-27 lost keys so. */
const lateFrames = (page: Page, ms: number) =>
  page.evaluate((ms) => {
    const now = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (cb) => window.setTimeout(() => now(cb), ms) as unknown as number
  }, ms)

test('frames come late: Run on many devices keeps every letter, and typing replaces the last command', async ({ hop }) => {
  const { page } = hop
  const box = page.getByRole('dialog').getByLabel('Show command')
  await hop.connect('core-sw1')
  await lateFrames(page, 300)
  for (const command of ['show version', 'show clock']) {
    await page.keyboard.press(`${MOD}+Shift+M`)
    await expect(box).toBeFocused()
    await page.keyboard.type(command, { delay: 40 })
    await page.waitForTimeout(500)
    await expect(box).toHaveValue(command)
    await page.keyboard.press('Escape')
    await expect(box).toHaveCount(0)
  }
})

test('frames come late: Find opened in a new pane keeps the keyboard', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await lateFrames(page, 1500)
  await page.getByRole('button', { name: 'Split right' }).first().click()
  await page.getByPlaceholder('Search sessions or enter user@host').click()
  await page.keyboard.type('core-sw1')
  await page.keyboard.press('Enter')
  await expect(page.locator('.xterm:visible')).toHaveCount(2)
  const field = page.getByRole('textbox', { name: 'Find in scrollback' })
  await page.keyboard.press(`${MOD}+F`)
  await expect(field).toBeFocused()
  await page.waitForTimeout(2000)
  await expect(field).toBeFocused()
  await page.keyboard.type('core')
  await page.keyboard.press('Escape')
  await expect(field).toHaveCount(0)
})

test('Escape before the focus is in an open list closes the list, not Settings', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await allowSoftwareGlass(page)
  await page.keyboard.press(`${MOD}+Comma`)
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('tab', { name: 'Assistant' }).click()
  const provider = dlg.getByRole('combobox', { name: 'Provider', exact: true })
  await provider.click()
  await expect(page.getByRole('option', { name: /OpenAI/ })).toBeVisible()
  // The open list hides the dialog from roles.
  await page.locator('[data-glass-host][aria-expanded=true]').evaluate((e) => (e as HTMLElement).focus())
  await page.keyboard.press('Escape')
  await expect(page.getByRole('option')).toHaveCount(0)
  await expect(dlg).toBeVisible()
  await expect(provider).toBeFocused()
})
