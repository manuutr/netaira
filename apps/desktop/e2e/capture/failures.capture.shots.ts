import { createServer } from 'node:net'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import type { SessionInput } from '../../src/shared/types'
import { makeIosDevice, startSim } from '../../../../packages/simulator/src/index.ts'
import { expect, showSessions, sizeWindow, test, treeRow } from '../fixtures'

/** What each way a connection fails says, on screen. Not part of the e2e suite.
 *   SWEEP_OUT=/tmp/failures npx playwright test -c e2e/capture/playwright.capture.config.ts failures */
const OUT = process.env['SWEEP_OUT'] ?? join(__dirname, '../../test-results/failures')
mkdirSync(OUT, { recursive: true })
test('connection failures', async ({ hop }) => {
  test.setTimeout(300_000)
  const { app, page } = hop
  await sizeWindow(app, page, 1100, 640)
  const silent = createServer(() => {})
  await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r))
  const web = createServer((s) => { s.on('error', () => {}); s.write('HTTP/1.1 400 Bad Request\r\n\r\n'); s.end() })
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
  const dead = createServer(); await new Promise<void>((r) => dead.listen(0, '127.0.0.1', r)); const deadPort = (dead.address() as AddressInfo).port; await new Promise((r) => dead.close(r))
  let sim = await startSim({ device: makeIosDevice(), port: 0 })
  const port = sim.port
  const cases: Record<string, { host: string; port: number; protocol?: 'telnet' }> = {
    refused: { host: '127.0.0.1', port: deadPort }, 'refused-telnet': { host: '127.0.0.1', port: deadPort, protocol: 'telnet' },
    'no-such-host': { host: 'core-sw9.invalid', port: 22 }, 'not-ssh': { host: '127.0.0.1', port: (web.address() as AddressInfo).port },
    silent: { host: '127.0.0.1', port: (silent.address() as AddressInfo).port }, drop: { host: '127.0.0.1', port }, 'wrong-password': { host: '127.0.0.1', port }
  }
  await page.evaluate(async (cases) => {
    const { id, ...rest } = (await window.netaira.sessions.list()).sessions.find((s) => s.name === 'core-sw1')!
    void id
    for (const [name, c] of Object.entries(cases)) await window.netaira.sessions.save({ ...rest, name, host: c.host, port: c.port, protocol: c.protocol ?? 'ssh', credentialId: null, tags: [] } as unknown as SessionInput)
  }, cases)
  await page.reload()
  await showSessions(page)
  const pw = page.locator('[role=dialog] input[type=password]')
  const look = async (name: string) => {
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${OUT}/${name}.png` })
    console.log(`TEXT ${name}: ${(await hop.termText()).trim().split('\n').slice(-8).join(' / ')}`)
    const bar = await page.locator('[role=alert]:visible, [role=status]:visible').allInnerTexts()
    console.log(`  SAYS ${JSON.stringify(bar.filter((t) => t.trim()))}`)
  }
  for (const name of ['refused', 'refused-telnet', 'no-such-host', 'not-ssh', 'silent']) {
    await treeRow(page, name).first().dblclick()
    await page.waitForTimeout(name === 'silent' ? 26_000 : 4_000)
    await look(name)
  }
  await treeRow(page, 'wrong-password').first().dblclick()
  await expect(pw).toBeVisible()
  await pw.fill('nope'); await pw.press('Enter'); await page.waitForTimeout(3000)
  await look('wrong-password')
  await page.keyboard.press('Escape'); await page.waitForTimeout(1500)
  await look('wrong-password-cancelled')
  await treeRow(page, 'drop').first().dblclick()
  await expect(pw).toBeVisible()
  await pw.fill('admin'); await pw.press('Enter')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await sim.close()
  await page.waitForTimeout(3000)
  await look('dropped')
  sim = await startSim({ device: makeIosDevice(), port })
  await page.waitForTimeout(12_000)
  await look('host-key-changed')
  await sim.close(); silent.close(); web.close()
})
