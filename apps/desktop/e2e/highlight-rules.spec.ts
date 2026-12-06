import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { MOD, expect, showSessions, stubDialogs, test, treeRow, sessionMenuItem } from './fixtures'

/** Palette colours of the cells of the last buffer line containing `text`, from the first match on. */
const cellsOf = (page: Page, text: string) =>
  page.evaluate((needle) => {
    const w = window as unknown as { __netairaTest: { raw: () => import('@xterm/xterm').Terminal | null } }
    const term = w.__netairaTest.raw()!
    const buf = term.buffer.active
    for (let y = buf.length - 1; y >= 0; y--) {
      const line = buf.getLine(y)!
      const x = line.translateToString(true).indexOf(needle)
      if (x < 0) continue
      return Array.from({ length: needle.length }, (_, i) => {
        const c = line.getCell(x + i)!
        return { ch: c.getChars(), fg: c.isFgPalette() ? c.getFgColor() : -1, bg: c.isBgPalette() ? c.getBgColor() : -1 }
      })
    }
    return null
  }, text)

test('highlight rules: validate, preview, paint the terminal over the built-in colours, per-host off, export and import', async ({ hop }) => {
  const { page, app, dir } = hop
  await hop.connect('core-sw1')

  await page.keyboard.press(`${MOD}+Comma`)
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await dlg.getByRole('tab', { name: 'Terminal' }).click()
  const sets = dlg.getByRole('list', { name: 'Highlight rule sets' })
  // A fresh install uses its (empty) "My rules" set; the Network examples are off.
  await expect(sets.getByRole('switch', { name: 'Use My rules' })).toHaveAttribute('aria-checked', 'true')
  await expect(sets.getByRole('switch', { name: 'Use Network examples' })).toHaveAttribute('aria-checked', 'false')

  const editor = dlg.locator('[data-rule-editor]')
  await editor.getByRole('button', { name: 'Add rule' }).click()
  const pattern = editor.getByLabel('Rule 1 pattern')
  await editor.getByLabel('Rule 1 match').selectOption('regex')
  // A pattern that could hang the paint path is refused inline, and nothing is saved.
  await pattern.fill('(a+)+$')
  await expect(pattern).toHaveAttribute('aria-invalid', 'true')
  const err = editor.locator('[data-rule-error]')
  await expect(err).toContainText('A group cannot be repeated')
  expect(await pattern.getAttribute('aria-describedby')).toBe(await err.getAttribute('id'))
  await expect(editor).toContainText('Not saved until every rule is valid.')

  // A valid rule: yellow background over part of an interface name the built-in paints blue.
  await pattern.fill('Ethernet1/0/\\d')
  await expect(err).toHaveCount(0)
  await editor.getByLabel('Rule 1 background').selectOption('yellow')
  await editor.getByLabel('Rule 1 colour').selectOption('black')
  const preview = dlg.locator('[data-rule-preview]')
  await dlg.getByLabel('Preview text').fill('GigabitEthernet1/0/1 is up')
  await expect(preview.locator('span', { hasText: /^Ethernet1\/0\/1$/ })).toHaveCSS('background-color', /rgb/)
  await expect(preview.locator('span', { hasText: /^Gigabit$/ })).toBeVisible()
  // Reordering by keyboard keeps focus on the moved rule.
  await editor.getByRole('button', { name: 'Add rule' }).click()
  await editor.getByLabel('Rule 2 pattern').fill('up')
  await editor.getByRole('button', { name: 'Move rule 2 up' }).focus()
  await page.keyboard.press('Enter')
  await expect(editor.getByLabel('Rule 1 pattern')).toHaveValue('up')
  await expect(editor.getByRole('button', { name: 'Move rule 1 down' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(editor.getByLabel('Rule 2 pattern')).toHaveValue('up')
  await expect(editor.getByRole('button', { name: 'Move rule 2 up' })).toBeFocused()
  await editor.getByRole('button', { name: 'Delete rule 2' }).click()

  // Turning on the Network examples applies at once, through main.
  await sets.getByRole('switch', { name: 'Use Network examples' }).click()
  await dlg.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(dlg).toBeHidden()
  const selection = () => page.evaluate(() => (window as unknown as { netaira: { settings: { get: () => Promise<{ termHighlightSets: string[] }> } } }).netaira.settings.get().then((s) => s.termHighlightSets))
  expect(await selection()).toEqual(['mine', 'network'])
  await page.keyboard.press(`${MOD}+Comma`)
  await dlg.getByRole('tab', { name: 'Terminal' }).click()
  await expect(sets.getByRole('switch', { name: 'Use Network examples' })).toHaveAttribute('aria-checked', 'true')
  await expect(dlg.getByLabel('Rule 1 pattern')).toHaveValue('Ethernet1/0/\\d')
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()

  // The terminal: built-in blue on "Gigabit", the rule's black on yellow from "Ethernet" on.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show ip interface brief\r')
  await expect.poll(hop.termText).toMatch(/GigabitEthernet1\/0\/1[\s\S]*core-sw1#\s*$/)
  await expect.poll(async () => (await cellsOf(page, 'GigabitEthernet1/0/1'))?.map((c) => `${c.fg}/${c.bg}`).join(' ')).toBe(
    [...Array(7).fill('4/-1'), ...Array(13).fill('0/3')].join(' ')
  )
  // Copy and logs stay plain: the buffer text is what the device sent.
  expect(await hop.termText()).toContain('GigabitEthernet1/0/1')

  // Per host: an override with no sets turns the rules off for this session only.
  await showSessions(page)
  await treeRow(page, 'core-sw1').first().click({ button: 'right' })
  await (await sessionMenuItem(page, 'Overrides…')).click()
  const od = page.getByRole('dialog', { name: 'Overrides for core-sw1' })
  const row = od.locator('[data-override="termHighlightSets"]')
  await expect(row).toContainText('My rules, Network examples · Settings')
  await row.getByRole('switch', { name: 'Override highlight rules' }).click()
  await row.getByRole('button', { name: 'My rules' }).click()
  await expect(row.getByRole('button', { name: 'My rules' })).toHaveAttribute('aria-pressed', 'false')
  await od.getByRole('button', { name: 'Save' }).click()
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show ip interface brief\r')
  await expect.poll(async () => (await cellsOf(page, 'GigabitEthernet1/0/1'))?.every((c) => c.fg === 4 && c.bg === -1)).toBe(true)

  // Export the set, then import it back as a new set (off until turned on).
  const out = join(dir, 'rules.netaira-rules.json')
  await stubDialogs(app, { save: out, open: out })
  await page.keyboard.press(`${MOD}+Comma`)
  await dlg.getByRole('tab', { name: 'Terminal' }).click()
  await dlg.getByRole('button', { name: 'Export…' }).click()
  await expect.poll(() => { try { return JSON.parse(readFileSync(out, 'utf8')).sets[0].rules[0].pattern } catch { return null } }).toBe('Ethernet1/0/\\d')
  await dlg.getByRole('button', { name: 'Import…', exact: true }).click()
  await expect(sets.getByRole('listitem')).toHaveCount(3)
  await expect(sets.getByRole('switch', { name: 'Use My rules' })).toHaveCount(2)
  await expect(dlg.getByLabel('Rule set name')).toHaveValue('My rules')
  await expect(dlg.getByLabel('Rule 1 pattern')).toHaveValue('Ethernet1/0/\\d')
})
