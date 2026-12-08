import { expect, MOD, sessionMenuItem, test, treeRow } from './fixtures'

/**
 * An Escape the moment a dialog's first field takes focus closes it. Radix only acts on Escape once
 * its layer has registered and re-rendered (effects, after paint); the field has focus before that,
 * so a fast Escape (or a test's, under load) was lost and the dialog stayed open (menu.spec flake,
 * #147). The design layer's Dialog closes from a React handler too. Tags stands in for every
 * Dialog: its field has autoFocus (focus at commit) and it opens from a menu that is still closing.
 */
test('Escape the moment a dialog gets focus closes it; a later Escape still does', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => {
    const on = (e: FocusEvent) => {
      const t = e.target as HTMLElement
      if (!t.closest('[role=dialog]')) return
      document.removeEventListener('focusin', on, true)
      ;(window as unknown as { __escAt?: string }).__escAt = t.getAttribute('aria-label') ?? t.tagName
      t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    }
    document.addEventListener('focusin', on, true)
  })
  const openTags = async () => {
    await treeRow(page, 'core-sw1').first().click({ button: 'right' })
    await (await sessionMenuItem(page, 'Tags…')).click()
  }
  await openTags()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __escAt?: string }).__escAt)).toBeTruthy()
  const tags = page.getByRole('combobox', { name: 'Tags' })
  await expect(tags).toBeHidden()

  // The ordinary case.
  await openTags()
  await expect(tags).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(tags).toBeHidden()
})

/**
 * The same gap in a non-modal popover (docs/BACKLOG.md): the model menu's filter has autoFocus, so
 * it has focus before Radix's layer handles Escape. design/Popover.tsx closes it early too.
 */
test('Escape the moment a popover field gets focus closes it (the model menu)', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const pill = page.getByTestId('model-pill')
  await expect(pill).toBeVisible()
  // Well after the composer mounted: the early window must start when the menu opens, not before.
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    const on = (e: FocusEvent) => {
      const t = e.target as HTMLElement
      if (!t.closest('[role=dialog][aria-label="Switch model"]')) return
      document.removeEventListener('focusin', on, true)
      ;(window as unknown as { __escAt?: string }).__escAt = t.getAttribute('aria-label') ?? t.tagName
      t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    }
    document.addEventListener('focusin', on, true)
  })
  await pill.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __escAt?: string }).__escAt)).toBe('Find a model')
  const menu = page.getByRole('dialog', { name: 'Switch model' })
  await expect(menu).toHaveCount(0)

  // The ordinary case.
  await pill.click()
  const find = menu.getByRole('combobox', { name: 'Find a model' })
  await expect(find).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
})
