import { MOD, expect, sizeWindow, test } from './fixtures'

/**
 * C11: on a laptop-width window, a split plus Aira's panel plus the device panel squeezed each
 * terminal to about 110 px. Opening a panel that leaves a pane under 300 px hides the sidebar,
 * and a chip beside the title bar's sidebar toggle gives it back (never a toast over the terminal).
 * Two right panels that leave the terminal column under 520 px: the one opened last wins.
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

  // Said beside the toggle, in the title bar; no toast over the terminal.
  const chip = page.locator('[data-titlebar] [data-make-room-chip]')
  await expect(chip).toHaveText(/Sessions hidden/)
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Sessions hidden' })).toHaveCount(0)
  await chip.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  // The sessions are back: the chip has gone with them.
  await expect(chip).toHaveCount(0)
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
  const chip = page.locator('[data-titlebar] [data-make-room-chip]')
  await expect(chip).toBeVisible()
  // It goes by itself after 6 s; the sidebar stays as it is.
  await expect(chip).toHaveCount(0, { timeout: 9000 })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
})

test("a narrow window with Aira open: the device panel wins over Aira, then gives way to its minimum", async ({ hop }) => {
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
  // Two right panels would leave the terminal column far under 520 px: Aira, opened first, closes.
  await expect(assistant).toHaveAttribute('aria-pressed', 'false')
  // Hiding the sidebar too leaves each pane under 300 px here; the device panel goes to 264 px.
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

/** Both right panels open, at a given window width: which ones are open, and the terminal column. */
async function rightPanels(hop: Parameters<Parameters<typeof test>[2]>[0]['hop'], width: number, first: 'aira' | 'device') {
  const { app, page } = hop
  await sizeWindow(app, page, width, 900)
  await hop.connect('core-sw1')
  const assistant = page.getByRole('button', { name: 'Toggle Aira' })
  const device = page.getByRole('region', { name: 'Device' })
  const setAira = async (on: boolean) => {
    if (((await assistant.getAttribute('aria-pressed')) === 'true') !== on) await assistant.click()
    await expect(assistant).toHaveAttribute('aria-pressed', String(on))
  }
  const openDevice = async () => {
    await page.getByRole('button', { name: 'Show the device panel' }).first().click()
    await expect(device).toBeVisible()
  }
  await setAira(false)
  // Each panel at its default width at this window size (Settings › Reset panel sizes).
  await page.evaluate(() => { localStorage.removeItem('hopline.panelSizes'); window.dispatchEvent(new Event('netaira:panel-sizes-reset')) })
  if (first === 'aira') {
    await setAira(true)
    await openDevice()
  } else {
    await openDevice()
    await setAira(true)
  }
  await page.waitForTimeout(800)
  return {
    aira: (await assistant.getAttribute('aria-pressed')) === 'true',
    device: await device.isVisible(),
    column: await page.locator('[data-terminal-column]').evaluate((e) => Math.round(e.getBoundingClientRect().width)),
    sidebar: (await page.getByRole('button', { name: 'Toggle session sidebar' }).getAttribute('aria-pressed')) === 'true'
  }
}

test('1280 px: Aira open, then the device panel: Aira steps aside, the terminal keeps its room', async ({ hop }) => {
  const r = await rightPanels(hop, 1280, 'aira')
  expect(r).toMatchObject({ aira: false, device: true, sidebar: true })
  // One right panel: about 500 px here, against well under 300 with both.
  expect(r.column).toBeGreaterThanOrEqual(400)
})

test('1280 px: the device panel open, then Aira (Mod+I or the button): the device panel steps aside', async ({ hop }) => {
  const r = await rightPanels(hop, 1280, 'device')
  expect(r).toMatchObject({ aira: true, device: false, sidebar: true })
  expect(r.column).toBeGreaterThanOrEqual(400)
})

test('1600 px: both right panels stay, the terminal is wide enough beside them', async ({ hop }) => {
  const r = await rightPanels(hop, 1600, 'aira')
  // Both stay only because the column keeps its 520 px (about 540 here).
  expect(r).toMatchObject({ aira: true, device: true, sidebar: true })
  expect(r.column).toBeGreaterThanOrEqual(520)
})
