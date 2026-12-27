import { createServer, type AddressInfo, type Socket } from 'node:net'
import { expect, test } from './fixtures'

/**
 * "@ai …" is drawn by Netaira on the device's own line. Whatever the device prints meanwhile (a late
 * echo, a log message) goes under it, and nothing of the question stays on the prompt afterwards.
 */
test('late echoes and a log message in the middle of an "@ai" question leave a clean prompt', async ({ hop }) => {
  const { page } = hop
  let sock: Socket | null = null
  let received = ''
  const server = createServer((s) => {
    sock = s
    s.write('far-sw1#')
    // Each key answered on its own, one after the other: Ctrl+U first, the space well after it.
    let at = 0
    s.on('data', (d) => {
      for (const c of d.toString('latin1')) {
        received += c
        at = Math.max(at + 250, Date.now() + 250)
        const echo = c === '\x15' ? '\b \b'.repeat(4) : c === '\r' ? '\r\nfar-sw1#' : c
        setTimeout(() => !s.destroyed && s.write(echo), at - Date.now())
      }
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    await page.evaluate(async (port) => {
      await window.netaira.sessions.save({ folderId: null, name: 'far-sw1', host: '127.0.0.1', port, protocol: 'raw', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '', options: {} } as never)
    }, (server.address() as AddressInfo).port)
    await page.reload()
    await page.getByText('far-sw1', { exact: true }).first().dblclick()
    await expect.poll(hop.termText).toMatch(/far-sw1#$/)
    await page.locator('.xterm:visible').first().click()

    await page.keyboard.type('show')
    await expect.poll(hop.termText).toMatch(/far-sw1#show$/)
    // Drawn at once, before the device has answered Ctrl+U or the space; then those answers land.
    await page.keyboard.press('Control+u')
    await page.keyboard.type(' @ai which port')
    await page.waitForTimeout(900)
    expect(await hop.termText()).toMatch(/far-sw1# @ai which port\s*$/)

    // A log message mid-question: it is whole, and the question moves on to the new prompt.
    sock!.write('\r\n%LINK-3-UPDOWN: Interface Gi1/0/4, changed state to down\r\nfar-sw1# ')
    await expect.poll(hop.termText).toMatch(/changed state to down\s*\n\s*far-sw1# @ai which port\s*$/)
    await page.keyboard.type(' is down?\r')
    await expect(page.getByTestId('ai').getByText('which port is down?')).toBeVisible()
    await expect.poll(hop.termText).toMatch(/far-sw1#\s*$/)
    expect(await hop.termText()).not.toContain('@')
    expect(received).toBe('show\x15 ')
  } finally {
    ;(sock as Socket | null)?.destroy()
    server.close()
  }
})

test('Clear scrollback under a long "@ai" question keeps the prompt, and forgets what was there', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Version[\s\S]*core-sw1#\s*$/)
  const question = '@ai ' + 'why is this port down '.repeat(12) + 'end'
  await page.keyboard.type(question)
  await expect.poll(hop.termText).toMatch(/end\s*$/)
  await page.locator('.xterm:visible').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'More', exact: true }).hover()
  await page.getByRole('menuitem', { name: 'Clear scrollback' }).click()
  await expect.poll(async () => (await hop.termText()).trim()).toMatch(/^core-sw1#\s?@ai why/)
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await hop.termText()).trim()).toBe('core-sw1#')
  const saved = () => page.evaluate(async () => {
    const id = (await window.netaira.sessions.list()).sessions.find((s) => s.name === 'core-sw1')!.id
    return (await window.netaira.scrollback.load(id))?.data ?? null
  })
  await expect.poll(saved).toContain('core-sw1#')
  expect(await saved()).not.toContain('Version')
})

test('a tab closed the instant its scrollback is cleared does not save the old history', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Version[\s\S]*core-sw1#\s*$/)
  await page.keyboard.type('exit\r')
  await expect(page.getByRole('button', { name: 'Reconnect' }).first()).toBeVisible()
  const saved = () => page.evaluate(async () => {
    const id = (await window.netaira.sessions.list()).sessions.find((s) => s.name === 'core-sw1')!.id
    return (await window.netaira.scrollback.load(id))?.data ?? null
  })
  await page.keyboard.type('@ai why')
  await expect.poll(hop.termText).toMatch(/@ai why\s*$/)
  await page.locator('.xterm:visible').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'More', exact: true }).hover()
  await expect(page.getByRole('menuitem', { name: 'Clear scrollback' })).toBeVisible()
  await page.evaluate(() => {
    const item = [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find((e) => e.textContent!.includes('Clear scrollback'))!
    item.click()
    const close = [...document.querySelectorAll<HTMLElement>('button')].find((b) => b.getAttribute('aria-label') === 'Close' || b.textContent === 'Close')!
    close.click()
  })
  await expect(page.locator('.xterm')).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(await saved() ?? '').not.toContain('Version')
})

test('after a session has ended, "@ai" asks and Enter does not reconnect', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('exit\r')
  // At once: Netaira's own closing line may still be on its way to the screen.
  await expect(page.getByRole('button', { name: 'Reconnect' }).first()).toBeVisible()
  await page.keyboard.type('@ai which Router port is down?')
  await expect.poll(hop.termText).toMatch(/reconnect\.\s*\n@ai which Router port is down\?\s*$/)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('ai').getByText('which Router port is down?')).toBeVisible()
  expect((await hop.termText()).match(/authenticated/g)).toHaveLength(1)
  // With no question typed, R still reconnects.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.press('r')
  await expect.poll(async () => (await hop.termText()).match(/authenticated/g)?.length).toBe(2)
})
