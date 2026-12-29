import type { Locator, Page } from '@playwright/test'
import { MOD, allowSoftwareGlass, expect, showSessions, sizeWindow, test, treeRow } from './fixtures'

/** Real inventories have FQDNs: the name is what tells two devices apart, so it gives way last. */
const NAME = 'fra1-dc-core-switch-01.rack-b12.emea.corp.example.net'

/** The sidebar at this width after the next reload, whatever screen the window first opened on (it grows with the window). */
const sidebarWidth = (page: Page, px: number) => page.evaluate((w) => localStorage.setItem('hopline.panelSizes', JSON.stringify({ sidebar: w })), px)

test('long names: the switcher shows them whole; a narrow sidebar drops the platform badge first', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1100, 700)
  await page.evaluate(async (name) => {
    const { sessions } = await window.netaira.sessions.list()
    await window.netaira.sessions.save({ ...sessions.find((s) => s.name === 'dist-eos1')!, name, host: 'fra1-dc-core-switch-01.rack-b12.emea.corp.example.net' })
  }, NAME)
  await sidebarWidth(page, 200)
  await page.reload()
  await showSessions(page)
  const row = treeRow(page, NAME)
  await expect(row).toBeVisible()
  await expect(row.locator('.platform-chip')).toBeHidden()
  await page.keyboard.press(`${MOD}+P`)
  const name = page.getByRole('dialog').getByRole('option', { name: new RegExp(NAME) }).locator('span', { hasText: NAME }).first()
  await expect(name).toBeVisible()
  expect(await name.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
})

test('with glass on, an override switch does not touch the value beside it', async ({ hop }) => {
  const { page } = hop
  await allowSoftwareGlass(page)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Overrides for this session')
  await page.keyboard.press('Enter')
  const row = page.getByRole('dialog').locator('[data-override]').first()
  const sw = row.locator('[data-glass-toggle]')
  await expect(sw).toBeVisible()
  const gap = await row.evaluate((r) => r.children[2]!.getBoundingClientRect().left - r.querySelector('[data-glass-toggle] canvas, [data-glass-toggle] [role=switch]')!.getBoundingClientRect().right)
  expect(gap).toBeGreaterThan(4)
  // In line with its label, not at the top of the row.
  const off = await row.evaluate((r) => {
    const mid = (e: Element) => e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2
    return Math.abs(mid(r.querySelector('[data-glass-toggle]')!) - mid(r.children[0]!))
  })
  expect(off).toBeLessThan(1.5)
})

test('many tags: two whole rows and a count; the tag in the filter stays in view', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const tags = Array.from({ length: 14 }, (_, i) => `rack-${i + 1}`)
    await window.netaira.sessions.save({ ...sessions.find((s) => s.name === 'dist-eos1')!, tags })
  })
  await sidebarWidth(page, 260)
  await page.reload()
  await showSessions(page)
  const filter = page.getByRole('group', { name: 'Filter by tag' })
  const all = filter.getByRole('button', { name: 'Show all 14 tags' })
  // rack-2 before rack-10.
  await expect(filter.locator('[aria-pressed]')).toHaveText(Array.from({ length: 14 }, (_, i) => `rack-${i + 1}`))
  await all.click()
  await filter.getByRole('button', { name: 'rack-14', exact: true }).click()
  await expect(page.getByText('1 match', { exact: true })).toBeVisible()
  await filter.getByRole('button', { name: 'Show fewer' }).click()
  await expect(filter.locator('[aria-pressed]').first()).toHaveText('rack-14')
  await expect(filter.getByRole('button', { name: 'rack-14', exact: true })).toBeInViewport()
  await filter.getByRole('button', { name: 'Clear' }).click()
  await expect(filter.locator('[aria-pressed=true]')).toHaveCount(0)
})

test('too many devices: the dialogs say so where the devices would be, and the last picks go', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'dist-eos1')!
    for (let i = 0; i < 70; i++) await window.netaira.sessions.save({ ...rest, name: `leaf-${i}`, tags: i < 2 ? ['many', 'few'] : ['many'] })
  })
  await page.reload()
  await showSessions(page)
  // Go to session keeps its best match in view while the list gets shorter and longer.
  await page.keyboard.press(`${MOD}+P`)
  await page.keyboard.type('leaf-4', { delay: 20 })
  await expect(page.getByRole('option').first()).toBeInViewport()
  await expect(page.getByRole('option').first()).toContainText('leaf-4')
  await page.keyboard.press('Escape')

  await page.keyboard.press(`${MOD}+Shift+M`)
  const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
  await dlg.getByRole('textbox', { name: 'Show command' }).fill('show version')
  await dlg.getByRole('option', { name: '#few' }).click()
  await expect(dlg.getByTestId('multi-count')).toHaveText('2 devices')
  await dlg.getByRole('option', { name: '#many' }).click()
  await expect(dlg.getByRole('alert')).toHaveText(/^That is 70 devices; one run reaches at most 64/)
  await expect(dlg.getByText('No devices picked')).toHaveCount(0)
  await expect(dlg.getByText('leaf-1', { exact: true })).toHaveCount(1) // in the picker only
  await expect(dlg.getByRole('button', { name: /^Preview/ })).toBeDisabled()
  await dlg.getByRole('option', { name: '#many' }).click()
  await expect(dlg.getByTestId('multi-count')).toHaveText('2 devices')
  await expect(dlg.getByRole('alert')).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Check these devices')
  await page.keyboard.press('Enter')
  const check = page.getByRole('dialog', { name: 'Check these devices' })
  await check.getByRole('option', { name: '#many' }).click()
  await expect(check.getByRole('alert')).toHaveText(/^That is 70 devices; one check reads at most 32/)
})

test('a large inventory: the sidebar draws the rows in view, and the keyboard reaches every one', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'dist-eos1')!
    for (let i = 0; i < 240; i++) await window.netaira.sessions.save({ ...rest, name: `leaf-${i}` })
  })
  await page.reload()
  await showSessions(page)
  const items = page.getByRole('treeitem')
  await expect(items.first()).toBeVisible()
  expect(await items.count()).toBeLessThan(110)
  const area = page.locator('[data-tree-scroller]')
  const full = await area.evaluate((e) => e.scrollHeight)
  const focused = () => page.evaluate(() => document.activeElement?.querySelector('[data-tree-label]')?.textContent)
  await treeRow(page, 'core-sw1').click()
  await page.keyboard.press('End')
  await expect.poll(focused).toBe('leaf-239')
  await expect(treeRow(page, 'leaf-239')).toBeInViewport()
  await expect(treeRow(page, 'leaf-235')).toBeInViewport()
  // Up past the edge of what was drawn, key by key.
  for (let i = 0; i < 60; i++) await page.keyboard.press('ArrowUp')
  await expect.poll(focused).toBe('leaf-179')
  await expect(treeRow(page, 'leaf-179')).toBeInViewport()
  // Scrolled away, the focused row stays: the next key goes on from it.
  await area.evaluate((e) => (e.scrollTop = 0))
  await expect(treeRow(page, 'core-sw1')).toBeInViewport()
  await page.keyboard.press('ArrowUp')
  await expect.poll(focused).toBe('leaf-178')
  await expect(treeRow(page, 'leaf-178')).toBeInViewport()
  await page.keyboard.press('F2')
  await area.evaluate((e) => (e.scrollTop = 0))
  await page.waitForTimeout(200)
  await page.keyboard.type('renamed')
  await page.keyboard.press('Enter')
  await expect.poll(async () => page.evaluate(async () => (await window.netaira.sessions.list()).sessions.some((s) => s.name === 'renamed'))).toBe(true)
  expect(Math.abs((await area.evaluate((e) => e.scrollHeight)) - full)).toBeLessThan(2)
  // No blank stretch at any scroll position.
  for (const at of [0.2, 0.5, 0.8, 1]) {
    await area.evaluate((e, f) => (e.scrollTop = (e.scrollHeight - e.clientHeight) * f), at)
    await expect.poll(() => area.evaluate((e) => {
      const b = e.getBoundingClientRect()
      return [0.1, 0.5, 0.9].every((y) => !!document.elementFromPoint(b.left + b.width / 2, b.top + b.height * y)?.closest('[role=treeitem]'))
    })).toBe(true)
  }
})

test('dragging to the edge of a long list scrolls it, and the move can be undone', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'dist-eos1')!
    for (let i = 0; i < 160; i++) await window.netaira.sessions.save({ ...rest, name: `leaf-${i}` })
    await window.netaira.sessions.saveFolder({ name: 'Zurich', parentId: null })
  })
  await page.reload()
  await showSessions(page)
  const area = page.locator('[data-tree-scroller]')
  const where = () => page.evaluate(async () => {
    const { sessions, folders } = await window.netaira.sessions.list()
    const id = sessions.find((s) => s.name === 'core-sw1')!.folderId
    return folders.find((f) => f.id === id)?.name
  })
  const home = await where()
  await expect(treeRow(page, 'Zurich')).toHaveCount(0)
  const from = (await treeRow(page, 'core-sw1').boundingBox())!
  const box = (await area.boundingBox())!
  await page.mouse.move(from.x + 40, from.y + 14)
  await page.mouse.down()
  await page.mouse.move(from.x + 50, from.y + 30, { steps: 3 })
  // Held still near the bottom edge: the list keeps scrolling to its end.
  await page.mouse.move(from.x + 50, box.y + box.height - 4, { steps: 4 })
  await expect.poll(() => area.evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop)), { timeout: 15_000 }).toBeLessThan(2)
  const to = (await treeRow(page, 'Zurich').boundingBox())!
  await page.mouse.move(to.x + 50, to.y + 14, { steps: 4 })
  await expect(page.getByText('Move to Zurich')).toBeVisible()
  await page.mouse.up()
  await expect.poll(where).toBe('Zurich')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(where).toBe(home)
})

test('names that start the same: what tells them apart stays visible', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1000, 660)
  // Two numbers at two sites: they differ in two places.
  const names = ['001.lima', '001.quito', '002.lima', '002.quito'].map((n) => `scl-dc4-access-stack-${n}.corp.example.net`)
  await page.evaluate(async (names) => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    for (const name of names) await window.netaira.sessions.save({ ...rest, name })
  }, names)
  /** The text of the pieces, with "…" for one that is cut and nothing for one that is gone. */
  const drawn = (row: Locator) =>
    row.locator('[data-telling]').evaluate((e) => {
      const box = e.getBoundingClientRect()
      return [...e.firstElementChild!.children].map((p) => {
        const r = p.getBoundingClientRect()
        return r.width < 1 ? '' : r.right > box.right + 1 ? '!' : p.scrollWidth > p.clientWidth + 1 ? '…' : p.textContent
      }).join('')
    })
  for (const px of [200, 230, 280]) {
    await sidebarWidth(page, px)
    await page.reload()
    await showSessions(page)
    const seen: string[] = []
    for (const name of names) seen.push(await drawn(treeRow(page, name)))
    for (const [i, n] of ['001', '001', '002', '002'].entries()) {
      expect(seen[i], `${px} px`).toContain(n)
      expect(seen[i], `${px} px`).toContain(i % 2 ? '.quito' : '.lima')
    }
  }
  await treeRow(page, names[2]!).dblclick()
  const tab = page.locator('#sidebar').getByRole('tab', { name: names[2]! })
  await expect(tab).toBeVisible()
  expect(await drawn(tab)).toContain('-002.lima')
  // A cut always shows its "…": "Switch 10" must not read as "Switch 1".
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    for (const what of ['Core Switch 1', 'Core Switch 2', 'Core Switch 10', 'Core Router 1', 'Dist Switch 1']) await window.netaira.sessions.save({ ...rest, name: `Santiago ${what}` })
  })
  await sidebarWidth(page, 180)
  await page.reload()
  await showSessions(page)
  for (const n of [1, 2, 10]) {
    const clipped = await treeRow(page, `Santiago Core Switch ${n}`).locator('[data-telling]').evaluate((e) => {
      const box = e.getBoundingClientRect()
      return [...e.firstElementChild!.children].some((p) => p.getBoundingClientRect().right > box.right + 1)
    })
    expect(clipped).toBe(false)
  }
  // Names nothing else resembles are cut at the end, as always.
  await expect(treeRow(page, 'core-sw1').locator('[data-telling]')).toHaveCount(0)
})
