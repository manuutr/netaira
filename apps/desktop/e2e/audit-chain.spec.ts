import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { MOD, expect, stubDialogs, test } from './fixtures'

/** 1.5: tamper-evident audit log (Verify integrity, export) and the Local only indicator. */

const readOr = (file: string) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

async function openAudit(page: Page) {
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Open audit log')
  await page.keyboard.press('Enter')
  const dlg = page.getByRole('dialog', { name: 'Audit log' })
  await expect(dlg).toBeVisible()
  return dlg
}

test('Verify integrity reports the chain and its head; both exports carry it', async ({ hop }) => {
  const { page, app, dir } = hop
  // Two audited actions without a device or a model: exporting the (empty) egress log.
  await stubDialogs(app, { save: join(dir, 'egress.jsonl') })
  await page.evaluate(() => window.netaira.egress.exportTo([]))
  await page.evaluate(() => window.netaira.egress.exportTo([]))

  const dlg = await openAudit(page)
  await expect(dlg.getByRole('row')).toHaveCount(3)
  await dlg.getByRole('button', { name: 'Verify integrity' }).click()
  const verdict = dlg.getByTestId('audit-verify')
  await expect(verdict).toContainText(/Chain intact\. 2 rows, .* Head hash/)
  const head = (await dlg.getByTestId('audit-head').textContent())!.trim()
  expect(head).toMatch(/^[0-9a-f]{64}$/)

  // JSON Lines: every row with its hashes, then the head record, which matches what Verify showed.
  const jsonl = join(dir, 'audit.jsonl')
  await stubDialogs(app, { save: jsonl })
  await dlg.getByRole('button', { name: 'Export' }).click()
  await page.getByRole('menuitem', { name: 'JSON Lines, with hashes…' }).click()
  await expect.poll(() => readOr(jsonl).trim().split('\n').length).toBe(3)
  const lines = readOr(jsonl).trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
  expect(lines.slice(0, 2).every((r) => r.type === 'row' && typeof r.rowHash === 'string' && typeof r.prevHash === 'string')).toBe(true)
  expect(lines[0]!.prevHash).toBe('0'.repeat(64))
  expect(lines[1]!.prevHash).toBe(lines[0]!.rowHash)
  expect(lines[2]).toMatchObject({ type: 'head', chain: 'hopline-audit-chain/v1', rows: 2, head, verified: true })

  // Markdown: the verdict and the head hash for a ticket. The JSON export itself was audited first.
  const md = join(dir, 'audit.md')
  await stubDialogs(app, { save: md })
  await dlg.getByRole('button', { name: 'Export' }).click()
  await page.getByRole('menuitem', { name: 'Markdown…' }).click()
  await expect.poll(() => readOr(md)).toContain('Chain intact')
  expect(readOr(md)).toContain('# Netaira audit log')
  expect(readOr(md)).toMatch(/3 rows\. Chain intact\./)

  // The exports were audited, chained onto the head that was exported.
  await dlg.getByRole('button', { name: 'Verify integrity' }).click()
  await expect(verdict).toContainText('Chain intact. 4 rows')
  const audit = await page.evaluate(() => window.netaira.audit.list(10))
  expect(audit.filter((r) => r.command === 'export audit log')).toHaveLength(2)
  // Copy CSV is still there.
  await expect(dlg.getByRole('button', { name: 'Copy CSV' })).toBeEnabled()
})

test('Keep the assistant on this machine: Local only in the status bar, and main refuses the cloud', async ({ hop }) => {
  const { page } = hop
  await expect(page.getByTestId('local-only-status')).toHaveCount(0)

  await page.keyboard.press(`${MOD}+Comma`)
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await settings.getByTestId('settings-search').fill('keep the assistant')
  await settings.getByTestId('settings-search').press('Enter')
  await settings.getByRole('switch', { name: 'Keep the assistant on this machine' }).click()
  await settings.getByRole('button', { name: 'Done', exact: true }).click()

  const item = page.getByTestId('local-only-status')
  await expect(item).toHaveText('Local only')
  await item.hover()
  await expect(page.getByRole('tooltip')).toContainText('only uses a model on this machine')
  await expect(page.getByRole('tooltip')).toContainText('Set in Settings')

  // Main refuses, whatever the window asks.
  await expect(page.evaluate(() => window.netaira.ai.test({ provider: 'anthropic', model: 'claude-opus-5-5', key: 'sk-ant-e2e-local-only-0000' }))).resolves.toMatchObject({ ok: false, code: 'policy', message: expect.stringMatching(/^Local only/) })
  await expect(page.evaluate(() => window.netaira.ai.ollamaModels('http://localhost.evil.com:11434'))).resolves.toMatchObject({ ok: false, code: 'policy' })

  // The item opens its setting; turning it off removes it.
  await item.click()
  const local = settings.getByRole('switch', { name: 'Keep the assistant on this machine' })
  await expect(local).toBeFocused()
  // F15: loosening it applies at once and offers Undo, which puts it back.
  await local.click()
  const undo = page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'The assistant may use cloud providers' }).getByRole('button', { name: 'Undo' })
  await undo.click()
  await expect(local).toHaveAttribute('aria-checked', 'true')
  await expect.poll(() => page.evaluate(() => window.netaira.settings.get().then((s) => s.aiLocalOnly))).toBe(true)
  await local.click()
  await expect(local).toHaveAttribute('aria-checked', 'false')
  await settings.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(item).toHaveCount(0)
})

const POLICY_DIR = mkdtempSync(join(tmpdir(), 'netaira-e2e-local-only-'))
test.afterAll(() => rmSync(POLICY_DIR, { recursive: true, force: true }))
const policyPath = join(POLICY_DIR, 'local-only.json')
writeFileSync(policyPath, JSON.stringify({ version: 1, name: 'E2E NetOps', assistantLocalOnly: true }))

test.describe('team policy: assistantLocalOnly', () => {
  test.use({ hopEnv: { NETAIRA_POLICY: policyPath } })

  test('Local only is shown as set by the policy and cannot be turned off', async ({ hop }) => {
    const { page } = hop
    const item = page.getByTestId('local-only-status')
    await expect(item).toHaveText('Local only')
    await expect(item).toHaveAttribute('data-managed', 'true')
    await item.hover()
    await expect(page.getByRole('tooltip')).toContainText('Set by the team policy (E2E NetOps)')
    await expect(page.evaluate(() => window.netaira.settings.update({ aiLocalOnly: false }))).rejects.toThrow(/managed by the team policy/)
    await expect(page.evaluate(() => window.netaira.ai.test({ provider: 'ollama', model: 'qwen3:8b', endpoint: 'https://gpu-box.example:11434' }))).resolves.toMatchObject({ ok: false, code: 'policy', message: expect.stringMatching(/not on this machine/) })
  })
})

test('the audit log fits 1440 px: no sideways scroll, no all-empty columns, the full reason on hover (P1-10)', async ({ hop }) => {
  const { page } = hop
  // A first connection writes a host-key row whose reason is one long SHA256 word.
  await hop.connect('core-sw1')
  const dlg = await openAudit(page)
  await expect(dlg.getByRole('row').nth(1)).toBeVisible()
  const headers = await dlg.getByRole('columnheader').allTextContents()
  expect(headers.slice(0, 4)).toEqual(['Time', 'Device', 'Command', 'Decision'])
  expect(headers.at(-1)).toBe('Reason')
  for (const gone of ['Approver', 'Duration', 'Redacted']) expect(headers).not.toContain(gone)
  const overflow = await dlg.locator('table').evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  const keyRow = dlg.getByRole('row').filter({ hasText: 'host key' }).first()
  await expect(keyRow.getByRole('cell').last()).toHaveAttribute('title', /SHA256:/)
  // The hash chain is explained where it is checked, in the Verify integrity result.
  await dlg.getByRole('button', { name: 'Verify integrity' }).click()
  await expect(dlg.getByTestId('audit-verify')).toContainText('each holding the hash of the one before it')
})
