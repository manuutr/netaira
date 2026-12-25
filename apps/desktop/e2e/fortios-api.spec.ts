import { createServer } from 'node:https'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { expect, MOD, showSessions, test } from './fixtures'
import { selfSigned } from '../test/helpers/self-signed'

/**
 * FortiOS API setup in the session dialog, against a local HTTPS stand-in for a FortiGate: show
 * the certificate (nothing is sent), paste a token, Trust and save (main checks the token first).
 */
test('set up FortiOS API access: compare the certificate, check the token, never show it again', async ({ hop }) => {
  const { page } = hop
  const TOKEN = randomBytes(12).toString('hex')
  const { key, cert } = selfSigned('FGT-E2E')
  const seen: string[] = []
  const server = createServer({ key, cert }, (req, res) => {
    seen.push(req.url ?? '')
    const ok = req.headers.authorization === `Bearer ${TOKEN}`
    res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' })
    res.end(JSON.stringify(ok ? { status: 'success', version: 'v7.4.5', build: 2702, results: { hostname: 'fgt-edge1', model_name: 'FortiGate-60F' } } : { status: 'error', http_status: 401 }))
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
    await page.getByRole('treeitem', { name: /fgt-edge1/ }).first().click({ button: 'right' })
    await page.getByRole('menu').getByRole('menuitem', { name: 'Edit…', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: /Edit fgt-edge1/ })
    await expect(dlg.getByRole('textbox', { name: 'Host' })).toHaveValue('127.0.0.1')
    const advanced = dlg.getByRole('button', { name: 'Advanced' })
    // Lab sessions have notes, so Advanced may already be open.
    if ((await advanced.getAttribute('aria-expanded')) !== 'true') await advanced.click()
    await expect(advanced).toHaveAttribute('aria-expanded', 'true')
    const api = dlg.getByRole('region', { name: 'FortiOS API' })
    await api.getByRole('button', { name: 'Set up…' }).click()
    await api.getByLabel('HTTPS port').fill(String(port))
    await expect(api.getByRole('button', { name: 'Trust and save' })).toBeDisabled()
    await expect(advanced).toHaveAttribute('aria-expanded', 'true')
    await api.getByRole('button', { name: 'Show certificate' }).click()
    await expect(api).toContainText('FGT-E2E')
    await expect(api).toContainText(/([0-9A-F]{2}:){31}[0-9A-F]{2}/)
    // Reading the certificate sent no request.
    expect(seen).toEqual([])

    await api.getByLabel('API token').fill('wrong-token')
    await api.getByRole('button', { name: 'Trust and save' }).click()
    await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'HTTP 401' })).toBeVisible()

    await api.getByLabel('API token').fill(TOKEN)
    await api.getByRole('button', { name: 'Trust and save' }).click()
    await expect(api).toContainText('Aira can ask this FortiGate read-only questions')
    await expect(api).toContainText('fgt-edge1 · FortiGate-60F · v7.4.5')
    await expect(api.getByText(/^SHA256:/)).toBeVisible()
    expect(seen.every((u) => u === '/api/v2/monitor/system/status')).toBe(true)
    // Guide picture: the earlier 401 toast would read as if this setup failed. Hidden for the shot only.
    const toasts = (v: string) => page.evaluate((x) => document.querySelectorAll<HTMLElement>('[data-slot="toast-region"]').forEach((t) => (t.style.visibility = x)), v)
    await toasts('hidden')
    await page.screenshot({ path: test.info().outputPath('fortios-api-set-up.png') })
    await toasts('')

    // The token is never sent back to the page.
    const html = await page.content()
    expect(html).not.toContain(TOKEN)

    await api.getByRole('button', { name: 'Remove' }).click()
    await page.getByRole('alertdialog', { name: /Remove API access/ }).or(page.getByRole('dialog', { name: /Remove API access/ })).getByRole('button', { name: 'Remove' }).click()
    await expect(api.getByRole('button', { name: 'Set up…' })).toBeVisible()
  } finally {
    server.close()
  }
})

test('Aira asks the FortiGate over its API: the step shows the request, the audit logs it, the answer is masked', async ({ hop }) => {
  const { page } = hop
  const TOKEN = randomBytes(12).toString('hex')
  const { key, cert } = selfSigned('FGT-E2E')
  const seen: string[] = []
  const server = createServer({ key, cert }, (req, res) => {
    seen.push(req.url ?? '')
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.writeHead(401).end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    if ((req.url ?? '').startsWith('/api/v2/monitor/firewall/policy-lookup'))
      res.end(JSON.stringify({ status: 'success', vdom: 'root', version: 'v7.4.5', results: { success: true, policy_id: 7, policy_action: 'deny', comments: 'Block payroll from guests' } }))
    else res.end(JSON.stringify({ status: 'success', version: 'v7.4.5', results: { hostname: 'fgt-edge1', model_name: 'FortiGate-60F' } }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  try {
    const palette = page.getByRole('combobox', { name: 'Command palette' })
    await page.keyboard.press(`${MOD}+K`)
    await palette.fill('Open the simulator lab')
    await page.getByRole('option', { name: 'Open the simulator lab', exact: true }).click()
    await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)

    // Set up API access through the same IPC the dialog uses.
    await page.evaluate(
      async ({ port, token }) => {
        const { sessions } = await window.netaira.sessions.list()
        const fgt = sessions.find((s) => s.name === 'fgt-edge1')!
        const c = await window.netaira.fortiApi.probe(fgt.id, port)
        await window.netaira.fortiApi.save({ sessionId: fgt.id, port, pin: c.pin, token })
      },
      { port, token: TOKEN }
    )

    await showSessions(page)
    await page.getByRole('treeitem', { name: /fgt-edge1/ }).first().dblclick()
    const pw = page.locator('[role=dialog] input[type=password]')
    await expect.poll(async () => (await pw.isVisible()) || /fgt-edge1 # ?$/m.test(await hop.termText())).toBe(true)
    if (await pw.isVisible()) {
      await pw.fill('admin')
      await pw.press('Enter')
    }
    await expect.poll(hop.termText).toMatch(/fgt-edge1 # ?\s*$/)

    hop.llm.ollama.script.push(
      { tools: [{ name: 'fortios_api', arguments: { query: 'policy_lookup', params: { srcintf: 'port2', sourceip: '10.100.0.10', dest: '10.20.0.50', protocol: 'tcp', destport: 443 }, reason: 'which policy drops the flow' } }] },
      { text: 'Policy 7 denies it.' }
    )
    await page.keyboard.press(`${MOD}+I`)
    const setup = page.getByRole('form', { name: 'Connect a model' })
    await setup.getByRole('radio', { name: 'Ollama' }).click()
    await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
    await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
    await setup.getByRole('button', { name: 'Connect' }).click()
    const composer = page.getByPlaceholder(/Ask about fgt-edge1/)
    await composer.fill('why is 10.100.0.10 blocked to 10.20.0.50:443?')
    await composer.press('Enter')
    await expect(page.getByText('Policy 7 denies it.')).toBeVisible()
    await expect(page.getByText(/API GET \/api\/v2\/monitor\/firewall\/policy-lookup/).first()).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('fortios-api-step.png') })

    // The device got the GET; the terminal never saw it.
    expect(seen.some((u) => u.startsWith('/api/v2/monitor/firewall/policy-lookup?srcintf=port2&sourceip=10.100.0.10'))).toBe(true)
    expect(await hop.termText()).not.toContain('policy-lookup')
    const rows = await page.evaluate(() => window.netaira.audit.list(50))
    const row = rows.find((r) => r.command.startsWith('API GET /api/v2/monitor/firewall/policy-lookup'))!
    expect(row).toMatchObject({ kind: 'read', decision: 'executed', source: 'agent' })
    // The policy comment reached the model as an alias.
    const asked = hop.llm.ollama.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body)).join('\n')
    expect(asked).toContain('policy_id')
    expect(asked).not.toContain('Block payroll from guests')
    expect(asked).not.toContain(TOKEN)
  } finally {
    server.close()
  }
})
