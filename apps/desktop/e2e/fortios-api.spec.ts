import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { expect, MOD, showSessions, test } from './fixtures'
import { selfSigned } from '../test/helpers/self-signed'

/**
 * FortiOS API setup in the session dialog, against a local HTTPS stand-in for a FortiGate: show
 * the certificate (nothing is sent), paste a token, Trust and save (main checks the token first).
 */
test('set up FortiOS API access: compare the certificate, check the token, never show it again', async ({ hop }) => {
  const { page } = hop
  const TOKEN = 'e2e-fortios-token-4f1c'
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
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'HTTP 401' })).toBeVisible()

    await api.getByLabel('API token').fill(TOKEN)
    await api.getByRole('button', { name: 'Trust and save' }).click()
    await expect(api).toContainText('Aira can ask this FortiGate read-only questions')
    await expect(api).toContainText('fgt-edge1 · FortiGate-60F · v7.4.5')
    await expect(api.getByText(/^SHA256:/)).toBeVisible()
    expect(seen.every((u) => u === '/api/v2/monitor/system/status')).toBe(true)
    await page.screenshot({ path: test.info().outputPath('fortios-api-set-up.png') })

    // The token is never sent back to the page.
    const html = await page.content()
    expect(html).not.toContain(TOKEN)

    await api.getByRole('button', { name: 'Remove' }).click()
    await expect(api.getByRole('button', { name: 'Set up…' })).toBeVisible()
  } finally {
    server.close()
  }
})
