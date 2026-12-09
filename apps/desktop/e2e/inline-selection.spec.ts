import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { MOD, expect, test } from './fixtures'

/**
 * The selection chip (features/inline/SelectionChip.tsx, LIVENESS-AI.md feature 8): `Ask · Explain`
 * at the end of a settled selection of whole lines. It appears once the selection holds still, sits
 * under the selection's end, follows the grid when it scrolls, and leaves when the selection clears,
 * when the user types, or on Esc. Ask attaches the selection and gives the keyboard to the composer.
 */

/** Drag across `rows` rows of the terminal from `fromRow` (0-based, from the top of the screen). */
async function selectRows(page: Page, fromRow: number, rows: number) {
  const screen = (await page.locator('.xterm-screen').first().boundingBox())!
  const rows_ = await page.evaluate(() => Number(document.querySelector('.xterm-helper-textarea')?.closest('.xterm')?.getAttribute('data-rows')) || 0)
  const h = rows_ ? screen.height / rows_ : 20
  await page.mouse.move(screen.x + 2, screen.y + fromRow * h + h / 2)
  await page.mouse.down()
  await page.mouse.move(screen.x + screen.width - 4, screen.y + (fromRow + rows - 1) * h + h / 2, { steps: 8 })
  await page.mouse.up()
}

test('the selection chip appears on a settled selection, follows it, and leaves on click, typing and Esc', async ({ hop }) => {
  const { page } = hop
  const shots = process.env.NETAIRA_SHOTS
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b', aiReadOnly: true }), hop.llm.ollama.url)
  await page.reload()
  await hop.connect('core-sw1')
  await page.keyboard.type('show interfaces status\r')
  await expect.poll(hop.termText).toContain('Gi1/0/2')
  // Past the typing quiet time (lib/hints): a chip never jumps up under someone still typing.
  await page.waitForTimeout(1600)
  const chip = page.getByTestId('selection-chip')

  // Appears once the selection settles, not during the drag.
  await selectRows(page, 6, 4)
  await expect(chip).toBeVisible()
  await expect(chip.getByRole('button', { name: 'Ask about selection' })).toBeVisible()
  await expect(chip.getByRole('button', { name: 'Explain selection' })).toBeVisible()
  // Sits inside the pane, under (or over) the selection's last row, never off the edge.
  const pane = (await page.locator('.xterm-screen').first().boundingBox())!
  const box = (await chip.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(pane.x - 1)
  expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width + 16)
  expect(box.height).toBeLessThanOrEqual(24)
  // Dragged past the text to the pane's edge: the chip still sits by the text it is about.
  expect(box.x).toBeLessThan(pane.x + 72 * 10)
  if (shots) await page.screenshot({ path: join(shots, 'selection-chip-shown.png') })

  // A click elsewhere clears the selection: the chip goes at once.
  const screen = (await page.locator('.xterm-screen').first().boundingBox())!
  await page.mouse.click(screen.x + 40, screen.y + screen.height - 30)
  await expect(chip).toHaveCount(0)

  // Typing takes it away too, and it does not come back while typing.
  await selectRows(page, 7, 3)
  await expect(chip).toBeVisible()
  await page.keyboard.type('sh')
  await expect(chip).toHaveCount(0)
  await page.keyboard.press('Control+U')
  await page.waitForTimeout(1600)

  // Ask: attaches the selection to the device conversation, and the keyboard goes to its composer.
  await selectRows(page, 7, 3)
  await expect(chip).toBeVisible()
  await chip.getByRole('button', { name: 'Ask about selection' }).click()
  await expect(chip).toHaveCount(0)
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await expect(composer).toBeFocused()
  await expect(page.getByText('Selected terminal output')).toBeVisible()
  if (shots) await page.screenshot({ path: join(shots, 'selection-chip-ask.png') })
  await page.keyboard.press(`${MOD}+I`)

  // It follows the grid: scrolled, it moves with the selected rows.
  await page.locator('.xterm').first().click()
  await page.keyboard.type('terminal length 0\r')
  await page.keyboard.type('show running-config\r')
  await expect.poll(hop.termText).toMatch(/\nend\s/)
  await page.waitForTimeout(1600)
  const term = page.locator('.xterm-screen').first()
  await term.hover()
  await page.mouse.wheel(0, -400)
  await page.waitForTimeout(300)
  await selectRows(page, 4, 3)
  await expect(chip).toBeVisible()
  const y0 = (await chip.boundingBox())!.y
  await page.mouse.wheel(0, 60)
  await expect.poll(async () => (await chip.boundingBox())?.y ?? -1).not.toBe(y0)
  if (shots) await page.screenshot({ path: join(shots, 'selection-chip-followed.png') })

  // Esc dismisses it, and Esc is not sent to the device.
  await page.mouse.click((await term.boundingBox())!.x + 40, (await term.boundingBox())!.y + 30)
  await selectRows(page, 4, 3)
  await expect(chip).toBeVisible()
  const before = await hop.termText()
  await page.keyboard.press('Escape')
  await expect(chip).toHaveCount(0)
  expect(await hop.termText()).toBe(before)
})
