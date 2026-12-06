import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

const setClipboard = (page: Page, text: string) =>
  page.evaluate((t) => (window as unknown as { __netairaTest: { clipboard: { set: (t: string) => void } } }).__netairaTest.clipboard.set(t), text)

const strip = (page: Page) => page.locator('[data-paste-progress]')

/**
 * Paste the test clipboard and confirm the preflight. This spec is about pacing, so it clicks Paste and
 * then puts the keyboard on the terminal itself (Esc must reach it): on the macOS runner the dialog's
 * focus hand-off raced the assertions. Preflight focus is covered by safety.spec and device-tools.spec.
 */
async function pasteLines(page: Page, text: string, n: number) {
  await setClipboard(page, text)
  await page.keyboard.press('Control+Shift+V')
  const ask = page.getByRole('dialog', { name: `Paste ${n} lines into core-sw1?` })
  await expect(ask).toBeVisible()
  await ask.getByRole('button', { name: 'Paste' }).click()
  await expect(ask).toBeHidden()
  const term = page.locator('.xterm-helper-textarea').first()
  await term.focus()
  await expect(term).toBeFocused()
}

test('paste pacing: lines go one by one in order with progress in the strip; Esc stops after the current line', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  // Main pushes the new pacing to open tabs at once (no reconnect).
  await page.evaluate(() => window.netaira.settings.update({ pasteLineDelayMs: 700 }))

  // 1. Four lines, 700 ms apart: in order, with "n of 4 lines sent" while it runs.
  const started = Date.now()
  await pasteLines(page, 'show clock\nshow terminal\nshow users\nshow history\n', 4)
  await expect(strip(page)).toContainText(/[0-3] of 4 lines sent/)
  await expect(strip(page)).toContainText('2 of 4 lines sent')
  await expect(page.getByRole('button', { name: /Stop paste/ })).toBeVisible()
  await expect(strip(page)).toBeHidden({ timeout: 10_000 })
  // Three gaps of 700 ms between four lines.
  expect(Date.now() - started).toBeGreaterThanOrEqual(3 * 700 - 300)
  await expect.poll(hop.termText).toMatch(/show clock[\s\S]*show terminal[\s\S]*show users[\s\S]*show history[\s\S]*core-sw1#\s*$/)

  // 2. Esc while it runs: the line being sent finishes, nothing after it goes, the terminal says so.
  await page.evaluate(() => window.netaira.settings.update({ pasteLineDelayMs: 1500 }))
  await pasteLines(page, 'show inventory\nshow arp\nshow cdp neighbors\nshow interfaces status\n', 4)
  await expect(strip(page)).toContainText('1 of 4 lines sent')
  await page.keyboard.press('Escape')
  await expect(strip(page)).toBeHidden()
  await expect.poll(hop.termText).toContain('Paste stopped: 1 of 4 lines sent.')
  await page.waitForTimeout(2000) // past the next line's 1.5 s delay
  const text = await hop.termText()
  expect(text).toContain('show inventory')
  expect(text).not.toMatch(/show arp|show cdp neighbors|show interfaces status/)

  // 3. Back to the default (0): the same paste goes at once, with no progress strip.
  await page.evaluate(() => window.netaira.settings.update({ pasteLineDelayMs: 0 }))
  await pasteLines(page, 'show clock\nshow users\n', 2)
  await expect.poll(hop.termText).toMatch(/Paste stopped[\s\S]*show clock[\s\S]*show users[\s\S]*core-sw1#\s*$/)
  await expect(strip(page)).toHaveCount(0)

  // 4. A per-session override paces this session although Settings say 0 (applied to the open tab).
  await page.evaluate(async () => {
    const h = window.netaira
    const s = (await h.sessions.list()).sessions.find((x) => x.name === 'core-sw1')!
    const store = await h.ux.overrides.get()
    await h.ux.overrides.set({ ...store, sessions: { ...store.sessions, [s.id]: { pasteLineDelayMs: 800 } } })
  })
  // Main pushes the override to the open tab asynchronously: give it a moment before pasting.
  await page.waitForTimeout(500)
  await pasteLines(page, 'show users\nshow history\n', 2)
  await expect(strip(page)).toContainText('1 of 2 lines sent')
  await expect(strip(page)).toBeHidden()
})
