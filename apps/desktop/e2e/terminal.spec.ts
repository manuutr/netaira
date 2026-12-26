import { createServer, type AddressInfo } from 'node:net'
import { MOD, expect, test, showSessions, treeRow } from './fixtures'

test('connects to the simulator and runs a command', async ({ hop }) => {
  await hop.connect('core-sw1')
  await hop.page.keyboard.type('show ip interface brief\r')
  await expect.poll(hop.termText).toMatch(/GigabitEthernet1\/0\/2\s+10\.0\.0\.1\s+YES manual administratively down/)
})

test('@ai in the terminal asks the assistant (no provider → connect card, question kept)', async ({ hop }) => {
  await hop.connect('core-sw1')
  await hop.page.keyboard.type('@ai why is bgp down?\r')
  await expect(hop.page.getByTestId('ai').getByText('why is bgp down?')).toBeVisible()
  await expect(hop.page.getByTestId('ai-waiting')).toHaveText(/Waiting for a model/)
  // P1-7 / F2: one place to connect, in place of the composer; nothing that can only fail stays active.
  await expect(hop.page.getByRole('form', { name: 'Connect a model' })).toBeVisible()
  await expect(hop.page.getByPlaceholder(/Ask about/)).toHaveCount(0)
  await expect(hop.page.getByText(/No AI provider is connected/)).toHaveCount(0)
  // The device line was cleared, so the prompt is clean.
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
})

test('@ai works after Ctrl+Z leaves config mode, after Up-arrow, and with a leading space', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('conf t\r')
  await expect.poll(hop.termText).toMatch(/core-sw1\(config\)#\s*$/)
  // Ctrl+Z: the device prints a fresh prompt with no Enter from the user.
  await page.keyboard.press('Control+z')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await page.keyboard.type('@ai why did config mode end?\r')
  await expect(page.getByTestId('ai').getByText('why did config mode end?')).toBeVisible()
  expect(await hop.termText()).not.toMatch(/Invalid input/)

  // History recall, then clear the line: still detected.
  await page.keyboard.press('ArrowUp')
  await expect.poll(hop.termText).toMatch(/core-sw1#conf t\s*$/)
  await page.keyboard.press('Control+u')
  await page.keyboard.type(' @ai and with a leading space?\r')
  // In the panel: the typed line is still in the terminal for a moment.
  await expect(page.getByTestId('ai').getByText('and with a leading space?')).toBeVisible()
  // Typed faster than the device echoes, and still nothing of it is left on the prompt.
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  expect(await hop.termText()).not.toMatch(/Invalid input/)
})

test('audit log and settings open from the palette', async ({ hop }) => {
  await hop.page.keyboard.press(`${MOD}+K`)
  await hop.page.keyboard.type('audit')
  await hop.page.keyboard.press('Enter')
  await expect(hop.page.getByRole('dialog', { name: 'Audit log' })).toBeVisible()
})

test('telnet session: in-band login and a command', async ({ hop }) => {
  await hop.page.getByText('core-sw1 (telnet)', { exact: true }).first().dblclick()
  await expect.poll(hop.termText).toMatch(/Username:\s*$/)
  await hop.page.locator('.xterm:visible').first().click()
  await hop.page.keyboard.type('admin\r')
  await expect.poll(hop.termText).toMatch(/Password:\s*$/)
  await hop.page.keyboard.type('admin\r')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  // The password is never echoed back.
  expect(await hop.termText()).not.toMatch(/Password:\s*admin/)
  await hop.page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Cisco IOS[\s\S]*core-sw1#\s*$/)
})

test('known hosts: first connection is trusted and listed', async ({ hop }) => {
  await hop.connect('core-sw1')
  // Plain Ctrl+K belongs to the device while a terminal has focus; the palette is Ctrl+Shift+K.
  await hop.page.keyboard.press(`${MOD}+K`)
  await hop.page.keyboard.type('known hosts')
  await hop.page.keyboard.press('Enter')
  const dialog = hop.page.getByRole('dialog', { name: 'Known hosts' })
  await expect(dialog.getByText('127.0.0.1')).toBeVisible()
  await expect(dialog.getByText('first use')).toBeVisible()
})

test('host key changed: main asks natively, the user can refuse, and it is audited', async ({ hop }) => {
  await hop.connect('core-sw1')
  // Pretend the stored key is a different one, then reconnect.
  await hop.app.evaluate(({ dialog }) => {
    const host = (globalThis as unknown as { __netairaHost: { repo: { replaceHostKeys(h: string, p: number, f: string): void } } }).__netairaHost
    const sessions = (host as unknown as { tabs: Map<string, { session: { host: string; port: number } }> }).tabs
    const s = [...sessions.values()][0]!.session
    host.repo.replaceHostKeys(s.host, s.port, 'SHA256:somebody-else')
    // Review H1: the question is a native dialog owned by main, not a prompt the window answers.
    const g = globalThis as { __asked?: { message: string; detail: string; defaultId?: number; cancelId?: number }[] }
    g.__asked = []
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = args.find((a) => a && typeof a === 'object' && 'buttons' in (a as object)) as { message: string; detail: string; defaultId?: number; cancelId?: number }
      g.__asked!.push({ message: o.message, detail: o.detail, defaultId: o.defaultId, cancelId: o.cancelId })
      return { response: o.cancelId ?? 1, checkboxChecked: false }
    }) as unknown as typeof dialog.showMessageBox
  })
  await hop.page.keyboard.type('exit\r')
  await expect.poll(hop.termText).toMatch(/Press Enter to reconnect\.\s*$/)
  await hop.page.keyboard.type('\r')
  await expect.poll(hop.termText).toMatch(/changed|Connection failed/)
  const asked = await hop.app.evaluate(() => (globalThis as { __asked?: { message: string; detail: string; defaultId?: number; cancelId?: number }[] }).__asked ?? [])
  expect(asked).toEqual([{ message: expect.stringMatching(/^The host key of 127\.0\.0\.1:\d+ has changed$/), detail: expect.stringContaining('Trusted: SHA256:somebody-else'), defaultId: 1, cancelId: 1 }])
  // No in-app prompt is shown for it any more.
  await expect(hop.page.getByRole('dialog', { name: 'Host key changed' })).toHaveCount(0)
  const audit = await hop.page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<{ kind: string; decision: string; reason: string }[]> } } }).netaira.audit.list(20))
  expect(audit.find((r) => r.kind === 'host-key' && r.decision === 'rejected')?.reason).toMatch(/refused a changed host key .* \(stored: SHA256:somebody-else\)/)
})

test('scrollback: history comes back (encrypted) when the session is reopened', async ({ hop }) => {
  await hop.connect('core-sw1')
  await hop.page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Cisco IOS[\s\S]*core-sw1#\s*$/)
  // Idle at the prompt: closes without a question (F12).
  await hop.page.keyboard.press(`${MOD}+W`)
  await expect.poll(hop.termText).toBe('<no active tab>')
  await hop.connect('core-sw1')
  const text = await hop.termText()
  expect(text).toMatch(/Cisco IOS[\s\S]*restored history from[\s\S]*core-sw1#\s*$/)
  // P2-9: a second connection to the same session starts clean: that history is the first one's.
  await hop.connectAnother('core-sw1')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  expect(await hop.termText()).not.toMatch(/restored history/)
})

test('find in all tabs jumps to the matching line', async ({ hop }) => {
  await hop.connect('core-sw1')
  await hop.page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Cisco IOS[\s\S]*core-sw1#\s*$/)
  await hop.connect('dist-eos1')
  await hop.page.keyboard.press(`${MOD}+Alt+F`)
  const dialog = hop.page.getByRole('dialog', { name: 'Find in all tabs' })
  await dialog.getByRole('textbox').fill('cisco ios')
  await expect(dialog.getByRole('option').first()).toContainText('Cisco IOS')
  await hop.page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  // The core-sw1 tab is active again, with the match selected.
  await expect(hop.page.getByRole('tab', { selected: true })).toContainText('core-sw1')
  await expect
    .poll(() => hop.page.evaluate(() => (window as unknown as { __netairaTest: { selection: () => string } }).__netairaTest.selection()))
    .toMatch(/^cisco ios$/i)
})

test('exit ends the session without logging back in', async ({ hop }) => {
  await hop.connect('core-sw1')
  await hop.page.keyboard.type('exit\r')
  await expect.poll(hop.termText).toMatch(/Session closed: session ended by the device\. Press Enter to reconnect\./)
  await hop.page.waitForTimeout(3000)
  expect(await hop.termText()).not.toMatch(/Reconnecting/)
  // P1-12: a pane-level strip says so, and its Reconnect button logs back in.
  const strip = hop.page.getByRole('status').filter({ hasText: 'Disconnected' })
  await expect(strip).toContainText('Session ended by the device')
  await strip.getByRole('button', { name: /Reconnect/ }).click()
  await expect(strip).toBeHidden()
  await expect.poll(hop.termText, { timeout: 15_000 }).toMatch(/core-sw1[#>]\s*$/)
})

test('a connection that never opened says so, reason first, without the name the tab shows', async ({ hop }) => {
  const { page } = hop
  const closes = createServer((c) => { c.on('error', () => {}); c.end() })
  await new Promise<void>((r) => closes.listen(0, '127.0.0.1', r))
  const port = (closes.address() as AddressInfo).port
  await page.evaluate(async (port) => {
    const { id: _id, ...rest } = (await window.netaira.sessions.list()).sessions.find((s) => s.name === 'core-sw1')!
    await window.netaira.sessions.save({ ...rest, name: 'edge-r9', port, credentialId: null })
  }, port)
  await page.reload()
  await showSessions(page)
  await treeRow(page, 'edge-r9').first().dblclick()
  const strip = page.locator('[data-connection-strip]')
  await expect(strip).toContainText('Could not connect')
  await expect(strip).toContainText('Closed before SSH started (wrong port, an access list, or no free vty line?)')
  await expect(strip).not.toContainText('edge-r9 (')
  // The terminal keeps the whole line, with the address that was tried.
  await expect.poll(hop.termText).toContain(`edge-r9 (127.0.0.1:${port})`)
  closes.close()
})

test('F21: a lost link counts down in the strip only, and the terminal says so once', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  // The device reboots: the link drops and new connections are refused for a while.
  hop.sims.ios.faults.refuse(9_000)
  hop.sims.ios.faults.drop('close')
  const strip = page.locator('[data-connection-strip]')
  await expect(strip).toContainText(/Reconnecting in \d+s/)
  // A second attempt fails too (the wait grows to 4 s): still one line in the terminal, no countdown there.
  await expect(strip).toContainText(/Reconnecting in 4s/, { timeout: 10_000 })
  const text = await hop.termText()
  expect(text.match(/Reconnecting/g)).toHaveLength(1)
  expect(text).not.toMatch(/Reconnecting in/)
  expect(text).toMatch(/Connection lost\. Reconnecting…/)
  // G7: the failed attempt is not printed; one indicator in the strip (the ring, not a spinner too).
  expect(text).not.toMatch(/Connection failed/)
  await expect(strip.locator('[data-retry-ring]')).toHaveCount(1)
  await expect(strip.locator('.status-spinner')).toHaveCount(0)
  // The session comes back on its own, with one summary line.
  await expect(strip).toContainText('Authenticated as admin', { timeout: 30_000 })
  await expect.poll(hop.termText).toMatch(/Reconnected after \d+s/)
  expect((await hop.termText()).match(/\[netaira\] (Connection|Reconnect)/g)).toEqual(['[netaira] Connection', '[netaira] Reconnect'])
})
