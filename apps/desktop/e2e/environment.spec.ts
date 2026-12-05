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
