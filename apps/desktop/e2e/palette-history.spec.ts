import { expect, MOD, test } from './fixtures'

test('palette finds a live command block and opens a setting directly', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show interfaces status\r')
  await expect.poll(() => page.evaluate(() => {
    const { blocks } = (window as unknown as { __netairaTest: { blocks: () => { command: string }[] } }).__netairaTest
    return blocks().map((block) => block.command)
  })).toContain('show interfaces status')
  await page.keyboard.press(`${MOD}+K`)
  const search = page.getByRole('combobox', { name: 'Command palette' })
  await search.fill('show interfaces status')
  await expect(page.getByRole('option', { name: /show interfaces status.*Insert/ })).toBeVisible()
  await search.fill('reduce motion')
  await page.getByRole('option', { name: /Reduce motion.*Appearance/ }).click()
  await expect(page.getByRole('switch', { name: 'Reduce motion' })).toBeFocused()
})

test('Quick Connect history can be selected with the arrow keys', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => localStorage.setItem('hopline.quickEndpoints', JSON.stringify(['ssh://admin@core-sw1:22', 'telnet://lab-switch:23'])))
  await page.keyboard.press(MOD + '+O')
  const input = page.getByRole('textbox', { name: 'Quick connect' })
  await input.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('button', { name: 'telnet://lab-switch:23' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('telnet://lab-switch:23')
})

test('Quick Connect validates the address and lists saved sessions that start with the text (P2-6)', async ({ hop }) => {
  const { page } = hop
  await page.keyboard.press(MOD + '+O')
  const input = page.getByRole('textbox', { name: 'Quick connect' })
  await input.fill('admin@10.1.1.')
  await expect(page.locator('#quick-connect-hint')).toContainText('Invalid IPv4 address "10.1.1."')
  await input.fill('core')
  const saved = page.getByRole('group', { name: 'Saved sessions' })
  await expect(saved.getByRole('button', { name: /^core-sw1 admin@/ })).toBeVisible()
  await expect(saved.getByRole('button', { name: /dist-eos1/ })).toHaveCount(0)
  await saved.getByRole('button', { name: /^core-sw1 admin@/ }).first().click()
  await expect(input).toBeHidden()
  // The saved session opens (its stored credential or a password prompt), not a typed copy.
  const pw = page.locator('[role=dialog] input[type=password]')
  await expect.poll(async () => (await pw.isVisible()) || /core-sw1#\s*$/.test(await hop.termText())).toBe(true)
})

test('palette: "bgp" lists only commands that name it, and a bare word offers no quick connect (P1-8)', async ({ hop }) => {
  const { page } = hop
  await page.keyboard.press(`${MOD}+K`)
  const search = page.getByRole('combobox', { name: 'Command palette' })
  await search.fill('>bgp')
  const options = page.getByRole('dialog', { name: 'Command palette' }).getByRole('option')
  await expect(options.filter({ hasText: 'Investigate across devices' })).toHaveCount(1)
  for (const noise of ['Focus the next area', 'Take a workspace tour', 'Show getting started', 'Config backups and diff']) await expect(options.filter({ hasText: noise })).toHaveCount(0)
  await search.fill('bgp')
  await expect(page.getByText('Quick connect', { exact: true })).toHaveCount(0)
  await expect(options.filter({ hasText: /^Connect to/ })).toHaveCount(0)
  await search.fill('10.0.0.1')
  await expect(options.filter({ hasText: /^Connect to/ }).first()).toBeVisible()
})

test('Escape closes the palette even the moment it gets focus, before the dialog has settled', async ({ hop }) => {
  const { page } = hop
  // Under load the test's Escape could land between the input taking focus (autoFocus, at commit)
  // and Radix's Escape handling becoming active; it was lost and the palette stayed open. Fire it in
  // exactly that gap.
  await page.evaluate(() => {
    const on = (e: FocusEvent) => {
      const t = e.target as HTMLElement
      if (t.getAttribute('aria-label') !== 'Command palette') return
      document.removeEventListener('focusin', on, true)
      t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    }
    document.addEventListener('focusin', on, true)
  })
  await page.keyboard.press(`${MOD}+K`)
  await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeHidden()
  // And the ordinary case still works (Esc leaving a picked group first: actions.spec).
  await page.keyboard.press(`${MOD}+K`)
  await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('combobox', { name: 'Command palette' })).toBeHidden()
})

test('launcher opens Quick Connect and protocol examples are editable from the keyboard', async ({ hop: { page } }) => {
  await page.locator('[data-launcher]').getByText('Quick connect…', { exact: true }).click()
  const input = page.getByRole('textbox', { name: 'Quick connect' })
  await expect(input).toBeFocused()
  await input.press('ArrowUp')
  await expect(page.getByRole('button', { name: /^Serial serial:/ })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(input).toBeFocused()
  await expect.poll(() => input.evaluate((el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!))).toBe('/dev/ttyUSB0')
  await page.keyboard.type('COM3')
  await expect(input).toHaveValue('serial://COM3?baud=115200')
  await page.getByRole('button', { name: 'Clear address' }).click()
  await expect(input).toBeFocused()
  await input.fill('bad address')
  await input.press('Enter')
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(input).toHaveAccessibleDescription(/Enter a hostname/)
  await input.fill('lab-switch')
  await expect(input).toHaveAttribute('aria-invalid', 'false')
})
