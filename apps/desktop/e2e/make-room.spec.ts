import { MOD, expect, sizeWindow, test } from './fixtures'

/**
 * C11: on a laptop-width window, a split plus Aira's panel plus the device panel squeezed each
 * terminal to about 110 px. Opening a panel that leaves a pane under 300 px hides the sidebar,
 * and the toast gives it back.
 */
test('a narrow window: opening the device panel beside a split hides the sidebar, and Show brings it back', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1100, 800)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+D`)
  const launcher = page.locator('[data-launcher] input')
  await expect(launcher).toBeFocused()
  await launcher.fill('dist-eos1')
  await page.keyboard.press('Enter')
  const toggle = page.getByRole('button', { name: 'Toggle session sidebar' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  await expect(page.getByRole('region', { name: 'Device' })).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  const widths = () => page.locator('[data-terminal-column] .xterm').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width).filter((w) => w > 0))
  await expect.poll(async () => Math.min(...(await widths()))).toBeGreaterThan(200)

  await page.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
})

test("a narrow window: opening Aira's panel beside a split hides the sidebar too", async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1100, 800)
  await hop.connect('core-sw1')
  const assistant = page.getByRole('button', { name: 'Toggle Aira' })
  if ((await assistant.getAttribute('aria-pressed')) === 'true') await assistant.click()
  await expect(assistant).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press(`${MOD}+D`)
  const launcher = page.locator('[data-launcher] input')
  await expect(launcher).toBeFocused()
  await launcher.fill('dist-eos1')
  await page.keyboard.press('Enter')
  const toggle = page.getByRole('button', { name: 'Toggle session sidebar' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')

  await assistant.click()
  await expect(assistant).toHaveAttribute('aria-pressed', 'true')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByText('Sessions hidden to make room')).toBeVisible()
})

test("a narrow window with Aira open: the device panel also gives way to its minimum", async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1100, 800)
  await hop.connect('core-sw1')
  const assistant = page.getByRole('button', { name: 'Toggle Aira' })
  if ((await assistant.getAttribute('aria-pressed')) !== 'true') await assistant.click()
  await expect(assistant).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press(`${MOD}+D`)
  const launcher = page.locator('[data-launcher] input')
  await expect(launcher).toBeFocused()
  await launcher.fill('dist-eos1')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  await expect(page.getByRole('button', { name: 'Toggle session sidebar' })).toHaveAttribute('aria-pressed', 'false')
  // Hiding the sidebar alone leaves each pane about 155 px here; the device panel goes to 264 px.
  // Each pane then gets about 250 px on Linux and macOS and about 197 px on Windows (its window
  // frame and classic scrollbars take the rest); both are well clear of the 110 px this fixed.
  const device = page.getByRole('region', { name: 'Device' })
  await expect.poll(() => device.evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBeLessThan(300)
  const widths = () => page.locator('[data-terminal-column] .xterm').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width).filter((w) => w > 0))
  await expect.poll(async () => Math.min(...(await widths()))).toBeGreaterThan(180)
})

test('a narrow window with one terminal keeps the sidebar when Aira opens', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1100, 800)
  await hop.connect('core-sw1')
  const assistant = page.getByRole('button', { name: 'Toggle Aira' })
  if ((await assistant.getAttribute('aria-pressed')) === 'true') await assistant.click()
  await assistant.click()
  await expect(assistant).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(500)
  await expect(page.getByRole('button', { name: 'Toggle session sidebar' })).toHaveAttribute('aria-pressed', 'true')
})

test('a wide window keeps the sidebar when the device panel opens', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  await expect(page.getByRole('region', { name: 'Device' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Toggle session sidebar' })).toHaveAttribute('aria-pressed', 'true')
})
