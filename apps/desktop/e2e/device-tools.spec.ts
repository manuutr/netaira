import type { Page } from '@playwright/test'
import { expect, MOD, showSessions, test, treeRow } from './fixtures'

const clip = (page: Page) => page.evaluate(() => (window as unknown as { __netairaTest: { clipboard: { get: () => string } } }).__netairaTest.clipboard.get())
const setClip = (page: Page, t: string) => page.evaluate((x) => (window as unknown as { __netairaTest: { clipboard: { set: (t: string) => void } } }).__netairaTest.clipboard.set(x), t)

test('paste pre-flight: each line marked, a disruptive block keeps Cancel focused, nothing sent on Escape', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await setClip(page, 'configure terminal\ninterface GigabitEthernet1/0/3\n description test\n shutdown\nend\n')
  await page.keyboard.press('Control+Shift+V')
  const ask = page.getByRole('dialog', { name: 'Paste 5 lines into core-sw1?' })
  await expect(ask.getByTestId('confirm-note')).toHaveText('1 disruptive line, 4 configuration lines.')
  await expect(ask.getByRole('listitem').filter({ hasText: 'shutdown' })).toContainText('disruptive')
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(ask).toBeHidden()
  // A long line wraps beside its label, never under it.
  await setClip(page, `interface GigabitEthernet1/0/3\n description ${'uplink to the distribution layer '.repeat(4)}\n`)
  await page.keyboard.press('Control+Shift+V')
  const long = page.getByRole('dialog', { name: 'Paste 2 lines into core-sw1?' }).getByRole('listitem').nth(1)
  const [text, label] = await Promise.all([long.locator('span').first(), long.locator('span').last()].map((x) => x.evaluate((el) => { const q = document.createRange(); q.selectNodeContents(el); const b = q.getBoundingClientRect(); return { left: b.left, right: b.right } })))
  expect(text!.right).toBeLessThanOrEqual(label!.left)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  expect(await hop.termText()).not.toMatch(/configure terminal/)
})

test('watch: a show command read again, the change since the last read shown and copied for a ticket; audited as watch', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Watch' }).click()
  await panel.getByRole('textbox', { name: 'Show command' }).fill('show interfaces status')
  await panel.getByRole('combobox', { name: 'Interval' }).selectOption('5')
  await panel.getByRole('button', { name: 'Start watching' }).click()
  // Without a stored credential (no keychain in CI) the background connection fails: watch in the tab.
  const inTab = panel.getByRole('button', { name: 'Watch in this tab' })
  await expect(panel.getByLabel('Latest output').or(inTab)).toBeVisible({ timeout: 15_000 })
  if (await inTab.isVisible()) await inTab.click()
  await expect(panel.getByLabel('Latest output')).toContainText('Gi1/0/3', { timeout: 15_000 })
  hop.sims.ios.device.interfaces.find((i) => i.short === 'Gi1/0/3')!.adminUp = false
  const changes = panel.getByRole('region', { name: 'Changes between reads' })
  await expect(changes).toContainText('2 lines changed', { timeout: 15_000 })
  await expect(changes).toContainText(/Gi1\/0\/3.*disabled/)
  // Status words take the ladder here too: connected ok, disabled neutral.
  await expect(panel.getByLabel('Latest output').locator('[data-rung="ok"]').first()).toHaveText('connected')
  await expect(changes.locator('[data-rung="neutral"]').first()).toHaveText('disabled')
  await panel.getByRole('button', { name: 'Copy watch for ticket' }).click()
  await expect.poll(() => clip(page)).toContain('# Watched command')
  expect(await clip(page)).toMatch(/Gi1\/0\/3.*disabled/)
  await panel.getByRole('button', { name: 'Stop' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Stopped' })).toBeVisible()
  const audit = await page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<{ source: string; kind: string }[]> } } }).netaira.audit.list(100))
  const rows = audit.filter((a) => a.source === 'watch')
  expect(rows.length).toBeGreaterThanOrEqual(2)
  expect(rows.every((r) => r.kind === 'read')).toBe(true)
})

test('watch on a tab whose session moved: said why, and offered in the tab, which reads the device it is on', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await showSessions(page)
  await treeRow(page, 'core-sw1').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit…', exact: true }).click()
  const form = page.getByRole('dialog', { name: /Edit core-sw1/ })
  await form.getByLabel('Host', { exact: true }).fill('10.9.9.9')
  await form.getByRole('button', { name: /^Save/ }).first().click()
  await expect(form).toHaveCount(0)
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Watch' }).click()
  await panel.getByRole('textbox', { name: 'Show command' }).fill('show interfaces status')
  await panel.getByRole('button', { name: 'Start watching' }).click()
  await expect(panel).toContainText('may read another device')
  await panel.getByRole('button', { name: 'Watch in this tab' }).click()
  await expect(panel.getByLabel('Latest output')).toContainText('Gi1/0/3', { timeout: 15_000 })
  const rows = await page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<{ source: string; host: string }[]> } } }).netaira.audit.list(50))
  // The log names the device it ran on.
  expect(rows.find((a) => a.source === 'watch')?.host).toBe('127.0.0.1')
})

test('notes beside the terminal are saved with the session; the change check copies for a ticket', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Notes' }).click()
  await panel.getByRole('textbox', { name: /Notes for this session/ }).fill('Uplink Gi1/0/48 to dist-eos1. Circuit CKT-2231.')
  await expect(panel.getByRole('status').filter({ hasText: /^Saved/ })).toBeVisible()
  const saved = await page.evaluate(() => (window as unknown as { netaira: { sessions: { list: () => Promise<{ sessions: { name: string; notes: string }[] }> } } }).netaira.sessions.list())
  expect(saved.sessions.find((s) => s.name === 'core-sw1')?.notes).toBe('Uplink Gi1/0/48 to dist-eos1. Circuit CKT-2231.')

  await panel.getByRole('radio', { name: 'Check' }).click()
  await panel.getByRole('button', { name: 'Take before snapshot' }).click()
  await expect(panel.getByRole('button', { name: 'Compare now' })).toBeVisible()
  hop.sims.ios.device.interfaces.find((i) => i.short === 'Gi1/0/3')!.adminUp = false
  await panel.getByRole('button', { name: 'Compare now' }).click()
  await expect(panel.getByRole('list', { name: 'Findings' })).toContainText('Gi1/0/3')
  await panel.getByRole('button', { name: 'Copy change check for ticket' }).click()
  await expect.poll(() => clip(page)).toContain('# Change check')
  expect(await clip(page)).toContain('interface Gi1/0/3: status connected → disabled')
})

test('change check across an edit of the address: compared, and said that the two were read at different ones', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Check' }).click()
  await panel.getByRole('button', { name: 'Take before snapshot' }).click()
  await panel.getByRole('button', { name: 'Compare now' }).click()
  await expect(panel.getByText('No change in the checks since the before snapshot.')).toBeVisible()
  const note = panel.locator('[data-address-note]')
  await expect(note).toHaveCount(0)
  await showSessions(page)
  await treeRow(page, 'core-sw1').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit…', exact: true }).click()
  const form = page.getByRole('dialog', { name: /Edit core-sw1/ })
  await form.getByLabel('Host', { exact: true }).fill('localhost')
  await form.getByRole('button', { name: /^Save/ }).first().click()
  await expect(form).toHaveCount(0)
  // The old tab is still where the snapshot was taken: nothing to say.
  await panel.getByRole('button', { name: 'Compare now' }).click()
  await expect(panel.getByRole('button', { name: 'Compare now' })).toBeEnabled()
  await expect(note).toHaveCount(0)
  await hop.connect('core-sw1')
  await panel.getByRole('button', { name: 'Compare now' }).click()
  await expect(note).toHaveText(new RegExp(`^Before was read at 127\\.0\\.0\\.1:${hop.sims.ios.port}, after at localhost:${hop.sims.ios.port}\\.`))
  await panel.screenshot({ path: test.info().outputPath('note.png') })
})

test('watch until the output changes: it stops itself at the first read that differs', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Watch' }).click()
  await panel.getByRole('textbox', { name: 'Show command' }).fill('show interfaces status')
  await panel.getByRole('combobox', { name: 'Interval' }).selectOption('5')
  await panel.getByRole('checkbox', { name: 'Stop when the output changes' }).check()
  await panel.getByRole('button', { name: 'Start watching' }).click()
  const inTab = panel.getByRole('button', { name: 'Watch in this tab' })
  await expect(panel.getByLabel('Latest output').or(inTab)).toBeVisible({ timeout: 15_000 })
  if (await inTab.isVisible()) await inTab.click()
  await expect(panel.getByLabel('Latest output')).toContainText('Gi1/0/3', { timeout: 15_000 })
  await expect(panel.getByText(/until the output changes/)).toBeVisible()
  hop.sims.ios.device.interfaces.find((i) => i.short === 'Gi1/0/3')!.adminUp = false
  await expect(panel.getByRole('status').filter({ hasText: 'Stopped: the output changed' })).toBeVisible({ timeout: 15_000 })
  await expect(panel.getByRole('region', { name: 'Changes between reads' })).toContainText(/Gi1\/0\/3.*disabled/)
  await expect(panel.getByRole('button', { name: 'New watch' })).toBeVisible()
})

test('Check follows the focused connection: a second connection to the same device gets its own checks (B24, round 5)', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Check' }).click()
  await expect(panel.getByRole('button', { name: 'Take before snapshot' })).toBeVisible()
  // A second connection to the same device in a split, focused: never a blank panel.
  await page.locator('[data-terminal-area] .xterm').first().click()
  await page.keyboard.press(`${MOD}+D`)
  const launcher = page.locator('[data-launcher] input')
  await expect(launcher).toBeFocused()
  await launcher.fill('core-sw1')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-terminal-area] [data-pane-id]')).toHaveCount(2)
  const pw = page.locator('[role=dialog] input[type=password]')
  await expect.poll(async () => (await pw.isVisible()) || /core-sw1#\s*$/.test(await hop.termText())).toBe(true)
  if (await pw.isVisible()) {
    await pw.fill('admin')
    await pw.press('Enter')
  }
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await expect(panel.getByRole('button', { name: 'Take before snapshot' })).toBeVisible()
  // Round 5 (D03): the strip names which connection it is, and the split's row counts them, whole.
  await expect(page.locator('[data-connection-strip]:visible [data-strip-name]')).toHaveText(['core-sw1', 'core-sw1 · 2'])
  await expect(page.locator('[data-open-connections] [role=tab]').first()).toContainText('core-sw1 ×2')
})
