import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, connect as netConnect, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deviceFs, makeEosDevice, makeIosDevice, resolvePath, startSim, type RunningSim } from '../../../packages/simulator/src/index.ts'
import { expect, showSessions, sizeWindow, stubDialogs, test, type Netaira } from './fixtures'

// Own simulators on port 0 (never the user's 2201/2202/2301/2302): EOS with SFTP, direct-tcpip and
// remote forwarding; IOS with SCP only (no SFTP subsystem), like a real `ip scp server enable` box.
const eosDev = makeEosDevice()
const iosDev = makeIosDevice()
let eos: RunningSim
let ios: RunningSim
let echo: Server
let local: string
test.beforeAll(async () => {
  eos = await startSim({ device: eosDev, port: 0, files: { sftp: true }, forwarding: true, remoteForwarding: true })
  ios = await startSim({ device: iosDev, port: 0, files: { scp: true } })
  echo = createServer((s) => s.pipe(s))
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', () => r()))
  local = mkdtempSync(join(tmpdir(), 'netaira-files-'))
})
test.afterAll(async () => {
  await eos.close()
  await ios.close()
  echo.close()
  rmSync(local, { recursive: true, force: true })
})

async function open(hop: Netaira, name: string, port: number, platform: string, ready: RegExp): Promise<void> {
  await hop.page.evaluate(
    async (p) => {
      const h = (window as unknown as { netaira: { sessions: { save: (s: unknown) => Promise<{ id: string }> } } }).netaira
      await h.sessions.save({ folderId: null, name: p.name, host: '127.0.0.1', port: p.port, protocol: 'ssh', platform: p.platform, username: 'admin', credentialId: null, logToFile: false, notes: '', options: {} })
    },
    { name, port, platform }
  )
  await hop.page.reload()
  await hop.page.getByText(name, { exact: true }).first().dblclick()
  const pw = hop.page.locator('[role=dialog] input[type=password]')
  await expect(pw).toBeVisible()
  await pw.fill('admin')
  await pw.press('Enter')
  await expect.poll(hop.termText).toMatch(ready)
}

async function tabMenu(hop: Netaira, item: RegExp): Promise<void> {
  await hop.page.getByRole('tab').first().click({ button: 'right' })
  await hop.page.getByRole('menuitem', { name: item }).click()
}

const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex')

test('SFTP: browse, upload with hashes, download, a conflict keeps both, drop refuses page-made files', async ({ hop }) => {
  // These run changes and uploads: read-only mode (on by default) covers them (fix-round Low 5).
  await hop.page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  const { page } = hop
  await open(hop, 'eos-files', eos.port, 'eos', /dist-eos1[#>]\s*$/)
  await tabMenu(hop, /Files/)
  const panel = page.getByRole('region', { name: 'Files' })
  await expect(panel.getByText('SFTP', { exact: true })).toBeVisible()
  const list = panel.getByRole('listbox', { name: /Files in/ })
  const report = (uri: string) => page.evaluate((path) => {
    const api = (window as unknown as { __netairaTest: { raw(): import('@xterm/xterm').Terminal } }).__netairaTest
    return new Promise<void>((done) => api.raw().write('\x1b]7;' + path + '\x07', done))
  }, uri)
  await report('file://127.0.0.1/mnt/flash/logs')
  const follow = panel.getByRole('button', { name: 'Follow terminal folder' })
  await expect(follow).toHaveAttribute('aria-pressed', 'false')
  await follow.click()
  await expect(list.getByRole('option', { name: /messages/ })).toBeVisible()
  await report('file://127.0.0.1/mnt/flash')
  await expect(list.getByRole('option', { name: /startup-config/ })).toBeVisible()
  await follow.click()

  await expect(list.getByRole('option', { name: /startup-config/ })).toBeVisible()
  await list.getByRole('option', { name: /startup-config/ }).click()
  await list.press('F3')
  const preview = page.getByRole('dialog', { name: 'Preview startup-config' })
  await expect(preview.getByLabel('File contents')).toContainText('hostname dist-eos1')
  await preview.getByRole('button', { name: 'Close', exact: true }).last().click()

  // Hidden files are off by default.
  await expect(list.getByRole('option', { name: /\.persist/ })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Show hidden files' }).click()
  await expect(list.getByRole('option', { name: /\.persist/ })).toBeVisible()

  // Upload through the (stubbed) OS picker: the hash is computed locally while streaming.
  const body = Buffer.alloc(600_000, 7)
  const src = join(local, 'image.bin')
  writeFileSync(src, body)
  await stubDialogs(hop.app, { open: src, dir: local })
  await panel.getByRole('button', { name: 'Upload…' }).click()
  const queue = panel.getByRole('region', { name: 'Transfers' })
  await expect(queue.getByRole('listitem', { name: 'Upload image.bin: Done' })).toBeVisible()
  await expect(queue.getByText(md5(body))).toBeVisible()
  await expect(queue.getByText('verify /md5 flash:image.bin')).toBeVisible()
  const fs = deviceFs(eosDev)
  expect(fs.files.get(resolvePath(fs, 'image.bin'))?.data.length).toBe(body.length)
  await expect(list.getByRole('option', { name: /image\.bin/ })).toBeVisible()

  // The verify command copies to the (in-memory, test-mode) clipboard.
  await queue.getByRole('button', { name: 'Copy the verify command' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __netairaTest: { clipboard: { get: () => string } } }).__netairaTest.clipboard.get())).toBe("verify /md5 flash:image.bin")

  // Download: Enter on the focused row. The first download asks for the folder.
  await list.getByRole('option', { name: /startup-config/ }).click()
  await list.press('Enter')
  await expect(queue.getByRole('listitem', { name: 'Download startup-config: Done' })).toBeVisible()
  const got = readFileSync(join(local, 'startup-config'), 'utf8')
  expect(got).toContain('hostname')

  // Again with "ask": the conflict dialog, Keep both is the default.
  await list.press('Enter')
  const dlg = page.getByRole('dialog', { name: 'startup-config already exists' })
  await expect(dlg).toBeVisible()
  await expect(dlg.getByRole('button', { name: 'Keep both' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(queue.getByRole('listitem', { name: 'Download startup-config (2): Done' })).toBeVisible()
  expect(existsSync(join(local, 'startup-config (2)'))).toBe(true)

  // A drop path the page made up never reaches main: the preload only takes real dropped files.
  const r = await page.evaluate(() =>
    (window as unknown as { netaira: { transfer: { uploadDropped: (q: unknown, f: unknown[]) => Promise<{ queued: number; skipped: unknown[] }> } } }).netaira.transfer.uploadDropped(
      { tabId: 'x', remoteDir: '/', policy: 'ask' },
      [new File(['x'], '/etc/passwd'), '/etc/shadow']
    )
  )
  expect(r.queued).toBe(0)
  expect(r.skipped.length).toBe(1)

  // mkdir, then delete: main asks natively (review M1), here answered Cancel and then Delete.
  await panel.getByRole('button', { name: 'New folder' }).click()
  await page.getByRole('dialog', { name: 'New folder' }).locator('input').fill('backups')
  await page.keyboard.press('Enter')
  await expect(list.getByRole('option', { name: /backups/ })).toBeVisible()
  const answer = (response: number) =>
    hop.app.evaluate(({ dialog }, r) => {
      const g = globalThis as { __asked?: string[] }
      g.__asked = []
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const o = args.find((a) => a && typeof a === 'object' && 'buttons' in (a as object)) as { message: string; detail: string }
        g.__asked!.push(`${o.message} ${o.detail}`)
        return { response: r, checkboxChecked: false }
      }) as unknown as typeof dialog.showMessageBox
    }, response)
  const asked = () => hop.app.evaluate(() => (globalThis as { __asked?: string[] }).__asked ?? [])
  await answer(1)
  await list.getByRole('option', { name: /backups/ }).click()
  await list.press('Delete')
  await expect.poll(asked).toEqual([expect.stringMatching(/^Delete the folder on eos-files\? • \S*backups/)])
  await expect(list.getByRole('option', { name: /backups/ })).toBeVisible()
  await answer(0)
  await list.press('Delete')
  await expect(list.getByRole('option', { name: /backups/ })).toHaveCount(0)

  // Every transfer is audited with source transfer.
  const audit = await page.evaluate(() => (window as unknown as { netaira: { audit: { list: (q: number) => Promise<{ source: string; command: string }[]> } } }).netaira.audit.list(50))
  const rows = audit.filter((a) => a.source === 'transfer').map((a) => a.command)
  expect(rows).toEqual(expect.arrayContaining([expect.stringMatching(/^sftp put .*image\.bin$/), expect.stringMatching(/^sftp get .*startup-config$/)]))
})

test('Files keyboard: Mod+J opens on the list, Esc gives the terminal back, a second Esc closes (not sent); queue per tab', async ({ hop }) => {
  // These run changes and uploads: read-only mode (on by default) covers them (fix-round Low 5).
  await hop.page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  const { page } = hop
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control+Shift'
  await open(hop, 'eos-keys', eos.port, 'eos', /dist-eos1[#>]\s*$/)
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.press(`${mod}+J`)
  const panel = page.getByRole('region', { name: 'Files' })
  const list = panel.getByRole('listbox', { name: /Files in/ })
  await expect(list.getByRole('option', { name: /startup-config/ })).toBeVisible()
  await expect(list).toBeFocused()
  // The sorted column says so in its name (the list is a listbox: aria-sort would be ignored).
  // The header row shows once the panel is wider than its compact width.
  const view = page.viewportSize()!
  await page.setViewportSize({ width: 1800, height: view.height })
  const byName = panel.getByRole('button', { name: 'Name, sorted ascending' })
  await expect(byName).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Size', exact: true })).toBeVisible()
  await byName.click()
  await expect(panel.getByRole('button', { name: 'Name, sorted descending' })).toBeVisible()
  await page.setViewportSize(view)
  await list.focus()

  // First Esc: focus goes back to the terminal, the panel stays.
  await page.keyboard.press('Escape')
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()
  await expect(panel).toBeVisible()
  // Second Esc right after: the panel closes and the device never sees an ESC byte.
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()
  await page.keyboard.type('show clock\r')
  // Nothing (no ^[) between the prompt and the command: the Esc never reached the line.
  await expect.poll(hop.termText).toMatch(/dist-eos1[#>]show clock[\s\S]*dist-eos1[#>]\s*$/)

  // Mod+J again opens it; Mod+J with focus in the panel closes it and the terminal gets focus.
  await page.keyboard.press(`${mod}+J`)
  await expect(list).toBeFocused()
  await page.keyboard.press(`${mod}+J`)
  await expect(panel).toHaveCount(0)
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()

  // The queue shows the active tab's transfers; another tab's show with "All tabs".
  await page.keyboard.press(`${mod}+J`)
  const src = join(local, 'per-tab.bin')
  writeFileSync(src, Buffer.alloc(1000, 1))
  await stubDialogs(hop.app, { open: src, dir: local })
  await panel.getByRole('button', { name: 'Upload…' }).click()
  const queue = panel.getByRole('region', { name: 'Transfers' })
  await expect(queue.getByRole('listitem', { name: 'Upload per-tab.bin: Done' })).toBeVisible()
  await showSessions(page)
  await page.getByText('core-sw1', { exact: true }).first().dblclick()
  await expect.poll(async () => (await page.getByRole('tab').count()) >= 2).toBe(true)
  await expect(queue.getByRole('listitem', { name: 'Upload per-tab.bin: Done' })).toHaveCount(0)
  await queue.getByRole('switch', { name: 'All tabs' }).click()
  await expect(queue.getByRole('listitem', { name: 'Upload per-tab.bin: Done' })).toBeVisible()
})

test('SCP device: copy a file to flash: by path, then the verify command', async ({ hop }) => {
  // These run changes and uploads: read-only mode (on by default) covers them (fix-round Low 5).
  await hop.page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  const { page } = hop
  await open(hop, 'ios-scp', ios.port, 'ios', /core-sw1[#>]\s*$/)
  await page.getByRole('button', { name: 'Browse remote files' }).click()
  const panel = page.getByRole('region', { name: 'Files' })
  await expect(panel.getByText('SCP', { exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Browse device directory' }).click()
  await panel.getByRole('list', { name: 'Device directory' }).getByRole('button', { name: /tech-support.txt/ }).click()
  const preview = page.getByRole('dialog', { name: 'Preview tech-support.txt' })
  await expect(preview.getByLabel('File contents')).toContainText('show tech-support for core-sw1')
  if (process.env['NETAIRA_SHOTS']) await page.screenshot({ animations: 'disabled', path: join(process.env['NETAIRA_SHOTS'], 'device-file-preview.png') })
  await preview.getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect(panel.getByLabel('Source path')).toHaveValue('flash:tech-support.txt')
  await panel.getByRole('button', { name: 'Close directory' }).click()
  const body = Buffer.alloc(200_000, 3)
  const src = join(local, 'c2900.bin')
  writeFileSync(src, body)
  await stubDialogs(hop.app, { open: src, dir: local })
  await panel.getByLabel('Destination path').fill('flash:c2900.bin')
  await panel.getByRole('button', { name: 'Choose file and copy…' }).click()
  // SCP can't check whether the file exists: an explicit confirm. The safe Skip has focus, never Replace.
  const ask = page.getByRole('dialog', { name: 'Copy to flash:c2900.bin?' })
  await expect(ask.getByRole('button', { name: 'Skip' })).toBeFocused()
  await ask.getByRole('button', { name: 'Replace' }).click()
  const queue = panel.getByRole('region', { name: 'Transfers' })
  await expect(queue.getByRole('listitem', { name: 'Upload c2900.bin: Done' })).toBeVisible()
  // P2-13: the panel says it once and short; that SCP can't resume is on the transfer row.
  await expect(panel).toContainText('Browse the device, or enter a full path.')
  await expect(panel.locator('p').filter({ hasText: 'a retry starts over' })).toHaveCount(0)
  await queue.getByRole('listitem', { name: 'Upload c2900.bin: Done' }).locator('[data-scp-note]').hover()
  await expect(page.getByRole('tooltip')).toHaveText("SCP can't resume: a retry starts over")
  await expect(queue.getByText(`verify /md5 flash:c2900.bin ${md5(body)}`)).toBeVisible()
  const fs = deviceFs(iosDev)
  expect(fs.files.get(resolvePath(fs, 'flash:c2900.bin'))?.data.equals(body)).toBe(true)

  // A missing file says so in the device's words.
  await panel.getByLabel('Source path').fill('flash:nope.txt')
  await panel.getByRole('button', { name: 'Download' }).click()
  await expect(queue.getByRole('listitem', { name: /Download nope\.txt: Failed/ })).toContainText(/No such file/i)
})

test('port forwarding: add a local forward live, traffic flows, stop it', async ({ hop }) => {
  const { page } = hop
  await open(hop, 'eos-fwd', eos.port, 'eos', /dist-eos1[#>]\s*$/)
  await tabMenu(hop, /Port forwarding/)
  const dlg = page.getByRole('dialog', { name: 'Port forwarding' })
  await dlg.getByLabel('Port', { exact: true }).first().fill('0')
  await dlg.getByLabel(/To host/).fill('127.0.0.1')
  const echoPort = (echo.address() as { port: number }).port
  await dlg.locator('#fwd-dport').fill(String(echoPort))
  // 0.0.0.0 warns; back to loopback.
  await dlg.getByLabel('Listen on').fill('0.0.0.0')
  await expect(dlg.getByRole('alert')).toContainText('Anyone on your network')
  await dlg.getByLabel('Listen on').fill('127.0.0.1')
  await expect(dlg.getByRole('alert')).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Add and start' }).click()
  const row = dlg.getByRole('list', { name: 'Forwards' }).getByRole('listitem').first()
  await expect(row).toContainText('Listening')
  const text = await row.innerText()
  const port = Number(/L 127\.0\.0\.1:(\d+)/.exec(text)?.[1])
  expect(port).toBeGreaterThan(0)

  const reply = await new Promise<string>((resolve, reject) => {
    const s = netConnect(port, '127.0.0.1', () => s.write('ping through the device'))
    s.once('data', (d) => (resolve(d.toString()), s.end()))
    s.once('error', reject)
  })
  expect(reply).toBe('ping through the device')
  await expect(row).toContainText('1 total')

  await row.getByRole('button', { name: /^Stop/ }).click()
  await expect(row).toContainText('Stopped')
  const refused = await new Promise<boolean>((resolve) => {
    const s = netConnect(port, '127.0.0.1')
    s.once('connect', () => (s.destroy(), resolve(false)))
    s.once('error', () => resolve(true))
  })
  expect(refused).toBe(true)
})

test('saved forwards start on connect and come back after a reconnect (L stays bound, R is asked again)', async ({ hop }) => {
  const { page } = hop
  const echoPort = (echo.address() as { port: number }).port
  let remoteAsks = 0
  const onAsk = () => remoteAsks++
  eos.events.on('tcpip-forward', onAsk)
  // The remote and wildcard forwards are confirmed natively when saved (review M2): answered yes.
  await hop.app.evaluate(({ dialog }) => {
    const g = globalThis as { __asked?: string[] }
    g.__asked = []
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const o = args.find((a) => a && typeof a === 'object' && 'buttons' in (a as object)) as { message: string }
      g.__asked!.push(o.message)
      return { response: 0, checkboxChecked: false }
    }) as unknown as typeof dialog.showMessageBox
  })
  await page.evaluate(
    async (p) => {
      const h = (window as unknown as { netaira: { sessions: { save: (s: unknown) => Promise<{ id: string }> } } }).netaira
      await h.sessions.save({
        folderId: null, name: 'eos-saved-fwd', host: '127.0.0.1', port: p.port, protocol: 'ssh', platform: 'eos', username: 'admin', credentialId: null, logToFile: false, notes: '',
        options: {
          ssh: {
            forwards: [
              { id: 'l1', kind: 'L', bindHost: '127.0.0.1', bindPort: 0, destHost: '127.0.0.1', destPort: p.echo },
              { id: 'r1', kind: 'R', bindHost: '127.0.0.1', bindPort: 0, destHost: '127.0.0.1', destPort: p.echo },
              // A wildcard bind is saved but never starts on its own.
              { id: 'w1', kind: 'D', bindHost: '0.0.0.0', bindPort: 0 }
            ]
          }
        }
      })
    },
    { port: eos.port, echo: echoPort }
  )
  expect(await hop.app.evaluate(() => (globalThis as { __asked?: string[] }).__asked)).toEqual(['Save 2 port forwards on eos-saved-fwd that reach beyond this computer?'])
  await page.reload()
  await page.getByText('eos-saved-fwd', { exact: true }).first().dblclick()
  const pw = page.locator('[role=dialog] input[type=password]')
  await expect(pw).toBeVisible()
  await pw.fill('admin')
  await pw.press('Enter')
  await expect.poll(hop.termText).toMatch(/dist-eos1[#>]\s*$/)
  await expect.poll(() => remoteAsks).toBe(1)

  await tabMenu(hop, /Port forwarding/)
  const dlg = page.getByRole('dialog', { name: 'Port forwarding' })
  const rows = dlg.getByRole('list', { name: 'Forwards' }).getByRole('listitem')
  await expect(rows).toHaveCount(3)
  const localRow = rows.filter({ hasText: /L 127\.0\.0\.1/ })
  await expect(localRow).toContainText('Listening')
  await expect(rows.filter({ hasText: '0.0.0.0' })).toContainText('Stopped')
  const port = Number(/L 127\.0\.0\.1:(\d+)/.exec(await localRow.innerText())?.[1])
  const ping = () =>
    new Promise<string>((resolve, reject) => {
      const s = netConnect(port, '127.0.0.1', () => s.write('hello'))
      s.once('data', (d) => (resolve(d.toString()), s.end()))
      s.once('error', reject)
    })
  expect(await ping()).toBe('hello')
  await page.keyboard.press('Escape')

  // End the session on the device, then reconnect: the same local port works again and the
  // remote forward is requested on the new connection.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('exit\r')
  const strip = page.getByRole('status').filter({ hasText: 'Disconnected' })
  await expect(strip).toBeVisible()
  await strip.getByRole('button', { name: /Reconnect/ }).click()
  await expect.poll(async () => (await pw.isVisible()) || /dist-eos1[#>]\s*$/.test(await hop.termText())).toBe(true)
  if (await pw.isVisible()) {
    await pw.fill('admin')
    await pw.press('Enter')
  }
  await expect.poll(hop.termText, { timeout: 15_000 }).toMatch(/dist-eos1[#>]\s*$/)
  await expect.poll(() => remoteAsks).toBe(2)
  expect(await ping()).toBe('hello')
  eos.events.off('tcpip-forward', onAsk)
})

test('Files can open automatically on an SSH connection while the terminal keeps focus', async ({ hop }) => {
  await hop.page.evaluate(() => window.netaira.settings.update({ filesOnConnect: true }))
  await open(hop, 'eos-files', eos.port, 'eos', /dist-eos1[#>]\s*$/)
  await expect(hop.page.getByRole('listbox', { name: /Files in/ })).toBeVisible()
  await expect(hop.page.locator('.xterm-helper-textarea').first()).toBeFocused()
  await hop.page.getByRole('button', { name: 'Browse remote files' }).click()
  await expect(hop.page.getByRole('region', { name: 'Files' })).toBeHidden()
})

test('SCP device: the copy buttons are in view, also after the window got smaller', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 1687, 933)
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Browse remote files' }).click()
  const panel = page.getByRole('region', { name: 'Files' })
  const copy = panel.getByRole('button', { name: 'Choose file and copy…' })
  await expect(copy).toBeInViewport({ ratio: 1 })
  await sizeWindow(app, page, 1373, 811)
  await expect(copy).toBeInViewport({ ratio: 1 })
  await expect(panel.getByRole('button', { name: 'Download', exact: true })).toBeInViewport({ ratio: 1 })
  // Much smaller: Files keeps its height, the terminal gives way.
  await sizeWindow(app, page, 1009, 667)
  await expect(copy).toBeInViewport({ ratio: 1 })
})

test('the Files panel keeps the height chosen for it when the window changes', async ({ hop }) => {
  const { app, page } = hop
  const height = () => page.locator('#files').evaluate((e) => Math.round(e.getBoundingClientRect().height))
  const near = (want: number) => expect.poll(async () => Math.abs((await height()) - want)).toBeLessThanOrEqual(3)
  const saved = () => page.evaluate(() => (JSON.parse(localStorage.getItem('hopline.panelSizes') ?? '{}') as Record<string, number>).files)
  await sizeWindow(app, page, 1400, 1000)
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Browse remote files' }).click()
  await near(300)
  const b = (await page.getByRole('separator', { name: 'Resize files panel' }).boundingBox())!
  await page.mouse.move(b.x + 200, b.y)
  await page.mouse.down()
  await page.mouse.move(b.x + 200, b.y - 200, { steps: 6 })
  await page.mouse.up()
  await near(500)
  // A small window leaves less; the terminal keeps its least, and the chosen height stays saved.
  await sizeWindow(app, page, 1400, 600)
  await expect.poll(height).toBeLessThan(400)
  expect(Math.abs((await saved())! - 500)).toBeLessThanOrEqual(3)
  await sizeWindow(app, page, 1400, 1000)
  await near(500)
  // A key with no room to move into is not a choice either.
  await sizeWindow(app, page, 1400, 600)
  await expect.poll(height).toBeLessThan(400)
  // Settled first, and the key's height read: a key in the same moment as a new window size is in the backlog.
  await expect.poll(async () => { const h = await height(); await page.waitForTimeout(300); return (await height()) - h }).toBe(0)
  await page.getByRole('separator', { name: 'Resize files panel' }).press('ArrowUp')
  await page.waitForTimeout(500)
  await sizeWindow(app, page, 1400, 1000)
  await near(500)
  // Dragged closed, it opens again as it was.
  const c = (await page.getByRole('separator', { name: 'Resize files panel' }).boundingBox())!
  await page.mouse.move(c.x + 200, c.y)
  await page.mouse.down()
  await page.mouse.move(c.x + 200, c.y + 490, { steps: 12 })
  await page.mouse.up()
  await expect.poll(height).toBe(0)
  await page.getByRole('button', { name: 'Browse remote files' }).click()
  await near(500)
  // Closed and out again in one drag: open, with its content, at the height where it was let go.
  const d = (await page.getByRole('separator', { name: 'Resize files panel' }).boundingBox())!
  await page.mouse.move(d.x + 200, d.y)
  await page.mouse.down()
  await page.mouse.move(d.x + 200, d.y + 490, { steps: 12 })
  await expect.poll(height).toBe(0)
  await page.mouse.move(d.x + 200, d.y + 100, { steps: 12 })
  await page.mouse.up()
  await near(400)
  await expect(page.locator('#files').getByRole('button').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Browse remote files' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => Math.abs((await saved())! - 400)).toBeLessThanOrEqual(3)
  const e = (await page.getByRole('separator', { name: 'Resize files panel' }).boundingBox())!
  await page.mouse.move(e.x + 200, e.y)
  await page.mouse.down()
  await page.mouse.move(e.x + 200, e.y - 100, { steps: 6 })
  await page.mouse.up()
  await near(500)
  // Closed and opened again, then a key: that height is remembered too.
  await page.getByRole('button', { name: 'Browse remote files' }).click()
  await page.getByRole('button', { name: 'Browse remote files' }).click()
  await near(500)
  await page.getByRole('separator', { name: 'Resize files panel' }).press('Shift+ArrowDown')
  await near(404)
  await expect.poll(async () => Math.abs((await saved())! - 404)).toBeLessThanOrEqual(3)
  // Sized, then closed with Enter before the next frame or just after it: it opens again at the new height.
  for (const [frames, key, next] of [[0, 'ArrowUp', 500], [1, 'ArrowDown', 404]] as const) {
    await page.evaluate(async ({ frames, key }) => {
      const sep = document.querySelector<HTMLElement>('[aria-label="Resize files panel"]')!
      const press = (key: string, shiftKey: boolean) => sep.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }))
      press(key, true)
      await new Promise((r) => (frames ? requestAnimationFrame(r) : setTimeout(r)))
      press('Enter', false)
    }, { frames, key })
    await expect.poll(height).toBe(0)
    await page.getByRole('button', { name: 'Browse remote files' }).click()
    await near(next)
  }
  // A key in the first frames after the window changed still counts. It moves from the height of that
  // moment, which the window's change has shifted a little.
  for (const [frames, now, next] of [[0, 960, 500], [1, 1000, 404], [2, 960, 500], [3, 1000, 404]] as const) {
    await page.evaluate(({ frames, key }) => {
      const sep = document.querySelector<HTMLElement>('[aria-label="Resize files panel"]')!
      sep.focus()
      window.addEventListener('resize', async () => {
        for (let i = 0; i < frames; i++) await new Promise((r) => requestAnimationFrame(r))
        sep.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, bubbles: true, cancelable: true }))
      }, { once: true })
    }, { frames, key: frames % 2 ? 'ArrowDown' : 'ArrowUp' })
    await sizeWindow(app, page, 1400, now)
    await page.waitForTimeout(300)
    expect(Math.abs((await height()) - next)).toBeLessThanOrEqual(45)
    expect(Math.abs((await saved())! - (await height()))).toBeLessThanOrEqual(1)
  }
  await page.evaluate(() => { localStorage.removeItem('hopline.panelSizes'); window.dispatchEvent(new Event('netaira:panel-sizes-reset')) })
  await near(300)
})

test('closed, the Files panel never leaves an empty strip: closed in the middle of a drag, or by a very short window', async ({ hop }) => {
  const { app, page } = hop
  const height = () => page.locator('#files').evaluate((e) => Math.round(e.getBoundingClientRect().height))
  const button = page.getByRole('button', { name: 'Browse remote files' })
  await sizeWindow(app, page, 1400, 1000)
  await hop.connect('core-sw1')
  await button.click()
  await expect.poll(height).toBeGreaterThan(290)

  const b = (await page.getByRole('separator', { name: 'Resize files panel' }).boundingBox())!
  await page.mouse.move(b.x + 200, b.y)
  await page.mouse.down()
  await page.mouse.move(b.x + 200, b.y - 60, { steps: 4 })
  await button.evaluate((e) => (e as HTMLElement).click())
  await expect.poll(height).toBe(0)
  await page.mouse.move(b.x + 200, b.y - 140, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(await height()).toBe(0)
  await expect(button).toHaveAttribute('aria-pressed', 'false')

  await button.click()
  await expect.poll(height).toBeGreaterThan(290)
  await sizeWindow(app, page, 1400, 300)
  await page.waitForTimeout(300)
  await sizeWindow(app, page, 1400, 1000)
  await page.waitForTimeout(300)
  const open = (await button.getAttribute('aria-pressed')) === 'true'
  expect((await height()) > 0).toBe(open)
  if (!open) await button.click()
  await expect.poll(height).toBeGreaterThan(290)
  await expect(page.locator('#files').getByRole('button').first()).toBeVisible()
})
