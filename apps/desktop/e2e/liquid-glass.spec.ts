import { allowSoftwareGlass, expect, sizeWindow, test } from './fixtures'

/**
 * The vendored Liquid Glass kit (components/liquid-glass) under the production CSP: every renderer it
 * has (the shared engine, the controls' runtime, the popup, the toast's page lean, the sweep) draws
 * on the design page without a CSP violation or an error in the console.
 */
test('every liquid glass component renders on the design page under the production CSP', async ({ hop }) => {
  // The kit on software WebGL (allowSoftwareGlass) is slow by nature: a CI runner's single worker
  // needs more than the usual minute and the usual ten seconds per step.
  test.slow()
  const { page } = hop
  const errors: string[] = []
  page.on('console', (m) => void (m.type() === 'error' && errors.push(m.text())))
  page.on('pageerror', (e) => void errors.push(String(e)))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await allowSoftwareGlass(page)
  await page.evaluate(() => { location.hash = '#/design' })
  const glass = page.locator('[data-preview=liquid-glass]')
  await expect(glass).toBeVisible()
  // The engine draws each surface into its own 2D canvas.
  await expect.poll(() => glass.locator('canvas').count()).toBeGreaterThan(5)
  const shot = process.env['LG_SHOTS']
  if (shot) await glass.screenshot({ path: `${shot}/01-rest.png` })

  // Popup family: a menu grows out of its button and closes on Escape.
  await glass.getByRole('button', { name: 'New' }).click()
  await expect(page.getByRole('menuitem', { name: 'SSH session' })).toBeVisible()
  if (shot) await page.screenshot({ path: `${shot}/02-dropdown.png` })
  await page.keyboard.press('Escape')

  // Dialog rises; Cancel closes it.
  await glass.getByRole('button', { name: 'Delete…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Delete core-sw1?' })
  await expect(dialog).toBeVisible()
  if (shot) await page.screenshot({ path: `${shot}/03-dialog.png` })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)

  // Toast (page lean, its own WebGL2 context).
  await glass.getByRole('button', { name: 'Toast' }).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Saved')).toBeVisible({ timeout: 30_000 })
  if (shot) await page.screenshot({ path: `${shot}/04-toast.png` })

  // Controls runtime: the switch flips.
  const sw = glass.getByRole('switch', { name: 'Read-only' })
  await expect(sw).toBeChecked()
  await sw.click()
  await expect(sw).not.toBeChecked()

  expect(errors.filter((e) => !/Autofill/.test(e))).toEqual([])
})

test('the start screen has no sideways scrollbar in a small window with glass on', async ({ hop }) => {
  const { app, page } = hop
  await allowSoftwareGlass(page)
  await sizeWindow(app, page, 700, 600)
  const launcher = page.locator('[data-launcher]')
  // The search field's canvas paints past its box; it must not widen what the wheel can scroll.
  await expect(launcher.locator('canvas').first()).toBeAttached()
  expect(await launcher.evaluate((el) => getComputedStyle(el).overflowX)).toBe('hidden')
})
