import { expect, sizeWindow, test } from './fixtures'

/** TerminalView's wholeRows: the fit addon alone counted the padding as room. */
test('the last row, with the prompt, is whole at every window height', async ({ hop }) => {
  const { app, page } = hop
  await hop.connect('core-sw1')
  const cut: string[] = []
  for (let h = 700; h < 726; h++) {
    await sizeWindow(app, page, 1200, h)
    await page.waitForTimeout(250)
    // Room below the last row: the padding (6 px), and never enough for one more row.
    const read = () => page.evaluate(() => {
      const host = document.querySelector<HTMLElement>('.terminal-grid')!
      return host.getBoundingClientRect().bottom - host.querySelector('.xterm-screen')!.getBoundingClientRect().bottom
    })
    // A busy machine fits late; a fit that never comes is a fault.
    let below = await read()
    for (let i = 0; i < 20 && (below < 5.5 || below > 27); i++) {
      await page.waitForTimeout(250)
      below = await read()
    }
    if (below < 5.5 || below > 27) cut.push(`${h}: ${below.toFixed(1)} px below the last row`)
  }
  expect(cut).toEqual([])
})

test('the last row is whole with the app zoomed, other font sizes and split terminals', async ({ hop }) => {
  const { app, page } = hop
  await hop.connect('core-sw1')
  const cut: string[] = []
  const look = async (what: string) => {
    await page.waitForTimeout(250)
    const read = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.terminal-grid')].filter((h) => h.offsetWidth).map((h) =>
      h.getBoundingClientRect().bottom - (h.offsetHeight - h.clientHeight) - h.querySelector('.xterm-screen')!.getBoundingClientRect().bottom))
    // A busy machine fits late (a zoom on the macOS runner); a fit that never comes is a fault.
    let below = await read()
    for (let i = 0; i < 20 && below.some((px) => px < 5); i++) {
      await page.waitForTimeout(250)
      below = await read()
    }
    for (const px of below) if (px < 5) cut.push(`${what}: ${px.toFixed(1)} px below the last row`)
    return below.length
  }
  /** The page's height is Playwright's, not the window's (fixtures.ts, sizeWindow). */
  const seen = new Set<number>()
  const height = async (h: number) => {
    await page.setViewportSize({ width: 1200, height: h })
    await page.waitForTimeout(100)
    seen.add(await page.evaluate(() => Math.round(innerHeight * devicePixelRatio)))
  }
  for (const [zoom, font] of [[1.25, 13], [1.5, 14], [1, 17]] as const) {
    await app.evaluate(({ BrowserWindow }, z) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(z), zoom)
    await page.evaluate((termFontSize) => window.netaira.settings.update({ termFontSize }), font)
    for (const h of [700, 703, 706, 709, 712, 715, 718, 721]) {
      await height(h)
      await look(`zoom ${zoom}, font ${font}, height ${h}`)
    }
  }
  expect(seen.size).toBeGreaterThan(7)
  await page.getByRole('button', { name: 'Split down' }).first().click()
  // The new pane asks which device to open; Enter takes the recent one.
  await expect(page.getByPlaceholder('Search sessions or enter user@host')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => look('split')).toBe(2)
  for (const h of [700, 703, 706, 709, 712, 715, 718, 721]) {
    await height(h)
    await look(`split, height ${h}`)
  }
  expect(cut).toEqual([])
})
