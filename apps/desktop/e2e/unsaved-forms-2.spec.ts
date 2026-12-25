import type { Page } from '@playwright/test'
import { expect, openSettings, sessionMenuItem, test, treeRow } from './fixtures'

const question = (page: Page) => page.getByRole('alertdialog', { name: /Discard changes/ }).or(page.getByRole('dialog', { name: /Discard changes/ }))
const keep = async (page: Page, what: string) => {
  await expect(question(page)).toContainText(`Discard changes to ${what}?`)
  await question(page).getByRole('button', { name: 'Keep editing' }).click()
  await expect(question(page)).toHaveCount(0)
  await page.waitForTimeout(300) // the next Esc or click is a new request
}

test('a form inside Settings asks before Esc, another section, a search or Done drops it', async ({ hop }) => {
  const { page } = hop
  const settings = await openSettings(page)
  const section = (name: string) => settings.getByRole('tab', { name, exact: true })
  await section('Assistant').click()
  await settings.getByRole('button', { name: 'Add controller…' }).click()
  const name = settings.getByRole('region', { name: 'Add controller' }).locator('#ctl-name')
  await name.fill('Campus')
  await section('Terminal').click()
  await keep(page, 'the new controller')
  await settings.getByRole('combobox', { name: 'Search settings' }).pressSequentially('f')
  await keep(page, 'the new controller')
  await expect(settings.getByRole('combobox', { name: 'Search settings' })).toHaveValue('')
  await settings.getByRole('button', { name: 'Done' }).click()
  await keep(page, 'the new controller')
  await expect(name).toHaveValue('Campus')

  // Both forms open: one question for both.
  await settings.getByRole('button', { name: 'Add server…' }).click()
  await settings.getByRole('region', { name: 'Add server' }).getByRole('textbox').first().fill('Lab tools')
  await page.keyboard.press('Escape')
  await keep(page, 'the new controller and the new server')

  // Discard goes where it was asked to go, and nothing is left to ask about.
  await section('Terminal').click()
  await question(page).getByRole('button', { name: 'Discard' }).click()
  await expect(section('Terminal')).toHaveAttribute('aria-selected', 'true')
  await expect(question(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
})

test('Esc right behind a keystroke still asks', async ({ hop }) => {
  const { page } = hop
  const settings = await openSettings(page)
  await settings.getByRole('tab', { name: 'Assistant', exact: true }).click()
  await settings.getByRole('button', { name: 'Add server…' }).click()
  const name = settings.getByRole('region', { name: 'Add server' }).getByRole('textbox').first()
  await name.focus()
  // Both in one task: nothing the app put off can run between them.
  await name.evaluate((el: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, 'x')
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  await keep(page, 'the new server')
  await expect(name).toHaveValue('x')
})

test('bulk edit and overrides ask only when something changed', async ({ hop }) => {
  const { page } = hop
  const names = await page.evaluate(async () => (await window.netaira.sessions.list()).sessions.map((s) => s.name))
  await treeRow(page, 'core-sw1').first().click()
  await treeRow(page, names.find((n) => n !== 'core-sw1')!).first().click({ modifiers: ['ControlOrMeta'] })
  await treeRow(page, 'core-sw1').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Edit 2 sessions/ }).click()
  const bulk = page.getByRole('dialog', { name: 'Edit 2 sessions' })
  const tags = bulk.getByRole('textbox').last()
  await tags.click()
  await tags.fill('dc1')
  await page.keyboard.press('Escape')
  await keep(page, '2 sessions')
  await expect(tags).toHaveValue('dc1')
  await tags.fill('')
  await page.keyboard.press('Escape')
  await expect(bulk).toHaveCount(0)
  await expect(question(page)).toHaveCount(0)

  await treeRow(page, 'core-sw1').first().click() // one session again
  await treeRow(page, 'core-sw1').first().click({ button: 'right' })
  await (await sessionMenuItem(page, 'Overrides…')).click()
  const over = page.getByRole('dialog', { name: 'Overrides for core-sw1' })
  await expect(over).toBeVisible()
  await over.getByRole('checkbox').first().or(over.getByRole('switch').first()).or(over.getByRole('button', { name: /^(Override|Set)/ }).first()).first().click()
  await page.keyboard.press('Escape')
  await keep(page, 'the overrides for core-sw1')
  await over.getByRole('button', { name: 'Inherit all' }).click()
  await page.keyboard.press('Escape')
  await expect(over).toHaveCount(0)
  await expect(question(page)).toHaveCount(0)
})
