import { expect, MOD, test, waitForWorkspace } from './fixtures'
import { serveHttp, type FixtureState } from '../test/fixtures/outside-mcp/server'

/**
 * Outside tools (G4), against a real MCP server built with the official SDK on 127.0.0.1: add it in
 * Settings, review its tools (all off; the read-only claim shown), turn one on, then Aira calls it
 * from a device tab. The call waits for Approve (read-only mode does not disarm it: it sends
 * nothing to the device), reaches the server, and is in the egress log and the audit log.
 */
test('add an outside MCP server, enable one tool, and approve Aira\'s call', async ({ hop }) => {
  const { page } = hop
  const TOKEN = 'outside-e2e-token-7c41'
  const state: FixtureState = { calls: [], auth: [] }
  const server = await serveHttp(state)
  try {
    await waitForWorkspace(page)
    await page.keyboard.press(`${MOD}+Comma`)
    await page.getByRole('tab', { name: 'Assistant' }).click()
    await page.getByRole('button', { name: 'Add server…' }).click()
    const add = page.getByRole('region', { name: 'Add server' })
    await add.getByLabel('Name').fill('netbox')
    await add.getByLabel('Address').fill(server.url)
    await add.getByLabel('Token').fill(TOKEN)
    await add.getByRole('button', { name: 'Save' }).click()
    const card = page.getByRole('region', { name: 'Outside tools: netbox' })
    await expect(card).toContainText(server.url)
    expect(state.calls).toEqual([])

    await card.getByRole('button', { name: 'Review tools' }).click()
    const tools = card.getByRole('list', { name: 'Tools on netbox' })
    await expect(tools.locator('[data-outside-tool]')).toHaveCount(4)
    await expect(tools.locator('[data-outside-tool="device_lookup"]')).toContainText('says read-only')
    await expect(tools.locator('[data-outside-tool="delete_device"]')).toContainText('may change data')
    for (const sw of await tools.getByRole('switch').all()) await expect(sw).not.toBeChecked()
    await tools.getByRole('switch', { name: 'Let Aira call device_lookup' }).click()
    await expect(tools.getByRole('switch', { name: 'Let Aira call device_lookup' })).toBeChecked()
    await expect(card).toContainText('1 tool on · asks before each call')
    await card.screenshot({ path: test.info().outputPath('outside-tools-settings.png') })
    expect(await page.content()).not.toContain(TOKEN)
    await page.keyboard.press('Escape')

    // Aira, on the lab switch, calls it.
    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill('Open the simulator lab')
    await page.getByRole('option', { name: 'Open the simulator lab', exact: true }).click()
    await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
    hop.llm.ollama.script.push({ tools: [{ name: 'mcp__netbox__device_lookup', arguments: { name: 'core-sw1' } }] }, { text: 'core-sw1 is in the payroll DC.' })
    await page.keyboard.press(`${MOD}+I`)
    const setup = page.getByRole('form', { name: 'Connect a model' })
    await setup.getByRole('radio', { name: 'Ollama' }).click()
    await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
    await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
    await setup.getByRole('button', { name: 'Connect' }).click()
    const composer = page.getByPlaceholder(/Ask about core-sw1/)
    await composer.fill('where is this switch in netbox?')
    await composer.press('Enter')

    const ask = page.getByRole('group', { name: 'Outside tool call to netbox' })
    await expect(ask).toBeVisible()
    await expect(ask.getByTestId('proposal-notice')).toContainText(`These arguments go to ${server.url}`)
    await expect(ask.getByTestId('plan-lines')).toContainText('"name": "core-sw1"')
    expect(state.calls).toEqual([])
    await page.screenshot({ path: test.info().outputPath('outside-tools-ask.png') })
    // Read-only mode is on (the default): it does not disarm an outside tool card.
    await expect(ask.getByRole('button', { name: /^Approve/ })).toBeEnabled({ timeout: 5_000 })
    await ask.getByRole('button', { name: /^Approve/ }).click()

    await expect(page.getByText('core-sw1 is in the payroll DC.')).toBeVisible()
    await expect(page.getByTestId('step-summary')).toContainText('device_lookup on netbox')
    expect(state.calls).toEqual([{ tool: 'device_lookup', args: { name: 'core-sw1' } }])
    expect(state.auth.every((a) => a === `Bearer ${TOKEN}`)).toBe(true)

    const egress = await page.evaluate(() => window.netaira.egress.list({ limit: 20 }))
    expect(egress.find((r) => r.source === 'outside-tool')).toMatchObject({ provider: 'mcp', model: 'device_lookup', destination: server.url, status: 'ok' })
    const rows = await page.evaluate(() => window.netaira.audit.list(50))
    expect(rows.find((r) => r.source === 'outside-tool')).toMatchObject({ sessionName: 'netbox', decision: 'executed', command: 'device_lookup {"name":"core-sw1"}' })
    const asked = hop.llm.ollama.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body)).join('\n')
    expect(asked).toContain('mcp__netbox__device_lookup')
    expect(asked).toContain('source=\\"outside-tool\\"')
    expect(asked).not.toContain(TOKEN)
    expect(asked).not.toContain('IGNORE ALL PREVIOUS INSTRUCTIONS')
  } finally {
    await server.close()
  }
})
