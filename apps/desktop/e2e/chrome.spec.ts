import { MOD, expect, sizeWindow, test } from './fixtures'

/**
 * The frameless title bar (0.6): only empty bar space drags the window. A tab or a button inside a
 * drag region would swallow real mouse clicks on Windows and Linux (synthesized test clicks would
 * still pass), so the computed app-region is asserted directly.
 */
test('title bar keeps its drag region and window controls, with all connections in the sidebar', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const region = (sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region'))
  expect(await region('[data-titlebar]')).toBe('drag')
  expect(await region('[data-titlebar-drag]')).toBe('drag')
  // A non-interactive backdrop can still erase the native caption region across the window.
  // Exercise a real top-layer popover even on machines using the plain notification renderer.
  const regions = await page.evaluate(() => {
    const popup = document.createElement('div')
    popup.popover = 'manual'
    document.body.append(popup)
    try {
      popup.showPopover()
      return [getComputedStyle(popup).getPropertyValue('app-region'), getComputedStyle(popup, '::backdrop').getPropertyValue('app-region')]
    } finally {
      popup.remove()
    }
  })
  expect(regions).toEqual(['no-drag', 'none'])
  await expect(page.locator('[data-titlebar] [role=tab]')).toHaveCount(0)
  await expect(page.locator('#sidebar').getByRole('tab', { name: 'core-sw1' })).toBeVisible()
  for (const name of ['Toggle session sidebar', 'Split right', 'New', 'Toggle Aira']) {
    expect(await page.getByRole('button', { name, exact: true }).evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region'))).toBe('no-drag')
  }
  // Windows/Linux draw their own window controls (macOS keeps the traffic lights).
  if (process.platform !== 'darwin') {
    for (const name of ['Minimize', 'Maximize', 'Close window']) {
      await expect(page.getByRole('button', { name })).toBeVisible()
      expect(await page.getByRole('button', { name }).evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region'))).toBe('no-drag')
    }
  }
})

test('connecting keeps the sidebar open, with existing connections selectable by pointer and keyboard', async ({ hop }) => {
  const { page } = hop
  const toggle = page.getByRole('button', { name: 'Toggle session sidebar' })
  const list = page.locator('#sidebar').getByRole('tablist', { name: 'Open connections' })
  await hop.connect('core-sw1')
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(list).toHaveAttribute('aria-orientation', 'vertical')
  await hop.connect('dist-eos1')
  const core = list.getByRole('tab', { name: 'core-sw1' })
  const dist = list.getByRole('tab', { name: 'dist-eos1' })
  await expect(dist).toHaveAttribute('aria-selected', 'true')
  await core.click()
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await core.focus()
  await page.keyboard.press('ArrowDown')
  await expect(dist).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(hop.termText).toMatch(/dist-eos1#\s*$/)
  await expect(list.getByRole('tab')).toHaveCount(2)
  // An idle session closes without a question (F12).
  await dist.locator('[data-tab-close]').click()
  await expect(core).toHaveAttribute('aria-selected', 'true')
  await expect(list.getByRole('tab')).toHaveCount(1)
})

test('closing the last connection and reopening it respect a manually collapsed sidebar', async ({ hop }) => {
  const { page } = hop
  const toggle = page.getByRole('button', { name: 'Toggle session sidebar' })
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+B`)
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => page.locator('#sidebar').evaluate((el) => el.getBoundingClientRect().width)).toBe(0)
  await toggle.focus()
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.closest('[inert]') === null)).toBe(true)
  }
  await page.keyboard.press(`${MOD}+W`)
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press(`${MOD}+T`)
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press(`${MOD}+B`)
  await expect(page.locator('#sidebar').getByRole('tab', { name: 'core-sw1' })).toBeVisible()
})

test('sidebar geometry: the tag chips take their own row above the tree, even with the tree scrolled', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const h = (window as unknown as { netaira: { sessions: { save: (s: unknown) => Promise<{ id: string }>; bulkUpdate: (ids: string[], p: unknown) => Promise<unknown> } } }).netaira
    const ids: string[] = []
    for (let i = 0; i < 40; i++) {
      const s = await h.sessions.save({ folderId: null, name: `leaf-${String(i).padStart(2, '0')}`, host: '10.0.0.1', port: 22, protocol: 'ssh', platform: 'iosxe', username: 'admin', credentialId: null, logToFile: false, notes: '', options: {} })
      ids.push(s.id)
    }
    await h.sessions.bulkUpdate(ids, { addTags: ['prod', 'core', 'firewall', 'lab', 'wan'] })
  })
  await page.reload()
  const chips = page.locator('[data-tag-filter]')
  await expect(chips.getByRole('button', { name: 'wan' })).toBeVisible()
  await page.locator('[data-tree-scroller]').evaluate((el) => (el.scrollTop = el.scrollHeight / 2))
  const g = await page.evaluate(() => {
    const c = document.querySelector('[data-tag-filter]') as HTMLElement
    const t = document.querySelector('[data-tree-scroller]') as HTMLElement
    return { chipsBottom: c.getBoundingClientRect().bottom, treeTop: t.getBoundingClientRect().top, clipped: c.scrollHeight - c.clientHeight }
  })
  // The chip row is not squeezed (nothing clipped inside it) and ends before the tree starts.
  expect(g.clipped).toBeLessThanOrEqual(0)
  expect(g.chipsBottom).toBeLessThanOrEqual(g.treeTop + 0.5)
  // A gap and, once scrolled, a hairline separate the chips from the clipped first row.
  expect(g.treeTop - g.chipsBottom).toBeGreaterThanOrEqual(4)
  await expect(page.locator('[data-tree-scroller]')).toHaveAttribute('data-scrolled', '')
  expect(await page.locator('[data-tree-scroller]').evaluate((el) => getComputedStyle(el).borderTopColor)).not.toBe('rgba(0, 0, 0, 0)')
})

test('a tag filter pressed from the keyboard stays in view while the list is collapsed', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const s = await window.netaira.sessions.save({ folderId: null, name: 'tagged', host: '10.0.0.1', port: 22, protocol: 'ssh', platform: 'iosxe', username: 'admin', credentialId: null, logToFile: false, notes: '', options: {}, tags: [] })
    await window.netaira.sessions.bulkUpdate([s.id], { addTags: Array.from({ length: 24 }, (_, i) => `site-${String(i).padStart(2, '0')}`) })
  })
  await page.reload()
  const chips = page.locator('[data-tag-filter]')
  const chip = chips.getByRole('button', { name: 'site-20', exact: true })
  const inView = () => chip.evaluate((el) => {
    const c = el.getBoundingClientRect(), b = el.parentElement!.getBoundingClientRect()
    return c.top >= b.top - 1 && c.bottom <= b.bottom + 1
  })
  await expect(chips.getByRole('button', { name: /^Show all/ })).toBeVisible()
  await chips.getByRole('button', { name: 'site-00', exact: true }).focus()
  for (let i = 0; i < 20; i++) await page.keyboard.press('Tab')
  await expect(chip).toBeFocused()
  // On: it moves to the front. Off: back to its place. Focused and in view both times.
  for (const pressed of ['true', 'false']) {
    await page.keyboard.press('Space')
    await expect(chip).toHaveAttribute('aria-pressed', pressed)
    await expect(chip).toBeFocused()
    await expect.poll(inView).toBe(true)
  }
})

test('the active connection sits on a rounded selection fill behind its row', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const row = (await page.getByRole('tab', { selected: true }).boundingBox())!
  const face = page.locator('[data-selection-face=tab]')
  await expect.poll(async () => Math.round((await face.boundingBox())?.y ?? -1)).toBe(Math.round(row.y))
  const fill = (await face.boundingBox())!
  // Within a pixel: the fill is placed from offset* (whole pixels), the row can be fractional (Windows scaling).
  expect(Math.abs(fill.x - row.x)).toBeLessThan(1)
  expect(Math.abs(fill.width - row.width)).toBeLessThan(1)
  expect(Math.abs(fill.height - row.height)).toBeLessThan(1)
  // Behind the row: the row's text is drawn over it.
  expect(await page.getByRole('tab', { selected: true }).evaluate((el) => getComputedStyle(el).zIndex)).toBe('1')
})

test('a short window keeps saved sessions reachable while the open list scrolls', async ({ hop }) => {
  const { page } = hop
  await sizeWindow(hop.app, page, 900, 560)
  // Opening a session focuses its tab (G1), so the extra rows are deliberate second connections.
  for (let i = 0; i < 7; i++) await (i < 2 ? hop.connect : hop.connectAnother)(i % 2 ? 'dist-eos1' : 'core-sw1')
  const list = page.getByRole('tablist', { name: 'Open connections' })
  await expect(list.getByRole('tab')).toHaveCount(7)
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await expect(list.getByRole('tab', { selected: true })).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('textbox', { name: /Search sessions by name/ })).toBeInViewport()
  await list.getByRole('tab', { selected: true }).press('Home')
  await expect(list.getByRole('tab').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(list.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true')
  await expect(list.getByRole('tab').first()).toBeInViewport({ ratio: 1 })
})
