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
