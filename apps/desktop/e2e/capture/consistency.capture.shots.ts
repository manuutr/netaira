import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { MOD, allowSoftwareGlass, expect, showSessions, sizeWindow, test, treeRow } from '../fixtures'
import { setTheme } from '../support/axe'

/**
 * Every dialog, settings page and panel in dark and light, with a metrics.json of the control sizes,
 * where the focus landed and which text is cut with no tooltip. For consistency rounds: run it before
 * and after, and compare. Not part of the e2e suite.
 *   SWEEP_OUT=/tmp/sweep [SWEEP_GLASS=1] [SWEEP_SIZE=900x600] npx playwright test -c e2e/capture/playwright.capture.config.ts consistency
 */
const OUT = process.env['SWEEP_OUT'] ?? join(__dirname, '../../test-results/consistency')
mkdirSync(OUT, { recursive: true })
const rows: unknown[] = []
async function measure(page: Page, name: string) {
  const m = await page.evaluate(() => {
    const dlgs = [...document.querySelectorAll<HTMLElement>('[role=dialog],[role=alertdialog]')]
    const root = dlgs.at(-1) ?? document.body
    // Not the 1 px natives behind a menu, screen-reader-only text or xterm's own textarea.
    const vis = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.sr-only, .xterm') }
    const nm = (e: Element) => (e.getAttribute('aria-label') || (e as HTMLInputElement).placeholder || e.textContent || e.id || '').trim().slice(0, 40)
    const ctl = [...root.querySelectorAll<HTMLElement>('button,input,select,textarea,[role=combobox]')].filter(vis).map((e) => {
      const r = e.getBoundingClientRect(), s = getComputedStyle(e)
      return `${e.tagName.toLowerCase()}${e.getAttribute('role') ? ':' + e.getAttribute('role') : ''}|${Math.round(r.width)}x${Math.round(r.height * 10) / 10}|r${s.borderRadius}|${s.fontSize}|${nm(e)}`
    })
    const cut = [...root.querySelectorAll<HTMLElement>('*')].filter((e) => vis(e) && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && e.children.length === 0).map((e) => `${(e.textContent ?? '').slice(0, 60)}${e.title || e.closest('[title]') ? '' : ' (NO TITLE)'}`)
    const small = [...root.querySelectorAll<HTMLElement>('button,[role=button],a')].filter((e) => { const r = e.getBoundingClientRect(); return vis(e) && (r.width < 24 || r.height < 20) }).map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)} ${nm(e)}` })
    const a = document.activeElement
    const r = root.getBoundingClientRect()
    // Boxes that scroll sideways, and controls outside the window or cut by a box that cannot scroll to them.
    const label = (e: Element) => `${e.tagName.toLowerCase()}[${nm(e)}]`
    const sideways = [...document.querySelectorAll<HTMLElement>('body *')].filter((e) => vis(e) && /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).map(label)
    const lost = [...root.querySelectorAll<HTMLElement>('button,input,select,textarea,[role=combobox]')].filter(vis).filter((e) => {
      const b = e.getBoundingClientRect()
      let l = 0, t = 0, rt = innerWidth, bt = innerHeight
      for (let p = e.parentElement; p; p = p.parentElement) {
        const cs = getComputedStyle(p)
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
        const c = p.getBoundingClientRect()
        // What a box can scroll to counts as reachable from there up.
        if (/auto|scroll/.test(cs.overflowY)) { if (b.right > c.right + 2 || b.left < c.left - 2) return true; return false }
        l = Math.max(l, c.left); t = Math.max(t, c.top); rt = Math.min(rt, c.right); bt = Math.min(bt, c.bottom)
      }
      return b.left < l - 2 || b.right > rt + 2 || b.top < t - 2 || b.bottom > bt + 2
    }).map(label)
    return { sideways, lost, box: `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`, focus: a ? `${a.tagName}:${nm(a)}` : 'none', ctl, cut, small }
  })
  rows.push({ name, ...m })
  writeFileSync(`${OUT}/metrics.json`, JSON.stringify(rows, null, 1))
}
async function shot(page: Page, name: string) {
  await page.waitForTimeout(450)
  await measure(page, name).catch((e) => console.log('measure', name, String(e)))
  for (const t of ['dark', 'light'] as const) {
    await setTheme(page, t)
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${OUT}/${name}-${t}.png` })
  }
  await setTheme(page, 'dark')
}
async function run(page: Page, title: string) {
  await page.keyboard.press(`${MOD}+K`)
  const input = page.getByRole('combobox', { name: 'Command palette' })
  await input.fill(`>${title}`)
  await expect(page.getByRole('option').first()).toBeVisible({ timeout: 3000 })
  await page.keyboard.press('Enter')
  await expect(input).toBeHidden()
}
async function clear(page: Page) {
  for (let i = 0; i < 5; i++) { if (!(await page.getByRole('dialog').count()) && !(await page.getByRole('menu').count())) break; await page.keyboard.press('Escape'); await page.waitForTimeout(300) }
  // The side panels stay open on purpose in the app; here each step starts from the same window.
  for (const name of ['Browse remote files', 'Show the device panel']) {
    const b = page.getByRole('button', { name, exact: true })
    if ((await b.count()) && (await b.getAttribute('aria-pressed')) === 'true') await b.click()
  }
}
test('consistency sweep', async ({ hop }) => {
  test.setTimeout(900_000)
  const { page } = hop
  const size = /^(\d+)x(\d+)$/.exec(process.env['SWEEP_SIZE'] ?? '')
  if (size) await sizeWindow(hop.app, page, Number(size[1]), Number(size[2]))
  if (process.env['SWEEP_GLASS']) await allowSoftwareGlass(page)
  const step = async (name: string, f: () => Promise<void>) => { try { await f(); await shot(page, name) } catch (e) { console.log('STEP FAILED', name, String(e).split('\n').slice(0, 3).join(' ')) } await clear(page) }
  await step('00-empty', async () => {})
  await page.keyboard.press(`${MOD}+Comma`)
  const s = page.getByRole('dialog', { name: 'Settings' })
  await expect(s.getByRole('tab', { name: 'Workspace' })).toBeVisible()
  let i = 0
  for (const t of await s.getByRole('tab').allTextContents()) { await s.getByRole('tab', { name: t }).click(); await shot(page, `10-settings-${i++}-${t.replace(/\W+/g, '')}`) }
  await clear(page)
  await hop.connect('core-sw1')
  await page.keyboard.type('show ip interface brief\r'); await page.waitForTimeout(800)
  await step('20-connected', async () => {})
  const acts: Array<[string, string]> = [['new-session','New session…'],['new-serial','New serial session…'],['quick-connect','Quick connect…'],['switcher','Go to session…'],['import','Import sessions…'],['known-hosts','Known hosts…'],['plan','Plan a change…'],['change-window','Set a change window'],['egress','What left this machine'],['audit','Open audit log'],['shortcuts','Keyboard shortcuts'],['overrides','Overrides for this session…'],['forwards','Port forwarding…'],['tftp','TFTP server'],['backups','Config backups and diff…'],['multi','Run on many devices…'],['multicheck','Check these devices'],['snippets','snippets'],['layouts','layouts'],['packets','packet'],['find-all','Find in all tabs…'],['about','About'],['buffer','text']]
  for (const [n, t] of acts) await step(`30-${n}`, async () => { await run(page, t) })
  for (const [n, t] of [['neighbors','CDP/LLDP'],['changecheck','Change check'],['watch','Watch a show'],['findhost','Find host…'],['notes','Session notes'],['files','Files (SFTP']] as const) await step(`40-${n}`, async () => { await page.locator('.xterm:visible').first().click(); await run(page, t) })
  await step('45-tree-menu', async () => { await showSessions(page); await treeRow(page, 'core-sw1').first().click({ button: 'right' }) })
  await step('46-term-menu', async () => { await page.locator('.xterm:visible').first().click({ button: 'right' }) })
  await step('47-palette', async () => { await page.keyboard.press(`${MOD}+K`) })
  await step('50-aira-setup', async () => { await page.keyboard.press(`${MOD}+I`) })
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b' }), hop.llm.ollama.url)
  await page.reload(); await hop.connect('core-sw1')
  await step('51-aira', async () => { if (!(await page.getByPlaceholder(/Ask about/).isVisible())) await page.keyboard.press(`${MOD}+I`); await expect(page.getByPlaceholder(/Ask about/)).toBeVisible() })
  await step('52-investigate', async () => { await run(page, 'Investigate') })
  await step('53-persona-gallery', async () => { await run(page, 'persona') })
  await step('54-summon', async () => { await run(page, 'Ask Aira') })
})
