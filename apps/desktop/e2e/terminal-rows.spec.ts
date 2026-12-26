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
    const below = await page.evaluate(() => {
      const host = document.querySelector<HTMLElement>('.terminal-grid')!
      return host.getBoundingClientRect().bottom - host.querySelector('.xterm-screen')!.getBoundingClientRect().bottom
    })
    if (below < 5.5 || below > 27) cut.push(`${h}: ${below.toFixed(1)} px below the last row`)
  }
  expect(cut).toEqual([])
})
