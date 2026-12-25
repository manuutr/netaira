import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { MOD, expect, sizeWindow, test } from '../fixtures'

/**
 * The places that list devices, with a large inventory: 800 sessions, 40 sites, 30 tags. Prints how long
 * each takes to answer. Not part of the e2e suite.
 *   SWEEP_OUT=/tmp/inventory npx playwright test -c e2e/capture/playwright.capture.config.ts inventory
 */
const OUT = process.env['SWEEP_OUT'] ?? join(__dirname, '../../test-results/inventory')
mkdirSync(OUT, { recursive: true })
test('large inventory', async ({ hop }) => {
  test.setTimeout(400_000)
  const { app, page } = hop
  await sizeWindow(app, page, 1280, 800)
  await page.evaluate(async () => {
    const h = window.netaira
    const { sessions } = await h.sessions.list()
    const { id: _i, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    const roles = ['core', 'dist', 'access', 'edge', 'fw']
    for (let f = 0; f < 40; f++) {
      const folder = (await h.sessions.saveFolder({ name: `site-${String(f).padStart(2, '0')}`, parentId: null } as never)) as { id: string }
      for (let i = 0; i < 20; i++) {
        const role = roles[i % 5]!
        await h.sessions.save({ ...rest, folderId: folder.id, name: `${role}-s${String(f).padStart(2, '0')}-${i}`, host: `10.${f}.0.${i + 1}`, tags: [role, `region-${f % 8}`, `rack-${f % 17}`] } as never)
      }
    }
  })
  const timed = async (name: string, go: () => Promise<void>, until: () => Promise<void>) => {
    const t = Date.now()
    await go()
    await until()
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    console.log(`TIME ${name}: ${Date.now() - t} ms, ${await page.evaluate(() => document.querySelectorAll('*').length)} elements`)
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${OUT}/${name}.png` })
  }
  const search = page.getByRole('textbox', { name: /Search sessions/ }).or(page.getByRole('searchbox', { name: /Search sessions/ }))
  await timed('01-reload', async () => void (await page.reload()), () => expect(page.getByRole('treeitem').filter({ hasText: 'site-39' })).toBeAttached({ timeout: 60_000 }))
  await timed('02-search', () => search.fill('core-s3'), () => expect(page.getByText(/^\d+ matches$/)).toBeVisible())
  await timed('03-search-clear', () => search.fill(''), () => expect(page.getByText(/^\d+ matches$/)).toHaveCount(0))
  await timed('04-switcher', () => page.keyboard.press(`${MOD}+P`), () => expect(page.getByRole('option').first()).toBeVisible())
  await timed('05-switcher-type', () => page.keyboard.type('edge-s21'), () => expect(page.getByRole('option').first()).toContainText('edge-s21'))
  await page.keyboard.press('Escape')
  await timed('06-palette', () => page.keyboard.press(`${MOD}+K`), () => expect(page.getByRole('option').first()).toBeVisible())
  await timed('07-palette-type', () => page.keyboard.type('fw-s17'), () => expect(page.getByRole('option').filter({ hasText: 'fw-s17' }).first()).toBeVisible())
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const dlg = page.getByRole('dialog')
  await timed('08-multi', () => page.keyboard.press(`${MOD}+Shift+M`), () => expect(dlg.getByPlaceholder('Filter devices, folders, tags')).toBeVisible())
  await timed('09-multi-filter', () => dlg.getByPlaceholder('Filter devices, folders, tags').fill('region-3'), () => expect(dlg.getByRole('option').first()).toBeVisible())
  await dlg.getByRole('option').first().click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: `${OUT}/10-multi-picked.png` })
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await timed('11-tags-all', () => page.getByRole('button', { name: /^Show all \d+ tags$/ }).click(), () => expect(page.getByRole('button', { name: 'Show fewer' })).toBeVisible())
  await page.getByRole('group', { name: 'Filter by tag' }).getByRole('button', { name: 'rack-16', exact: true }).click()
  await timed('12-tag-picked', () => page.getByRole('button', { name: 'Show fewer' }).click(), () => expect(page.getByRole('button', { name: /^Show all/ })).toBeVisible())
})
