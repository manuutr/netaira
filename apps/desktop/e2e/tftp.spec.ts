import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, stubDialogs, test } from './fixtures'

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'

/**
 * The built-in TFTP server end to end (docs/design/TFTP.md), on loopback only: the simulated IOS
 * device copies a file from it and sends its running config back. Nothing listens until main's own
 * confirmation is answered: the fixture's default message-box stub answers Cancel; stubDialogs
 * answers the OK button (CONTRIBUTING rule 8: no real dialog, no real network).
 */
test('TFTP server: native confirmation, a device fetches and sends a file, then stop', async ({ hop }) => {
  const { app, page } = hop
  const folder = mkdtempSync(join(tmpdir(), 'netaira-e2e-tftp-'))
  const image = Buffer.alloc(5000, 0x5a)
  writeFileSync(join(folder, 'image.bin'), image)
  try {
    await hop.connect('core-sw1')

    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill('>tftp')
    await page.getByRole('option', { name: /Start TFTP server…/ }).click()
    const dlg = page.getByRole('dialog', { name: 'TFTP server' })
    await expect(dlg).toBeVisible()
    // The direct SSH tab preselects its own addresses: loopback here.
    await expect(dlg.getByLabel('Allowed devices')).toHaveValue('127.0.0.1')
    // The loopback interface is lo on Linux, lo0 on macOS and "Loopback Pseudo-Interface 1" on Windows.
    await expect(dlg.getByLabel('Address')).toHaveValue(/^[^|]+\|127\.0\.0\.1$/)

    // The folder comes from main's own dialog (stubbed to the temp folder).
    await stubDialogs(app, { dir: folder })
    // ...but the message box answers Cancel first, as the fixture's default stub does.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const o = args.find((a) => a && typeof a === 'object' && 'buttons' in (a as object)) as { cancelId?: number } | undefined
        ;(globalThis as { tftpCancelled?: number }).tftpCancelled = ((globalThis as { tftpCancelled?: number }).tftpCancelled ?? 0) + 1
        return { response: o?.cancelId ?? 0, checkboxChecked: false }
      }) as unknown as typeof dialog.showMessageBox
    })
    await dlg.getByRole('button', { name: 'Choose…' }).click()
    // The view comes back after the folder is checked and listed; on Windows that asks PowerShell for
    // attributes, which a slow runner can take most of its 15 s limit to answer.
    const listed = { timeout: process.platform === 'win32' ? 30_000 : 10_000 }
    await expect(dlg.getByTestId('tftp-folder')).toHaveText(realpathSync.native(folder), listed)
    await expect(dlg.getByRole('list', { name: 'Files served' })).toContainText('image.bin', listed)
    await dlg.getByLabel('Port').fill('0')
    // The switch says what it does beside it, not only to a screen reader.
    await expect(dlg.getByText('Let devices send files to this folder')).toBeVisible()
    await dlg.getByRole('switch', { name: /Let devices send files/ }).click()
    await dlg.getByRole('button', { name: 'Start', exact: true }).click()
    // Cancelled in main's box: nothing runs. Wait until main has asked: its checks before the box
    // (listing, link probe) take longer on Windows, and the stub below must not answer this start.
    await expect.poll(() => app.evaluate(() => (globalThis as { tftpCancelled?: number }).tftpCancelled ?? 0)).toBe(1)
    await expect(dlg.getByRole('button', { name: 'Start', exact: true })).toBeEnabled()
    await expect(page.getByTestId('tftp-status-item')).toHaveCount(0)
    expect(await page.evaluate(() => window.netaira.tftp.status())).toEqual({ state: 'idle' })

    // Now the box answers "Start server".
    await stubDialogs(app, { dir: folder })
    await dlg.getByRole('button', { name: 'Start', exact: true }).click()
    const item = page.getByTestId('tftp-status-item')
    await expect(item).toBeVisible()
    await expect(item).toHaveText(/^TFTP 127\.0\.0\.1:\d+ · 1[45]:\d\d$/)
    const status = await page.evaluate(() => window.netaira.tftp.status())
    if (status.state === 'idle') throw new Error('not running')
    const port = status.port
    // A second start is refused while one runs.
    expect(await page.evaluate((p) => window.netaira.tftp.start({ iface: 'lo', address: '127.0.0.1', port: 0, allow: ['127.0.0.1'], receive: false, minutes: 5 }), port)).toMatchObject({ ok: false, error: 'A TFTP server is already running.' })

    // The device fetches the image (the user types the copy: Netaira never sends it).
    await page.keyboard.press('Escape')
    await page.locator('.xterm:visible').first().click()
    await page.keyboard.type(`copy tftp://127.0.0.1:${port}/image.bin flash:\n`)
    await expect.poll(hop.termText).toMatch(/Destination filename \[image\.bin\]\?\s*$/)
    await page.keyboard.press('Enter')
    await expect.poll(hop.termText, { timeout: 15_000 }).toContain('[OK - 5000 bytes]')

    // ...and sends its running config back (receiving is on).
    await page.keyboard.type(`copy running-config tftp://127.0.0.1:${port}/core-sw1.cfg\n`)
    await expect.poll(hop.termText).toMatch(/remote host \[127\.0\.0\.1\]\?\s*$/)
    await page.keyboard.press('Enter')
    await expect.poll(hop.termText).toMatch(/Destination filename \[core-sw1\.cfg\]\?\s*$/)
    await page.keyboard.press('Enter')
    await expect.poll(hop.termText, { timeout: 15_000 }).toMatch(/core-sw1\.cfg\]\?[\s\S]*\d+ bytes copied in/)
    expect(readFileSync(join(folder, 'core-sw1.cfg'), 'utf8')).toContain('hostname core-sw1')

    // The running view lists both transfers; the status bar item opens it.
    await item.click()
    const transfers = dlg.getByRole('region', { name: 'Transfers' })
    await expect(transfers).toContainText('image.bin')
    await expect(transfers).toContainText('core-sw1.cfg')
    await dlg.getByRole('button', { name: 'Stop server' }).click()
    await expect(item).toHaveCount(0)

    // Audited: start, both transfers, stop.
    const rows = await page.evaluate(() => window.netaira.audit.list(200))
    const tftp = (rows as { source: string; command: string; decision: string }[]).filter((r) => r.source === 'tftp').map((r) => `${r.command} ${r.decision}`)
    expect(tftp).toEqual(expect.arrayContaining([expect.stringMatching(/^tftp start 127\.0\.0\.1:\d+ executed$/), 'tftp get image.bin executed', 'tftp put core-sw1.cfg executed', 'tftp stop executed']))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test('TFTP on Linux: port 69 refused shows the one-time fix and a high-port switch', async ({ hop }) => {
  const low = process.platform === 'linux' ? Number(readFileSync('/proc/sys/net/ipv4/ip_unprivileged_port_start', 'utf8')) : 0
  test.skip(process.platform !== 'linux' || low <= 69, 'only where Linux refuses port 69 to an unprivileged program')
  const { app, page } = hop
  const folder = mkdtempSync(join(tmpdir(), 'netaira-e2e-tftp-low-'))
  writeFileSync(join(folder, 'image.bin'), Buffer.alloc(100, 1))
  try {
    await hop.connect('core-sw1')
    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill('>tftp')
    await page.getByRole('option', { name: /Start TFTP server…/ }).click()
    const dlg = page.getByRole('dialog', { name: 'TFTP server' })
    await stubDialogs(app, { dir: folder })
    await dlg.getByRole('button', { name: 'Choose…' }).click()
    await expect(dlg.getByRole('list', { name: 'Files served' })).toContainText('image.bin')
    await expect(dlg.getByLabel('Port')).toHaveValue('69')
    await dlg.getByRole('button', { name: 'Start', exact: true }).click()
    const fix = dlg.getByTestId('tftp-low-port')
    await expect(fix).toContainText('sudo sysctl -w net.ipv4.ip_unprivileged_port_start=69')
    await expect(dlg.getByRole('alert')).toContainText('Linux only lets privileged programs use port 69.')
    await dlg.getByRole('button', { name: 'Copy the sysctl command' }).click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __netairaTest: { clipboard: { get: () => string } } }).__netairaTest.clipboard.get())).toBe('sudo sysctl -w net.ipv4.ip_unprivileged_port_start=69')
    await dlg.getByRole('button', { name: 'Use port 6969' }).click()
    await expect(dlg.getByLabel('Port')).toHaveValue('6969')
    await expect(fix).toHaveCount(0)
    // Typing another port also clears it: the refusal (and its sysctl line) was about port 69.
    await dlg.getByLabel('Port').fill('69')
    await dlg.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(fix).toBeVisible()
    await dlg.getByLabel('Port').fill('7000')
    await expect(fix).toHaveCount(0)
    await expect(dlg.getByRole('alert')).toHaveCount(0)
    expect(await page.evaluate(() => window.netaira.tftp.status())).toEqual({ state: 'idle' })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
