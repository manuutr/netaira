import { createServer } from 'node:https'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { expect, MOD, test, waitForWorkspace } from './fixtures'
import { selfSigned } from '../test/helpers/self-signed'

/**
 * Network controllers, against a local HTTPS stand-in for an APIC: add it in Settings (show the
 * certificate, compare, Trust and save logs in first), then Aira asks it where an endpoint is
 * learned; the step shows, the audit logs each request, the tenant name reaches the model masked.
 */
test('add an APIC in Settings, then Aira looks up an endpoint on it', async ({ hop }) => {
  const { page } = hop
  const PASSWORD = 'apic-' + randomBytes(8).toString('hex')
  const TOKEN = randomBytes(16).toString('hex')
  const { key, cert } = selfSigned('APIC-E2E')
  const seen: string[] = []
  const server = createServer({ key, cert }, (req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      seen.push(`${req.method} ${req.url}`)
      res.setHeader('content-type', 'application/json')
      if (req.url === '/api/aaaLogin.json') {
        const ok = (JSON.parse(body || '{}') as { aaaUser?: { attributes?: { pwd?: string } } }).aaaUser?.attributes?.pwd === PASSWORD
        res.writeHead(ok ? 200 : 401).end(JSON.stringify({ imdata: [ok ? { aaaLogin: { attributes: { token: TOKEN } } } : { error: { attributes: { text: 'bad' } } }] }))
        return
      }
      if (req.headers.cookie !== `APIC-cookie=${TOKEN}`) return void res.writeHead(403).end('{}')
      res.writeHead(200).end(
        JSON.stringify({
          totalCount: '1',
          imdata: [{ fvIp: { attributes: { addr: '10.1.1.20', dn: 'uni/tn-PayrollCorp/ap-HR/epg-Web/cep-00:50:56:AA:BB:CC/ip-[10.1.1.20]', fabricPathDn: 'topology/pod-1/paths-101/pathep-[eth1/7]' } } }]
        })
      )
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  try {
    await waitForWorkspace(page)
    await page.evaluate((pw) => window.netaira.credentials.save({ name: 'apic-ro', username: 'netaira-ro', kind: 'password', secret: pw }), PASSWORD)

    await page.keyboard.press(`${MOD}+Comma`)
    await page.getByRole('tab', { name: 'Assistant' }).click()
    await page.getByRole('button', { name: 'Add controller…' }).click()
    const add = page.getByRole('region', { name: 'Add controller' })
    await add.getByRole('combobox', { name: 'Controller type' }).click()
    await page.getByRole('option', { name: 'Cisco APIC' }).click()
    await add.getByLabel('Name').fill('apic-lab')
    await add.getByLabel('Address').fill(`https://127.0.0.1:${port}`)
    await expect(add.getByRole('button', { name: 'Trust and save' })).toBeDisabled()
    await add.getByRole('button', { name: 'Show certificate' }).click()
    await expect(add).toContainText('APIC-E2E')
    await expect(add).toContainText(/([0-9A-F]{2}:){31}[0-9A-F]{2}/)
    expect(seen).toEqual([])
    await add.getByRole('combobox', { name: 'Credential profile' }).click()
    await page.getByRole('option', { name: /apic-ro/ }).click()
    await expect(page.getByRole('option', { name: /apic-ro/ })).toBeHidden()
    await add.screenshot({ path: test.info().outputPath('controllers-add.png') })
    await add.getByRole('button', { name: 'Trust and save' }).click()
    await expect(page.locator('[data-controller="apic-lab"]')).toContainText(`Cisco APIC · 127.0.0.1:${port}`)
    expect(seen).toEqual(['POST /api/aaaLogin.json'])
    expect(await page.content()).not.toContain(PASSWORD)
    await page.keyboard.press('Escape')

    // Aira, on the lab switch, asks the APIC.
    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill('Open the simulator lab')
    await page.getByRole('option', { name: 'Open the simulator lab', exact: true }).click()
    await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
    hop.llm.ollama.script.push({ tools: [{ name: 'apic', arguments: { query: 'endpoint', params: { ip: '10.1.1.20' }, reason: 'where is the server attached' } }] }, { text: 'It is on leaf 101 eth1/7.' })
    await page.keyboard.press(`${MOD}+I`)
    const setup = page.getByRole('form', { name: 'Connect a model' })
    await setup.getByRole('radio', { name: 'Ollama' }).click()
    await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
    await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
    await setup.getByRole('button', { name: 'Connect' }).click()
    const composer = page.getByPlaceholder(/Ask about core-sw1/)
    await composer.fill('where is 10.1.1.20 attached in the fabric?')
    await composer.press('Enter')
    await expect(page.getByText('It is on leaf 101 eth1/7.')).toBeVisible()
    await expect(page.getByTestId('step-summary')).toContainText('Read Cisco APIC endpoint on apic-lab')
    await page.screenshot({ path: test.info().outputPath('controllers-step.png') })

    expect(seen.some((s) => s.startsWith('GET /api/class/fvIp.json?query-target-filter=eq%28fvIp.addr%2C%2210.1.1.20%22%29'))).toBe(true)
    const rows = await page.evaluate(() => window.netaira.audit.list(50))
    expect(rows.find((r) => r.command === 'API GET /api/class/fvIp.json (endpoint ip 10.1.1.20)')).toMatchObject({ sessionName: 'apic-lab', decision: 'executed', source: 'agent' })
    const asked = hop.llm.ollama.requests.filter((r) => r.path === '/api/chat').map((r) => JSON.stringify(r.body)).join('\n')
    expect(asked).toContain('on pod 1 node 101 eth1/7')
    expect(asked).not.toContain('PayrollCorp')
    expect(asked).not.toContain(TOKEN)
    expect(asked).not.toContain(PASSWORD)
  } finally {
    server.close()
  }
})
