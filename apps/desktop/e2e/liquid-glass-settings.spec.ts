import { allowSoftwareGlass, expect, openSettings, test } from './fixtures'

/**
 * The Liquid Glass kit in Settings (and the one checkbox form): the switches, the theme tabs, the
 * font size slider, the provider select and the privacy tiles keep the names and roles the rest of
 * the suite uses; the select's Escape closes only its list; high contrast keeps our own controls.
 * LG_SHOTS=<dir> also saves screenshots.
 */
const shot = process.env['LG_SHOTS']

test('settings: glass controls keep their names, and Escape in the provider list keeps Settings open', async ({ hop }) => {
  const { page } = hop
  const errors: string[] = []
  page.on('pageerror', (e) => void errors.push(String(e)))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await allowSoftwareGlass(page)
  const dlg = await openSettings(page)

  // Workspace: the theme is the glass tabs, the switches the kit's (a canvas inside, our name on it).
  const theme = dlg.getByRole('radiogroup', { name: 'Theme', exact: true })
  await expect(theme.getByRole('radio')).toHaveCount(4)
  const motion = dlg.getByRole('switch', { name: 'Reduce motion' })
  await expect(motion.locator('canvas')).toHaveCount(1)
  await expect(motion).toHaveAttribute('aria-checked', 'false')
  if (shot) await dlg.screenshot({ path: `${shot}/settings-workspace.png` })
  await motion.click()
  await expect(motion).toHaveAttribute('aria-checked', 'true')
  await motion.press('Space')
  await expect(motion).toHaveAttribute('aria-checked', 'false')

  // Themes & fonts: the font size is a slider; the arrow keys step it by half a pixel.
  await dlg.getByRole('tab', { name: 'Themes & fonts' }).click()
  const size = dlg.getByRole('slider', { name: 'Font size' })
  await size.focus()
  await page.keyboard.press('ArrowRight')
  await expect(dlg.getByTestId('font-size-value')).toHaveText('13.5 px')
  if (shot) await dlg.locator('[data-setting-key="termFontSize"]').screenshot({ path: `${shot}/settings-font-size.png` })

  // Assistant: the provider is the glass select. Escape closes its list, not Settings.
  await dlg.getByRole('tab', { name: 'Assistant' }).click()
  const provider = dlg.getByRole('combobox', { name: 'Provider', exact: true })
  await expect(provider).toHaveText('Anthropic (Claude)')
  await provider.click()
  await expect(page.getByRole('option', { name: /OpenAI/ })).toBeVisible()
  if (shot) await page.screenshot({ path: `${shot}/settings-provider-open.png` })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('option')).toHaveCount(0)
  await expect(dlg).toBeVisible()
  await expect(provider).toBeFocused()

  // Updates & privacy: three questions, one answer open at a time.
  await dlg.getByRole('tab', { name: 'Updates & privacy' }).click()
  const leaves = dlg.getByRole('button', { name: 'What leaves this machine?' })
  await leaves.click()
  await expect(leaves).toHaveAttribute('aria-expanded', 'true')
  await expect(dlg.getByRole('region', { name: 'What leaves this machine?' })).toContainText('crash reports you opted into')
  if (shot) await dlg.screenshot({ path: `${shot}/settings-privacy.png` })
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()
  expect(errors).toEqual([])
})

test('high contrast keeps our own switch, slider and segmented control', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.settings.update({ theme: 'contrast' }))
  // Glass allowed, so it is the theme that keeps our own controls.
  await allowSoftwareGlass(page)
  const dlg = await openSettings(page)
  const motion = dlg.getByRole('switch', { name: 'Reduce motion' })
  await expect(motion).toBeVisible()
  await expect(motion.locator('canvas')).toHaveCount(0)
  await expect(dlg.getByRole('radiogroup', { name: 'Theme', exact: true }).getByRole('radio')).toHaveCount(4)
  await dlg.getByRole('tab', { name: 'Themes & fonts' }).click()
  await expect(dlg.getByRole('spinbutton', { name: 'Font size' })).toBeVisible()
})

test('with glass on, every settings switch sits at the right edge of its row', async ({ hop }) => {
  const { page } = hop
  await allowSoftwareGlass(page)
  const dlg = await openSettings(page)
  await dlg.getByRole('tab', { name: 'Terminal', exact: true }).click()
  const switches = dlg.locator('[data-settings-control] [data-glass-toggle]')
  await expect(switches.first()).toBeVisible()
  // Alone in the row (Autocomplete) and beside a button (Restore history): one shared right edge.
  // Blink stays with the cursor choices beside it; a rule set's switch leads its line in the list.
  const gaps = await switches.evaluateAll((els) =>
    els
      .map((el) => ({ name: el.querySelector('[role="switch"]')?.getAttribute('aria-label') ?? el.textContent ?? '', gap: Math.round(el.closest('[data-settings-control]')!.getBoundingClientRect().right - el.getBoundingClientRect().right) }))
      .filter((x) => !/^(Blink|Use )/i.test(x.name))
  )
  expect(gaps.map((x) => x.name)).toEqual(expect.arrayContaining(['Restore history', 'Autocomplete']))
  expect(gaps.filter((x) => Math.abs(x.gap) > 2)).toEqual([])
})

test('with glass on, the provider and model menus have one width', async ({ hop }) => {
  const { page } = hop
  await allowSoftwareGlass(page)
  const dlg = await openSettings(page)
  await dlg.getByRole('tab', { name: 'Assistant', exact: true }).click()
  const provider = dlg.locator('[data-setting-key="aiProvider"] button').first()
  const model = dlg.locator('[data-setting-key="aiModel"] button').first()
  await expect(provider).toContainText('Anthropic')
  await expect(model).toContainText('Claude')
  const [a, b] = await Promise.all([provider, model].map((l) => l.evaluate((e) => e.getBoundingClientRect().width)))
  expect(Math.abs(a! - b!)).toBeLessThan(2)
})
