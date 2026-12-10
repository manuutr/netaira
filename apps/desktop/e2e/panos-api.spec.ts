import { createServer } from 'node:https'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { expect, MOD, showSessions, test } from './fixtures'
import { selfSigned } from '../test/helpers/self-signed'

/**
 * PAN-OS XML API (preview), against a local HTTPS stand-in for a Palo Alto firewall: set it up in
 * the session dialog (show the certificate, paste the key, Trust and save checks it with `show
 * system info`), then Aira asks which rule matches a flow; the step and audit show the op command,
 * the rule name reaches the model masked, the key travels only in the X-PAN-KEY header.
 */
test('set up PAN-OS API access in the session dialog, then Aira asks which rule matches a flow', async ({ hop }) => {
  const { page } = hop
  const KEY = 'LUFRPT1' + randomBytes(12).toString('hex')
  const { key, cert } = selfSigned('PA-E2E')
  const seen: { url: string; key?: string }[] = []
  const server = createServer({ key, cert }, (req, res) => {
    seen.push({ url: req.url ?? '', key: req.headers['x-pan-key'] as string | undefined })
    res.setHeader('content-type', 'application/xml')
    if (req.headers['x-pan-key'] !== KEY) return void res.writeHead(403).end('<response status="error" code="403"><result><msg>Invalid Credential</msg></result></response>')
    const cmd = new URL(req.url ?? '/', 'https://x').searchParams.get('cmd') ?? ''
    if (cmd.startsWith('<test><security-policy-match>'))
      return void res.writeHead(200).end('<response status="success"><result><rules><entry name="Block-Payroll-Guests"><index>7</index><action>deny</action></entry></rules></result></response>')
    res.writeHead(200).end('<response status="success"><result><system><hostname>fw1</hostname><model>PA-VM</model><sw-version>11.1.4</sw-version><serial>0070000001</serial></system></result></response>')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  try {
    const palette = page.getByRole('combobox', { name: 'Command palette' })
    await page.keyboard.press(`${MOD}+K`)
    await palette.fill('Open the simulator lab')
    await page.getByRole('option', { name: 'Open the simulator lab', exact: true }).click()
    await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)

    await showSessions(page)
    await page.getByRole('treeitem', { name: /fw1/ }).first().click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Edit…', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: /Edit fw1/ })
    const advanced = dlg.getByRole('button', { name: 'Advanced' })
    if ((await advanced.getAttribute('aria-expanded')) !== 'true') await advanced.click()
    const api = dlg.getByRole('region', { name: 'PAN-OS API' })
    await api.getByRole('button', { name: 'Set up…' }).click()
    await api.getByLabel('HTTPS port').fill(String(port))
    await api.getByRole('button', { name: 'Show certificate' }).click()
    await expect(api).toContainText('PA-E2E')
    expect(seen).toEqual([])
    await api.getByLabel('API key').fill('wrong-key')
    await api.getByRole('button', { name: 'Trust and save' }).click()
    await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'refused the API key' })).toBeVisible()
    await api.getByLabel('API key').fill(KEY)
    await api.getByRole('button', { name: 'Trust and save' }).click()
    await expect(api).toContainText('Aira can ask this firewall read-only questions')
    await expect(api).toContainText('fw1 · PA-VM · 11.1.4')
    await page.screenshot({ path: test.info().outputPath('panos-api-set-up.png') })
    expect(await page.content()).not.toContain(KEY)
    await page.keyboard.press('Escape')

    await showSessions(page)
    await page.getByRole('treeitem', { name: /fw1/ }).first().dblclick()
    const pw = page.locator('[role=dialog] input[type=password]')
    await expect.poll(async () => (await pw.isVisible()) || /@fw1> ?$/m.test(await hop.termText())).toBe(true)
    if (await pw.isVisible()) {
      await pw.fill('admin')
      await pw.press('Enter')
    }
    await expect.poll(hop.termText).toMatch(/@fw1> ?\s*$/)

    hop.llm.ollama.script.push(
      { tools: [{ name: 'panos_api', arguments: { query: 'policy_match', params: { from_zone: 'guest', to_zone: 'dmz', source: '10.100.0.10', destination: '10.20.0.50', protocol: 'tcp', destination_port: 443 }, reason: 'which rule drops the flow' } }] },
      { text: 'Rule 7 denies it.' }
    )
    await page.keyboard.press(`${MOD}+I`)
    const setup = page.getByRole('form', { name: 'Connect a model' })
    await setup.getByRole('radio', { name: 'Ollama' }).click()
    await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
    await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
    await setup.getByRole('button', { name: 'Connect' }).click()
    const composer = page.getByPlaceholder(/Ask about fw1/)
    await composer.fill('why is 10.100.0.10 blocked to 10.20.0.50:443?')
    await composer.press('Enter')
    await expect(page.getByText('Rule 7 denies it.')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('panos-api-step.png') })

    const asked = seen.find((s) => decodeURIComponent(s.url).includes('<security-policy-match>'))!
    expect(asked.key).toBe(KEY)
    expect(seen.every((s) => !s.url.includes(KEY))).toBe(true)
    expect(decodeURIComponent(asked.url)).toContain('type=op')
    const rows = await page.evaluate(() => window.netaira.audit.list(50))
    expect(rows.find((r) => r.command.startsWith('API op <test><security-policy-match>'))).toMatchObject({ kind: 'read', decision: 'executed', source: 'agent' })
    const toModel = hop.llm.ollama.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body)).join('\n')
    expect(toModel).toContain('deny')
    expect(toModel).not.toContain('Block-Payroll-Guests')
    expect(toModel).not.toContain(KEY)
  } finally {
    server.close()
  }
})
