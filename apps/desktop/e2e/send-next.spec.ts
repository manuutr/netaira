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

/** A plan, a clicked suggestion or an outside agent's read writes no answer: the question must still go. */
test('a question queued during a run without a written answer goes when it ends, not when it fails', async ({ hop }) => {
  const { app, page } = hop
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b', aiReadOnly: true }), hop.llm.ollama.url)
  await page.reload()
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  const log = page.getByRole('log', { name: 'Assistant conversation' })
  const note = page.getByTestId('send-next')
  const tabId = (await page.locator('[data-terminal-area] [data-pane-id]').first().getAttribute('data-tab-id'))!
  const event = (e: object) =>
    app.evaluate(({ BrowserWindow }, ev) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('agent:event', ev)), { tabId, ...e })
  const queueDuring = async (runId: string) => {
    await event({ type: 'step', runId, stepId: runId, command: 'show clock', status: 'running' })
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
    await composer.fill('the queued question')
    await composer.press('Enter')
    await expect(note).toBeVisible()
  }

  await queueDuring('failed')
  await event({ type: 'done', runId: 'failed', error: 'The device closed the session' })
  await expect(note).toHaveCount(0)
  await expect(composer).toHaveValue('the queued question')

  hop.llm.ollama.script.push({ text: 'The queued answer.' })
  await queueDuring('fine')
  await event({ type: 'done', runId: 'fine' })
  await expect(log).toContainText('The queued answer.', { timeout: 30_000 })
  await expect(composer).toHaveValue('')
})
