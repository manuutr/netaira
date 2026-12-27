import { createServer, type Server } from 'node:net'
import { MOD, expect, test } from './fixtures'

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
  // Another port is another device.
  await palette.fill(`ssh -p ${port === 65535 ? 1024 : port + 1} admin@127.0.0.1`)
  await expect(first).toHaveText(/^Connect to /)
  await palette.fill(command)
  await expect(first).toHaveText(/Open$/)
  await page.keyboard.press('Enter')
  await expect(palette).toHaveCount(0)
  await expect(page.locator('.xterm')).toHaveCount(1)
})
