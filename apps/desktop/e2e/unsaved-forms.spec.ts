import type { Locator, Page } from '@playwright/test'
import { expect, MOD, openSettings, test } from './fixtures'

const question = (page: Page) => page.getByRole('alertdialog', { name: /Discard changes/ }).or(page.getByRole('dialog', { name: /Discard changes/ }))

/** Esc on a form with typed text asks; Esc again keeps it, text and focus included; then it can go. */
async function keepsWhatWasTyped(page: Page, form: Locator, field: Locator, text: string, what: string) {
  await field.fill(text)
  await field.press('Escape')
  await expect(question(page)).toContainText(`Discard changes to ${what}?`)
  await page.keyboard.press('Escape')
  await expect(question(page)).toHaveCount(0)
  await expect(field).toBeFocused()
  await expect(field).toHaveValue(text)
  await page.waitForTimeout(300)
  await field.press('Escape')
  await question(page).getByRole('button', { name: 'Discard' }).click()
  await expect(form).toHaveCount(0)
}

test('a session form with typed text asks before it closes by accident, and only then', async ({ hop }) => {
  const { page } = hop
  const form = page.getByRole('dialog', { name: 'New session' })
  const host = form.locator('input').first()
  const open = async () => {
    await page.keyboard.press(`${MOD}+N`)
    await expect(host).toBeFocused()
  }
  // Nothing typed: Esc closes at once.
  await open()
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(question(page)).toHaveCount(0)

  await open()
  await keepsWhatWasTyped(page, form, host, '10.20.30.40', 'the new session')

  // A press outside asks too; Cancel is the decision itself.
  await open()
  await host.fill('10.20.30.41')
  await page.mouse.click(5, 400)
  await question(page).getByRole('button', { name: 'Keep editing' }).click()
  await expect(host).toHaveValue('10.20.30.41')
  await form.getByRole('button', { name: 'Cancel' }).click()
  await expect(form).toHaveCount(0)
  await expect(question(page)).toHaveCount(0)

  // An existing session: opened and closed untouched, no question.
  await page.getByRole('treeitem').filter({ hasText: 'core-sw1' }).first().click({ button: 'right' })
  await page.getByRole('menu').getByRole('menuitem', { name: /^Edit/ }).click()
  const edit = page.getByRole('dialog', { name: /Edit core-sw1/ })
  await expect(edit).toBeVisible()
  await edit.locator('input').first().focus()
  await page.keyboard.press('Escape')
  await expect(edit).toHaveCount(0)
  await expect(question(page)).toHaveCount(0)
})

test('credential and persona forms ask too, over Settings, which stays open', async ({ hop }) => {
  const { page } = hop
  const settings = await openSettings(page)
  await settings.getByRole('tab', { name: 'Credentials' }).click()
  await settings.getByRole('button', { name: /New profile|Add profile|New credential/ }).first().click()
  const cred = page.getByRole('dialog', { name: 'New credential profile' })
  await keepsWhatWasTyped(page, cred, cred.locator('input').first(), 'lab admin', 'the new profile')
  await expect(settings).toBeVisible()

  await settings.getByRole('tab', { name: 'Assistant' }).click()
  await settings.getByTestId('persona-new').click()
  const persona = page.getByRole('dialog', { name: 'New persona' })
  await keepsWhatWasTyped(page, persona, persona.getByTestId('persona-about'), 'Answers in one line.', 'the new persona')
  await expect(settings).toBeVisible()
})
