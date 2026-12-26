import type { Locator } from '@playwright/test'
import { expect, MOD, test, waitForWorkspace } from './fixtures'

/** The high-contrast theme's focus frame: round the control that has the keyboard, whole and never clipped. */
const outline = (l: Locator) => l.evaluate((e) => { const s = getComputedStyle(e); return s.outlineStyle === 'none' ? 0 : parseFloat(s.outlineWidth) })

test('high contrast: the focus frame goes round the whole search field, and never round a window', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.settings.update({ theme: 'contrast' } as never))
  await page.reload()
  await waitForWorkspace(page)
  const framed = async (field: Locator) => {
    await expect(field).toBeFocused()
    expect(await outline(field)).toBe(0)
    const box = field.locator('xpath=ancestor::*[contains(@class,"focus-within:border") or @data-focus-box][1]')
    expect(await outline(box)).toBeGreaterThanOrEqual(2)
  }
  await page.keyboard.press(`${MOD}+K`)
  await framed(page.getByRole('combobox', { name: 'Command palette' }))
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Keyboard shortcuts')
  await page.keyboard.press('Enter')
  await framed(page.getByPlaceholder('Search shortcuts'))
  await page.keyboard.press('Escape')
  const dlg = page.getByRole('dialog')
  await expect(dlg).toHaveCount(0)
  // A window without a field to start on holds the focus itself.
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Config backups')
  await page.keyboard.press('Enter')
  await expect(dlg).toHaveCount(1)
  await dlg.evaluate((e) => (e as HTMLElement).focus())
  await page.keyboard.press('Shift')
  expect(await outline(dlg)).toBe(0)
  // A plain field keeps its own frame.
  await page.keyboard.press('Escape')
  await page.locator('#session-search').focus()
  await expect(page.locator('#session-search')).toBeFocused()
  expect(await outline(page.locator('#session-search'))).toBeGreaterThanOrEqual(2)
  // The model menu, once a provider is set up.
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  await page.getByTestId('model-pill').click()
  await framed(page.getByRole('combobox', { name: 'Find a model' }))
})
