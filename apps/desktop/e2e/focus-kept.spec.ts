import { expect, MOD, test } from './fixtures'

const active = '[data-proposal]:focus'

test('the keyboard is never left on nothing: connect a model, allow changes, approve, confirm; Escape leaves the Device panel', async ({ hop }) => {
  const { page, llm } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await expect(composer).toBeFocused()

  await page.getByText('Aira read-only', { exact: true }).last().click()
  await page.getByRole('button', { name: 'Allow changes' }).click()
  await expect(page.getByTestId('read-only-confirm')).toHaveCount(0)
  await expect(page.locator('button:focus')).toHaveCount(1)

  llm.ollama.script.push(
    { tools: [{ name: 'propose_config_change', arguments: { commands: ['interface Gi1/0/2', 'description FOCUS'], rationale: 'label', rollback: ['interface Gi1/0/2', 'no description'], verify: [{ command: 'show running-config interface Gi1/0/2', expect: 'description FOCUS' }] } }] },
    { tools: [{ name: 'report_verification', arguments: { verified: true, summary: 'ok' } }] },
    { text: 'Done.' }
  )
  await composer.fill('label it')
  await composer.press('Enter')
  const card = page.locator('[data-proposal="config"]')
  const approve = card.getByRole('button', { name: /^Approve/ })
  await expect(approve).toBeEnabled({ timeout: 10_000 })
  await approve.click()
  await expect(card.getByRole('button', { name: 'Confirm' })).toBeFocused({ timeout: 20_000 })
  await page.keyboard.press('Enter')
  await expect(card.getByTestId('change-panel')).toHaveAttribute('data-phase', 'confirmed')
  await expect(page.locator(active)).toHaveCount(1)

  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('Find host')
  await page.getByRole('option', { name: /Find host…/ }).first().click()
  await expect(page.getByLabel('IP or MAC address')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.xterm-helper-textarea:focus')).toHaveCount(1)
})

test('asking Aira with no model yet leads to the form by keyboard', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+L`)
  await expect(page.getByRole('button', { name: 'Connect a model' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('form', { name: 'Connect a model' }).getByRole('radio', { name: 'Anthropic' })).toBeFocused()
})

test('and when that form is on screen already', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const anthropic = page.getByRole('form', { name: 'Connect a model' }).getByRole('radio', { name: 'Anthropic' })
  if (!(await anthropic.isVisible())) await page.keyboard.press(`${MOD}+I`)
  await expect(anthropic).toBeVisible()
  await page.locator('.xterm').first().click()
  await page.keyboard.press(`${MOD}+L`)
  await expect(page.getByRole('button', { name: 'Connect a model' })).toBeFocused()
  await page.waitForTimeout(1500)
  await page.keyboard.press('Enter')
  await expect(anthropic).toBeFocused()
})

test('hiding Aira or the sidebar with the keyboard in it gives it back to the work', async ({ hop }) => {
  const { page } = hop
  const terminal = page.locator('.xterm-helper-textarea:focus')
  const launcher = page.locator('[data-launcher] input')
  const aira = page.locator('aside[aria-label="Assistant"]')
  const hideAira = async () => {
    await page.keyboard.press(`${MOD}+I`)
    await expect(aira).toHaveAttribute('data-shown', 'true')
    await aira.locator('button:visible').first().focus()
    await page.keyboard.press(`${MOD}+I`)
    await expect(aira).toHaveAttribute('data-shown', 'false')
  }
  await expect(launcher).toBeFocused()
  await hideAira()
  await expect(launcher).toBeFocused()
  await hop.connect('core-sw1')
  await hideAira()
  await expect(terminal).toHaveCount(1)
  await page.locator('#session-search').focus()
  await page.keyboard.press(`${MOD}+B`)
  await expect(terminal).toHaveCount(1)
  // Elsewhere, the focus is left alone.
  await page.keyboard.press(`${MOD}+I`)
  await page.keyboard.press(`${MOD}+I`)
  await expect(terminal).toHaveCount(1)
})

test('with no tab open, "Connect a model" reaches its form too', async ({ hop }) => {
  const { page } = hop
  await expect(page.locator('[data-launcher] input')).toBeFocused()
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press(`${MOD}+L`)
    await expect(page.getByRole('button', { name: 'Connect a model' }).last()).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('form', { name: 'Connect a model' }).getByRole('radio', { name: 'Anthropic' })).toBeFocused()
  }
})
