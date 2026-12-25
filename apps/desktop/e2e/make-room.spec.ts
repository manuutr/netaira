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
  await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Sessions hidden' })).toHaveCount(0)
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
  // Round 7: after the chip, a dot on the toggle still says the sessions were moved aside.
  await expect(toggle.locator('[data-room-aside]')).toBeVisible()
  await expect(toggle).toHaveAccessibleDescription('Hidden to make room')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(toggle.locator('[data-room-aside]')).toHaveCount(0)
})

test("a narrow window with a split and Aira open: the device panel wins over Aira, and the panes keep their room", async ({ hop }) => {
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
  // Two right panels would leave the terminal column far under 520 px: Aira, opened first, closes.
  await expect(assistant).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('region', { name: 'Device' })).toBeVisible()
  // Whether the sessions also step aside depends on the frame (Windows' is wider); either way
  // each pane ends well clear of the 110 px this fixed.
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

/**
 * Both right panels open, at a given window width, each panel at its default width. The window
 * first launches small, as on a CI runner's 1024 px screen: a panel laid out there scales with the
 * window, so the sizes are reset at the final width (Settings › Reset panel sizes).
 */
async function rightPanels(hop: Parameters<Parameters<typeof test>[2]>[0]['hop'], width: number, first: 'aira' | 'device') {
  const { app, page } = hop
  await sizeWindow(app, page, 1024, 768)
  await hop.connect('core-sw1')
  await sizeWindow(app, page, width, 900)
  const assistant = page.getByRole('button', { name: 'Toggle Aira' })
  const aside = page.getByRole('region', { name: 'Assistant' })
  const device = page.getByRole('region', { name: 'Device' })
  const px = (l: typeof device) => l.evaluate((e) => Math.round(e.getBoundingClientRect().width))
  const setAira = async (on: boolean) => {
    if (((await assistant.getAttribute('aria-pressed')) === 'true') !== on) await assistant.click()
    await expect(assistant).toHaveAttribute('aria-pressed', String(on))
  }
  const openDevice = async () => {
    await page.getByRole('button', { name: 'Show the device panel' }).first().click()
    await expect(device).toBeVisible()
  }
  await setAira(true)
  await page.evaluate(() => { localStorage.removeItem('hopline.panelSizes'); window.dispatchEvent(new Event('netaira:panel-sizes-reset')) })
  await expect.poll(async () => Math.abs((await px(aside)) - 380)).toBeLessThanOrEqual(8)
  await setAira(false)
  if (first === 'aira') {
    await setAira(true)
    await openDevice()
  } else {
    await openDevice()
    await setAira(true)
  }
  await page.waitForTimeout(1000)
  const aira = (await assistant.getAttribute('aria-pressed')) === 'true'
  const hasDevice = await device.isVisible()
  return {
    aira,
    device: hasDevice,
    sidebar: (await page.getByRole('button', { name: 'Toggle session sidebar' }).getAttribute('aria-pressed')) === 'true',
    column: await page.locator('[data-terminal-column]').evaluate((e) => Math.round(e.getBoundingClientRect().width)),
    airaPx: aira ? await px(aside) : 0,
    devicePx: hasDevice ? await px(device) : 0
  }
}

test('1280 px: Aira open, then the device panel: Aira steps aside and the room goes to the terminal', async ({ hop }) => {
  const r = await rightPanels(hop, 1280, 'aira')
  expect(r).toMatchObject({ aira: false, device: true, sidebar: true })
  // The device panel keeps its 360 px; it does not grow into Aira's place.
  expect(Math.abs(r.devicePx - 360)).toBeLessThanOrEqual(4)
  expect(r.column).toBeGreaterThanOrEqual(520)
})

test('1280 px: the device panel open, then Aira (Mod+I or the button): the device panel steps aside', async ({ hop }) => {
  const r = await rightPanels(hop, 1280, 'device')
  expect(r).toMatchObject({ aira: true, device: false, sidebar: true })
  expect(Math.abs(r.airaPx - 380)).toBeLessThanOrEqual(8)
  expect(r.column).toBeGreaterThanOrEqual(520)
})

test('1600 px: both right panels stay, the terminal is wide enough beside them', async ({ hop }) => {
  const r = await rightPanels(hop, 1600, 'aira')
  // Both stay only because the column keeps its 520 px (about 540 here).
  expect(r).toMatchObject({ aira: true, device: true, sidebar: true })
  expect(r.column).toBeGreaterThanOrEqual(520)
})

test('a squeezed window: the device panel opened last always shows, even when it had no room at first', async ({ hop }) => {
  const { app, page } = hop
  // As on a CI runner's 1024 px screen: Aira laid out small grows with the window, the sessions
  // stay, and with a split the terminal column has no room for the device panel's minimum.
  await sizeWindow(app, page, 1024, 768)
  await hop.connect('core-sw1')
  const assistant = page.getByRole('button', { name: 'Toggle Aira' })
  if ((await assistant.getAttribute('aria-pressed')) !== 'true') await assistant.click()
  await expect(assistant).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(500)
  const toggle = page.getByRole('button', { name: 'Toggle session sidebar' })
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  await sizeWindow(app, page, 1100, 800)
  await page.keyboard.press(`${MOD}+D`)
  const launcher = page.locator('[data-launcher] input')
  await expect(launcher).toBeFocused()
  await launcher.fill('dist-eos1')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(800)
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  // Aira wider (as a 1024 px launch scaled up leaves her): the column is then under the device
  // panel's 264 px plus the terminal's 160.
  const handle = await page.getByRole('separator', { name: 'Resize assistant panel' }).boundingBox()
  await page.mouse.move(handle!.x + handle!.width / 2, 400)
  await page.mouse.down()
  await page.mouse.move(handle!.x - 160, 400, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  const device = page.getByRole('region', { name: 'Device' })
  await expect(assistant).toHaveAttribute('aria-pressed', 'false')
  await expect(device).toBeVisible()
  await expect.poll(() => device.evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBeGreaterThanOrEqual(264)
})

for (const [button, region, wide, normal] of [['Toggle Aira', 'Assistant', 520, 380], ['Toggle session sidebar', 'Sessions', 330, 260]] as const) {
  test(`sizes reset while the ${region} panel is closed: it opens at its default width`, async ({ hop }) => {
    const { app, page } = hop
    await sizeWindow(app, page, 1440, 900)
    await page.evaluate(() => localStorage.setItem('hopline.panelSizes', JSON.stringify({ ai: 520, sidebar: 330 })))
    await page.reload()
    const toggle = page.getByRole('button', { name: button })
    const width = () => page.locator(`aside[aria-label="${region}"]`).evaluate((e) => e.getBoundingClientRect().width)
    if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
    await expect.poll(async () => Math.abs((await width()) - wide)).toBeLessThanOrEqual(8)
    await toggle.click()
    await expect.poll(width).toBeLessThan(20)
    await page.evaluate(() => { localStorage.removeItem('hopline.panelSizes'); window.dispatchEvent(new Event('netaira:panel-sizes-reset')) })
    await toggle.click()
    await expect.poll(async () => Math.abs((await width()) - normal)).toBeLessThanOrEqual(8)
  })
}

test('the window changes: side panels keep their width, give way for the terminal, and come back', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1440, 900)
  await page.evaluate(() => localStorage.setItem('hopline.panelSizes', JSON.stringify({ ai: 400, sidebar: 300 })))
  await page.reload()
  await hop.connect('core-sw1')
  const toggle = page.getByRole('button', { name: 'Toggle Aira' })
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  const px = (selector: string) => page.locator(selector).evaluate((e) => e.getBoundingClientRect().width)
  const off = async (sidebar: number, ai: number) => Math.max(Math.abs((await px('aside[aria-label="Sessions"]')) - sidebar), Math.abs((await px('aside[aria-label="Assistant"]')) - ai))
  await expect.poll(() => off(300, 400)).toBeLessThanOrEqual(3)
  await sizeWindow(app, page, 2200, 900)
  await expect.poll(() => off(300, 400)).toBeLessThanOrEqual(3)
  expect(await px('[data-terminal-column]')).toBeGreaterThan(1450)
  await sizeWindow(app, page, 1000, 900)
  await expect.poll(() => off(180, 300)).toBeLessThanOrEqual(3)
  await page.waitForTimeout(400)
  await sizeWindow(app, page, 1440, 900)
  await expect.poll(() => off(300, 400)).toBeLessThanOrEqual(3)
})

test('a width is yours only when you move the divider: mouse and keys are kept, a squeeze is not', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1440, 900)
  await page.evaluate(() => localStorage.setItem('hopline.panelSizes', JSON.stringify({ ai: 380, sidebar: 260 })))
  await page.reload()
  await hop.connect('core-sw1')
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('hopline.panelSizes') ?? '{}') as Record<string, number>)
  const px = (selector: string) => page.locator(selector).evaluate((e) => e.getBoundingClientRect().width)
  const [aira, sessions] = ['aside[aria-label="Assistant"]', 'aside[aria-label="Sessions"]']
  const toggle = async (name: string, on: boolean) => {
    const b = page.getByRole('button', { name })
    if (((await b.getAttribute('aria-pressed')) === 'true') !== on) await b.click()
    await expect(b).toHaveAttribute('aria-pressed', String(on))
    await page.waitForTimeout(500)
  }
  await toggle('Toggle Aira', true)

  // Narrow: squeezed, closed and opened again, the terminal keeps its room and nothing is saved.
  await sizeWindow(app, page, 1000, 900)
  await expect.poll(() => px(aira)).toBeLessThan(305)
  await toggle('Toggle Aira', false)
  await toggle('Toggle Aira', true)
  await toggle('Toggle session sidebar', false)
  await toggle('Toggle session sidebar', true)
  expect(await px('[data-terminal-column]')).toBeGreaterThan(495)
  expect(await saved()).toEqual({ ai: 380, sidebar: 260 })
  await sizeWindow(app, page, 1440, 900)
  await expect.poll(() => px(sessions)).toBeGreaterThan(257)

  // The mouse, then the keys. The other panel's width is not touched.
  const box = (await page.getByRole('separator', { name: 'Resize session sidebar' }).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, 500)
  await page.mouse.down()
  await page.mouse.move(box.x + 60, 500, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => Math.abs((await saved()).sidebar! - 320)).toBeLessThanOrEqual(4)
  expect((await saved()).ai).toBe(380)
  await page.getByRole('separator', { name: 'Resize assistant panel' }).press('Shift+ArrowLeft')
  await expect.poll(async () => Math.abs((await saved()).ai! - 476)).toBeLessThanOrEqual(3)
  // The sidebar again, right after Aira's: hers stays as the keys left it.
  const ai = (await saved()).ai
  await page.getByRole('separator', { name: 'Resize session sidebar' }).press('ArrowRight')
  await expect.poll(async () => Math.abs((await saved()).sidebar! - 336)).toBeLessThanOrEqual(4)
  expect((await saved()).ai).toBe(ai)
  await page.reload()
  await expect.poll(async () => Math.abs((await px(sessions)) - 336)).toBeLessThanOrEqual(4)
})
