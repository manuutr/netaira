import { expect, MOD, test, waitForWorkspace } from './fixtures'

test('Reconnect opens a tab whose first open was refused', async ({ hop }) => {
  const { page } = hop
  // Main refuses the first open, as it does while an update is about to install.
  await hop.app.evaluate(({ ipcMain }) => {
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    const real = map.get('term:open')!
    let first = true
    map.set('term:open', async (...a) => {
      if (!first) {
        await new Promise((r) => setTimeout(r, 1500)) // the credentials take a moment
        return real(...a)
      }
      first = false
      throw new Error('Netaira is restarting to install an update')
    })
  })
  await page.getByText('core-sw1', { exact: true }).first().dblclick()
  const again = page.getByRole('button', { name: /^Reconnect/ }).first()
  await expect(again).toBeVisible()
  await again.click()
  // Nothing left to click a second time while it opens.
  await expect(again).toBeHidden({ timeout: 1000 })
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
})

test('a copy the system refuses is said, from the terminal and the text view', async ({ hop }) => {
  const { page } = hop
  const failed = page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Could not copy' })
  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Version[\s\S]*core-sw1#\s*$/)
  // The block is known once the output has been quiet for a moment.
  const bar = page.getByRole('button', { name: 'Copy output', exact: true })
  await page.locator('.xterm:visible').first().hover({ position: { x: 200, y: 160 } })
  await expect(bar.first()).toBeVisible()
  type Hook = { __netairaTest: { clipboard: { refuse(on: boolean): void; set(t: string): void; get(): string } } }
  await page.evaluate(() => {
    const c = (window as unknown as Hook).__netairaTest.clipboard
    c.set('older')
    c.refuse(true)
  })
  await page.keyboard.press(`${MOD}+Alt+KeyC`)
  await expect(failed).toBeVisible()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Output copied' })).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as Hook).__netairaTest.clipboard.get())).toBe('older')

  await page.keyboard.press(`${MOD}+Alt+B`)
  const view = page.getByRole('dialog', { name: 'Terminal text: core-sw1' })
  await view.getByTestId('buffer-text').press('Alt+ArrowUp')
  await view.getByRole('button', { name: 'Copy command output' }).click()
  await expect(view.getByTestId('buffer-status')).toHaveText('Could not copy')
  await page.keyboard.press('Escape')
  await expect(view).toHaveCount(0)

  await page.evaluate(() => (window as unknown as Hook).__netairaTest.clipboard.refuse(false))
  await page.keyboard.press(`${MOD}+Alt+KeyC`)
  await expect.poll(() => page.evaluate(() => (window as unknown as Hook).__netairaTest.clipboard.get())).toContain('Version')
})

test('Settings: a list that cannot be read says so and can be read again', async ({ hop }) => {
  const { page } = hop
  await hop.app.evaluate(({ ipcMain }) => {
    for (const channel of ['controllers:list', 'documents:list', 'mcpClient:list']) {
      let first = true
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => {
        if (!first) return []
        first = false
        throw new Error('The database is busy.')
      })
    }
  })
  await waitForWorkspace(page)
  await page.keyboard.press(`${MOD}+Comma`)
  await page.getByRole('tab', { name: 'Assistant' }).click()
  for (const what of ['controllers', 'documents', 'servers']) {
    const alert = page.getByRole('alert').filter({ hasText: `Could not read the ${what}: The database is busy.` })
    await expect(alert).toBeVisible()
    await alert.getByRole('button', { name: 'Try again' }).click()
    await expect(alert).toHaveCount(0)
  }
})

test('a session deleted before its tab opens is said in plain words', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.app.evaluate(({ ipcMain }) => {
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    const real = map.get('term:open')!
    map.set('term:open', async (e, req) => real(e, { ...(req as object), sessionId: 'deleted-meanwhile' }))
  })
  await page.getByText('core-sw1', { exact: true }).first().dblclick()
  const strip = page.locator('[data-connection-strip]')
  await expect(strip).toContainText('This session no longer exists.')
  await expect(strip).toHaveAttribute('role', 'status')
  // Said once: no notice repeats what the strip shows. Asked again, Reconnect does answer.
  const notices = page.getByRole('region', { name: 'Notifications' }).getByRole('listitem')
  await page.waitForTimeout(500)
  await expect(notices).toHaveCount(0)
  await page.getByRole('button', { name: /^Reconnect/ }).first().click()
  await expect(notices.filter({ hasText: 'Could not reconnect to core-sw1' })).toBeVisible()
})

test('a tab that cannot open while a dialog covers it is said in a notice', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('term:open')
    ipcMain.handle('term:open', async () => {
      await new Promise((r) => setTimeout(r, 1500))
      throw new Error('The vault did not answer.')
    })
  })
  await page.getByText('core-sw1', { exact: true }).first().dblclick()
  await expect(page.locator('.xterm:visible').first()).toBeVisible()
  await page.keyboard.press(`${MOD}+Comma`)
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Could not open core-sw1' })).toHaveCount(1)
})
