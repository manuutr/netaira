import { expect, test } from './fixtures'

/** The question comes before anything shuts down: it used to come after, so Cancel left a window whose sessions were gone. */
test('quitting asks first: Cancel keeps every session, and a failed connection is not counted', async ({ hop }) => {
  const { app, page } = hop
  await page.evaluate(async () => {
    const { id: _id, ...rest } = (await window.netaira.sessions.list()).sessions.find((s) => s.name === 'core-sw1')!
    await window.netaira.sessions.save({ ...rest, name: 'edge-r9', port: 1, credentialId: null })
  })
  await page.reload()
  await page.getByRole('treeitem').filter({ hasText: 'edge-r9' }).last().dblclick()
  await expect(page.locator('[data-connection-strip]:visible')).toContainText('Could not connect')
  await hop.connect('core-sw1')

  const asked = await app.evaluate(async ({ app, dialog }) => {
    const e2e = process.env['NETAIRA_E2E']
    const show = dialog.showMessageBoxSync
    const messages: string[] = []
    delete process.env['NETAIRA_E2E']
    dialog.showMessageBoxSync = ((...a: unknown[]) => (messages.push((a.at(-1) as { message: string }).message), 1)) as typeof show
    app.quit()
    await new Promise((r) => setTimeout(r, 1500))
    dialog.showMessageBoxSync = show
    process.env['NETAIRA_E2E'] = e2e
    return messages
  })
  expect(asked).toEqual(['Close 1 open session?'])
  // Still connected: the device answers.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show clock\r')
  await expect.poll(hop.termText).toMatch(/UTC[\s\S]*core-sw1[#>]\s*$/)
})
