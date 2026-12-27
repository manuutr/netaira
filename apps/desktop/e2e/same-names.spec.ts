import type { Session, SessionInput, Folder, CredentialInfo } from '../src/shared/types'
import type { Locator } from '@playwright/test'
import { MOD, expect, test } from './fixtures'

type W = { netaira: { credentials: { list: () => Promise<CredentialInfo[]> }; sessions: { save: (s: SessionInput) => Promise<Session>; saveFolder: (f: { name: string; parentId: string | null }) => Promise<Folder> } } }

/** The name in each of these rows is drawn whole, however long the site beside it is. */
async function wholeNames(rows: Locator): Promise<void> {
  const cut = await rows.evaluateAll((els) => els.flatMap((row) => {
    const name = [...row.querySelectorAll('span')].find((e) => !e.children.length && /^core-sw1$/.test(e.textContent ?? '') && !e.classList.contains('sr-only'))
    return name && name.scrollWidth > name.clientWidth ? [`${name.clientWidth} of ${name.scrollWidth} px`] : []
  }))
  expect(cut).toEqual([])
}

/** Every site has an "Access" folder with a "sw1" in it: wherever devices are picked, you can see which is which. */
test('folders and devices with the same name say which site they are in, where they are picked and in the results', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async (ports) => {
    const h = (window as unknown as W).netaira
    const cred = (await h.credentials.list()).find((c) => c.name === 'Simulator admin')!
    for (const [site, port, platform] of [['Frankfurt building 1', ports.ios, 'iosxe'], ['PAR1', ports.eos, 'eos']] as const) {
      const top = await h.sessions.saveFolder({ name: site, parentId: null })
      const access = await h.sessions.saveFolder({ name: 'Access', parentId: top.id })
      await h.sessions.save({ name: 'core-sw1', folderId: access.id, host: '127.0.0.1', port, protocol: 'ssh', username: 'admin', credentialId: cred.id, platform, logToFile: false, notes: '', options: {}, tags: [] } as unknown as SessionInput)
    }
  }, { ios: hop.sims.ios.port, eos: hop.sims.eos.port })
  await page.reload()
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>run on many')
  await page.getByRole('option', { name: /Run on many devices/ }).click()
  const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
  const targets = dlg.getByRole('listbox', { name: 'Targets' })
  await expect(targets.locator('[data-kind="folders"]').filter({ hasText: 'Access' })).toHaveText(['Frankfurt building 1 / Access', 'PAR1 / Access'])
  await expect(targets.locator('[data-kind="sessions"]').filter({ hasText: 'core-sw1' }).filter({ hasText: 'Access' })).toHaveCount(2)
  await wholeNames(targets.locator('[data-kind="sessions"]'))
  // Found by the site too.
  await dlg.getByLabel('Filter targets').fill('par1')
  await expect(targets.getByRole('option')).toHaveCount(3)
  await dlg.getByLabel('Filter targets').fill('')
  for (const n of ['Frankfurt building 1 / Access', 'PAR1 / Access']) await targets.locator('[data-kind="folders"]').filter({ hasText: n }).click()
  await expect(dlg.getByTestId('multi-count')).toHaveText('2 devices')
  await expect(dlg.locator('[data-place]')).toHaveText(['Frankfurt building 1 / Access', 'PAR1 / Access'])
  await page.screenshot({ path: test.info().outputPath('same-names-pick.png') })
  await dlg.getByLabel('Show command').fill('show version')
  await dlg.getByRole('button', { name: /^Preview/ }).click()
  await expect(dlg.getByRole('table', { name: 'Preview' }).locator('[data-place]')).toHaveText(['Frankfurt building 1 / Access', 'PAR1 / Access'])
  await dlg.getByRole('button', { name: /^Run/ }).click()
  await expect(dlg.locator('[data-target="core-sw1"][data-status="ok"]')).toHaveCount(2, { timeout: 30_000 })
  await expect(dlg.locator('[data-target="core-sw1"] [data-place]')).toHaveText(['Frankfurt building 1 / Access', 'PAR1 / Access'])
  await wholeNames(dlg.locator('[data-target="core-sw1"]'))
  await page.screenshot({ path: test.info().outputPath('same-names-results.png') })
  await dlg.getByRole('button', { name: 'Done' }).click()

  // Fleet scope: with a folder ticked the row says "via …" too, and the device's own name still shows whole.
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>investigate across')
  await page.getByRole('option', { name: /Investigate/ }).first().click()
  const scope = page.getByRole('group', { name: 'Scope' })
  await scope.locator('[data-kind="folders"]').filter({ hasText: 'Frankfurt building 1 / Access' }).click()
  const via = scope.locator('[data-kind="sessions"][data-via]')
  await expect(via).toHaveText(/core-sw1.*via Frankfurt building 1 \/ Access/)
  await wholeNames(scope.locator('[data-kind="sessions"]'))
  await page.screenshot({ path: test.info().outputPath('same-names-fleet.png') })
})
