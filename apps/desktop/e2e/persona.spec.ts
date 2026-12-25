import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { crc32, deflateSync } from 'node:zlib'
import { join } from 'node:path'
import { expect, MOD, test } from './fixtures'

const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
/** A valid 1×1 PNG: the renderer scales it to 96×96. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** A 400×300 PNG of random noise: too detailed for 24 KB at 96 px, so the renderer steps down. */
function noisePng(w = 400, h = 300): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), randomBytes(w * 3)])))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

type Persona = { id: string; name: string; avatar: string; about: string }
const settings = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { netaira: { settings: { get: () => Promise<{ assistantPersonas: Persona[]; assistantPersonaId: string }> } } }).netaira.settings.get())

test('persona: Aira by default; create one with an uploaded avatar, switch from the header, edit, reset and delete', async ({ hop }) => {
  const { page, dir } = hop
  if ((await page.getByRole('button', { name: 'Toggle Aira', exact: true }).getAttribute('aria-pressed')) !== 'true') await page.keyboard.press(MOD + '+I')
  const panel = page.locator('aside[aria-label=Assistant]')
  await expect(panel).toBeVisible()
  const header = panel.getByTestId('ai-persona')
  await expect(header).toHaveText('Aira')
  await expect(header.locator('img[data-on=true]')).toHaveJSProperty('complete', true)
  expect(await header.locator('img[data-on=true]').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)

  // New persona from the header menu: template, name, uploaded avatar, Ctrl/⌘+Enter creates it.
  await header.click()
  await page.getByRole('menuitem', { name: 'New persona…' }).click()
  const dlg = page.getByRole('dialog', { name: 'New persona' })
  await expect(dlg.getByTestId('persona-name')).toBeFocused()
  await dlg.getByTestId('persona-template').click()
  const gallery = page.getByRole('dialog', { name: 'Persona templates' })
  await gallery.getByTestId('persona-gallery-search').fill('change reviewer')
  await gallery.getByTestId('persona-gallery-use').click()
  await expect(gallery).toBeHidden()
  await expect(dlg.getByTestId('persona-about')).toHaveValue(/maintenance window/)
  await dlg.getByTestId('persona-name').fill('Nightshift')
  // A built-in avatar first, then an uploaded picture.
  await dlg.getByTestId('persona-avatar').click()
  await page.getByRole('button', { name: 'Teacher avatar' }).click()
  await expect(dlg.getByTestId('persona-avatar').locator('img')).toHaveAttribute('src', /teacher[^/]*\.webp$/)
  await dlg.getByTestId('persona-avatar').click()
  const file = join(dir, 'avatar.png')
  writeFileSync(file, PNG)
  await page.getByTestId('persona-avatar-file').setInputFiles(file)
  await expect(dlg.getByTestId('persona-avatar').locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/)
  await dlg.getByTestId('persona-about').fill('Calm at 3 am. Short answers.')
  await dlg.getByTestId('persona-about').press(`${mod}+Enter`)
  await expect(dlg).toBeHidden()

  // Created and made active; main stored a 96×96 PNG.
  await expect(header).toHaveText('Nightshift')
  const s = await settings(page)
  const mine = s.assistantPersonas.find((p) => p.name === 'Nightshift')!
  expect(s.assistantPersonaId).toBe(mine.id)
  expect(mine.about).toBe('Calm at 3 am. Short answers.')
  const png = Buffer.from(mine.avatar.split(',')[1]!, 'base64')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([96, 96])

  // Main refuses what the dialog would not send: an oversized avatar, an SVG, a long name.
  const refused = await page.evaluate(async (p) => {
    const api = (window as unknown as { netaira: { settings: { update: (x: unknown) => Promise<unknown> } } }).netaira.settings
    const out: boolean[] = []
    for (const bad of [{ ...p, avatar: 'data:image/png;base64,' + 'A'.repeat(40_000) }, { ...p, avatar: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }, { ...p, name: 'x'.repeat(41) }])
      out.push(await api.update({ assistantPersonas: [bad] }).then(() => false, () => true))
    return out
  }, mine)
  expect(refused).toEqual([true, true, true])

  // Switch back from the header menu.
  await header.click()
  await page.getByRole('menuitemradio', { name: 'Aira' }).click()
  await expect(header).toHaveText('Aira')
  await expect(page.getByRole('menu')).toHaveCount(0)

  // Settings › Assistant › Persona: edit a built-in (shows "edited"), reset it, delete our own.
  await header.click()
  await page.getByRole('menuitem', { name: 'Manage personas…' }).click()
  const settingsDlg = page.getByRole('dialog', { name: 'Settings' })
  const row = settingsDlg.locator('[data-setting-key="assistantPersonas"]')
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Edit Terse' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit persona' })
  await edit.getByTestId('persona-about').fill('One line answers.')
  await edit.getByTestId('persona-save').click()
  await expect(edit).toBeHidden()
  const terse = row.locator('[data-persona="builtin:terse"]')
  await expect(terse).toContainText('edited')
  await terse.getByRole('button', { name: 'Reset Terse' }).click()
  await page.getByRole('alertdialog', { name: /Reset Terse/ }).or(page.getByRole('dialog', { name: /Reset Terse/ })).getByRole('button', { name: 'Reset' }).click()
  await expect(terse).not.toContainText('edited')
  expect((await settings(page)).assistantPersonas.some((p) => p.id === 'builtin:terse')).toBe(false)
  await row.getByRole('button', { name: 'Delete Nightshift' }).click()
  await page.getByRole('alertdialog', { name: /Delete Nightshift/ }).or(page.getByRole('dialog', { name: /Delete Nightshift/ })).getByRole('button', { name: 'Delete' }).click()
  await expect(row.locator(`[data-persona="${mine.id}"]`)).toHaveCount(0)
  expect((await settings(page)).assistantPersonas).toEqual([])

  // A detailed photo does not fit 24 KB at 96 px: it is stored smaller, and main accepts it.
  await row.getByTestId('persona-new').click()
  const noisy = page.getByRole('dialog', { name: 'New persona' })
  await noisy.getByTestId('persona-name').fill('Noisy')
  await noisy.getByTestId('persona-avatar').click()
  const photo = join(dir, 'noise.png')
  writeFileSync(photo, noisePng())
  await page.getByTestId('persona-avatar-file').setInputFiles(photo)
  await expect(noisy.getByTestId('persona-avatar').locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/)
  await noisy.getByTestId('persona-save').click()
  await expect(noisy).toBeHidden()
  const stored = (await settings(page)).assistantPersonas.find((p) => p.name === 'Noisy')!
  const bytes = Buffer.from(stored.avatar.split(',')[1]!, 'base64')
  expect(bytes.length).toBeLessThanOrEqual(24 * 1024)
  expect(bytes.readUInt32BE(16)).toBeLessThan(96)
  expect(bytes.readUInt32BE(16)).toBe(bytes.readUInt32BE(20))
})

test.describe('team policy: personas "builtin"', () => {
  const dir = mkdtempSync(join(tmpdir(), 'netaira-e2e-personas-policy-'))
  const file = join(dir, 'builtin-personas.json')
  writeFileSync(file, JSON.stringify({ version: 1, name: 'E2E NetOps', personas: 'builtin' }))
  test.afterAll(() => rmSync(dir, { recursive: true, force: true }))
  test.use({ hopEnv: { NETAIRA_POLICY: file } })

  test('a stored custom persona is ignored; built-ins switch; nothing new can be made', async ({ hop }) => {
    const { page } = hop
    // A persona stored before the policy arrived, and active.
    const mine = { id: 'user:22222222-2222-4222-8222-222222222222', name: 'Captain Packet', avatar: 'builtin:aira', about: 'Talk like a pirate.' }
    await page.evaluate((p) => (window as unknown as { netaira: { settings: { update: (x: unknown) => Promise<unknown> } } }).netaira.settings.update({ assistantPersonas: [p], assistantPersonaId: p.id }), mine)
    await page.reload()
    if ((await page.getByRole('button', { name: 'Toggle Aira', exact: true }).getAttribute('aria-pressed')) !== 'true') await page.keyboard.press(MOD + '+I')
    const header = page.locator('aside[aria-label=Assistant]').getByTestId('ai-persona')
    await expect(header).toHaveText('Aira')
    await header.click()
    await expect(page.getByRole('menuitemradio', { name: 'Captain Packet' })).toHaveCount(0)
    await expect(page.getByRole('menuitem', { name: 'New persona…' })).toHaveCount(0)
    await page.getByRole('menuitemradio', { name: 'Terse' }).click()
    await expect(header).toHaveText('Terse')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await header.click()
    await page.getByRole('menuitem', { name: 'Manage personas…' }).click()
    const row = page.getByRole('dialog', { name: 'Settings' }).locator('[data-setting-key="assistantPersonas"]')
    await expect(row.getByTestId('persona-policy')).toHaveText(/Managed by your team policy/)
    await expect(row.getByTestId('persona-new')).toHaveCount(0)
    await expect(row.getByRole('button', { name: /^Edit / })).toHaveCount(0)
    await expect(row.locator(`[data-persona="${mine.id}"]`)).toHaveCount(0)
    // Main refuses an import whatever the window shows.
    const refused = await page.evaluate(() => (window as unknown as { netaira: { ux: { importPersona: () => Promise<unknown> } } }).netaira.ux.importPersona().then(() => '', (e: Error) => e.message))
    expect(refused).toContain('only the built-in personas')
  })
})
