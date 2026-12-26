import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { MOD, allowSoftwareGlass, expect, showSessions, sizeWindow, test, treeRow } from '../fixtures'
import { setTheme } from '../support/axe'

/**
 * Every dialog, settings page and panel in dark and light, with a metrics.json of the control sizes,
 * where the focus landed and which text is cut with no tooltip. For consistency rounds: run it before
 * and after, and compare. Not part of the e2e suite.
 *   SWEEP_OUT=/tmp/sweep [SWEEP_GLASS=1] [SWEEP_SIZE=900x600] [SWEEP_SHRINK=1009x667] [SWEEP_LONG=1] [SWEEP_THEMES=dark,contrast] npx playwright test -c e2e/capture/playwright.capture.config.ts consistency
 */
const OUT = process.env['SWEEP_OUT'] ?? join(__dirname, '../../test-results/consistency')
mkdirSync(OUT, { recursive: true })
const NAME = process.env['SWEEP_LONG'] ? 'fra1-dc-core-switch-01.rack-b12.emea.corp.example.net' : 'core-sw1'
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
    // Buttons with words cut through by the edge of a box that scrolls: reachable, but it looks broken as it opens.
    const halfCut = [...root.querySelectorAll<HTMLElement>('button')].filter((e) => vis(e) && e.textContent?.trim()).flatMap((e) => {
      const b = e.getBoundingClientRect()
      for (let p = e.parentElement; p; p = p.parentElement) {
        if (!/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) continue
        const c = p.getBoundingClientRect(), seen = Math.min(b.bottom, c.bottom) - Math.max(b.top, c.top)
        if (seen > 1 && seen < b.height - 2) return [`${Math.round(seen)} of ${Math.round(b.height)}px ${label(e)}${/bg-accent|primary/.test(e.className) ? ' MAIN' : ''}`]
      }
      return []
    })
    // Columns that start and end somewhere else from one row to the next, and one-line items in a row whose middles differ.
    const uneven: string[] = [], offCenter: string[] = []
    for (const p of root.querySelectorAll<HTMLElement>('*')) {
      if (!vis(p)) continue
      const kids = [...p.children].filter(vis).map((e) => ({ e, r: e.getBoundingClientRect() }))
      const byLeft = kids.filter((k) => Math.abs(k.r.left - kids[0]!.r.left) < 1 && Math.abs(k.r.width - kids[0]!.r.width) < 1)
      if (byLeft.length > 1 && byLeft.length === kids.length) {
        const cols = new Map<string, { l: number; r: number; n: string }[]>()
        for (const k of kids) {
          const row = k.e.children.length === 1 ? k.e.firstElementChild! : k.e
          const seen = new Set<string>()
          for (const c of row.children) {
            const key = `${c.tagName}.${c.getAttribute('class') ?? ''}`
            if (!vis(c) || seen.has(key)) continue
            seen.add(key)
            const b = c.getBoundingClientRect()
            cols.set(key, [...(cols.get(key) ?? []), { l: b.left, r: b.right, n: nm(c) }])
          }
        }
        for (const c of cols.values()) {
          const spread = (k: 'l' | 'r') => Math.max(...c.map((x) => x[k])) - Math.min(...c.map((x) => x[k]))
          const mid = Math.max(...c.map((x) => x.l + x.r)) - Math.min(...c.map((x) => x.l + x.r))
          if (c.length > 1 && spread('l') > 1.5 && spread('r') > 1.5 && mid > 3) uneven.push(`${Math.round(spread('l'))}px ${c.slice(0, 4).map((x) => `${x.n}@${Math.round(x.l)}`).join(' | ')}`)
        }
      }
      if (/flex/.test(getComputedStyle(p).display) && getComputedStyle(p).flexDirection === 'row' && getComputedStyle(p).alignItems !== 'baseline') {
        const line = kids.filter((k) => k.r.height <= 40 && nm(k.e) && Math.abs(k.r.top - kids[0]!.r.top) < 20)
        const mids = line.map((k) => (k.r.top + k.r.bottom) / 2)
        if (line.length > 1 && line.length === kids.length && Math.max(...mids) - Math.min(...mids) > 2) offCenter.push(`${Math.round(Math.max(...mids) - Math.min(...mids))}px ${line.slice(0, 4).map((k) => nm(k.e)).join(' | ')}`)
      }
    }
    return { halfCut, uneven, offCenter, sideways, lost, box: `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`, focus: a ? `${a.tagName}:${nm(a)}` : 'none', ctl, cut, small }
  })
  rows.push({ name, ...m })
  writeFileSync(`${OUT}/metrics.json`, JSON.stringify(rows, null, 1))
}
/** SWEEP_SHRINK: each screen opens at the sweep's size and is looked at in this smaller window. */
const wxh = (v: string | undefined) => { const m = /^(\d+)x(\d+)$/.exec(v ?? ''); return m && { width: Number(m[1]), height: Number(m[2]) } }
const SHRINK = wxh(process.env['SWEEP_SHRINK'])
async function shot(page: Page, name: string) {
  await page.waitForTimeout(450)
  const full = page.viewportSize()
  if (SHRINK) await page.setViewportSize(SHRINK).then(() => page.waitForTimeout(400))
  await measure(page, name).catch((e) => console.log('measure', name, String(e)))
  for (const t of (process.env['SWEEP_THEMES'] ?? 'dark,light').split(',') as Parameters<typeof setTheme>[1][]) {
    await setTheme(page, t)
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${OUT}/${name}-${t}.png` })
  }
  await setTheme(page, 'dark')
  if (SHRINK && full) await page.setViewportSize(full).then(() => page.waitForTimeout(300))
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
  const size = wxh(process.env['SWEEP_SIZE'])
  if (size) await sizeWindow(hop.app, page, size.width, size.height)
  // SWEEP_LONG: the names real inventories have (an FQDN, IPv6, nested folders, many tags).
  if (process.env['SWEEP_LONG']) {
    await page.evaluate(async (name) => {
      const h = window.netaira
      const { sessions } = await h.sessions.list()
      const core = sessions.find((x) => x.name === 'core-sw1')!
      let parentId: string | null = null
      for (const n of ['Europe, Middle East and Africa', 'Frankfurt data centre 1 (primary)', 'Row B, racks 10 to 24']) parentId = ((await h.sessions.saveFolder({ name: n, parentId } as never)) as { id: string }).id
      const tags = ['production-critical', 'change-freeze-2026', 'managed-by-netbox', 'pci-scope']
      await h.sessions.save({ ...core, name, tags } as never)
      const { id: _id, ...rest } = core
      await h.sessions.save({ ...rest, folderId: parentId, tags, name: 'par2-edge-router-02.rack-a03.emea.corp.example.net', host: '2001:db8:85a3:8d3:1319:8a2e:370:7348', username: 'svc-network-automation' } as never)
      await h.sessions.save({ ...rest, folderId: parentId, tags: [], name: 'console-server-oob-07.fra1.emea.corp.example.net', host: 'console-server-oob-07.fra1.emea.corp.example.net' } as never)
    }, NAME)
    await page.reload()
    await expect(page.getByText(NAME).first()).toBeVisible()
  }
  if (process.env['SWEEP_GLASS']) await allowSoftwareGlass(page)
  // hop.connect waits for a prompt that names the session; under a long name the device is still core-sw1.
  const open = async () => {
    if (NAME === 'core-sw1') return hop.connect(NAME)
    await showSessions(page)
    await treeRow(page, NAME).first().dblclick()
    const pw = page.locator('[role=dialog] input[type=password]')
    const ready = /core-sw1#\s*$/
    await expect.poll(async () => (await pw.isVisible()) || ready.test(await hop.termText()), { timeout: 20_000 }).toBe(true)
    if (await pw.isVisible()) { await pw.fill('admin'); await pw.press('Enter') }
    await expect.poll(hop.termText).toMatch(ready)
    await page.locator('.xterm:visible').first().click()
  }
  const step = async (name: string, f: () => Promise<void>) => { try { await f(); await shot(page, name) } catch (e) { console.log('STEP FAILED', name, String(e).split('\n').slice(0, 3).join(' ')) } await clear(page) }
  await step('00-empty', async () => {})
  await page.keyboard.press(`${MOD}+Comma`)
  const s = page.getByRole('dialog', { name: 'Settings' })
  await expect(s.getByRole('tab', { name: 'Workspace' })).toBeVisible()
  let i = 0
  for (const t of await s.getByRole('tab').allTextContents()) { await s.getByRole('tab', { name: t }).click(); await shot(page, `10-settings-${i++}-${t.replace(/\W+/g, '')}`) }
  await clear(page)
  await open()
  await page.keyboard.type('show ip interface brief\r'); await page.waitForTimeout(800)
  await step('20-connected', async () => {})
  const acts: Array<[string, string]> = [['new-session','New session…'],['new-serial','New serial session…'],['quick-connect','Quick connect…'],['switcher','Go to session…'],['import','Import sessions…'],['known-hosts','Known hosts…'],['plan','Plan a change…'],['change-window','Set a change window'],['egress','What left this machine'],['audit','Open audit log'],['shortcuts','Keyboard shortcuts'],['overrides','Overrides for this session…'],['forwards','Port forwarding…'],['tftp','TFTP server'],['backups','Config backups and diff…'],['multi','Run on many devices…'],['multicheck','Check these devices'],['snippets','snippets'],['layouts','layouts'],['packets','packet'],['find-all','Find in all tabs…'],['about','About'],['buffer','text']]
  for (const [n, t] of acts) await step(`30-${n}`, async () => { await run(page, t) })
  for (const [n, t] of [['neighbors','CDP/LLDP'],['changecheck','Change check'],['watch','Watch a show'],['findhost','Find host…'],['notes','Session notes'],['files','Files (SFTP']] as const) await step(`40-${n}`, async () => { await page.locator('.xterm:visible').first().click(); await run(page, t) })
  await step('45-tree-menu', async () => { await showSessions(page); await treeRow(page, NAME).first().click({ button: 'right' }) })
  await step('46-term-menu', async () => { await page.locator('.xterm:visible').first().click({ button: 'right' }) })
  await step('47-palette', async () => { await page.keyboard.press(`${MOD}+K`) })
  await step('50-aira-setup', async () => { await page.keyboard.press(`${MOD}+I`) })
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b' }), hop.llm.ollama.url)
  await page.reload(); await open()
  await step('51-aira', async () => { if (!(await page.getByPlaceholder(/Ask about/).isVisible())) await page.keyboard.press(`${MOD}+I`); await expect(page.getByPlaceholder(/Ask about/)).toBeVisible() })
  await step('52-investigate', async () => { await run(page, 'Investigate') })
  await step('53-persona-gallery', async () => { await run(page, 'persona') })
  await step('54-summon', async () => { await run(page, 'Ask Aira') })
})
