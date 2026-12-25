import { MOD, expect, test } from './fixtures'

/** Enter while Aira is still answering: the question waits in the box and goes after the answer. */
test('a question asked during an answer goes when it ends; Esc or a stopped run holds it', async ({ hop }) => {
  const { page } = hop
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b', aiReadOnly: true }), hop.llm.ollama.url)
  await page.reload()
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  const log = page.getByRole('log', { name: 'Assistant conversation' })
  const note = page.getByTestId('send-next')
  const slow = (text: string) => hop.llm.ollama.script.push({ text: `${text} ${'word '.repeat(80)}`, tokenMs: 40 })

  // Sent on its own after the answer.
  slow('First answer.')
  hop.llm.ollama.script.push({ text: 'Second answer.' })
  await composer.fill('first question')
  await composer.press('Enter')
  await expect(log).toContainText('First answer.')
  await composer.fill('second question')
  await composer.press('Enter')
  await expect(note).toBeVisible()
  await expect(composer).toHaveValue('second question')
  await expect(log).toContainText('Second answer.', { timeout: 30_000 })
  await expect(composer).toHaveValue('')
  await expect(note).toHaveCount(0)

  // Esc takes it back without stopping the answer; a second Esc stops the run, and nothing is sent.
  slow('Third answer.')
  await composer.fill('third question')
  await composer.press('Enter')
  await expect(log).toContainText('Third answer.')
  await composer.fill('fourth question')
  await composer.press('Enter')
  await expect(note).toBeVisible()
  await composer.press('Escape')
  await expect(note).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await composer.press('Enter')
  await expect(note).toBeVisible()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(note).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
  await expect(composer).toHaveValue('fourth question')
  await expect(log).not.toContainText('fourth question')
})
