import { expect, MOD, sessionMenuItem, test, treeRow, waitForWorkspace, type Netaira } from './fixtures'
import { makeEosDevice, startSim } from '../../../packages/simulator/src/index.ts'

/** An answer that arrives late must not land on another session, folder or dialog than its own. */

const notesOf = (hop: Netaira, name: string) =>
  hop.page.evaluate(async (n) => (await window.netaira.sessions.list()).sessions.find((s) => s.name === n)!.notes, name)

/** The next calls of an IPC channel take longer, or fail. */
const slow = (hop: Netaira, channel: string, ms: number, only?: string, fail?: string) =>
  hop.app.evaluate(({ ipcMain }, o) => {
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    const g = globalThis as unknown as { __real?: Map<string, (...a: unknown[]) => unknown> }
    g.__real ??= new Map()
    if (!g.__real.has(o.channel)) g.__real.set(o.channel, map.get(o.channel)!)
    const real = g.__real.get(o.channel)!
    map.set(o.channel, async (...a) => {
      if (o.only && !JSON.stringify(a.slice(1)).includes(o.only)) return real(...a)
      // Not even a tick when 0: after a reload the page that asked is gone, and main refuses it.
      if (o.ms) await new Promise((r) => setTimeout(r, o.ms))
      if (o.fail) throw new Error(o.fail)
      return real(...a)
    })
  }, { channel, ms, only, fail })

async function twoTabsWithNotes(hop: Netaira) {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('dist-eos1')
  await hop.connect('core-sw1')
  await page.evaluate(async () => {
    const s = (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'dist-eos1')!
    await window.netaira.sessions.setNotes(s.id, 'notes of dist')
  })
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Notes' }).click()
  const box = panel.getByRole('textbox', { name: /Notes for this session/ })
  await expect(box).toBeVisible()
  return { panel, box }
}

test('notes: switching tabs right after typing saves them to their own session', async ({ hop }) => {
  const { page } = hop
  const { box } = await twoTabsWithNotes(hop)
  await box.fill('notes of core')
  await page.keyboard.press('Control+Tab')
  await expect(box).not.toHaveValue('notes of core')
  await expect.poll(() => notesOf(hop, 'core-sw1')).toBe('notes of core')
  await page.waitForTimeout(900)
  expect(await notesOf(hop, 'dist-eos1')).toBe('notes of dist')
})

test('notes: a failed save keeps the text for its own session; typing during a slow save is kept', async ({ hop }) => {
  const { page } = hop
  const { panel, box } = await twoTabsWithNotes(hop)
  await slow(hop, 'sessions:setNotes', 0, undefined, 'Disk full')
  await box.fill('do not lose this')
  await expect(panel.getByRole('status').filter({ hasText: /^Not saved/ })).toBeVisible()
  await page.keyboard.press('Control+Tab')
  await expect(box).not.toHaveValue('do not lose this')
  await box.click()
  await panel.getByRole('radio', { name: 'Notes' }).focus()
  expect(await notesOf(hop, 'dist-eos1')).toBe('notes of dist')
  await slow(hop, 'sessions:setNotes', 1200)
  await box.focus()
  await page.keyboard.press('Control+Tab')
  await expect(box).toHaveValue('do not lose this')
  await expect.poll(() => notesOf(hop, 'core-sw1')).toBe('do not lose this')
  // A slow save is on its way while more is typed.
  await box.fill('first')
  await expect(panel.getByRole('status').filter({ hasText: /^Saving/ })).toBeVisible()
  await box.fill('first and second')
  await page.waitForTimeout(1500)
  await expect(box).toHaveValue('first and second')
  await expect.poll(() => notesOf(hop, 'core-sw1')).toBe('first and second')
})

test('files: a new folder that finishes late leaves the folder on screen alone', async ({ hop }) => {
  const { page } = hop
  const sim = await startSim({ device: makeEosDevice(), port: 0, files: { sftp: true } })
  try {
  await page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  await page.evaluate(async (port) => {
    await window.netaira.sessions.save({ folderId: null, name: 'eos-late', host: '127.0.0.1', port, protocol: 'ssh', platform: 'eos', username: 'admin', credentialId: null, logToFile: false, notes: '', options: {} } as never)
  }, sim.port)
  await page.reload()
  await page.getByText('eos-late', { exact: true }).first().dblclick()
  const pw = page.locator('[role=dialog] input[type=password]')
  await pw.fill('admin')
  await pw.press('Enter')
  await expect.poll(hop.termText).toMatch(/dist-eos1[#>]\s*$/)
  await page.keyboard.press(`${MOD}+J`)
  const panel = page.getByRole('region', { name: 'Files' })
  const list = panel.getByRole('listbox', { name: /Files in/ })
  const make = async (name: string) => {
    await panel.getByRole('button', { name: 'New folder' }).click()
    await page.getByRole('dialog', { name: 'New folder' }).locator('input').fill(name)
    await page.keyboard.press('Enter')
  }
  const file = list.getByRole('option', { name: /startup-config/ })
  await expect(file).toBeVisible()
  await slow(hop, 'transfer:op', 1500, 'mkdir')
  await make('late')
  await list.getByRole('option', { name: /logs/ }).dblclick()
  await expect(list.getByRole('option', { name: /messages/ })).toBeVisible()
  await page.waitForTimeout(2500)
  await expect(list.getByRole('option', { name: /messages/ })).toBeVisible()
  await expect(file).toHaveCount(0)
  } finally {
    await sim.close()
  }
})

test('port forwarding closed while a forward starts stays closed', async ({ hop }) => {
  const { page } = hop
  const sim = await startSim({ device: makeEosDevice(), port: 0, forwarding: true })
  try {
    await waitForWorkspace(page)
    await hop.connect('dist-eos1')
    await slow(hop, 'forward:add', 1200)
    await page.getByRole('tab').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: /Port forwarding/ }).click()
    const dlg = page.getByRole('dialog', { name: 'Port forwarding' })
    await dlg.getByLabel(/To host/).fill('127.0.0.1')
    await dlg.locator('#fwd-dport').fill(String(sim.port))
    await dlg.getByRole('button', { name: 'Add and start' }).click()
    await page.keyboard.press('Escape')
    await expect(dlg).toHaveCount(0)
    await page.waitForTimeout(2200)
    await expect(dlg).toHaveCount(0)
  } finally {
    await sim.close()
  }
})

test('a multi-device preview that arrives after closing does not open in the next one', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await slow(hop, 'multi:preview', 1500)
  const open = async () => {
    await page.getByRole('tab').first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Run on many devices…' }).click()
  }
  const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
  await open()
  await dlg.getByLabel('Show command').fill('show version')
  await dlg.getByRole('button', { name: /^Preview/ }).click()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await open()
  await page.waitForTimeout(2200)
  await expect(dlg.getByRole('button', { name: /^Preview/ })).toBeVisible()
})

test('notes: text left from a failed save never replaces newer notes without asking', async ({ hop }) => {
  const { page } = hop
  const { panel, box } = await twoTabsWithNotes(hop)
  const open = () => page.getByRole('button', { name: 'Show the device panel' }).click()
  const close = () => panel.getByRole('button', { name: 'Close the device panel' }).click()
  const newer = async (text: string) => {
    await treeRow(page, 'core-sw1').and(page.locator('[data-row-key^="tree:"]')).click({ button: 'right' })
    await (await sessionMenuItem(page, 'Edit…')).click()
    const dlg = page.getByRole('dialog').last()
    const field = dlg.getByLabel(/^Notes/)
    await field.fill(text)
    await dlg.getByRole('button', { name: /^Save/ }).first().click()
    await expect.poll(() => notesOf(hop, 'core-sw1')).toBe(text)
  }
  const failThen = async (typed: string, text: string) => {
    await slow(hop, 'sessions:setNotes', 0, undefined, 'Disk full')
    await box.fill(typed)
    await expect(panel.getByRole('status').filter({ hasText: /^Not saved/ })).toBeVisible()
    await close()
    await slow(hop, 'sessions:setNotes', 0)
    await newer(text)
    await open()
  }
  await failThen('older', 'newer')
  await expect(panel.getByRole('alert')).toContainText('changed elsewhere')
  await expect(box).toHaveValue('older')
  await expect(panel.getByTestId('newer-notes')).toHaveText('newer')
  await close()
  await open()
  await page.waitForTimeout(800)
  expect(await notesOf(hop, 'core-sw1')).toBe('newer')
  await panel.getByRole('button', { name: 'Use the newer notes' }).click()
  await expect(box).toHaveValue('newer')
  await failThen('mine', 'newest')
  await panel.getByRole('button', { name: 'Save this text' }).click()
  await expect.poll(() => notesOf(hop, 'core-sw1')).toBe('mine')
  await expect(panel.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
  // Away and back during a slow save: it still ends as saved. A reload right after typing keeps the text.
  await slow(hop, 'sessions:setNotes', 1200)
  await box.fill('slow')
  await page.keyboard.press('Control+Tab')
  await page.keyboard.press('Control+Tab')
  await expect(box).toHaveValue('slow')
  await expect(panel.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
  await slow(hop, 'sessions:setNotes', 0)
  await box.fill('just before the reload')
  await page.reload()
  await expect.poll(() => notesOf(hop, 'core-sw1')).toBe('just before the reload')
})

test('config backups: one that ends after leaving says so, and is not started twice', async ({ hop }) => {
  const { page } = hop
  await waitForWorkspace(page)
  await hop.connect('core-sw1')
  await slow(hop, 'backups:take', 6000)
  const openIt = async () => {
    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill('>Config backups')
    await page.keyboard.press('Enter')
  }
  await openIt()
  const dlg = page.getByRole('dialog', { name: 'Config backups' })
  const pick = async (name: string) => {
    await dlg.getByRole('combobox', { name: 'Session' }).click()
    await page.getByRole('option', { name: new RegExp('^' + name + '( connected)?$') }).click()
  }
  await dlg.getByRole('button', { name: 'Back up now' }).click()
  await pick('dist-eos1')
  await pick('core-sw1')
  await expect(dlg.getByRole('button', { name: 'Backing up' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await openIt()
  await expect(dlg.getByRole('button', { name: 'Backing up' })).toBeDisabled()
  const notices = page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Backed up core-sw1' })
  await expect(notices).toHaveCount(1)
  await expect(dlg.getByRole('button', { name: 'Back up now' })).toBeEnabled()
})

test('two windows: each sees what the other changed, and notes typed in both are never lost silently', async ({ hop }) => {
  const { page } = hop
  const { panel, box } = await twoTabsWithNotes(hop)
  const opened = hop.app.waitForEvent('window')
  // As createWindow makes it; its menu item is in the macOS Dock only.
  await hop.app.evaluate(({ app, BrowserWindow }) => {
    const url = BrowserWindow.getAllWindows()[0]!.webContents.getURL()
    void new BrowserWindow({ show: false, webPreferences: { preload: `${app.getAppPath()}/preload/index.cjs`, sandbox: true, contextIsolation: true } }).loadURL(url)
  })
  const other = await opened
  // (Hidden, so it draws no frame: no waitForWorkspace.)
  await expect(other.locator('[data-row-key^="tree:s:"]').first()).toBeAttached()
  const save = (notes: string) =>
    other.evaluate(async (text) => {
      const s = (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'core-sw1')!
      await window.netaira.sessions.setNotes(s.id, text)
    }, notes)
  await save('from the other window')
  await expect(box).toHaveValue('from the other window')
  // Typed here while the other window saves: asked, neither text dropped.
  await slow(hop, 'sessions:setNotes', 400, 'typed here')
  await box.fill('typed here')
  await save('newer, from the other window')
  await expect(panel.getByRole('alert')).toContainText('changed elsewhere')
  expect(await notesOf(hop, 'core-sw1')).toBe('newer, from the other window')
  await panel.getByRole('button', { name: 'Save this text' }).click()
  await expect.poll(() => notesOf(hop, 'core-sw1')).toBe('typed here')
  // The session dialog, its notes not touched, keeps those the other window saves meanwhile.
  await treeRow(page, 'core-sw1').and(page.locator('[data-row-key^="tree:"]')).click({ button: 'right' })
  await (await sessionMenuItem(page, 'Edit…')).click()
  const dlg = page.getByRole('dialog').last()
  await dlg.getByLabel(/^Name/).first().fill('core-renamed')
  await save('while the dialog was open')
  await expect(page.locator('#device-notes')).toHaveValue('while the dialog was open')
  await dlg.getByRole('button', { name: /^Save/ }).first().click()
  await expect.poll(() => notesOf(hop, 'core-renamed').catch(() => '')).toBe('while the dialog was open')
  // A reading that fails keeps the list on screen; a theme chosen in one window shows in both.
  await slow(hop, 'credentials:list', 0, undefined, 'Busy')
  await page.evaluate(async () => {
    const s = (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'dist-eos1')!
    await window.netaira.sessions.setNotes(s.id, 'changed')
  })
  await page.waitForTimeout(600)
  await expect(treeRow(page, 'dist-eos1').first()).toBeVisible()
  await expect(page.getByText('Could not read your sessions')).toHaveCount(0)
  await slow(hop, 'credentials:list', 0)
  const theme = () => page.evaluate(() => document.documentElement.dataset['theme'])
  const was = await theme()
  await other.evaluate((t) => window.netaira.settings.update({ theme: t } as never), was === 'light' ? 'dark' : 'light')
  await expect.poll(theme).not.toBe(was)
  // A new session shows in the other window's list.
  await page.evaluate(async () => {
    const s = (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'dist-eos1')!
    await window.netaira.sessions.save({ ...s, id: undefined, name: 'added-here' } as never)
  })
  await expect(other.getByText('added-here').first()).toBeVisible()
})

test('notes: more typed while a save is on its way that then fails is no conflict', async ({ hop }) => {
  const { panel, box } = await twoTabsWithNotes(hop)
  await slow(hop, 'sessions:setNotes', 1500, undefined, 'Disk full')
  await box.fill('one')
  await hop.page.waitForTimeout(800)
  await slow(hop, 'sessions:setNotes', 1500)
  await box.fill('one two')
  await expect.poll(() => notesOf(hop, 'core-sw1')).toBe('one two')
  await expect(panel.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
  await expect(panel.getByRole('alert')).toHaveCount(0)
})

test('notes: more typed while a slow save is on its way is no conflict', async ({ hop }) => {
  const { panel, box } = await twoTabsWithNotes(hop)
  await slow(hop, 'sessions:setNotes', 1500)
  await box.fill('one')
  await hop.page.waitForTimeout(800)
  await box.fill('one two')
  await expect.poll(() => notesOf(hop, 'core-sw1')).toBe('one two')
  await expect(panel.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
  await expect(panel.getByRole('alert')).toHaveCount(0)
})
