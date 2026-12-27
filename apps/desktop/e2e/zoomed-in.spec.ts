import { allowSoftwareGlass, expect, MOD, openSettings, sizeWindow, test, treeRow } from './fixtures'

/** 1440x900 at 200 % zoom, the size WCAG 1.4.4 asks for. */
test('at 200 % zoom a dialog keeps its buttons in the window, and the sessions stay in view', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await sizeWindow(hop.app, page, 720, 450)
  await expect(page.locator('[data-meet-aira-card]')).toBeVisible()
  // The first session's row, whole, above the card.
  await expect(async () => {
    const row = (await treeRow(page, 'core-sw1').boundingBox())!
    const card = (await page.locator('[data-meet-aira-card]').boundingBox())!
    expect(row.y + row.height).toBeLessThanOrEqual(card.y)
  }).toPass({ timeout: 5000 })

  const input = page.getByRole('combobox', { name: 'Command palette' })
  for (const [command, button] of [['Plan a change…', 'Review and approve'], ['Set a change window', 'Set'], ['Check these devices', 'Take before']] as const) {
    await page.keyboard.press(`${MOD}+K`)
    await input.fill(`>${command}`)
    await expect(page.getByRole('option').first()).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(input).toBeHidden()
    await expect(page.getByRole('dialog').getByRole('button', { name: button, exact: true }), command).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }

  // Aira's setup is taller than the panel: it scrolls to Connect, with the wheel.
  await page.locator('[data-meet-aira-card]').getByRole('button', { name: 'Ask Aira' }).click()
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await expect(setup).toBeVisible()
  await setup.getByText('API key', { exact: true }).hover()
  await page.mouse.wheel(0, 2000)
  await expect(setup.getByRole('button', { name: 'Connect', exact: true })).toBeInViewport({ ratio: 1 })
})

for (const glass of [false, true])
  test(`at 200 % zoom no Settings page is wider than its room${glass ? ', with glass' : ''}`, async ({ hop }) => {
    const { page } = hop
    if (glass) await allowSoftwareGlass(page)
    await sizeWindow(hop.app, page, 720, 450)
    const settings = await openSettings(page)
    for (const tab of await settings.getByRole('tab').all()) {
      const name = await tab.innerText()
      await tab.click()
      await expect(tab).toHaveAttribute('aria-selected', 'true')
      // The terminal previews scroll inside their own box, on purpose; the page never does. And each name is on one line.
      await expect
        .poll(() => settings.evaluate((d) => {
          const wide = [...d.querySelectorAll<HTMLElement>('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight && e.scrollWidth > e.clientWidth + 1).map((e) => `wide: ${e.className.slice(0, 50)}`)
          const wrapped = [...d.querySelectorAll('[role=tab]')].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().height > 24 }).map((e) => `wraps: ${e.textContent}`)
          return [...wide, ...wrapped]
        }), { message: name })
        .toEqual([])
    }
  })
