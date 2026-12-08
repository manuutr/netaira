import type { Page } from '@playwright/test'
import type { Terminal } from '@xterm/xterm'
import { expect, test } from './fixtures'
import { axeCheck } from './support/axe'

/**
 * engineer-daily-gaps E3: a traceroute or ping block gets a local, deterministic reading. The
 * simulator's IOS device answers `traceroute 198.51.100.7` with a rate-limited hop 3 and an ECMP
 * hop 4, and `ping 198.51.100.9` with `!.!!.` (packages/simulator/src/probe-paths.ts).
 */
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'
const atPrompt = /core-sw1#\s*$/

/** The longest text (in pixels from the pane's left) of the terminal rows a box spans. */
async function textRightEdge(page: Page, box: { y: number; height: number }): Promise<number> {
  return page.evaluate(({ y, height }) => {
    const term = (window as unknown as { __netairaTest: { raw: () => Terminal } }).__netairaTest.raw()
    const rect = term.element!.querySelector('.xterm-screen')!.getBoundingClientRect()
    const rowH = rect.height / term.rows
    const colW = rect.width / term.cols
    let cols = 0
    for (let r = 0; r < term.rows; r++) {
      const top = rect.top + r * rowH
      if (top + rowH <= y + 1 || top >= y + height - 1) continue
      cols = Math.max(cols, term.buffer.active.getLine(term.buffer.active.viewportY + r)?.translateToString(true).length ?? 0)
    }
    return rect.left + cols * colW
  }, box)
}

test('traceroute and ping blocks are read in words, without a hover, and never cover the output', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  // Park the pointer off the terminal: the note must show for the latest block without a hover.
  await page.mouse.move(2, 2)

  await page.keyboard.type('traceroute 198.51.100.7\r')
  await expect.poll(hop.termText, { timeout: 20_000 }).toMatch(/198\.51\.100\.7 9 msec 9 msec 10 msec[\s\S]*core-sw1#\s*$/)
  const note = page.getByRole('note', { name: 'Traceroute reading: traceroute 198.51.100.7' })
  await expect(note).toBeVisible()
  await expect(note).toContainText("Hop 3 doesn't answer every probe, but later hops do: usually ICMP rate limiting on hop 3, not loss through it.")
  await expect(note).toContainText('Hop 4 answers from 198.51.100.65 and 198.51.100.69: equal-cost paths (ECMP).')
  // Text, not colour only: each line carries its words; the dot is decoration.
  await expect(note.locator('p[data-kind=rate-limit]')).toHaveAttribute('data-tone', 'neutral')
  const box = (await note.boundingBox())!
  expect(box.x).toBeGreaterThan(await textRightEdge(page, box))
  // Nothing went to the device for the reading.
  expect(await hop.termText()).toMatch(atPrompt)

  await page.keyboard.type('ping 198.51.100.9\r')
  await expect.poll(hop.termText, { timeout: 20_000 }).toMatch(/Success rate is 60 percent \(3\/5\)[\s\S]*core-sw1#\s*$/)
  const ping = page.getByRole('note', { name: 'Ping reading: ping 198.51.100.9' })
  await expect(ping).toHaveText(/3 of 5 replies \(60%\); the 2nd and 5th timed out · min\/avg\/max 1\/2\/4 ms\./)
  await expect(ping.locator('p')).toHaveAttribute('data-tone', 'warn')
  // One note per terminal: the latest block's.
  await expect(page.getByTestId('block-reading')).toHaveCount(1)
  const pingBox = (await ping.boundingBox())!
  expect(pingBox.x).toBeGreaterThan(await textRightEdge(page, pingBox))
  // Contrast and roles hold in light, high contrast and dark.
  await axeCheck(page, 'ping reading note')
  await expect(ping).toBeVisible()

  // Picking the traceroute block with the keyboard brings its reading back; Ask Aira stays on its toolbar.
  await page.keyboard.press(`${MOD}+ArrowUp`)
  await page.keyboard.press(`${MOD}+ArrowUp`)
  const bar = page.getByRole('toolbar', { name: 'Command block: traceroute 198.51.100.7' })
  await expect(bar).toBeVisible()
  await expect(note).toBeVisible()
  await expect(bar.getByRole('button', { name: 'Ask Aira about this block' })).toBeVisible()
  const barBox = (await bar.boundingBox())!
  const noteBox = (await note.boundingBox())!
  expect(noteBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height - 2)

  // A plain show command has no reading.
  await page.locator('.xterm:visible').first().click()
  await page.mouse.move(2, 2)
  await page.keyboard.type('show clock\r')
  await expect.poll(hop.termText).toMatch(/\d{2}:\d{2}:\d{2}[\s\S]*core-sw1#\s*$/)
  await expect(page.getByTestId('block-reading')).toHaveCount(0)
})

test('in a narrow pane the reading wraps beside rows with room, and the pointer passes through it', async ({ hop }) => {
  const { page } = hop
  await page.setViewportSize({ width: 1000, height: 800 })
  await hop.connect('core-sw1')
  await page.mouse.move(2, 2)
  await page.keyboard.type('traceroute 198.51.100.7\r')
  await expect.poll(hop.termText, { timeout: 20_000 }).toMatch(/198\.51\.100\.7 9 msec 9 msec 10 msec[\s\S]*core-sw1#\s*$/)
  const note = page.getByRole('note', { name: 'Traceroute reading: traceroute 198.51.100.7' })
  await expect(note).toBeVisible()
  // Whole sentences: nothing is cut, and the note keeps clear of the output text.
  await expect(note).toContainText('not loss through it.')
  expect(await note.evaluate((el) => [...el.querySelectorAll('span')].every((s) => s.scrollWidth <= s.clientWidth + 1))).toBe(true)
  const box = (await note.boundingBox())!
  expect(box.x).toBeGreaterThan(await textRightEdge(page, box))

  // The pointer on the note hovers the block under it: the toolbar shows and the note stays put.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
  await expect(page.getByRole('toolbar', { name: 'Command block: traceroute 198.51.100.7' })).toBeVisible()
  await expect(note).toBeVisible()
  const settled = (await note.boundingBox())!
  await page.waitForTimeout(700)
  expect(await note.boundingBox()).toEqual(settled)
  expect(settled.x).toBeGreaterThan(await textRightEdge(page, settled))
})
