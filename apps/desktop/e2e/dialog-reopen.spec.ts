import { expect, MOD, showSessions, test, treeRow, waitForWorkspace, type Netaira } from './fixtures'

/**
 * The backdrop leaves the page before the dialog does. Reopened in between, the dialog was kept and
 * the backdrop was new, so it lay over the dialog: everything was dimmed and nothing took a click.
 */
test('a dialog opened again while it closes is in front of its backdrop, with the focus in it', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await page.addStyleTag({ content: ':root { --dur-dialog-exit: 3000ms !important; --dur-exit: 50ms !important; }' })
  const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
  const start = page.getByRole('button', { name: 'Show the device panel' })
  await start.focus()
  await page.keyboard.press(`${MOD}+Shift+M`)
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.bg-scrim')).toHaveCount(0)
  await expect(page.locator('.hop-dialog')).toHaveCount(1)
  await page.keyboard.press(`${MOD}+Shift+M`)
  await expect(page.locator('.hop-dialog')).toHaveCount(1)
  await expect(page.locator('.hop-dialog')).toHaveAttribute('data-state', 'open')
  await page.waitForTimeout(500)
  expect(await dlg.evaluate((el) => el.contains(document.activeElement))).toBe(true)
  await dlg.getByRole('button', { name: 'Close', exact: true }).last().click({ timeout: 3000 })
  await expect(page.locator('.hop-dialog')).toHaveCount(0)
  // Back where the keyboard was before the first opening, not in the terminal.
  await expect(start).toBeFocused()
})

test('a dialog with a field that takes the focus gives it back where it was', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  const start = page.getByRole('button', { name: 'Show the device panel' })
  await start.focus()
  await page.keyboard.press(`${MOD}+Shift+M`)
  const field = page.getByRole('dialog', { name: 'Run on many devices' }).getByLabel('Show command')
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(start).toBeFocused()
  // From the terminal, back to the terminal.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.press(`${MOD}+Shift+M`)
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()
})

test('after a sign-in the keys go to the device, also when it was connected from a menu', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await page.evaluate(async (port) => {
    await window.netaira.sessions.save({ folderId: null, name: 'asks', host: '127.0.0.1', port, protocol: 'ssh', platform: 'iosxe', username: 'admin', credentialId: null, logToFile: false, notes: '', options: {} } as never)
  }, hop.sims.ios.port)
  await page.reload()
  await waitForWorkspace(page)
  await showSessions(page)
  const signIn = async () => {
    const pw = page.locator('[role=dialog] input[type=password]')
    await expect(pw).toBeFocused()
    await page.keyboard.type('admin')
    await page.keyboard.press('Enter')
    await expect(pw).toHaveCount(0)
  }
  for (const [item, mark] of [['Connect', 'one'], ['Connect in split', 'two']] as const) {
    await treeRow(page, 'asks').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: item, exact: true }).click()
    await signIn()
    await expect.poll(hop.termText).toMatch(/core-sw1[#>]\s*$/)
    await expect(page.locator('[data-pane-id][data-focused] .xterm-helper-textarea')).toBeFocused()
    await page.keyboard.type(`show ${mark}`)
    await expect.poll(hop.termText).toContain(`show ${mark}`)
  }
})

test('after unlocking for a connection the keys go to the device', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await page.evaluate(async () => {
    await window.netaira.vault.setMode({ mode: 'master', password: 'correct-horse-battery' } as never)
    await window.netaira.vault.lock()
  })
  await showSessions(page)
  await treeRow(page, 'core-sw1').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Connect', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'Unlock Netaira' })
  await dlg.getByLabel('Master password').fill('correct-horse-battery')
  await dlg.getByLabel('Master password').press('Enter')
  await expect(dlg).toHaveCount(0)
  await expect.poll(hop.termText).toMatch(/core-sw1[#>]\s*$/)
  await expect(page.locator('[data-pane-id][data-focused] .xterm-helper-textarea')).toBeFocused()
})

/** A sign-in question, as a dropped session or a slow device sends it: at a moment nobody chose. */
async function asked(hop: Netaira) {
  await hop.app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('prompt:ask', { id: 'late', sessionName: 'core-sw1', attempt: 1, prompt: { kind: 'secret', secret: 'password', label: 'Password', host: '10.0.0.1' } })
  })
  const pw = hop.page.locator('[role=dialog] input[type=password]')
  await expect(pw).toBeFocused()
  await hop.page.keyboard.type('secret')
  await hop.page.keyboard.press('Enter')
  await expect(pw).toHaveCount(0)
}

test('a sign-in question over something being typed gives the keyboard back to it', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Notes' }).click()
  const notes = panel.getByRole('textbox', { name: /Notes for this session/ })
  await notes.fill('a note')
  await asked(hop)
  await expect(notes).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.type(' goes on')
  await expect(notes).toHaveValue('a note goes on')
  // Two connections ask at once: the second question replaces the first.
  await hop.app.evaluate(({ BrowserWindow }) => {
    for (const id of ['first', 'second']) {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send('prompt:ask', { id, sessionName: id, attempt: 1, prompt: { kind: 'secret', secret: 'password', label: 'Password', host: '10.0.0.1' } })
    }
  })
  for (const id of ['first', 'second']) {
    const dlg = page.getByRole('dialog', { name: 'Password' }).filter({ hasText: id })
    await expect(dlg.locator('input')).toBeFocused()
    await page.keyboard.type('secret')
    await page.keyboard.press('Enter')
    await expect(dlg).toHaveCount(0)
  }
  await expect(notes).toBeFocused()
  await page.keyboard.press(`${MOD}+Shift+M`)
  const field = page.getByRole('dialog', { name: 'Run on many devices' }).getByLabel('Show command')
  await field.fill('show ')
  await asked(hop)
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(notes).toBeFocused()
  // From the terminal, back to the terminal.
  await page.locator('.xterm:visible').first().click()
  await asked(hop)
  await expect(page.locator('[data-pane-id][data-focused] .xterm-helper-textarea')).toBeFocused()
  expect(await hop.termText()).not.toMatch(/goes on|secret/)
})

test('Connect from the menu of a session that asks nothing puts the keyboard on the device', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await page.evaluate(() => window.netaira.vault.setMode({ mode: 'master', password: 'correct-horse-battery' } as never))
  await showSessions(page)
  for (const name of ['core-sw1', 'dist-eos1']) {
    await treeRow(page, name).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Connect', exact: true }).click()
    await expect.poll(hop.termText).toMatch(new RegExp(`${name}[#>]\\s*$`))
    await expect(page.locator('[role=dialog]')).toHaveCount(0)
    await expect(page.locator('[data-pane-id][data-focused] .xterm-helper-textarea')).toBeFocused()
    await page.keyboard.type('show clock')
    await expect.poll(hop.termText).toMatch(new RegExp(`${name}[#>] ?show clock`))
  }
  // In front already: straight to it.
  await treeRow(page, 'dist-eos1').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Connect', exact: true }).click()
  await expect(page.locator('[data-pane-id][data-focused] .xterm-helper-textarea')).toBeFocused()
  // Open already: the same item goes to it.
  await treeRow(page, 'core-sw1').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Connect', exact: true }).click()
  await expect.poll(hop.termText).toMatch(/core-sw1/)
  await expect(page.locator('[data-pane-id][data-focused] .xterm-helper-textarea')).toBeFocused()
})
