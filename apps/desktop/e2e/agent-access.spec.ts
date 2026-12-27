import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AuditRow } from '../src/shared/types'
import { expect, MOD, test } from './fixtures'

/**
 * Agent access (the local MCP server), end to end: turned on in Settings with a confirmation, a
 * setup line copied (with the token), then an outside agent's real HTTP calls list the open
 * session and run a show command through Netaira's guard; the step shows in the tab's thread and
 * the audit says `mcp`. A config line through the read tool and a call without the token fail.
 */

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port
      s.close(() => resolve(p))
    })
  })

function rpc(port: number, token: string | null, method: string, params: unknown = {}): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, (res) => {
      let t = ''
      res.on('data', (c) => (t += c))
      res.on('end', () => resolve({ status: res.statusCode!, json: t ? JSON.parse(t) : null }))
    })
    r.on('error', reject)
    r.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }))
  })
}

test('agent access: on with a confirmation, a token copied, an outside agent runs a guarded read', async ({ hop }) => {
  const { page, app } = hop
  const port = await freePort()
  await page.evaluate((p) => window.netaira.settings.update({ mcpPort: p }), port)
  await hop.connect('core-sw1')

  await page.keyboard.press(`${MOD}+Comma`)
  await page.getByRole('tab', { name: 'Assistant' }).click()
  await page.getByRole('switch', { name: 'Agent access' }).click()
  const confirm = page.getByRole('dialog', { name: 'Let outside agents use your open sessions?' })
  await expect(confirm).toContainText('Let outside agents use your open sessions?')
  await confirm.getByRole('button', { name: 'Turn on' }).click()
  await page.getByRole('button', { name: 'Copy Claude Code command' }).click()
  await expect(page.getByText(`listening on 127.0.0.1:${port}`)).toBeVisible()
  // Guide picture: without the "copied" toast caught mid-fade.
  await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-slot="toast-region"]').forEach((t) => (t.style.visibility = 'hidden')))
  await page.screenshot({ path: test.info().outputPath('agent-access-settings.png') })
  await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-slot="toast-region"]').forEach((t) => (t.style.visibility = '')))
  const line = await app.evaluate(() => (globalThis as { __netairaCopied?: string }).__netairaCopied ?? '')
  expect(line).toMatch(new RegExp(`^claude mcp add --transport http netaira http://127\\.0\\.0\\.1:${port}/mcp --header "Authorization: Bearer [A-Za-z0-9_-]{43}"$`))
  const token = /Bearer ([A-Za-z0-9_-]+)/.exec(line)![1]!
  // The token never reaches the page.
  expect(await page.content()).not.toContain(token)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('mcp-status')).toHaveText('Agents')

  expect((await rpc(port, null, 'ping')).status).toBe(401)
  const init = await rpc(port, token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } })
  expect(init.json.result.serverInfo.name).toBe('netaira')
  const list = JSON.parse((await rpc(port, token, 'tools/call', { name: 'list_sessions', arguments: {} })).json.result.content[0].text)
  expect(list).toHaveLength(1)
  const session = list[0].session as string
  const read = await rpc(port, token, 'tools/call', { name: 'run_show_command', arguments: { session, command: 'show clock', reason: 'e2e' } })
  expect(read.json.result.isError).toBe(false)
  expect(read.json.result.content[0].text).toContain('untrusted')
  const bad = await rpc(port, token, 'tools/call', { name: 'run_show_command', arguments: { session, command: 'reload', reason: 'e2e' } })
  expect(bad.json.result.isError).toBe(true)

  // The step shows in the tab's thread; the audit says mcp.
  await page.keyboard.press(`${MOD}+I`)
  await expect(page.getByText('show clock').first()).toBeVisible()
  const rows = await page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<AuditRow[]> } } }).netaira.audit.list(50))
  expect(rows.find((r) => r.command === 'show clock')).toMatchObject({ source: 'mcp', decision: 'executed' })
  expect(rows.find((r) => r.command === 'reload')).toMatchObject({ source: 'mcp' })

  // The session now points to another device: the open tab is not offered as it, nor used by the id given before.
  await page.evaluate(async () => {
    const s = (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'core-sw1')!
    await window.netaira.sessions.save({ ...s, host: '10.9.9.9' })
  })
  const after = (await rpc(port, token, 'tools/call', { name: 'list_sessions', arguments: {} })).json.result.content[0].text
  expect(after).not.toContain(session)
  const gone = await rpc(port, token, 'tools/call', { name: 'run_show_command', arguments: { session, command: 'show clock', reason: 'e2e' } })
  expect(gone.json.result.isError).toBe(true)

  // Off again: nothing listens.
  await page.evaluate(() => window.netaira.settings.update({ mcpServer: false }))
  await expect(page.getByTestId('mcp-status')).toHaveCount(0)
  await expect(rpc(port, token, 'ping')).rejects.toThrow(/ECONNREFUSED/)
})
