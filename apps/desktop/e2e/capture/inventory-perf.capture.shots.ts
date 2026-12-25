import type { Page } from '@playwright/test'
import { MOD, expect, showSessions, sizeWindow, test } from '../fixtures'

/**
 * How long the window is busy (long tasks) and how long until the next frame, per action, with a large
 * inventory. Not part of the e2e suite.
 *   INV=800 npx playwright test -c e2e/capture/playwright.capture.config.ts inventory-perf
 */
const N = Number(process.env['INV'] ?? 800)
async function busy(page: Page, name: string, go: () => Promise<void>, settle = 700) {
  const all: { long: number; frame: number }[] = []
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => {
      const w = window as never as { __t: number[]; __o?: PerformanceObserver; __f: number; __on: boolean }
      w.__t = []; w.__f = 0; w.__on = true
      w.__o?.disconnect()
      w.__o = new PerformanceObserver((l) => w.__t.push(...l.getEntries().map((e) => e.duration)))
      w.__o.observe({ entryTypes: ['longtask'] })
      let last = performance.now()
      const tick = () => { const n = performance.now(); w.__f = Math.max(w.__f, n - last); last = n; if (w.__on) requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    })
    await go()
    await page.waitForTimeout(settle)
    all.push(await page.evaluate(() => { const w = window as never as { __t: number[]; __f: number; __on: boolean }; w.__on = false; return { long: w.__t.reduce((a, b) => a + b, 0), frame: w.__f } }))
  }
  const med = (k: 'long' | 'frame') => Math.round(all.map((x) => x[k]).sort((a, b) => a - b)[2]!)
  console.log(`BUSY ${name}: long tasks ${med('long')} ms, worst frame ${med('frame')} ms`)
}
test('large inventory, busy time', async ({ hop }) => {
  test.setTimeout(500_000)
  const { app, page } = hop
  await sizeWindow(app, page, 1280, 800)
  await page.evaluate(async (n) => {
    const h = window.netaira
    const { sessions } = await h.sessions.list()
    const { id: _i, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    for (let f = 0; f < n / 20; f++) {
      const folder = (await h.sessions.saveFolder({ name: `site-${String(f).padStart(2, '0')}`, parentId: null } as never)) as { id: string }
      for (let i = 0; i < 20; i++) await h.sessions.save({ ...rest, folderId: folder.id, name: `leaf-s${f}-${i}`, host: `10.${f}.0.${i + 1}`, tags: [`rack-${f % 17}`] } as never)
    }
  }, N)
  await page.reload()
  await showSessions(page)
  await expect(page.getByRole('treeitem').filter({ hasText: 'site-01' })).toBeAttached({ timeout: 60_000 })
  await page.waitForTimeout(1500)
  const esc = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(500) }
  const rows = page.getByRole('treeitem')
  await busy(page, 'select a row', () => rows.filter({ hasText: 'leaf-s0-3' }).first().click())
  await busy(page, 'arrow down x5', async () => { for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown') })
  await busy(page, 'fold or unfold a site', () => rows.filter({ hasText: 'site-00' }).first().click())
  await busy(page, 'open and close the switcher', async () => { await page.keyboard.press(`${MOD}+P`); await page.waitForTimeout(500); await esc() })
  await page.keyboard.press(`${MOD}+P`)
  await page.waitForTimeout(600)
  await busy(page, 'type one letter in the switcher', async () => { await page.keyboard.type('l'); await page.waitForTimeout(300); await page.keyboard.press('Backspace') })
  await esc()
  await busy(page, 'open and close the palette', async () => { await page.keyboard.press(`${MOD}+K`); await page.waitForTimeout(500); await esc() })
  await busy(page, 'open and close Run on many devices', async () => { await page.keyboard.press(`${MOD}+Shift+M`); await page.waitForTimeout(500); await esc() })
  await rows.filter({ hasText: 'core-sw1' }).first().dblclick()
  await page.waitForTimeout(4000)
  const pw = page.locator('[role=dialog] input[type=password]')
  if (await pw.isVisible()) { await pw.fill('admin'); await pw.press('Enter'); await page.waitForTimeout(3000) }
  await page.locator('.xterm:visible').first().click()
  await busy(page, 'press Enter in the terminal', () => page.keyboard.press('Enter'))
})
