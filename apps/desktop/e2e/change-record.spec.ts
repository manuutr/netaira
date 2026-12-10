import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { MOD, expect, stubDialogs, test } from './fixtures'

/**
 * E6: a change window reminder in the strip, and a finished change's record (Markdown) copied and
 * saved from its card. With no model set up: the change is the engineer's own plan.
 */
const clip = (page: Page) => page.evaluate(() => (window as unknown as { __netairaTest: { clipboard: { get: () => string } } }).__netairaTest.clipboard.get())

const hhmm = (t: number) => {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

test('change window in the strip, then a confirmed plan copied and saved as a change record', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  await page.reload()
  await hop.connect('core-sw1')

  // The window ends in 40 to 45 minutes (the reel turns in five-minute steps) and a rollback takes
  // 35: decide within 10 minutes, so it is amber.
  const step = 5 * 60_000
  const end = Math.ceil((Date.now() + 40 * 60_000) / step) * step
  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('change window')
  await page.getByRole('option', { name: /Set a change window/ }).first().click()
  let dlg = page.getByRole('dialog', { name: /Change window on core-sw1/ })
  await expect(dlg).toBeVisible()
  // The reel is UI SDK's spinbuttons: type the hour and the minute into them.
  const [h, m] = hhmm(end).split(':')
  await dlg.getByRole('spinbutton', { name: 'hour' }).focus()
  await page.keyboard.type(h!)
  await dlg.getByRole('spinbutton', { name: 'minute' }).focus()
  await page.keyboard.type(m!)
  await dlg.getByLabel('Rollback takes (minutes)').fill('35')
  await expect(dlg.getByTestId('window-preview')).toContainText(`Decide by ${hhmm(end - 35 * 60_000)}`)
  await dlg.getByRole('button', { name: 'Set' }).click()
  await expect(dlg).toBeHidden()
  const chip = page.locator('[data-connection-strip] [data-decide-by]')
  await expect(chip).toHaveText(`Decide by ${hhmm(end - 35 * 60_000)}`)
  await expect(chip).toHaveAttribute('data-tone', 'warn')
  await expect(chip).toHaveAccessibleName(new RegExp(`change window ends at ${hhmm(end)}.*nothing is blocked`, 'i'))
  await page.locator('[data-connection-strip]').screenshot({ path: test.info().outputPath('decide-by.png') })

  // The engineer's plan, approved and confirmed on its card.
  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('Plan a change')
  await page.getByRole('option', { name: /Plan a change/ }).first().click()
  const plan = page.getByRole('dialog', { name: /Plan a change on core-sw1/ })
  await plan.getByLabel('Configuration lines').fill('interface Gi1/0/2\ndescription E2E-RECORD')
  await plan.getByLabel('Checks').fill('show running-config interface Gi1/0/2 => description E2E-RECORD')
  await plan.getByLabel('Reason').fill('CHG-2001: label the port')
  await plan.getByRole('button', { name: 'Review and approve' }).click()
  const card = page.locator('[data-proposal="config"]')
  const approve = card.getByRole('button', { name: /^Approve/ })
  await expect(approve).toBeEnabled({ timeout: 5000 })
  await approve.click()
  const panel = card.getByTestId('change-panel')
  await expect(panel).toHaveAttribute('data-phase', 'awaiting', { timeout: 20_000 })
  // No record while the change still waits for a decision.
  await expect(panel.getByTestId('change-record')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Confirm' }).click()
  await expect(panel).toHaveAttribute('data-phase', 'confirmed')

  await card.screenshot({ path: test.info().outputPath('change-record-card.png') })
  await panel.getByRole('button', { name: 'Copy change record' }).click()
  await expect.poll(() => clip(page)).toContain('# Change record: core-sw1')
  const md = await clip(page)
  expect(md).toContain('    Proposed by: Engineer (Plan a change)')
  expect(md).toContain('    Outcome: Confirmed')
  expect(md).toContain('    Rollback takes: 35 min')
  expect(md).toContain('**Reason**\n\n    CHG-2001: label the port')
  expect(md).toContain('**Approved lines**\n\n    interface Gi1/0/2\n    description E2E-RECORD')
  expect(md).toContain('All approved lines were applied.')
  expect(md).toContain('    $ show running-config interface Gi1/0/2')
  // The ids it lists are the audit rows of this change.
  const ids = /\*\*Audit log rows\*\*\n\n {4}([\d, ]+)/.exec(md)![1]!.split(', ').map(Number)
  const rows = await page.evaluate(() => window.netaira.audit.list(200))
  const mine = rows.filter((r) => ids.includes(r.id))
  expect(mine).toHaveLength(ids.length)
  expect(mine.map((r) => r.command)).toEqual(expect.arrayContaining(['description E2E-RECORD']))
  expect(mine.some((r) => r.decision === 'confirmed')).toBe(true)

  // Saved through main's own dialog; the renderer only sends the text.
  const out = join(hop.dir, 'change-core-sw1.md')
  await stubDialogs(hop.app, { save: out })
  await panel.getByRole('button', { name: 'Save change record…' }).click()
  await expect.poll(() => { try { return readFileSync(out, 'utf8') } catch { return '' } }).toContain('# Change record: core-sw1')

  // Clear takes the reminder away; nothing else changes.
  await chip.click()
  dlg = page.getByRole('dialog', { name: /Change window on core-sw1/ })
  await dlg.getByRole('button', { name: 'Clear' }).click()
  await expect(page.locator('[data-connection-strip] [data-decide-by]')).toHaveCount(0)
})
