import { join } from 'node:path'
import type { Locator } from '@playwright/test'
import { MOD, expect, test } from './fixtures'

/**
 * Reading while Aira answers (LIVENESS-AI.md, feature 13): a streaming reply is drawn as formatted
 * text from the first words (no raw Markdown, nothing reflows at the end); scrolled up, the view
 * stays put and "Jump to latest" appears once something new arrives below; it takes the reader
 * back to the bottom (the keyboard goes on to the question) and leaves.
 */

const ANSWER = (n: number) => `Answer ${n}: the uplink **Gi1/0/2** is administratively down.

## What I checked

${Array.from({ length: 14 }, (_, i) => `- Line ${i + 1}: \`show interfaces status\` reports **disabled** on Gi1/0/2.`).join('\n')}

After \`no shutdown\` the session should come up.`

/** Scroll up the way a reader does: the wheel over the thread. */
const scrollUp = async (log: Locator) => {
  await log.hover()
  // Again if a slow machine cut the first one short.
  await expect(async () => {
    await log.page().mouse.wheel(0, -20_000)
    await expect.poll(() => log.evaluate((el) => el.scrollTop), { timeout: 1000 }).toBeLessThan(48)
  }).toPass({ timeout: 10_000 })
}

/** The mouse alone: click() may first scroll the pill into view, which is the bottom, where it leaves. */
const clickInPlace = async (pill: Locator) => {
  await pill.evaluate((el) => Promise.all(el.parentElement!.getAnimations({ subtree: true }).map((a) => a.finished)))
  const b = (await pill.boundingBox())!
  await pill.page().mouse.click(b.x + b.width / 2, b.y + b.height / 2)
}

const gap = (log: Locator) => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)

test('a streaming answer is formatted as it arrives, and Jump to latest brings a reader who scrolled up back', async ({ hop }) => {
  const { page } = hop
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b', aiReadOnly: true }), hop.llm.ollama.url)
  await page.reload()
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  const log = page.getByRole('log', { name: 'Assistant conversation' })
  const jump = log.getByTestId('jump-to-latest')

  // A first answer fills the thread, so there is somewhere to scroll up to.
  hop.llm.ollama.script.push({ text: ANSWER(1) })
  await composer.fill('why is BGP down?')
  await composer.press('Enter')
  await expect(log).toContainText('should come up')
  await expect(jump).toHaveCount(0)

  // The second streams slowly. Mid-way, its heading and bold are already formatted.
  hop.llm.ollama.script.push({ text: ANSWER(2), tokenMs: 30 })
  await composer.fill('again')
  await composer.press('Enter')
  const answer = page.locator('[data-entry="assistant"]').last()
  await expect(answer.locator('strong').first()).toHaveText('Gi1/0/2')
  await expect(answer.getByText('What I checked', { exact: true })).toBeVisible()
  await expect(answer).not.toContainText('**')
  await expect(answer).not.toContainText('##')

  // Scrolled up: the view holds and the pill appears once more text lands below.
  await scrollUp(log)
  await expect(jump).toBeVisible()
  // It holds while more streams in.
  const top = await log.evaluate((el) => el.scrollTop)
  await page.waitForTimeout(400)
  expect(await log.evaluate((el) => el.scrollTop)).toBe(top)
  if (process.env.NETAIRA_SHOTS) await page.waitForTimeout(500).then(() => page.screenshot({ path: join(process.env.NETAIRA_SHOTS!, 'jump-to-latest.png') }))

  await clickInPlace(jump)
  await expect(jump).toHaveCount(0)
  await expect.poll(() => gap(log)).toBeLessThan(48)
  // Following again: the rest of the answer keeps the view at the bottom.
  await expect(log).toContainText('Answer 2')
  await expect(answer).toContainText('should come up', { timeout: 15_000 })
  await expect.poll(() => gap(log)).toBeLessThan(48)

  // From the keyboard: the pill is reachable, and the keyboard goes on to the question.
  hop.llm.ollama.script.push({ text: ANSWER(3), tokenMs: 30 })
  await composer.fill('once more')
  // The last words show just before the run ends, and Enter waits for that.
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await composer.press('Enter')
  await expect(page.locator('[data-entry="assistant"]').last()).toContainText('Answer 3')
  await scrollUp(log)
  await expect(jump).toBeVisible()
  await jump.focus()
  await page.keyboard.press('Enter')
  await expect(jump).toHaveCount(0)
  await expect(composer).toBeFocused()
  await expect.poll(() => gap(log)).toBeLessThan(48)
})
