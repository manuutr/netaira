import { expect, MOD, test, treeRow, waitForWorkspace } from './fixtures'

test('typing a session\'s exact name selects it in every list, not one that starts the same', async ({ hop }) => {
  const { page } = hop
  // Many similar names, stored before the exact one: with random ids, some used to win.
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    for (const name of ['c1-sw10', 'c1-sw11', 'c1-sw12', 'c1-sw13', 'c1-sw14', 'c1-sw1 (telnet)', 'c1-sw1']) await window.netaira.sessions.save({ ...rest, name })
  })
  await page.reload()
  await waitForWorkspace(page)
  const type = async (field: ReturnType<typeof page.locator>) => {
    await expect(field).toBeFocused()
    await page.keyboard.type('c1-sw1', { delay: 15 })
  }
  const first = page.getByRole('dialog').locator('[cmdk-item][data-selected=true]')

  await page.keyboard.press(`${MOD}+K`)
  await type(page.getByRole('combobox', { name: 'Command palette' }))
  await expect(first).toHaveText(/^c1-sw1 127/)
  await page.keyboard.press('Escape')

  await page.keyboard.press(`${MOD}+P`)
  await type(page.getByPlaceholder('Go to session…'))
  await expect(first).toHaveText(/^c1-sw1admin@/)
  await page.keyboard.press('Escape')

  await page.keyboard.press(`${MOD}+O`)
  await type(page.getByRole('textbox', { name: 'Quick connect' }))
  await expect(page.getByRole('group', { name: 'Saved sessions' }).getByRole('button').first()).toHaveText(/^c1-sw1admin@/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // An empty pane, and Enter: the device that opens is the one typed.
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Split right')
  await page.keyboard.press('Enter')
  await type(page.getByPlaceholder('Search sessions or enter user@host'))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: 'core-sw1 + c1-sw1', exact: true })).toBeVisible()
})

/** Every way a list used to put another device under Enter (v1.9.9), pressed for real. */
test('Enter opens the device that was typed: similar tabs open, a renamed tab, a replaced query, an address', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    for (const [name, host] of [['edge-sw10', '127.0.0.1'], ['edge-sw1', '127.0.0.1'], ['stack-1', '127.0.0.1'], ['stack-12', '127.0.0.1'], ['wan-a', '127.0.0.10'], ['wan-b', '127.0.0.1'], ['core-sw1.lima.example.net', '127.0.0.1']] as const)
      await window.netaira.sessions.save({ ...rest, name, host, ...(name === 'wan-b' ? { username: 'wan' } : {}) })
  })
  await page.reload()
  await waitForWorkspace(page)
  await treeRow(page, 'edge-sw10').dblclick()
  await expect.poll(() => hop.termText()).toMatch(/core-sw1#\s*$/)
  const chosen = page.getByRole('dialog').locator('[cmdk-item][data-selected=true]')
  const go = page.getByPlaceholder('Go to session…')
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  const active = () => page.evaluate(() => document.querySelector('#sidebar [role=tab][aria-selected=true]')?.textContent ?? '')
  const esc = async () => { await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0) }

  // A similar connection is open: its group no longer goes first.
  for (const [key, field, prefix] of [['P', go, ''], ['K', palette, '@'], ['K', palette, '']] as const) {
    await page.keyboard.press(`${MOD}+${key}`)
    await expect(field).toBeFocused()
    await page.keyboard.type(`${prefix}edge-sw1`)
    await expect(chosen).toHaveText(/^edge-sw1(admin@| 127)/)
    // A query replaced in one step (a paste).
    await field.fill(`${prefix}zzzz`)
    await field.fill(`${prefix}stack-12`)
    await expect(chosen).toHaveText(/^stack-12(admin@| 127)/)
    await field.fill(`${prefix}stack-1`)
    await expect(chosen).toHaveText(/^stack-1(admin@| 127)/)
    await esc()
  }
  // The exact address, not a longer one.
  await page.keyboard.press(`${MOD}+P`)
  await go.fill('wan@127.0.0.1')
  await expect(chosen).toHaveText(/^wan-bwan@127\.0\.0\.1/)
  await go.fill('127.0.0.10')
  await expect(chosen).toHaveText(/^wan-a/)
  await esc()
  // An address that isn't saved opens nothing.
  await page.keyboard.press(`${MOD}+P`)
  await go.fill('10.21.1.254')
  await expect(page.getByText('No session matches.')).toBeVisible()
  await esc()
  await page.keyboard.press(`${MOD}+K`)
  for (const q of ['10.20.300.1', '@10.20.300.1']) {
    await palette.fill(q)
    await expect(page.getByRole('dialog').locator('[cmdk-item][data-value^="connect "], [cmdk-item][data-value^="tab "]')).toHaveCount(0)
  }
  await esc()
  // A saved name with dots is a session before it is a host to connect to.
  await page.keyboard.press(`${MOD}+K`)
  await palette.fill('core-sw1.lima.example.net')
  await expect(chosen).toHaveText(/^core-sw1\.lima\.example\.net 127/)
  await palette.fill('core-sw1.lima.example.org')
  await expect(chosen).toHaveText(/^Connect to/)
  await esc()

  // For real: Enter, and a tab with another title.
  await page.keyboard.press(`${MOD}+P`)
  await expect(go).toBeFocused()
  await page.keyboard.type('edge-sw1')
  await page.keyboard.press('Enter')
  await expect.poll(active).toMatch(/^edge-sw1(?!0)/)
  await page.locator('#sidebar').getByRole('tab', { name: 'edge-sw1', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename…' }).click()
  const name = page.getByRole('dialog').getByRole('textbox')
  await expect(name).toBeFocused()
  await name.fill('uplink work')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const [key, field] of [['K', palette], ['P', go]] as const) {
    await page.keyboard.press(`${MOD}+${key}`)
    await field.fill('edge-sw1')
    await expect(chosen).toHaveText(/^uplink work/)
    await esc()
  }
})

test('From Go to session straight to the palette: what is typed stays in the palette', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+P`)
  await expect(page.getByPlaceholder('Go to session…')).toBeFocused()
  await page.keyboard.press(`${MOD}+K`)
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  await expect(palette).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  // Past the exit fade, when the list that closed gives its focus back.
  await page.waitForTimeout(600)
  await expect(palette).toBeFocused()
  await page.keyboard.type('zqx')
  await expect(palette).toHaveValue('zqx')
  expect(await hop.termText()).not.toContain('zqx')
  // A command that opens the palette in another mode does so from inside it.
  await palette.fill('>run a snippet')
  await page.keyboard.press('Enter')
  await expect(palette).toHaveValue('!')
  await expect(palette).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()
})

test('An empty pane connects to a whole address as typed, not to a saved one that begins with it', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    for (const [name, host] of [['10.77.0.10', '10.77.0.10'], ['sw9.lab.network', '10.77.0.20'], ['r1', 'r1.lima.example.net'], ['wan', '10.77.0.30']] as const)
      await window.netaira.sessions.save({ ...rest, name, host })
  })
  await page.reload()
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>split right')
  await page.keyboard.press('Enter')
  const pane = page.locator('[data-launcher]').last()
  const field = pane.getByRole('combobox')
  const chosen = pane.locator('[cmdk-item][data-selected=true]')
  for (const [typed, first] of [
    ['10.77.0.1', /^Connect to/], ['sw9.lab.net', /^Connect to/], ['admin@sw9.lab.net', /^Connect to/], ['10.77.0.1:23', /^Connect to/],
    ['10.77.0.10', /^10\.77\.0\.10/], ['10.77.0.30', /^wan/], ['r1.lima', /^r1/], ['sw9.lab.network', /^sw9\.lab\.network/]
  ] as const) {
    await field.fill(typed)
    await expect(chosen, typed).toHaveText(first)
  }
})
