import { join } from 'node:path'
import type { Locator } from '@playwright/test'
import { expect, MOD, test, waitForWorkspace } from './fixtures'

/**
 * The workspace chat streams its answer as a device conversation does (1.9.1): the field marks
 * where the answer forms until the first words, which are drawn formatted as they arrive; the view
 * follows the bottom unless the reader scrolled up (Jump to latest); Esc stops it mid-answer, keeps
 * the words so far, and nothing of it leaks into the next question.
 */

const ANSWER = (n: number) => `Answer ${n}: start at the **distribution** layer, then compare \`neighbor <ip> remote-as <asn>\` on <peer> with the far end before you look further.

## What to check

${Array.from({ length: 14 }, (_, i) => `- Step ${i + 1}: \`show interfaces status\` on the uplink, then compare **errors** with the far end.`).join('\n')}

Then the access switch should come up.`

const scrollUp = async (log: Locator) => {
  await log.hover()
  await log.page().mouse.wheel(0, -20_000)
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeLessThan(48)
}
const gap = (log: Locator) => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)

test('the workspace chat streams its answer: the field leaves on the first words, it follows, and Esc stops it', async ({ hop }) => {
  const { page, llm } = hop
  const shots = process.env.NETAIRA_SHOTS
  await page.evaluate((endpoint) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: endpoint, ollamaModel: 'qwen3:8b', aiReadOnly: true }), llm.ollama.url)
  await page.reload()
  await waitForWorkspace(page)
  await page.keyboard.press(MOD + '+I')
  const input = page.getByRole('textbox', { name: 'Workspace question' })
  const log = page.getByRole('log', { name: 'Workspace messages' })
  const field = log.getByTestId('chat-answer-field')
  const answers = log.getByTestId('workspace-answer')
  const jump = log.getByTestId('jump-to-latest')

  // A slow start, then words: the field holds the place, then steps aside for them.
  llm.ollama.script.push({ text: ANSWER(1), delayMs: 1200, tokenMs: 25 })
  await input.fill('Users on the third floor lost connectivity. Where do I start?')
  await input.press('Enter')
  await expect(field).toBeVisible()
  await expect(answers).toHaveCount(0)
  if (shots) await page.screenshot({ path: join(shots, 'workspace-stream-field.png') })
  await expect(answers.first()).toContainText('Answer 1')
  await expect(field).toHaveCount(0)
  // Still streaming: the status line is the one run status, and the text is formatted already.
  await expect(log.getByText('Esc to stop')).toBeVisible()
  await expect(answers.first().locator('strong').first()).toHaveText('distribution')
  await expect(answers.first().getByText('What to check', { exact: true })).toBeVisible()
  await expect(answers.first()).not.toContainText('**')
  // A <placeholder> in prose streams on with the rest of its paragraph.
  await expect(answers.first()).toContainText('on <peer> with')
  if (shots) await page.screenshot({ path: join(shots, 'workspace-stream-mid.png') })
  // Following: the view stays at the bottom while it grows.
  await expect.poll(() => gap(log)).toBeLessThan(48)
  await expect(answers.first()).toContainText('should come up', { timeout: 20_000 })
  await expect(log.getByText('Esc to stop')).toHaveCount(0)

  await log.getByRole('button', { name: 'Copy answer' }).click()
  await expect(log.getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
  const copied = await page.evaluate(() => (window as unknown as { __netairaTest: { clipboard: { get(): string } } }).__netairaTest.clipboard.get())
  expect(copied).toBe(ANSWER(1))

  // Scrolled up mid-answer: the view holds and Jump to latest takes the reader back.
  llm.ollama.script.push({ text: ANSWER(2), tokenMs: 30 })
  await input.fill('And after that?')
  await input.press('Enter')
  await expect(answers.nth(1)).toContainText('Answer 2')
  await scrollUp(log)
  await expect(jump).toBeVisible()
  const top = await log.evaluate((el) => el.scrollTop)
  await page.waitForTimeout(400)
  expect(await log.evaluate((el) => el.scrollTop)).toBe(top)
  if (shots) await page.screenshot({ path: join(shots, 'workspace-stream-jump.png') })
  // Clicked where it is drawn (a locator click scrolls the sticky pill into view first, which moves
  // the log under it while text streams).
  const pill = (await jump.boundingBox())!
  await page.mouse.click(pill.x + pill.width / 2, pill.y + pill.height / 2)
  await expect(jump).toHaveCount(0)
  await expect.poll(() => gap(log)).toBeLessThan(48)
  await expect(answers.nth(1)).toContainText('should come up', { timeout: 20_000 })

  // Esc mid-answer: it stops, the words so far stay, nothing more arrives.
  llm.ollama.script.push({ text: ANSWER(3), tokenMs: 60 })
  await input.fill('Once more, slowly')
  await input.press('Enter')
  const third = answers.nth(2)
  await expect(third).toContainText('Step 2')
  await input.press('Escape')
  await expect(log.getByText('Question stopped.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  const kept = await third.innerText()
  expect(kept).toContain('Answer 3')
  expect(kept).not.toContain('should come up')
  await page.waitForTimeout(800)
  expect(await third.innerText()).toBe(kept)
  if (shots) await page.screenshot({ path: join(shots, 'workspace-stream-stopped.png') })

  // The next question gets only its own answer.
  llm.ollama.script.push({ text: 'Answer 4: check the DHCP scope.' })
  await input.fill('Anything else?')
  await input.press('Enter')
  await expect(answers.nth(3)).toHaveText('Answer 4: check the DHCP scope.')
  expect(await third.innerText()).toBe(kept)
})

test('Esc stops a streaming workspace answer from the conversation, not only the composer', async ({ hop }) => {
  const { page, llm } = hop
  await page.evaluate((endpoint) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: endpoint, ollamaModel: 'qwen3:8b', aiReadOnly: true }), llm.ollama.url)
  await page.reload()
  await waitForWorkspace(page)
  await page.keyboard.press(MOD + '+I')
  const input = page.getByRole('textbox', { name: 'Workspace question' })
  const log = page.getByRole('log', { name: 'Workspace messages' })
  llm.ollama.script.push({ text: ANSWER(5), tokenMs: 60 })
  await input.fill('Where do I start?')
  await input.press('Enter')
  const answer = log.getByTestId('workspace-answer')
  await expect(answer).toContainText('Step 1')
  await answer.click()
  await page.keyboard.press('Escape')
  await expect(log.getByText('Question stopped.')).toBeVisible()
  const kept = await answer.innerText()
  await page.waitForTimeout(600)
  expect(await answer.innerText()).toBe(kept)
})
