import type { Page } from '@playwright/test'
import { generateEd25519, makeDevice, startSim, type RunningSim } from '../../../packages/simulator/src/index.ts'
import type { AuditRow, CredentialInfo, Folder, Session, SessionInput } from '../src/shared/types'
import { MOD, expect, test, treeRow } from './fixtures'
import { axeCheck } from './support/axe'
import { steadyPort } from './support/steady-port'

type W = {
  netaira: {
    audit: { list: (n: number) => Promise<AuditRow[]> }
    credentials: { list: () => Promise<CredentialInfo[]> }
    sessions: { list: () => Promise<{ folders: Folder[]; sessions: Session[] }>; save: (s: SessionInput) => Promise<Session>; saveFolder: (f: { name: string; parentId: string | null }) => Promise<Folder> }
  }
  __netairaTest: { clipboard: { get: () => string } }
}

/** A "Change window" folder: three simulators on the seeded credential, and a telnet session (left out). */
async function changeWindow(page: Page, ports: { ios: number; eos: number; extra: number }) {
  await page.evaluate(async (p) => {
    const h = (window as unknown as W).netaira
    const cred = (await h.credentials.list()).find((c) => c.name === 'Simulator admin')!
    const folder = await h.sessions.saveFolder({ name: 'Change window', parentId: null })
    const base = { folderId: folder.id, host: '127.0.0.1', protocol: 'ssh' as const, username: 'admin', credentialId: cred.id, logToFile: false, notes: '', options: {}, tags: [] }
    await h.sessions.save({ ...base, name: 'cw-ios', port: p.ios, platform: 'iosxe' } as SessionInput)
    await h.sessions.save({ ...base, name: 'cw-eos', port: p.eos, platform: 'eos' } as SessionInput)
    await h.sessions.save({ ...base, name: 'cw-extra', port: p.extra, platform: 'iosxe' } as SessionInput)
    await h.sessions.save({ ...base, name: 'cw-telnet', port: 23, protocol: 'telnet', credentialId: null, platform: 'iosxe' } as SessionInput)
  }, ports)
  await page.reload()
  await page.waitForSelector('text=Change window')
}

let extra: RunningSim | undefined
test.afterEach(async () => {
  await extra?.close()
  extra = undefined
})

test('check across devices: before on three devices, a shut interface on one, a lost device retried', async ({ hop }) => {
  const { page } = hop
  const device = makeDevice('ios')
  // The same host key when it comes back: a new key would be refused (rightly) as another device.
  const hostKey = generateEd25519().private
  const port = await steadyPort()
  extra = await startSim({ device, port, hostKey })
  await changeWindow(page, { ios: hop.sims.ios.port, eos: hop.sims.eos.port, extra: port })

  // From the folder's menu in the tree.
  await treeRow(page, 'Change window').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Check these devices…' }).click()
  const dlg = page.getByRole('dialog', { name: 'Check these devices' })
  await expect(dlg.getByTestId('multicheck-count')).toHaveText('3 devices')
  await expect(dlg.locator('li[data-device="cw-telnet"]')).toContainText('Left out: the sign-in is typed at the device')
  const checks = dlg.getByRole('group', { name: 'Checks' })
  for (const label of ['BGP peers', 'OSPF neighbors', 'Routing table']) await checks.getByRole('checkbox', { name: label }).uncheck()
  await axeCheck(page, 'check these devices: pick')
  if (process.env['NETAIRA_SHOTS']) await page.screenshot({ path: `${process.env['NETAIRA_SHOTS']}/multi-check-pick.png` })

  await dlg.getByRole('button', { name: 'Take before' }).click()
  const status = dlg.getByTestId('multicheck-status')
  await expect(status).toContainText('Make your change, then compare all', { timeout: 30_000 })
  for (const n of ['cw-ios', 'cw-eos', 'cw-extra']) await expect(dlg.locator(`li[data-device="${n}"]`)).toHaveAttribute('data-status', 'done')
  await expect(dlg.getByRole('region', { name: 'Left out' })).toContainText('cw-telnet')

  // The change, made by hand on one device; another device is lost before the compare.
  const port3 = hop.sims.ios.device.interfaces.find((x) => x.short === 'Gi1/0/3')!
  port3.adminUp = false
  try {
    await extra.close()
    extra = undefined
    await dlg.getByRole('button', { name: 'Compare all' }).click()
    await expect(status).toContainText('Compared at', { timeout: 30_000 })
    const findings = dlg.getByTestId('multicheck-findings')
    await expect(findings.getByRole('article')).toHaveCount(1)
    await expect(findings.getByRole('article', { name: 'Findings on cw-ios' })).toContainText('interface Gi1/0/3: status connected → disabled')
    await expect(dlg.getByTestId('multicheck-same').locator('li[data-device="cw-eos"]')).toContainText('no change')
    const retry = dlg.getByTestId('multicheck-retry')
    await expect(retry.locator('li[data-device="cw-extra"]')).toContainText(/could not connect/i)
    await axeCheck(page, 'check these devices: findings')
    if (process.env['NETAIRA_SHOTS']) await page.screenshot({ path: `${process.env['NETAIRA_SHOTS']}/multi-check-findings.png` })

    // The device comes back: Retry these reads just that one, against its before.
    extra = await startSim({ device, port, hostKey })
    await dlg.getByRole('button', { name: 'Retry these' }).click()
    await expect(dlg.getByTestId('multicheck-same').locator('li[data-device="cw-extra"]')).toContainText('no change', { timeout: 30_000 })
    await expect(dlg.getByTestId('multicheck-retry')).toHaveCount(0)
    await expect(findings.getByRole('article')).toHaveCount(1)
  } finally {
    port3.adminUp = true
  }

  // Copy for ticket: Markdown, findings first.
  await dlg.getByRole('button', { name: 'Copy for ticket' }).click()
  const md = await page.evaluate(() => (window as unknown as W).__netairaTest.clipboard.get())
  expect(md).toMatch(/^# Check across devices/)
  expect(md).toContain('    Session: cw-ios')
  expect(md).toContain('**Left out**\n\n    cw-telnet: the sign-in is typed at the device')

  // Every read went through the guard as a read, on background connections, on record as change-check.
  const rows = (await page.evaluate(() => (window as unknown as W).netaira.audit.list(200))).filter((r) => r.source === 'change-check')
  expect(rows.filter((r) => r.decision === 'executed').length).toBe(6)
  expect(rows.every((r) => r.kind === 'read')).toBe(true)
  expect(rows.every((r) => /check on \d devices? /.test(r.reason))).toBe(true)
  expect(rows.some((r) => r.sessionName === 'cw-telnet')).toBe(false)

  // Discard drops the snapshots: the dialog starts over at the picks.
  await dlg.getByRole('button', { name: 'Discard' }).click()
  await page.getByRole('alertdialog', { name: /Discard the before/ }).or(page.getByRole('dialog', { name: /Discard the before/ })).getByRole('button', { name: 'Discard' }).click()
  await expect(dlg.getByTestId('multicheck-dialog')).toHaveAttribute('data-step', 'pick')
})

test('check these devices from a tag in the palette and from a session\'s menu: the dialog picks exactly those devices', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async (p) => {
    const h = (window as unknown as W).netaira
    const cred = (await h.credentials.list()).find((c) => c.name === 'Simulator admin')!
    const folder = await h.sessions.saveFolder({ name: 'Edge', parentId: null })
    const base = { folderId: folder.id, host: '127.0.0.1', protocol: 'ssh' as const, username: 'admin', credentialId: cred.id, logToFile: false, notes: '', options: {} }
    await h.sessions.save({ ...base, name: 'edge-ios', port: p.ios, platform: 'iosxe', tags: ['edge'] } as SessionInput)
    await h.sessions.save({ ...base, name: 'edge-eos', port: p.eos, platform: 'eos', tags: ['edge'] } as SessionInput)
    await h.sessions.save({ ...base, name: 'core-other', port: p.ios, platform: 'iosxe', tags: [] } as SessionInput)
  }, { ios: hop.sims.ios.port, eos: hop.sims.eos.port })
  await page.reload()
  await page.waitForSelector('text=Edge')

  // A tag, picked in the palette (# mode): its sessions only, not the rest of the folder.
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('#edge')
  await page.getByRole('option', { name: /^#edge/ }).click()
  await page.getByRole('option', { name: 'Check these 2…' }).click()
  const dlg = page.getByRole('dialog', { name: 'Check these devices' })
  await expect(dlg.getByTestId('multicheck-count')).toHaveText('2 devices')
  for (const n of ['edge-ios', 'edge-eos']) await expect(dlg.locator(`li[data-device="${n}"]`)).toBeVisible()
  await expect(dlg.locator('li[data-device="core-other"]')).toHaveCount(0)
  // It reads: a before snapshot on both, as change-check reads.
  const checks = dlg.getByRole('group', { name: 'Checks' })
  for (const label of ['BGP peers', 'OSPF neighbors', 'Routing table']) await checks.getByRole('checkbox', { name: label }).uncheck()
  await dlg.getByRole('button', { name: 'Take before' }).click()
  await expect(dlg.getByTestId('multicheck-status')).toContainText('Make your change, then compare all', { timeout: 30_000 })
  for (const n of ['edge-ios', 'edge-eos']) await expect(dlg.locator(`li[data-device="${n}"]`)).toHaveAttribute('data-status', 'done')
  const rows = (await page.evaluate(() => (window as unknown as W).netaira.audit.list(200))).filter((r) => r.source === 'change-check')
  expect(new Set(rows.map((r) => r.sessionName))).toEqual(new Set(['edge-ios', 'edge-eos']))
  expect(rows.every((r) => r.kind === 'read')).toBe(true)
  await dlg.getByRole('button', { name: 'Discard' }).click()
  await page.getByRole('alertdialog', { name: /Discard the before/ }).or(page.getByRole('dialog', { name: /Discard the before/ })).getByRole('button', { name: 'Discard' }).click()
  await expect(dlg.getByTestId('multicheck-dialog')).toHaveAttribute('data-step', 'pick')
  await expect(dlg).toBeVisible() // the question has faded out: Esc is this dialog's again
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()

  // One session's menu (More → Check this device…): that device alone.
  await treeRow(page, 'edge-eos').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Check this device…' }).click()
  await expect(dlg.getByTestId('multicheck-count')).toHaveText('1 device')
  await expect(dlg.locator('li[data-device="edge-eos"]')).toBeVisible()
  await expect(dlg.locator('li[data-device="edge-ios"]')).toHaveCount(0)
})
