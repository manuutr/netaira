import { MOD, expect, test } from './fixtures'
/**
 * Halo (design/Halo.tsx): one light where Aira is acting. While she works it circles her composer;
 * when she finishes with her panel closed, the Assistant button gets one lap; opening it clears it.
 */
test('the light circles the composer while Aira works, and laps the Assistant button when she finishes out of sight', async ({ hop }) => {
  const { page } = hop
  // e2e runs have every animation; the halo's presence is what is checked here, not its motion.
  await hop.connect('core-sw1')
  hop.llm.ollama.script.push({ text: 'IOS 17.9.', delayMs: 2500 })
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await composer.fill('what version?')
  await composer.press('Enter')
  await expect(page.getByTestId('ai-status').locator('[data-halo=run]')).toHaveCount(1)
  const toggle = page.getByRole('button', { name: 'Toggle Aira' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle.locator('[data-halo=once]')).toHaveCount(0)
  await expect(toggle.locator('[data-halo=once]')).toHaveCount(1, { timeout: 8000 })
  await toggle.click()
  await expect(toggle.locator('[data-halo]')).toHaveCount(0)
})

test('the field marks where the answer forms while Aira thinks, and the answer replaces it', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  hop.llm.ollama.script.push({ text: 'IOS 17.9.', delayMs: 2500 })
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await composer.fill('what version?')
  await composer.press('Enter')
  const field = page.getByTestId('ai-answer-field')
  await expect(field).toBeVisible()
  await expect(field).toHaveAttribute('aria-hidden', 'true')
  if (process.env.FIELD_SHOTS) {
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${process.env.FIELD_SHOTS}/panel-dark.png` })
  }
  await expect(page.locator('[data-entry="assistant"]').last()).toContainText('IOS 17.9.', { timeout: 10_000 })
  await expect(field).toHaveCount(0)
})

test('the field stays through her reads until the answer starts', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  hop.llm.ollama.script.push({ tools: [{ name: 'run_show_command', arguments: { command: 'show version', reason: 'check' } }] })
  hop.llm.ollama.script.push({ text: 'IOS 17.9.', delayMs: 2500 })
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await composer.fill('what version?')
  await composer.press('Enter')
  const field = page.getByTestId('ai-answer-field')
  // After the read finished and while the model writes nothing yet, the field is still there.
  await expect(page.locator('[data-command="show version"], [data-step-command="show version"]').first().or(page.getByText('show version').first())).toBeVisible({ timeout: 10_000 })
  await expect(field).toBeVisible()
  await expect(page.locator('[data-entry="assistant"]').last()).toContainText('IOS 17.9.', { timeout: 10_000 })
  await expect(field).toHaveCount(0)
})
