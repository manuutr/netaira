import { expect, sessionMenuItem, test, treeRow } from './fixtures'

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
