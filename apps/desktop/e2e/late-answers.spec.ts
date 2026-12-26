import { expect, MOD, test, waitForWorkspace, type Netaira } from './fixtures'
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
      await new Promise((r) => setTimeout(r, o.ms))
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
