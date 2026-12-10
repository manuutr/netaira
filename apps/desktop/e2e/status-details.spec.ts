import { treeRow, expect, showSessions, sizeWindow, test } from './fixtures'

test('connection details, address copy and clearing an empty search', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  // G9: one Session item holds the mode, uptime and round trip, with the connection steps.
  await page.getByRole('button', { name: 'Session details, core-sw1' }).click()
  const pop = page.getByRole('dialog', { name: 'Session details, core-sw1' })
  await expect(pop).toContainText('Authenticated')
  // P2-3: what engineers reach for, once each: the address (click copies), platform, log path.
  await expect(pop.locator('[data-session-row=address]')).toContainText(/admin@127\.0\.0\.1:\d+/)
  await expect(pop.locator('[data-session-row=platform]')).toContainText('IOS-XE')
  await expect(pop).not.toContainText('UTF-8')
  await expect(pop.locator('[data-session-row=mode]')).toContainText('Privileged exec')
  await expect(pop.locator('[data-session-row=uptime]')).toContainText(/under a minute|\d+ min/)
  await expect(pop.locator('[data-session-row=rtt]')).toContainText('Round trip')
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
  // The device leads; the address is in the name and the tooltip, and a click still copies it.
  const copy = page.getByRole('button', { name: /, copy address / })
  await expect(copy).toHaveText('core-sw1')
  const address = (await copy.getAttribute('aria-label'))!.replace(/^.*, copy address /, '')
  expect(address).toMatch(/^admin@127\.0\.0\.1:\d+$/)
  // No always-on shortcut hint in the bar any more.
  await expect(page.locator('.status-bar')).not.toContainText('commands')
  await copy.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __netairaTest: { clipboard: { get(): string } } }).__netairaTest.clipboard.get())).toBe(address)
  await showSessions(page)
  await page.getByPlaceholder('Search', { exact: true }).fill('missing-device')
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(treeRow(page, 'core-sw1').first()).toBeVisible()
})

test('a crowded bar at 900 px still shows the whole read-only switch (G10)', async ({ hop }) => {
  const { app, page } = hop
  // Everything that can be on: a model, Local only, changes allowed, config mode.
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b', aiLocalOnly: true, aiReadOnly: false }), hop.llm.ollama.url)
  await page.reload()
  await hop.connect('core-sw1')
  await page.keyboard.type('configure terminal\r', { delay: 15 })
  await expect(page.locator('[data-cfg-badge]')).toBeVisible()
  await expect(page.getByTestId('local-only-status')).toBeVisible()
  const ctl = page.getByTestId('read-only-status')
  for (const width of [900, 760]) {
    await sizeWindow(app, page, width, 640)
    await expect(ctl).toHaveText('Changes allowed')
    const box = (await ctl.boundingBox())!
    const vw = await page.evaluate(() => innerWidth)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(vw)
    // Nothing covers it: the point at its centre is the switch itself.
    expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid=read-only-status]'), [box.x + box.width / 2, box.y + box.height / 2])).toBe(true)
  }
})

test("the pane strip's session details unfold from their button and one Escape folds them back", async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const info = page.getByRole('button', { name: 'Session details for core-sw1' })
  await info.click()
  const pop = page.getByRole('dialog', { name: /core-sw1/ })
  await expect(pop.locator('[data-session-row=address]')).toContainText(/admin@127\.0\.0\.1:\d+/)
  // Pressed while the glass is still settling: it closes all the same.
  await page.keyboard.press('Escape')
  await expect(pop).toHaveCount(0)
  await expect(info).toBeFocused()
})
