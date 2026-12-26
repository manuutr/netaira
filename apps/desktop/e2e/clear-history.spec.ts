import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, launchNetaira, test } from './fixtures'

test('Clear scrollback with the vault locked: the saved history does not come back after unlocking', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.vault.setMode({ mode: 'master', password: 'correct horse battery 9' }))

  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Version[\s\S]*core-sw1#\s*$/)
  const id = await page.evaluate(async () => (await window.netaira.sessions.list()).sessions.find((s) => s.name === 'core-sw1')!.id)
  const saved = () => page.evaluate(async (id) => (await window.netaira.scrollback.load(id))?.data ?? null, id)
  await page.evaluate(async (id) => window.netaira.scrollback.save(id, 'an old Version line\r\n'), id)
  await expect.poll(saved).toContain('Version')

  await page.evaluate(() => window.netaira.vault.lock())
  await expect.poll(() => page.evaluate(async () => (await window.netaira.vault.status()).locked)).toBe(true)
  await page.locator('.xterm:visible').first().click({ button: 'right', position: { x: 300, y: 200 } })
  await page.getByRole('menuitem', { name: 'More', exact: true }).hover()
  await page.getByRole('menuitem', { name: 'Clear scrollback' }).click()
  await expect.poll(hop.termText).not.toContain('Version')
  await page.waitForTimeout(300)

  await page.evaluate(() => window.netaira.vault.unlock('correct horse battery 9'))
  await expect.poll(() => page.evaluate(async () => (await window.netaira.vault.status()).locked)).toBe(false)
  expect((await saved()) ?? '').not.toContain('Version')
})

test('Clear scrollback inside a full-screen program: the lines before it are not saved again', async ({ hop }) => {
  const { page } = hop
  const { createServer } = await import('node:net')
  let sock: import('node:net').Socket | null = null
  const server = createServer((s) => { sock = s; s.write('old Version line\r\n'.repeat(60) + 'host$ less log') })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    const id = await page.evaluate(async (port) => (await window.netaira.sessions.save({ folderId: null, name: 'jump', host: '127.0.0.1', port, protocol: 'raw', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '', options: {} } as never)).id, (server.address() as import('node:net').AddressInfo).port)
    await page.reload()
    await page.getByText('jump', { exact: true }).first().dblclick()
    await expect.poll(hop.termText).toMatch(/less log$/)
    sock!.write('\x1b[?1049h\x1b[Hpage 1 of the log')
    await expect.poll(hop.termText).toContain('page 1')
    await page.locator('.xterm:visible').first().click({ button: 'right', position: { x: 300, y: 200 } })
    await page.getByRole('menuitem', { name: 'More', exact: true }).hover()
    await page.getByRole('menuitem', { name: 'Clear scrollback' }).click()
    const saved = () => page.evaluate(async (id) => (await window.netaira.scrollback.load(id))?.data ?? '', id)
    await expect.poll(saved).toContain('less log')
    expect(await saved()).not.toContain('Version')
    sock!.write('\x1b[?1049l\r\nhost$ ')
    await expect.poll(hop.termText).toMatch(/less log\n+host\$\s*$/)
    expect(await hop.termText()).not.toContain('Version')
  } finally {
    ;(sock as import('node:net').Socket | null)?.destroy()
    server.close()
  }
})

test('Clear scrollback while scrolled back: the view follows new output again', async ({ hop }) => {
  const { page } = hop
  const { createServer } = await import('node:net')
  let sock: import('node:net').Socket | null = null
  const server = createServer((s) => { sock = s; s.write('old line\r\n'.repeat(120) + 'host$ ') })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    await page.evaluate(async (port) => { await window.netaira.sessions.save({ folderId: null, name: 'jump', host: '127.0.0.1', port, protocol: 'raw', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '', options: {} } as never) }, (server.address() as import('node:net').AddressInfo).port)
    await page.reload()
    await page.getByText('jump', { exact: true }).first().dblclick()
    await expect.poll(hop.termText).toMatch(/host\$\s*$/)
    const term = page.locator('.xterm:visible').first()
    await term.hover()
    await page.mouse.wheel(0, -600)
    const jump = page.getByRole('button', { name: /Jump to bottom/ })
    await expect(jump).toBeVisible()
    await term.click({ button: 'right', position: { x: 300, y: 200 } })
    await page.getByRole('menuitem', { name: 'More', exact: true }).hover()
    await page.getByRole('menuitem', { name: 'Clear scrollback' }).click()
    await expect.poll(hop.termText).not.toContain('old line')
    sock!.write('\r\nnew line'.repeat(100) + '\r\nlast line')
    await expect.poll(hop.termText).toMatch(/last line\s*$/)
    await page.waitForTimeout(400)
    await expect(jump).toBeHidden()
  } finally {
    ;(sock as import('node:net').Socket | null)?.destroy()
    server.close()
  }
})

test('old history left by a session that no longer exists is deleted at launch, the rest stays', async () => {
  test.setTimeout(120_000)
  const dir = mkdtempSync(join(tmpdir(), 'netaira-e2e-'))
  const file = (id: string) => join(dir, 'scrollback', `${id}.hsb`)
  try {
    const first = await launchNetaira({ dir })
    const id = await first.page.evaluate(async () => {
      const s = await window.netaira.sessions.save({ folderId: null, name: 'jump', host: '127.0.0.1', port: 22, protocol: 'ssh', platform: 'iosxe', username: '', credentialId: null, logToFile: false, notes: '', options: {} } as never)
      return s.id
    })
    await first.app.close()
    mkdirSync(join(dir, 'scrollback'), { recursive: true })
    const old = Date.now() / 1000 - 31 * 24 * 3600
    for (const f of [id, 'recent-no-session', 'no-such-session']) {
      writeFileSync(file(f), 'x')
      if (f !== 'recent-no-session') utimesSync(file(f), old, old)
    }
    const again = await launchNetaira({ dir })
    try {
      await expect.poll(() => existsSync(file('no-such-session'))).toBe(false)
      await again.page.waitForTimeout(300)
      expect([id, 'recent-no-session'].map((f) => existsSync(file(f)))).toEqual([true, true])
    } finally {
      await again.app.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  }
})
