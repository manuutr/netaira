import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, MOD, stubDialogs, test } from './fixtures'

/**
 * Local documents: add a design standard in Settings (main's picker, stubbed), then Aira searches it
 * and cites a passage. The source chip comes from the tool result (D1, the only passage the search
 * returns): the passage shows on a click, the audit has the query and the file but
 * not the text, and the device name in the passage reaches the model masked.
 */
test('add a document in Settings, then Aira answers from it with a source', async ({ hop }) => {
  const { page } = hop
  const standard = join(hop.dir, 'campus-standard.md')
  writeFileSync(standard, '# Campus design standard\n\n## Uplinks\n\n### LACP\n\nEvery uplink from core-sw1 to an access switch is a two-member port-channel in LACP active mode. Never use mode on.\n\n## Management\n\nSSH version 2 only.\n')
  await stubDialogs(hop.app, { open: standard })

  await page.keyboard.press(`${MOD}+Comma`)
  await page.getByRole('tab', { name: 'Assistant' }).click()
  await page.getByRole('button', { name: 'Add documents…' }).click()
  await expect(page.locator('[data-document="campus-standard.md"]')).toContainText('passages')
  await page.locator('[data-setting-key="documents"]').screenshot({ path: test.info().outputPath('documents-settings.png') })
  await page.keyboard.press('Escape')

  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('Open the simulator lab')
  await page.getByRole('option', { name: 'Open the simulator lab', exact: true }).click()
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  hop.llm.ollama.script.push(
    { tools: [{ name: 'search_documents', arguments: { query: 'uplink lacp standard', max_results: 2, reason: 'what the standard says' } }] },
    // Cites the id the search returns (one file, one LACP passage: D1). A made-up citation rendering
    // nothing is covered in test/documents.test.ts ("only ones a search returned").
    { text: 'The standard asks for LACP active on a two-member port-channel [D1].' }
  )
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await composer.fill('what does our standard say about uplinks?')
  await composer.press('Enter')
  await expect(page.getByText(/LACP active on a two-member port-channel/)).toBeVisible()

  const sources = page.getByTestId('document-sources')
  await expect(sources).toContainText('Sources')
  await expect(sources.locator('[data-source]')).toHaveCount(1)
  const chip = sources.locator('[data-source="D1"]')
  await expect(chip).toContainText('campus-standard.md')
  await expect(chip).toContainText('LACP')
  await chip.click()
  const passage = page.getByRole('region', { name: 'Passage D1' })
  await expect(passage).toContainText('Never use mode on.')
  await expect(passage).toHaveCSS('opacity', '1')
  await expect(page.getByRole('log', { name: 'Assistant conversation' })).not.toContainText('[D9]')
  await page.getByRole('log', { name: 'Assistant conversation' }).screenshot({ path: test.info().outputPath('documents-answer.png') })

  const rows = await page.evaluate(() => window.netaira.audit.list(50))
  const row = rows.find((r) => r.sessionName === 'Documents')!
  expect(row).toMatchObject({ command: 'search "uplink lacp standard"', decision: 'executed', source: 'agent' })
  expect(row.reason).toContain('campus-standard.md')
  expect(row.reason).not.toContain('mode on')
  const asked = hop.llm.ollama.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body)).join('\n')
  expect(asked).toContain('search_documents')
  expect(asked).toContain('Never use mode on.')
  expect(asked).not.toContain('from core-sw1 to')
})
