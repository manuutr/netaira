import type { Session, SessionInput, Folder, CredentialInfo } from '../src/shared/types'
import type { Locator } from '@playwright/test'
import { MOD, expect, test, treeRow, sizeWindow } from './fixtures'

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

type S = { netaira: { settings: { update: (s: object) => Promise<unknown> }; snippets: { save: (s: object) => Promise<unknown> } }; __netairaTest: { clipboard: { set: (t: string) => void } } }

test('two devices with one name: the open tabs, a paste, a snippet and Aira\'s change say which one it is', async ({ hop }) => {
  const { page } = hop
  hop.llm.ollama.script.push({ tools: [{ name: 'propose_config_change', arguments: { commands: ['interface Gi1/0/2', 'description SITE'], rationale: 'label the port', rollback: ['interface Gi1/0/2', 'no description'], verify: [{ command: 'show running-config interface GigabitEthernet1/0/2', expect: 'description SITE' }] } }] })
  await page.evaluate(async (port) => {
    const h = (window as unknown as W & S).netaira
    const cred = (await h.credentials.list()).find((c) => c.name === 'Simulator admin')!
    const site = await h.sessions.saveFolder({ name: 'Zurich building 1', parentId: null })
    await h.sessions.save({ name: 'core-sw1', folderId: site.id, host: '127.0.0.1', port, protocol: 'ssh', username: 'admin', credentialId: cred.id, platform: 'iosxe', logToFile: false, notes: '', options: {}, tags: [] } as unknown as SessionInput)
    await h.settings.update({ aiReadOnly: false })
    await h.snippets.save({ name: 'Label', body: 'interface Gi1/0/2\n description X', mode: 'run', scope: { kind: 'global' }, platforms: [], onBar: true })
  }, hop.sims.ios.port)
  await page.reload()
  await hop.connect('core-sw1')
  const tree = treeRow(page, 'core-sw1')
  await expect(tree).toHaveCount(2)
  await tree.last().dblclick()

  // The second tab is not "another connection to the same device".
  const tabs = page.locator('[role=tab][data-ws-id]')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.locator('[data-place]')).toHaveText(['Lab (simulator)', 'Zurich building 1'])
  await expect(page.locator('[data-connection-strip]:visible [data-place]')).toHaveText('Zurich building 1')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await wholeNames(tabs)
  await page.screenshot({ path: test.info().outputPath('same-names-tabs.png') })

  await page.evaluate(() => (window as unknown as S).__netairaTest.clipboard.set('show clock\nshow users\n'))
  await page.keyboard.press('Control+Shift+V')
  await expect(page.getByRole('dialog', { name: 'Paste 2 lines into core-sw1 · 2 (Zurich building 1)?' })).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('toolbar', { name: 'Button bar' }).getByRole('button', { name: 'Label' }).click()
  const run = page.getByRole('dialog', { name: 'Run “Label” on core-sw1 (Zurich building 1)?' })
  await expect(run).toBeVisible()
  await page.waitForTimeout(400) // the dialog has settled, for the picture
  await page.screenshot({ path: test.info().outputPath('same-names-snippet.png') })
  await page.keyboard.press('Escape')
  await expect(run).toBeHidden()

  // What is opened for this tab says the site too.
  const command = async (typed: string, option: RegExp) => {
    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill(typed)
    await page.getByRole('option', { name: option }).first().click()
  }
  await command('>plan a change', /^Plan a change/)
  const plan = page.getByRole('dialog', { name: 'Plan a change on core-sw1 (Zurich building 1)' })
  await expect(plan).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(plan).toBeHidden()
  await command('>port forwarding', /Port forward/)
  const forwards = page.getByRole('dialog', { name: 'Port forwarding' })
  await expect(forwards).toContainText('core-sw1 · 2 (Zurich building 1)')
  await page.keyboard.press('Escape')
  await expect(forwards).toBeHidden()

  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await composer.fill('label Gi1/0/2')
  await composer.press('Enter')
  const card = page.locator('[data-proposal="config"]')
  await expect(card.getByTestId('proposal-place')).toHaveText('Zurich building 1')
  await expect(card).toHaveAccessibleName('Proposed change on core-sw1, Zurich building 1')
  await page.screenshot({ path: test.info().outputPath('same-names-card.png') })
  // Closing with a change waiting asks first, about this one.
  await tabs.nth(1).focus()
  await page.keyboard.press('Delete')
  const ask = page.getByRole('dialog', { name: 'Close core-sw1 · 2 (Zurich building 1)?' }).or(page.getByRole('alertdialog', { name: 'Close core-sw1 · 2 (Zurich building 1)?' }))
  await expect(ask).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ask).toBeHidden()

  await page.getByRole('button', { name: 'Browse remote files' }).click()
  const files = page.getByRole('region', { name: 'Files' })
  await expect(files.locator('[data-place]')).toHaveText('Zurich building 1')
  await page.waitForTimeout(500) // the panel has settled, for the picture
  await page.screenshot({ path: test.info().outputPath('same-names-files.png') })
  // The smallest window: the names give way, the buttons at the end stay in the panel.
  await sizeWindow(hop.app, page, 900, 600)
  await page.waitForTimeout(500)
  await page.screenshot({ path: test.info().outputPath('same-names-files-small.png') })
  const panel = (await files.boundingBox())!
  const close = (await files.getByRole('button', { name: 'Close files' }).boundingBox())!
  expect(close.x + close.width).toBeLessThanOrEqual(panel.x + panel.width)
  await files.locator('[data-files-icon]').hover()
  await expect(page.getByRole('tooltip').first()).toContainText('(Zurich building 1)')
})

test('a quick connection with the name of a saved device says its address', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const tabs = page.locator('[role=tab][data-ws-id]')
  await expect(tabs.locator('[data-place]')).toHaveCount(0)
  await page.keyboard.press(`${MOD}+O`)
  const box = page.getByRole('dialog', { name: 'Quick connect' }).getByRole('textbox', { name: 'Quick connect' })
  await box.fill(`admin@127.0.0.1:${hop.sims.ios.port}`)
  await box.press('Enter')
  const pw = page.locator('[role=dialog] input[type=password]')
  await expect(tabs).toHaveCount(2)
  await expect.poll(async () => (await pw.isVisible()) || /core-sw1#\s*$/.test(await hop.termText())).toBe(true)
  if (await pw.isVisible()) {
    await pw.fill('admin')
    await pw.press('Enter')
  }
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await expect(tabs.nth(1).locator('[data-place]')).toHaveText(`admin@127.0.0.1:${hop.sims.ios.port}`)
  await expect(page.locator('[data-connection-strip]:visible [data-place]')).toHaveText(`admin@127.0.0.1:${hop.sims.ios.port}`)
  await page.screenshot({ path: test.info().outputPath('same-names-quick.png') })
})
