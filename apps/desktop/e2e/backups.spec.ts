import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MOD, treeRow, expect, showSessions, stubDialogs, test, sessionMenuItem } from './fixtures'

test('config backups: back up, change, back up again, diff in Monaco, export redacted', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await showSessions(page)
  const row = treeRow(page, 'core-sw1').and(page.locator('[data-row-key^="tree:"]'))

  // First backup from the session menu.
  await row.click({ button: 'right' })
  await (await sessionMenuItem(page, 'Back up config')).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Backed up core-sw1')).toBeVisible()

  // Nothing changed: no new version.
  await row.click({ button: 'right' })
  await (await sessionMenuItem(page, 'Back up config')).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('core-sw1: no changes')).toBeVisible()

  // Change the device, then back up again. (Not the hostname: a tab whose prompt shows another
  // hostname than earlier versions is refused as a possible hop to another device, Phase 4 M3.)
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('configure terminal\r')
  await page.keyboard.type('interface GigabitEthernet1/0/2\r')
  await page.keyboard.type('description e2e-uplink-9\r')
  await page.keyboard.type('end\r')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await row.click({ button: 'right' })
  await (await sessionMenuItem(page, 'Back up config')).click()
  // The first backup's message can still be up: count the versions.
  await expect.poll(() => page.evaluate(async () => (await window.netaira.backups.list()).length)).toBe(2)

  // History with the diff viewer.
  await row.click({ button: 'right' })
  await (await sessionMenuItem(page, 'Config backups…')).click()
  const dialog = page.getByRole('dialog', { name: 'Config backups' })
  await expect(dialog.getByRole('option')).toHaveCount(2)
  // The newest version against the one before it.
  await dialog.getByRole('option').first().click()
  await expect(dialog.locator('.monaco-diff-editor')).toBeVisible()
  await expect.poll(() => dialog.getByTestId('change-count').textContent()).not.toBe('0')
  await expect(dialog.getByText('description e2e-uplink-9').first()).toBeVisible()
  // Secrets never reach the renderer: the simulator's tacacs key is redacted in the view.
  const all = await dialog.locator('.monaco-diff-editor').textContent()
  expect(all).not.toMatch(/key 7 104D000A0618/)
  // Round 2: each side is labelled, and the newest is marked latest.
  await expect(dialog.getByTestId('diff-sides')).toContainText(/Base.*Selected.*\(latest\)/)
  await expect(dialog.getByTestId('diff-sides')).not.toContainText(/AM|PM/)
  await dialog.getByRole('radio', { name: 'Inline' }).click()
  await expect(dialog.locator('.monaco-diff-editor.side-by-side')).toHaveCount(0)
  // The layout radiogroup moves with the arrow keys.
  await page.keyboard.press('ArrowLeft')
  await expect(dialog.getByRole('radio', { name: 'Side by side' })).toHaveAttribute('aria-checked', 'true')
  await dialog.getByRole('radio', { name: 'Inline' }).click()
  // A layout change (Monaco updateOptions) keeps each side's name: Monaco rebuilds a side's options
  // from the change alone, so a call without the labels would blank them (axe aria-input-field-name).
  await expect
    .poll(() => dialog.locator('.monaco-diff-editor [role=textbox]').evaluateAll((ns) => ns.map((n) => n.getAttribute('aria-label') ?? '')))
    .toEqual(['Before', 'After'])

  // The version list is one roving listbox: ↓ selects the older version (only one tab stop).
  const versions = dialog.getByRole('listbox', { name: 'Versions' })
  await versions.getByRole('option').first().focus()
  await page.keyboard.press('ArrowDown')
  await expect(versions.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(versions.getByRole('option').nth(1)).toBeFocused()
  await expect(versions.locator('[tabindex="0"]')).toHaveCount(1)
  // The oldest version has nothing before it: it is compared with the one after it, older on the left.
  await page.keyboard.press('End')
  await expect(versions.getByRole('option').last()).toHaveAttribute('aria-selected', 'true')
  await expect(dialog.getByText('Only one version.')).toHaveCount(0)
  await expect(dialog.locator('.monaco-diff-editor')).toBeVisible()
  await expect(dialog.getByTestId('diff-sides')).toContainText(/Selected.*Base/)
  await page.keyboard.press('Home')
  await expect(versions.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')

  // Export (redacted) goes through main's save dialog.
  const out = join(mkdtempSync(join(tmpdir(), 'netaira-bk-')), 'core.txt')
  await stubDialogs(hop.app, { save: out })
  await dialog.getByRole('button', { name: 'Export' }).click()
  await page.getByRole('menuitem', { name: 'Export (secrets redacted)' }).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Exported')).toBeVisible()
  const file = readFileSync(out, 'utf8')
  expect(file).toContain('description e2e-uplink-9')
  expect(file).not.toContain('104D000A0618')

  // Every capture is in the audit log as a backup.
  const audit = await page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<{ source: string; command: string }[]> } } }).netaira.audit.list(50))
  expect(audit.filter((a) => a.source === 'backup' && a.command === 'show running-config').length).toBeGreaterThanOrEqual(3)
})

test('R2: a session without a tab is backed up over a background connection; folder and tab menus reach backups', async ({ hop }) => {
  const { page } = hop
  const row = treeRow(page, 'dist-eos1').and(page.locator('[data-row-key^="tree:"]'))
  await expect(row).toBeVisible()
  const tabs = page.getByRole('tab')
  const before = await tabs.count()
  await row.click({ button: 'right' })
  await (await sessionMenuItem(page, 'Back up config')).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Backed up dist-eos1')).toBeVisible({ timeout: 30_000 })
  // No tab was opened for it: the background connection is invisible and closed.
  expect(await tabs.count()).toBe(before)
  await row.click({ button: 'right' })
  await (await sessionMenuItem(page, 'Config backups…')).click()
  const dialog = page.getByRole('dialog', { name: 'Config backups' })
  await expect(dialog.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // Folder menu: "Schedule backups…" adds a schedule for the folder, switched off until you turn it on.
  await treeRow(page, 'Lab (simulator)').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Schedule backups…' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('combobox', { name: 'Folder or tag' })).toContainText('Lab (simulator)')
  await expect(dialog.getByRole('switch').first()).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // Tab menu: run/send and backups for the tab's session.
  await hop.connect('core-sw1')
  await page.getByRole('tab', { selected: true }).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Run on many devices…' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Send to many devices…' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Back up config' }).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Backed up core-sw1')).toBeVisible({ timeout: 30_000 })
  // Focus moving around never scrolls the window sideways.
  expect(await page.evaluate(() => [scrollX, document.documentElement.scrollLeft, document.body.scrollLeft, document.getElementById('root')!.scrollLeft])).toEqual([0, 0, 0, 0])
})

test('F20: a backup from a connected tab never prints the running config into it', async ({ hop }) => {
  const { page } = hop
  // SSH with a stored credential: the background connection is used, the tab is never typed at.
  await hop.connect('core-sw1')
  const ssh = await hop.termText()
  await page.getByRole('tab', { selected: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Back up config' }).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Backed up core-sw1')).toBeVisible({ timeout: 30_000 })
  expect(await hop.termText()).toBe(ssh)

  // Telnet signs in at the device, so no background connection: the capture runs on the tab,
  // folded into one line. The config (with its community string and tacacs key) never shows.
  await treeRow(page, 'core-sw1 (telnet)').first().dblclick()
  await expect.poll(hop.termText).toMatch(/Username:\s*$/)
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('admin\r')
  await expect.poll(hop.termText).toMatch(/Password:\s*$/)
  await page.keyboard.type('admin\r')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await page.getByRole('tab', { selected: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Back up config' }).click()
  await expect(page.getByText(/Backed up core-sw1 \(telnet\)/).first()).toBeVisible({ timeout: 30_000 })
  await expect.poll(hop.termText).toMatch(/show running-config\s+\[netaira\] Running config captured for backup \(\d+ lines\)\s+core-sw1#\s*$/)
  expect(await hop.termText()).not.toMatch(/snmp-server community|key 7 104D000A0618|Building configuration/)
  // The tab still works as usual afterwards.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show clock\r')
  await expect.poll(hop.termText).toMatch(/show clock[\s\S]*core-sw1#\s*$/)
})

test('config backups: nothing to compare shows no toolbar; one version says there is no earlier one', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Config backups')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog', { name: 'Config backups' })
  const compare = dlg.getByRole('combobox', { name: 'Compare with' })
  await expect(dlg.getByText('No backups yet.')).toBeVisible()
  await expect(compare).toHaveCount(0)
  await dlg.getByRole('button', { name: 'Back up now' }).click()
  await expect(dlg.getByText('Only one version.')).toBeVisible()
  await expect(compare).toHaveText('No earlier version')
  await expect(dlg.getByRole('button', { name: 'Compare with live' })).toHaveCount(1)
})

test('config backups: another session never shows the previous one’s versions, slow or failed', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Config backups')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog', { name: 'Config backups' })
  await expect(dlg.getByText('No backups yet.')).toBeVisible()
  await dlg.getByRole('button', { name: 'Back up now' }).click()
  await expect(dlg.getByText('Only one version.')).toBeVisible()
  const other = await page.evaluate(async () => (await window.netaira.sessions.list()).sessions.find((s) => s.name === 'dist-eos1')!.id)
  await hop.app.evaluate(({ ipcMain }, id) => {
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    const real = map.get('backups:list')!
    map.set('backups:list', async (e: unknown, q: unknown) => {
      if ((q as { sessionId?: string }).sessionId !== id) return real(e, q)
      await new Promise((r) => setTimeout(r, 1500))
      throw new Error('The list could not be read.')
    })
  }, other)
  const pick = async (name: string) => {
    await dlg.getByRole('combobox', { name: 'Session' }).click()
    await page.getByRole('option', { name: new RegExp('^' + name + '( connected)?$') }).click()
  }
  await pick('dist-eos1')
  // While it is read: neither the other device's versions nor "none".
  await expect(dlg.getByText('Only one version.')).toHaveCount(0, { timeout: 1000 })
  await expect(dlg.getByText('No backups yet.')).toHaveCount(0)
  await expect(dlg.getByText('The list could not be read.')).toBeVisible()
  await expect(dlg.getByText('Only one version.')).toHaveCount(0)
  await expect(dlg.getByText('No backups yet.')).toHaveCount(0)
  // A late answer for a session no longer chosen changes nothing.
  await pick('core-sw1')
  await expect(dlg.getByText('Only one version.')).toBeVisible()
  await pick('dist-eos1')
  await pick('core-sw1')
  await page.waitForTimeout(1800)
  await expect(dlg.getByText('The list could not be read.')).toHaveCount(0)
  await expect(dlg.getByText('Only one version.')).toBeVisible()
})

test('config backups: a live config read for one session is never compared with another one’s backup', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Config backups')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog', { name: 'Config backups' })
  await dlg.getByRole('button', { name: 'Back up now' }).click()
  await expect(dlg.getByText('Only one version.')).toBeVisible()
  await hop.app.evaluate(({ ipcMain }) => {
    const map = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers
    const list = map.get('backups:list')!
    const live = map.get('backups:live')!
    // Every session has the same one version, so the other one has something to compare with.
    let known: unknown
    map.set('backups:list', async (...a) => { const r = (await list(...a)) as { v?: unknown[] } & unknown[]; if (JSON.stringify(r).includes('trigger')) known = r; return known ?? r })
    map.set('backups:live', async (...a) => { const r = await live(...a); await new Promise((d) => setTimeout(d, 1500)); setTimeout(() => ((globalThis as { liveDone?: boolean }).liveDone = true), 300); return r })
  })
  const pick = async (name: string) => {
    await dlg.getByRole('combobox', { name: 'Session' }).click()
    await page.getByRole('option', { name: new RegExp('^' + name + '( connected)?$') }).click()
  }
  await pick('dist-eos1')
  await pick('core-sw1')
  await expect(dlg.getByText('Only one version.')).toBeVisible()
  await dlg.getByRole('button', { name: 'Compare with live' }).first().click()
  await pick('dist-eos1')
  await expect.poll(() => hop.app.evaluate(() => (globalThis as { liveDone?: boolean }).liveDone), { timeout: 20_000 }).toBe(true)
  await expect(dlg.getByText('Only one version.')).toBeVisible()
  await expect(dlg.getByTestId('diff-sides')).toHaveCount(0)
})
