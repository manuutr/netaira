import type { AuditRow } from '../src/shared/types'
import { MOD, expect, sizeWindow, test } from './fixtures'

/**
 * Plan a change (competitor gap G6), with no model set up: the engineer writes the lines, the
 * rollback and a check; the same card, IOS-XE archive net, verify and confirm as Aira's changes.
 */
test('plan a change: written by hand, approved on the card, verified, confirmed; no model asked', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  await page.reload()
  await hop.connect('core-sw1')

  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('Plan a change')
  await page.getByRole('option', { name: /Plan a change/ }).first().click()
  const dlg = page.getByRole('dialog', { name: /Plan a change on core-sw1/ })
  await expect(dlg).toBeVisible()
  await dlg.getByLabel('Configuration lines').fill('interface Gi1/0/2\ndescription E2E-PLAN')
  await dlg.getByLabel('Rollback lines').fill('interface Gi1/0/2\nno description')
  await dlg.getByLabel('Checks').fill('show running-config interface Gi1/0/2 => description E2E-PLAN')
  await dlg.getByLabel('Reason').fill('CHG-1042: label the port')
  // Mono fields show `=>` as typed, never joined into one glyph.
  await expect(dlg.getByLabel('Checks')).toHaveCSS('font-variant-ligatures', 'none')
  await dlg.screenshot({ path: test.info().outputPath('change-plan-dialog.png') })
  await dlg.getByRole('button', { name: 'Review and approve' }).click()
  await expect(dlg).toBeHidden()

  const card = page.locator('[data-proposal="config"]')
  await expect(card).toBeVisible()
  await expect(card).toContainText('Your plan on')
  await expect(card).toContainText('CHG-1042: label the port')
  await expect(card.getByTestId('rollback-plan')).toContainText('no description')
  await expect(card.getByTestId('safety-net')).toHaveAttribute('data-net', 'archive')
  expect(await hop.termText()).not.toMatch(/E2E-PLAN/)
  const approve = card.getByRole('button', { name: /^Approve/ })
  await expect(approve).toBeEnabled({ timeout: 5000 })
  await approve.click()

  const panel = card.getByTestId('change-panel')
  await expect(panel).toHaveAttribute('data-phase', 'awaiting', { timeout: 20_000 })
  await expect(panel.getByTestId('verify-results')).toContainText('description E2E-PLAN')
  await expect(panel).toContainText('Your plan is applied')
  await expect(panel.getByTestId('decision-hint')).toHaveText('You decide; logged with your name.')
  await page.screenshot({ path: test.info().outputPath('change-plan-applied.png') })
  await panel.getByRole('button', { name: 'Confirm' }).click()
  await expect(panel).toHaveAttribute('data-phase', 'confirmed')

  const rows = await page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<AuditRow[]> } } }).netaira.audit.list(100))
  expect(rows.find((r) => r.command === 'description E2E-PLAN')).toMatchObject({ decision: 'executed', source: 'plan' })
  expect(rows.find((r) => r.decision === 'confirmed')).toMatchObject({ source: 'safety-net' })
  expect(rows.some((r) => r.source === 'agent')).toBe(false)
  expect(hop.llm.ollama.requests.filter((r) => r.path === '/api/chat')).toEqual([])

  // P1-10: approved rows fill the Details column (approver, duration), and the table still fits
  // 1440 px: Command keeps room for an interface name, a long reason wraps inside its cell.
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Open audit log')
  await page.keyboard.press('Enter')
  const audit = page.getByRole('dialog', { name: 'Audit log' })
  await expect(audit.getByRole('columnheader', { name: 'Details' })).toBeVisible()
  const applied = audit.getByRole('row').filter({ hasText: 'description E2E-PLAN' }).first()
  await expect(applied.locator('[data-audit-details]')).toContainText(/by \S+ · \d+\.\ds/)
  expect(await audit.locator('table').evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth)).toBeLessThanOrEqual(0)
  const command = audit.getByRole('columnheader', { name: 'Command' })
  expect((await command.boundingBox())!.width).toBeGreaterThanOrEqual(240)
})

test('plan a change: a refused plan says why, and its text is still there on reopening', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  await page.reload()
  await hop.connect('core-sw1')
  const open = async () => {
    await page.keyboard.press(`${MOD}+K`)
    await page.keyboard.type('Plan a change')
    await page.getByRole('option', { name: /Plan a change/ }).first().click()
    return page.getByRole('dialog', { name: /Plan a change on core-sw1/ })
  }
  let dlg = await open()
  await dlg.getByLabel('Configuration lines').fill('interface Gi1/0/2\ndescription E2E-REFUSED')
  await dlg.getByLabel('Checks').fill('clear counters')
  await dlg.getByRole('button', { name: 'Review and approve' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.getByText(/verify command "clear counters" is not read-only/).first()).toBeVisible()
  await expect(page.locator('[data-proposal="config"]')).toHaveCount(0)
  dlg = await open()
  await expect(dlg.getByLabel('Configuration lines')).toHaveValue('interface Gi1/0/2\ndescription E2E-REFUSED')
  await expect(dlg.getByLabel('Checks')).toHaveValue('clear counters')
})

test('no model, small window: the setup form steps aside for a change, then folds to a button', async ({ hop }) => {
  const { app, page } = hop
  await page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  await page.reload()
  await sizeWindow(app, page, 900, 600)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await expect(setup).toBeVisible()
  await setup.getByLabel('API key', { exact: true }).fill('typed-before')
  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('Plan a change')
  await page.getByRole('option', { name: /Plan a change/ }).first().click()
  const dlg = page.getByRole('dialog', { name: /Plan a change on core-sw1/ })
  await dlg.getByLabel('Configuration lines').fill('interface Gi1/0/2\ndescription E2E-ROOM')
  await dlg.getByLabel('Rollback lines').fill('interface Gi1/0/2\nno description')
  await dlg.getByRole('button', { name: 'Review and approve' }).click()

  // The device, the lines and Approve are on screen together.
  const card = page.locator('[data-proposal="config"]')
  const approve = card.getByRole('button', { name: /^Approve/ })
  await expect(approve).toBeEnabled({ timeout: 8000 })
  await expect(setup).toBeHidden()
  await expect(card.getByTestId('proposal-host')).toBeInViewport({ ratio: 1 })
  await expect(card.getByText('E2E-ROOM').first()).toBeInViewport({ ratio: 1 })
  await expect(approve).toBeInViewport({ ratio: 1 })
  await card.getByRole('button', { name: 'Reject' }).click()

  // Decided: one button, and what was typed is still in the form.
  const panel = page.getByRole('log', { name: 'Assistant conversation' }).locator('xpath=..')
  await panel.getByRole('button', { name: 'Connect a model' }).click()
  await expect(setup.getByLabel('API key', { exact: true })).toHaveValue('typed-before')
  await page.getByRole('button', { name: 'Back to chat' }).click()
  await expect(setup).toBeHidden()
  await expect(panel.getByRole('button', { name: 'Connect a model' })).toBeFocused()
  // Ask Aira's own Connect a model still leads to an open form, in one click.
  await page.locator('.xterm-screen').first().click()
  await page.keyboard.press(`${MOD}+L`)
  await page.getByText('Connect a model to ask Aira.').locator('xpath=..').getByRole('button', { name: 'Connect a model' }).click()
  await expect(setup.first()).toBeVisible()
  await page.getByRole('button', { name: 'Back to chat' }).click()
  await expect(page.getByLabel('Workspace question')).toBeVisible()

  // Planned from the Workspace chat: the panel shows the card, not the chat that was open.
  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('Plan a change')
  await page.getByRole('option', { name: /Plan a change/ }).first().click()
  await dlg.getByLabel('Configuration lines').fill('interface Gi1/0/2\ndescription E2E-AGAIN')
  await dlg.getByRole('button', { name: 'Review and approve' }).click()
  await expect(page.locator('[data-proposal="config"][data-state="pending"]')).toBeInViewport()
})
