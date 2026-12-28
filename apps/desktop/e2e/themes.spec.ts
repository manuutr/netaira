import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MOD, expect, sizeWindow, stubDialogs, test } from './fixtures'

const FIXTURE = join(__dirname, 'fixtures', 'Harbor Night.itermcolors')
type Theme = { id: string; label: string; term: Record<string, string> }
const themesOf = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { netaira: { ux: { themes: { get: () => Promise<Theme[]> } } } }).netaira.ux.themes.get())
const termPaint = (page: import('@playwright/test').Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--term-paint').trim())

test('theme generator: AA report, save, use for the terminal; import an iTerm2 file; export it back', async ({ hop }) => {
  const { page, app, dir } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+Comma`)
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('tab', { name: 'Themes & fonts' }).click()

  await dlg.getByText('Create a theme', { exact: true }).click()

  // Generate: the contrast report says every pair passes, and lists them on request.
  await dlg.getByLabel('Base hex').fill('#1e3a5f')
  await dlg.getByLabel('Accent hex').fill('#ff9933')
  const report = dlg.locator('[data-contrast-report]').first()
  await expect(report).toContainText(/All \d+ pairs pass AA/)
  await report.getByRole('button', { name: 'Show every check' }).click()
  await expect(report.locator('[data-contrast-row="fg on canvas"]')).toContainText('pass')
  await expect(report.locator('[data-contrast-row="red on background"]')).toContainText(/\d\.\d\d \/ 4\.5/)
  await expect(dlg.locator('[data-ui-swatches]')).toContainText('accent')
  // Long preview lines scroll sideways instead of being cut off.
  const preview = dlg.getByLabel('Preview of My theme').locator('[data-term-preview]')
  expect(await preview.evaluate((el) => getComputedStyle(el).overflowX)).toBe('auto')
  await expect(preview).toContainText('changed state to down')

  // Save, use it for the terminal (applied at once), then Done.
  await dlg.getByLabel('Theme name').fill('Harbor Dusk')
  await dlg.getByRole('button', { name: 'Save theme' }).click()
  await expect(dlg.locator('[data-custom-theme="custom-harbor-dusk"]')).toBeVisible()
  await dlg.getByRole('button', { name: 'Use for the terminal' }).click()
  await expect(dlg.locator('[data-custom-theme="custom-harbor-dusk"]')).toContainText('in use')
  await dlg.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(dlg).toBeHidden()

  const saved = (await themesOf(page)).find((t) => t.id === 'custom-harbor-dusk')!
  expect(saved.term.background).toMatch(/^#[0-9a-f]{6}$/)
  // The connected terminal paints the generated background.
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
  await expect.poll(() => termPaint(page)).toBe(saved.term.background)
  await expect.poll(() => page.locator('.xterm').first().evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor)).toBe(rgb(saved.term.background))

  // Import an iTerm2 file: a draft with its notes and contrast, kept only on Keep.
  const out = join(dir, 'exported.netaira-theme.json')
  await stubDialogs(app, { open: FIXTURE, save: out })
  await page.keyboard.press(`${MOD}+Comma`)
  await dlg.getByRole('tab', { name: 'Themes & fonts' }).click()
  await dlg.getByRole('button', { name: 'Import…' }).click()
  const draft = dlg.locator('[data-import-draft]')
  await expect(draft).toBeVisible()
  await expect(draft).toContainText(/taken from Netaira dark: cursorAccent, selectionBackground, brightWhite/)
  await expect(draft.locator('[data-contrast-report]')).toContainText(/pairs/)
  await draft.getByRole('button', { name: 'Keep' }).click()
  await expect(draft).toBeHidden()
  await expect(dlg.locator('[data-custom-theme="custom-harbor-night"]')).toBeVisible()
  expect((await themesOf(page)).find((t) => t.id === 'custom-harbor-night')?.term.background).toBe('#12171f')

  // Export writes JSON that parses back to the same colours.
  await dlg.getByRole('button', { name: 'Export Harbor Night' }).click()
  await expect.poll(() => existsSync(out)).toBe(true)
  const file = JSON.parse(readFileSync(out, 'utf8')) as Theme & { netairaTheme: number }
  expect(file.netairaTheme).toBe(1)
  expect(file.label).toBe('Harbor Night')
  expect(file.term.background).toBe('#12171f')

  // The font preview checks by drawing. The bundled JetBrains Mono joins -> and friends but has
  // no Nerd glyphs. The terminal draws them apart, and the preview says so once (P1-11: no switch
  // that claims otherwise).
  const fonts = dlg.locator('[data-font-preview]')
  await expect(fonts.locator('[data-check="ligatures"]')).toHaveText('Ligatures: yes')
  await expect(fonts.locator('[data-check="nerd"]')).toHaveText('Nerd Font glyphs: no')
  await expect(fonts).toContainText('The terminal draws these as separate characters, so output stays exact.')
  await expect(dlg.getByRole('switch', { name: 'Font ligatures' })).toHaveCount(0)
  // A font without ligatures says no (the generic monospace on this machine). The font field is here too.
  await dlg.getByLabel('Terminal font').fill('monospace')
  await expect(fonts.locator('[data-check="ligatures"]')).toHaveText('Ligatures: no')
  await expect(fonts.locator('[data-check="nerd"]')).toHaveText('Nerd Font glyphs: no')
})

test('MobaXterm and Royal TS palettes preview, save and apply to a live terminal', async ({ hop }) => {
  const { page, app, dir } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+Comma`)
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('tab', { name: 'Themes & fonts' }).click()
  for (const [file, data, name, color] of [
    ['Branch.ini', '[Colors]\nBackgroundColour=18,35,52\nRed=205,55,55\n', 'Branch', '#122334'],
    ['HQ.rtcp', JSON.stringify({ terminal: true, colors: [{ terminalMapping: 'background', color: '#211239' }] }), 'HQ', '#211239']
  ]) {
    const path = join(dir, file!)
    writeFileSync(path, data!)
    await stubDialogs(app, { open: path })
    await dlg.getByRole('button', { name: 'Import…' }).click()
    const draft = dlg.locator('[data-import-draft]')
    await expect(dlg.getByText(`Import: ${name}`, { exact: true })).toBeVisible()
    await draft.getByRole('button', { name: 'Keep' }).click()
    await expect.poll(async () => (await themesOf(page)).find((t) => t.label === name)?.term.background).toBe(color)
  }
  // One place to pick the terminal theme: the palette list (P1-11).
  const choices = dlg.locator('[data-setting-key="themeLibrary"]').getByRole('radiogroup', { name: 'Terminal palettes', exact: true })
  for (const label of ['MobaXterm style', 'Royal TS style (PuTTY)']) await expect(choices.getByRole('radio', { name: label, exact: true })).toHaveCount(1)
  await choices.getByRole('radio', { name: 'HQ', exact: true }).check()
  await expect(dlg.getByRole('tab', { name: 'Terminal', exact: true })).toBeVisible()
  await dlg.getByRole('tab', { name: 'Terminal', exact: true }).click()
  await expect(dlg.getByLabel('Terminal theme', { exact: true })).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Done', exact: true }).click()
  await expect.poll(() => termPaint(page)).toBe('#211239')
})


test('terminal palettes: compare twenty presets, navigate by keyboard, applied to a live terminal as picked', async ({ hop }) => {
  const { page, app } = hop
  await hop.connect('core-sw1')
  const initial = await termPaint(page)
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  const library = dlg.locator('[data-setting-key="themeLibrary"]')
  const filter = library.getByRole('radiogroup', { name: 'Filter terminal palettes' })
  const choices = library.getByRole('radiogroup', { name: 'Terminal palettes', exact: true })
  await page.keyboard.press(`${MOD}+Comma`)
  await dlg.getByRole('tab', { name: 'Themes & fonts', exact: true }).click()
  await expect(choices.getByRole('radio')).toHaveCount(20)
  await filter.getByRole('radio', { name: 'Light', exact: true }).click()
  await expect(choices.getByRole('radio')).toHaveCount(6)
  const glacier = choices.getByRole('radio', { name: 'Glacier', exact: true })
  await glacier.check()
  await expect(library.getByLabel('Preview of Glacier').locator('[data-term-preview]')).toHaveCSS('background-color', 'rgb(234, 244, 248)')
  await glacier.press('ArrowDown')
  await expect(choices.getByRole('radio', { name: 'Lavender' })).toBeChecked()
  // F15: a picked palette applies at once; picking the original back restores the terminal.
  await expect.poll(() => termPaint(page)).not.toBe(initial)
  await filter.getByRole('radio', { name: 'All', exact: true }).click()
  await choices.getByRole('radio', { name: 'Netaira', exact: true }).check()
  await expect.poll(() => termPaint(page)).toBe(initial)
  await dlg.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(dlg).toBeHidden()

  await page.keyboard.press(`${MOD}+Comma`)
  await dlg.getByRole('tab', { name: 'Themes & fonts' }).click()
  await expect(choices.getByRole('radio', { name: 'Netaira', exact: true })).toBeChecked()
  await choices.getByRole('radio', { name: 'Cobalt', exact: true }).check()
  if (process.env['NETAIRA_SHOTS']) await page.screenshot({ animations: 'disabled', path: join(process.env['NETAIRA_SHOTS'], 'terminal-palettes.png') })
  await sizeWindow(app, page, 900, 640)
  await filter.getByRole('radio', { name: 'Light', exact: true }).click()
  await glacier.check()
  expect(await library.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  if (process.env['NETAIRA_SHOTS']) await page.screenshot({ animations: 'disabled', path: join(process.env['NETAIRA_SHOTS'], 'terminal-palettes-compact.png') })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(library.locator('.animate-workspace-in')).toHaveCSS('animation-name', 'none')
  await dlg.getByRole('button', { name: 'Done', exact: true }).click()
  await expect.poll(() => termPaint(page)).toBe('#eaf4f8')
  await page.keyboard.press(`${MOD}+Comma`)
  await dlg.getByRole('tab', { name: 'Themes & fonts', exact: true }).click()
  await expect(choices.getByRole('radio', { name: 'Glacier', exact: true })).toBeChecked()
  const search = dlg.getByTestId('settings-search')
  await search.fill('theme generator')
  await search.press('Enter')
  await expect(dlg.getByLabel('Base hex')).toBeVisible()
})

test('the terminal previews in Settings follow the system when it turns light', async ({ hop }) => {
  const { page } = hop
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.keyboard.press(`${MOD}+Comma`)
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('radio', { name: 'System', exact: true }).click()
  await dlg.getByRole('tab', { name: 'Terminal', exact: true }).click()
  const paints = async () => {
    const bg = (sel: string) => dlg.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor)
    return [await bg('[data-term-preview]'), await bg('[data-rule-preview]')]
  }
  const dark = await paints()
  expect(dark[0]).toBe(dark[1])
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(async () => (await paints()).every((c) => c !== dark[0])).toBe(true)
})

test('Terminal text keeps its toolbar on one row in the smallest window', async ({ hop }) => {
  const { app, page } = hop
  await hop.connect('core-sw1')
  await sizeWindow(app, page, 900, 600)
  await page.keyboard.press(`${MOD}+Shift+Alt+B`)
  const dlg = page.getByRole('dialog', { name: /^Terminal text/ })
  const top = (name: string) => dlg.getByRole('button', { name }).evaluate((el) => Math.round(el.getBoundingClientRect().top))
  await expect(dlg).toBeVisible()
  expect(await top('Copy output')).toBe(await top('Next match'))
})
