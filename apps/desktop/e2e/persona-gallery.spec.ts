import type { Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, MOD, sizeWindow, stubDialogs, test } from './fixtures'

/**
 * Persona templates (docs/guide/ai-assistant.md#persona): the gallery from the header menu, search,
 * the detail pane, "Use template…" into New persona, the keyboard, From a file, and the starter
 * question in an empty device chat. `NETAIRA_SHOTS=<dir>` also writes screenshots there.
 */

const SHOTS = process.env['NETAIRA_SHOTS']
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return
  // After the dialog and detail fades have finished (spinners and other endless animations aside).
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity).length)).toBe(0)
  await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

type Persona = { id: string; name: string; avatar: string; about: string; templateId?: string }
const settings = (page: Page) => page.evaluate(() => (window as unknown as { netaira: { settings: { get: () => Promise<{ assistantPersonas: Persona[]; assistantPersonaId: string }> } } }).netaira.settings.get())

async function fromPalette(page: Page) {
  await page.keyboard.press(MOD + '+K')
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  await palette.fill('Browse persona templates')
  await palette.press('Enter')
}

async function openPanel(page: Page) {
  if ((await page.getByRole('button', { name: 'Toggle Aira', exact: true }).getAttribute('aria-pressed')) !== 'true') await page.keyboard.press(MOD + '+I')
  await expect(page.locator('aside[aria-label=Assistant]')).toBeVisible()
}

test('persona templates: search, detail, use a template, keyboard, from a file, starter question', async ({ hop }) => {
  const { app, page, dir } = hop
  // A model, so the device chat shows its message box (the starter goes there). The Ollama fake: nothing leaves the machine.
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b' }), hop.llm.ollama.url)
  await page.reload()
  await hop.connect('core-sw1')
  await openPanel(page)
  const header = page.getByTestId('ai-persona')
  await expect(header).toHaveText('Aira')

  // Open from the header menu: the search field has the keyboard, the active persona is selected.
  await header.click()
  await page.getByRole('menuitem', { name: 'Browse templates…' }).click()
  const gallery = page.getByRole('dialog', { name: 'Persona templates' })
  const search = gallery.getByTestId('persona-gallery-search')
  const list = gallery.getByRole('listbox', { name: 'Templates' })
  const detail = gallery.getByTestId('persona-gallery-detail')
  await expect(search).toBeFocused()
  await expect(list.getByRole('option')).toHaveCount(10)
  await expect(list.getByRole('option', { selected: true })).toContainText('Aira')
  // Every mascot tile loads from the built renderer (WebP under the CSP's 'self') and is drawn as a rounded square.
  const tiles = list.getByRole('option').locator('img')
  await expect(tiles).toHaveCount(10)
  await expect.poll(() => tiles.evaluateAll((imgs: HTMLImageElement[]) => imgs.filter((i) => i.complete && i.naturalWidth === 256).length)).toBe(10)
  expect(await tiles.evaluateAll((imgs: HTMLImageElement[]) => [...new Set(imgs.map((i) => getComputedStyle(i).borderTopLeftRadius))])).toEqual(['22%'])
  await expect(detail.getByTestId('persona-gallery-use')).toHaveText('Active now')
  await expect(detail.getByTestId('persona-gallery-use')).toBeDisabled()
  // The active row: its badge only, no button beside it.
  await expect(list.getByRole('option', { selected: true }).getByText('active', { exact: true })).toBeVisible()
  await expect(list.getByRole('option', { selected: true }).getByText(/^(Active|Use|Switch)$/)).toHaveCount(0)
  await shot(page, 'persona-gallery-wide')

  // Every category is in view: none is behind a scroll.
  const chips = gallery.getByRole('group', { name: 'Category' })
  expect(await chips.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  await expect(chips.getByRole('button').last()).toBeInViewport({ ratio: 1 })
  // Category chips narrow the list; All brings everything back.
  await gallery.getByRole('button', { name: 'Security', exact: true }).click()
  await expect(list.getByRole('option')).toHaveCount(1)
  await gallery.getByRole('button', { name: 'All', exact: true }).click()
  await expect(list.getByRole('option')).toHaveCount(10)
  await search.focus()

  // Search "bgp": one row, and the detail pane describes it.
  await search.fill('bgp')
  await expect(list.getByRole('option')).toHaveCount(1)
  await expect(list.getByRole('option', { selected: true })).toContainText('BGP doctor')
  await expect(detail.getByTestId('persona-gallery-name')).toHaveText('BGP doctor')
  await expect(detail).toContainText('Troubleshooting · Built in')
  await expect(detail.getByTestId('persona-gallery-example')).toContainText('update-source')
  await expect(detail.getByTestId('persona-gallery-example').locator('code').first()).toHaveCSS('font-family', /mono/i)
  await expect(detail).toContainText('Check every BGP neighbor on this device')
  await expect(detail.locator('[data-capability]')).toHaveCount(3)
  await expect(detail.locator('[data-capability=show]')).toContainText('Connected device')
  await expect(detail.locator('[data-capability=change]')).toContainText('Read-only on')
  await shot(page, 'persona-gallery-bgp')
  // The detail's mascot plays its loop only where motion is on (e2e runs keep a still page).
  await expect(detail.locator('[data-persona-clip]')).toHaveCount(0)
  await page.evaluate(() => document.documentElement.setAttribute('data-mascot-motion', ''))
  await expect(detail.locator('[data-persona-clip]')).toHaveAttribute('src', /bgp/)
  await page.evaluate(() => document.documentElement.removeAttribute('data-mascot-motion'))
  await expect(detail.locator('[data-persona-clip]')).toHaveCount(0)

  // Use template… opens New persona prefilled; Create makes it active.
  await detail.getByTestId('persona-gallery-use').click()
  await expect(gallery).toBeHidden()
  const dlg = page.getByRole('dialog', { name: 'New persona' })
  await expect(dlg.getByTestId('persona-name')).toHaveValue('BGP doctor')
  await expect(dlg.getByTestId('persona-about')).toHaveValue(/BGP specialist/)
  await dlg.getByTestId('persona-save').click()
  await expect(dlg).toBeHidden()
  await expect(header).toHaveText('BGP doctor')
  const s = await settings(page)
  const made = s.assistantPersonas.find((p) => p.templateId === 'builtin:bgp')!
  expect(made).toMatchObject({ name: 'BGP doctor', avatar: 'builtin:bgp' })
  expect(s.assistantPersonaId).toBe(made.id)

  // The empty device chat offers its starter question; a click fills the message box, nothing is sent.
  const starter = page.getByTestId('persona-starter')
  await expect(starter).toContainText('Check every BGP neighbor')
  await shot(page, 'persona-starter')
  await starter.click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await expect(composer).toHaveValue('Check every BGP neighbor on this device and explain any that are not Established.')
  await expect(composer).toBeFocused()
  await expect(page.locator('[data-entry=user]')).toHaveCount(0)
  await composer.fill('')

  // Keyboard: the palette opens it; ↓/↑ move, / and Ctrl/⌘+F search, Enter uses, Esc closes.
  await fromPalette(page)
  await expect(gallery).toBeVisible()
  await expect(search).toBeFocused()
  await expect(list.getByRole('option', { selected: true })).toContainText('BGP doctor')
  await expect(detail.getByTestId('persona-gallery-use')).toHaveText('Active now')
  await page.keyboard.press('ArrowDown')
  await expect(list.getByRole('option', { selected: true })).toContainText('Wireless RF helper')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(list.getByRole('option', { selected: true })).toContainText('BGP doctor')
  // Down past the end stays on the last row (Style › Terse).
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowDown')
  await expect(list.getByRole('option', { selected: true })).toContainText('Terse')
  await expect(detail.getByTestId('persona-gallery-use')).toHaveText('Switch to it')
  // Tab away from the field, then / brings the keyboard back to search.
  await gallery.getByRole('button', { name: 'Troubleshooting', exact: true }).focus()
  await shot(page, 'persona-gallery-focus')
  await page.keyboard.press('/')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('')
  await gallery.getByRole('button', { name: 'All', exact: true }).focus()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+F' : 'Control+F')
  await expect(search).toBeFocused()
  await search.fill('terse')
  await page.keyboard.press('Enter')
  await expect(gallery).toBeHidden()
  await expect(header).toHaveText('Terse')

  // Esc closes; the BGP template now offers to switch back to the persona made from it.
  await header.click()
  await page.getByRole('menuitem', { name: 'Browse templates…' }).click()
  await search.fill('bgp')
  await expect(detail.getByTestId('persona-gallery-use')).toHaveText('Switch to it')
  await expect(list.getByRole('option', { selected: true })).toContainText('added')
  await page.keyboard.press('Escape')
  await expect(gallery).toBeHidden()

  // The persona dialog's Templates button fills the open form instead of starting a new one.
  await header.click()
  await page.getByRole('menuitem', { name: 'New persona…' }).click()
  const fresh = page.getByRole('dialog', { name: 'New persona' })
  await fresh.getByTestId('persona-name').fill('Night shift')
  await fresh.getByTestId('persona-template').click()
  await expect(gallery).toBeVisible()
  await search.fill('handover')
  await page.keyboard.press('Enter')
  await expect(gallery).toBeHidden()
  await expect(fresh.getByTestId('persona-name')).toHaveValue('Night shift')
  await expect(fresh.getByTestId('persona-about')).toHaveValue(/shift handover/)
  await fresh.getByRole('button', { name: 'Cancel' }).click()
  await expect(fresh).toBeHidden()

  // From a file: main reads and checks it (fresh id), then New persona opens with it. Nothing is saved yet.
  const file = join(dir, 'persona.json')
  writeFileSync(file, JSON.stringify({ id: 'builtin:aira', name: 'Imported NOC', avatar: 'builtin:docs', about: 'Short answers for the night shift.' }))
  await stubDialogs(app, { open: file })
  await page.getByTestId('ai-persona').click()
  await page.getByRole('menuitem', { name: 'Browse templates…' }).click()
  await gallery.getByTestId('persona-gallery-file').click()
  const imported = page.getByRole('dialog', { name: 'New persona' })
  await expect(imported.getByTestId('persona-name')).toHaveValue('Imported NOC')
  await expect(imported.getByTestId('persona-about')).toHaveValue('Short answers for the night shift.')
  expect((await settings(page)).assistantPersonas.some((p) => p.name === 'Imported NOC')).toBe(false)
  await imported.getByTestId('persona-save').click()
  await expect(header).toHaveText('Imported NOC')
  const stored = (await settings(page)).assistantPersonas.find((p) => p.name === 'Imported NOC')!
  expect(stored.id).toMatch(/^user:/)
  expect((await settings(page)).assistantPersonas.some((p) => p.id === 'builtin:aira')).toBe(false)

  // Settings › Assistant › Persona opens it too.
  await header.click()
  await page.getByRole('menuitem', { name: 'Manage personas…' }).click()
  await page.getByRole('dialog', { name: 'Settings' }).getByTestId('persona-browse').click()
  await expect(gallery).toBeVisible()
  await expect(search).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(gallery).toBeHidden()

  // Narrow window (the 900 × 560 minimum): both panes still fit; the list and the detail scroll.
  if (SHOTS) {
    await page.keyboard.press('Escape')
    await sizeWindow(app, page, 900, 560)
    await fromPalette(page)
    await expect(gallery).toBeVisible()
    await search.fill('wireless')
    await shot(page, 'persona-gallery-narrow')
    await search.fill('')
    await shot(page, 'persona-gallery-narrow-all')
    await sizeWindow(app, page, 1600, 1000)
    await page.keyboard.press('Escape')
    await fromPalette(page)
    await gallery.getByRole('button', { name: 'Changes', exact: true }).click()
    await list.getByRole('option').nth(1).hover()
    await shot(page, 'persona-gallery-1600')
  }
})
