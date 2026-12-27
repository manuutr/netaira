import { expect, test, showSessions, treeRow } from './fixtures'
/** A connection that is down, on a session edited since: the strip at its fullest. */
test('nothing in the strip of a lost connection overlaps or leaves it, however narrow the pane', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await showSessions(page)
  await treeRow(page, 'core-sw1').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit…', exact: true }).click()
  const form = page.getByRole('dialog', { name: /Edit core-sw1/ })
  await form.getByLabel('Host', { exact: true }).fill('10.9.9.9')
  await form.getByRole('button', { name: /^Save/ }).first().click()
  await expect(form).toHaveCount(0)
  await page.locator('.xterm').first().click()
  await page.keyboard.type('exit\r')
  const strip = page.locator('[data-connection-strip]').first()
  await expect(strip.locator('[data-retry], strong')).toBeVisible()
  for (const w of [200, 230, 260, 300, 420, 505, 530, 560, 700]) {
    await page.locator('[data-terminal-area]').evaluate((el, w) => (el.style.width = `${w}px`), w)
    await page.waitForTimeout(80)
    const r = await strip.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const items = [...el.querySelectorAll('strong, [data-edited-since], button')].filter((e) => (e as HTMLElement).offsetWidth).map((e) => { const b = e.getBoundingClientRect(); return { n: (e.getAttribute('aria-label') ?? e.textContent ?? '').slice(0, 14), x: Math.round(b.x - box.x), r: Math.round(b.right - box.x), h: Math.round(b.height) } })
      return { over: items.some((i, k) => k > 0 && i.x < items[k - 1]!.r - 0.5), out: items.some((i) => i.r > box.width + 0.5), items }
    })
    expect(r.items.length, `${w} px`).toBe(5)
    expect({ over: r.over, out: r.out }, `${w} px: ${JSON.stringify(r.items)}`).toEqual({ over: false, out: false })
  }
})
