import { expect, MOD, test, treeRow } from './fixtures'

test('a background reconnect never takes the keyboard: its password question waits for its tab', async ({ hop }) => {
  const { page, sims } = hop
  const dialog = page.getByRole('dialog', { name: /Sign in to/ })
  // A quick connection has no saved password: every reconnect asks.
  await page.keyboard.press(`${MOD}+O`)
  await page.keyboard.type(`admin@127.0.0.1:${sims.ios.port}`)
  await page.keyboard.press('Enter')
  await dialog.locator('input').fill('admin')
  await page.keyboard.press('Enter')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await treeRow(page, 'dist-eos1').dblclick()
  await expect.poll(hop.termText).toMatch(/dist-eos1[#>]\s*$/)

  const logins: boolean[] = []
  sims.ios.events.on('auth', (e: { ok: boolean }) => logins.push(e.ok))
  await page.locator('.xterm:visible').first().click()
  sims.ios.faults.drop('close')
  const waiting = page.locator('[data-glyph=signin]').first()
  const command = 'show interfaces status | include connected'
  await page.keyboard.type(command, { delay: 60 })
  await expect(waiting).toBeVisible({ timeout: 15_000 })
  await expect(dialog).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect.poll(hop.termText).toContain(command)
  expect(logins).toEqual([])

  // Its tab focused: it asks there, and the password goes where it was asked.
  await page.getByRole('tab').first().click()
  await expect(dialog.locator('input')).toBeFocused()
  // And it keeps the keyboard: the terminal took it back a frame after its tab came forward.
  await page.waitForTimeout(500)
  await expect(dialog.locator('input')).toBeFocused()
  await page.keyboard.type('admin')
  await page.keyboard.press('Enter')
  await expect.poll(hop.termText).toMatch(/Reconnected after/)
  await expect(waiting).toHaveCount(0)
  expect(logins).toEqual([true])
})

test('a reconnect on the tab in front waits for a pause in another field too', async ({ hop }) => {
  const { page, sims } = hop
  const dialog = page.getByRole('dialog', { name: /Sign in to/ })
  await page.keyboard.press(`${MOD}+O`)
  await page.keyboard.type(`admin@127.0.0.1:${sims.ios.port}`)
  await page.keyboard.press('Enter')
  await dialog.locator('input').fill('admin')
  await page.keyboard.press('Enter')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  const search = page.getByRole('searchbox').or(page.getByPlaceholder('Search')).first()
  await search.click()
  sims.ios.faults.drop('close')
  // Typing goes on past the reconnect, which asks for the password after about a second.
  const text = 'a long question that must stay where it is typed, all of it'
  await page.keyboard.type(text, { delay: 70 })
  await expect(search).toHaveValue(text)
  // A pause: now it asks.
  await expect(dialog.locator('input')).toBeFocused({ timeout: 15_000 })
  await expect(dialog.locator('input')).toHaveValue('')
})
