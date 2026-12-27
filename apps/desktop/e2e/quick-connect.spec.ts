import type { Locator } from '@playwright/test'
import { createServer, type Server } from 'node:net'
import { MOD, expect, showSessions, test, treeRow, waitForWorkspace } from './fixtures'

/** A quick connect that fails says why, keeps the address editable, and Enter tries it again in the same tab. */
test('a failed quick connect gives the reason; Enter tries again, editing starts over', async ({ hop }) => {
  const { page } = hop
  // A port nothing listens on: taken once so it is a real one, then released.
  const srv: Server = createServer().listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const port = (srv.address() as { port: number }).port
  await new Promise((r) => srv.close(r))

  await page.keyboard.press(`${MOD}+O`)
  const dlg = page.getByRole('dialog', { name: 'Quick connect' })
  const box = dlg.getByRole('textbox', { name: 'Quick connect' })
  await box.fill(`admin@127.0.0.1:${port}`)
  await box.press('Enter')
  await expect(dlg.locator('#quick-failed')).toHaveText(/^Connection refused$/)
  await expect(dlg.getByRole('button', { name: /^Try again:/ })).toBeEnabled()
  const failures = async () => (await hop.termText()).match(/Connection failed/g)?.length ?? 0
  await expect.poll(failures).toBe(1)

  await box.press('Enter')
  await expect.poll(failures).toBeGreaterThan(1)
  await expect(page.locator('.xterm')).toHaveCount(1)
  await expect(dlg.locator('#quick-failed')).toBeVisible()

  await box.press('End')
  await box.press('Backspace')
  await expect(dlg.locator('#quick-failed')).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: /^Connect:/ })).toBeVisible()
  await box.fill(`admin@127.0.0.1:${port}`)
  await box.press('Enter')
  await expect(dlg.locator('#quick-failed')).toBeVisible()
})

test('a pasted ssh command goes to the unsaved connection it already opened, not to a second one', async ({ hop }) => {
  const { page } = hop
  // A port nothing listens on: the tab stays, which is all this needs.
  const srv: Server = createServer().listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const { port } = srv.address() as { port: number }
  await new Promise((r) => srv.close(r))
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  const first = page.getByRole('dialog').locator('[cmdk-item][data-selected=true]')
  const command = `ssh -p ${port} admin@127.0.0.1`
  await page.keyboard.press(`${MOD}+K`)
  await palette.fill(command)
  await expect(first).toHaveText(/^Connect to /)
  await page.keyboard.press('Enter')
  await expect(page.locator('.xterm')).toHaveCount(1)
  await expect(palette).toHaveCount(0)

  await page.keyboard.press(`${MOD}+K`)
  await palette.fill(command)
  await expect(first).toHaveText(/Open$/)
  // The user is not needed to know it.
  await palette.fill(`ssh -p ${port} 127.0.0.1`)
  await expect(first).toHaveText(/Open$/)
  // Another port is another device.
  await palette.fill(`ssh -p ${port === 65535 ? 1024 : port + 1} admin@127.0.0.1`)
  await expect(first).toHaveText(/^Connect to /)
  await palette.fill(command)
  await expect(first).toHaveText(/Open$/)
  await page.keyboard.press('Enter')
  await expect(palette).toHaveCount(0)
  await expect(page.locator('.xterm')).toHaveCount(1)
})

test('a pasted command goes to the open connection of a saved session, until the session is edited', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const s = await page.evaluate(async () => (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'core-sw1')!)
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  const first = page.getByRole('dialog').locator('[cmdk-item][data-selected=true]')
  await page.keyboard.press(`${MOD}+K`)
  await palette.fill(`ssh -p ${s.port} ${s.username}@${s.host}`)
  await expect(first).toHaveText(/^core-sw1.*Open$/)
  await palette.fill(`telnet ${s.host} ${s.port}`)
  await expect(first).toHaveText(/^Connect to /)
  await page.keyboard.press('Escape')
  await expect(palette).toHaveCount(0)

  // The tab is still on the old address: the new one is not open.
  await showSessions(page)
  const chip = page.locator('[data-edited-since]')
  await expect(chip).toHaveCount(0)
  const live = treeRow(page, 'core-sw1').getByRole('img', { name: /connected/i })
  await expect(live).toHaveCount(1)
  await treeRow(page, 'core-sw1').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit…', exact: true }).click()
  const form = page.getByRole('dialog', { name: /Edit core-sw1/ })
  const host = form.getByLabel('Host', { exact: true })
  await host.fill('ssh 10.9.9.9')
  await host.press('Tab')
  await expect(host).toHaveValue('10.9.9.9')
  await form.getByRole('button', { name: /^Save/ }).first().click()
  await expect(form).toHaveCount(0)
  // Its row no longer looks connected: that tab is on the old address.
  await expect(live).toHaveCount(0)
  // And the tab says so.
  await expect(chip).toHaveText('old address')
  // The status bar names the device the tab is on, and copies that address.
  await expect(page.locator('.status-bar').getByRole('button', { name: `core-sw1, copy address ${s.username}@127.0.0.1:${s.port}` })).toBeVisible()
  await expect(chip).toHaveAccessibleName(new RegExp(`^old address: This tab still uses ${s.username}@127\\.0\\.0\\.1:${s.port}\\. core-sw1 is now ${s.username}@10\\.9\\.9\\.9:22`))
  await page.keyboard.press(`${MOD}+K`)
  await palette.fill('ssh 10.9.9.9')
  await expect(first).toHaveText(/^Connect to /)
  // By name, Enter opens the session where it points now, not the old tab.
  await palette.fill('core-sw1')
  await expect(first).toHaveText(/10\.9\.9\.9/)
  await page.keyboard.press('Escape')
  await expect(palette).toHaveCount(0)
  await page.keyboard.press(`${MOD}+P`)
  await page.getByPlaceholder('Go to session…').fill('10.9.9.9')
  await expect(page.locator('[cmdk-item][data-selected=true]')).toHaveAttribute('data-value', /^host:/)
  await page.keyboard.press('Escape')
  await page.screenshot({ path: test.info().outputPath('old-address.png') })
  // In a narrow pane it is an icon, and the strip's last button stays inside it.
  const strip = page.locator('[data-connection-strip]').first()
  await page.locator('[data-terminal-area]').evaluate((el) => (el.style.width = '260px'))
  await expect(chip.locator('svg')).toBeVisible()
  await expect(chip.getByText('old address')).toBeHidden()
  const right = async (l: Locator) => { const b = (await l.boundingBox())!; return b.x + b.width }
  expect(await right(strip.getByRole('button').last())).toBeLessThanOrEqual((await right(strip)) + 0.5)
  await page.locator('[data-terminal-area]').evaluate((el) => (el.style.width = ''))
  // A click opens the session where it points now; that tab has nothing to say.
  await chip.click()
  await expect(page.locator('.xterm')).toHaveCount(2)
  await expect(page.locator('[data-edited-since]:visible')).toHaveCount(0)
})

test('a device behind a jump host gives neither its connection nor its name to the same address here', async ({ hop }) => {
  const { page } = hop
  const srv: Server = createServer().listen(0, '127.0.0.1')
  await new Promise((r) => srv.once('listening', r))
  const { port } = srv.address() as { port: number }
  await new Promise((r) => srv.close(r))
  await page.evaluate(async (port) => {
    const { sessions } = await window.netaira.sessions.list()
    const { id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    await window.netaira.sessions.save({ ...rest, name: 'customer-a', username: 'admin', port, options: { ssh: { jump: [id] } } } as never)
  }, port)
  await page.reload()
  await waitForWorkspace(page)
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  const first = page.getByRole('dialog').locator('[cmdk-item][data-selected=true]')
  await page.keyboard.press(`${MOD}+K`)
  // It is there by name.
  await palette.fill('customer-a')
  await expect(first).toHaveText(/^customer-a.* via core-sw1$/)
  await palette.fill(`ssh -p ${port} admin@127.0.0.1`)
  await expect(first).toHaveText(/^Connect to /)
  await expect(first).not.toHaveText(/customer-a/)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: new RegExp(`admin@127\\.0\\.0\\.1:${port}`) })).toBeVisible()
  await expect(page.getByRole('tab', { name: /customer-a/ })).toHaveCount(0)
})
