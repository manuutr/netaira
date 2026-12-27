import { createServer, type AddressInfo, type Socket } from 'node:net'
import { expect, MOD, showSessions, test } from './fixtures'

/**
 * Per-session environment: tag the lab switch Production in its dialog, see the marker in the tree,
 * and Aira's change proposal is refused before any approval card, with read-only mode off.
 */
test('a session tagged Production: marked in the tree, and Aira only reads there', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  await page.reload()

  await showSessions(page)
  await page.getByRole('treeitem', { name: /core-sw1/ }).first().click({ button: 'right' })
  await page.getByRole('menu').getByRole('menuitem', { name: 'Edit…', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: /Edit core-sw1/ })
  await dlg.getByRole('combobox', { name: 'Environment' }).click()
  await page.getByRole('option', { name: /Production/ }).click()
  await expect(dlg.getByRole('combobox', { name: 'Environment' })).toHaveText(/Production/)
  await dlg.screenshot({ path: test.info().outputPath('environment-dialog.png') })
  await dlg.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('[data-env="production"]').first()).toHaveText('PROD')

  hop.llm.ollama.script.push(
    {
      tools: [
        {
          name: 'propose_config_change',
          arguments: {
            commands: ['interface Gi1/0/2', 'description PROD-TEST'],
            rationale: 'label the port',
            rollback: ['interface Gi1/0/2', 'no description'],
            verify: [{ command: 'show running-config interface GigabitEthernet1/0/2', expect: 'description PROD-TEST' }]
          }
        }
      ]
    },
    { text: 'Apply these lines by hand.' }
  )
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  // The composer says so, though global read-only mode is off.
  const composer = page.getByPlaceholder('Ask about core-sw1 (read-only)…')
  await expect(composer).toBeVisible()
  await expect(page.getByTestId('env-status')).toHaveText('Production')
  await composer.fill('label Gi1/0/2')
  await composer.press('Enter')
  await expect(page.getByText('Apply these lines by hand.')).toBeVisible()
  await expect(page.locator('[data-proposal="config"]')).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath('environment-refused.png') })

  const asked = hop.llm.ollama.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body)).join('\n')
  expect(asked).toContain('tagged Production')
  const rows = await page.evaluate(() => window.netaira.audit.list(50))
  expect(rows.find((r) => r.command === 'description PROD-TEST')).toMatchObject({ decision: 'refused' })
  expect(await hop.termText()).not.toContain('PROD-TEST')
})

test('a tab still on the Production device after an edit says so, and Back up config names the new address', async ({ hop }) => {
  // The new address accepts and never answers, so the backup is still going when it is looked at.
  const held: Socket[] = []
  const silent = createServer((s) => void held.push(s.on('error', () => undefined)))
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r))
  const port = String((silent.address() as AddressInfo).port)
  const { page } = hop
  const edit = async (change: (form: import('@playwright/test').Locator) => Promise<void>): Promise<void> => {
    await showSessions(page)
    await page.getByRole('treeitem', { name: /core-sw1/ }).first().click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Edit…', exact: true }).click()
    const form = page.getByRole('dialog', { name: /Edit core-sw1/ })
    await change(form)
    await form.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(form).toBeHidden()
  }
  const environment = async (form: import('@playwright/test').Locator, name: RegExp): Promise<void> => {
    await form.getByRole('combobox', { name: 'Environment' }).click()
    await page.getByRole('option', { name }).click()
  }
  await page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  await page.reload()
  await edit((form) => environment(form, /Production/))
  await hop.connect('core-sw1')
  const badge = page.getByTestId('env-status')
  await expect(badge).toHaveText('Production')

  // Another device now, without the tag: this tab is still on the Production one.
  await edit(async (form) => {
    await environment(form, /None|No environment|Not set/)
    await form.getByLabel('Port', { exact: true }).fill(port)
  })
  await expect(page.locator('[data-edited-since]')).toBeVisible()
  await expect(badge).toHaveText('Production')
  await page.getByRole('tab', { name: /core-sw1/ }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Back up config at the new address' }).click()
  await expect(page.getByText(new RegExp(`Backing up the running config at .*:${port}`))).toBeVisible()
  for (const s of held) s.destroy()
  silent.close()
})
