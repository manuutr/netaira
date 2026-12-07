import { expect, test } from './fixtures'
import { axeCheck } from './support/axe'

test('neighbors beside the terminal: one row per link, matched sessions connect; read-only and audited', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const shown = await hop.termText()
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  // The diagram (default): one box per neighbor, its cables' ports in the name; saved ones connect.
  const diagram = panel.getByRole('group', { name: 'Diagram of the links of core-sw1' })
  await expect(diagram.getByRole('button')).toHaveCount(1)
  await expect(diagram.getByRole('img')).toHaveCount(2)
  await expect(diagram.getByRole('button', { name: 'dist-eos1 10.255.0.10 Connect (saved as dist-eos1; Gi1/0/48 to Ethernet48)' })).toBeVisible()
  await expect(diagram.getByRole('img', { name: /^AP-3F-East, .* not saved$/ })).toBeVisible()
  // G12: the read never scrolled the live terminal: no CDP/LLDP output there, at most one line.
  const after = await hop.termText()
  expect(after).not.toMatch(/show cdp neighbors|Device ID|System Name/)
  expect(after.replace(/^.*\[netaira\] Device panel read .*$\n?/m, '')).toBe(shown)
  await axeCheck(page, 'device panel: neighbor diagram')

  // The list: one row per link.
  await panel.getByRole('radio', { name: 'List' }).click()
  const links = panel.getByRole('list', { name: 'Links of core-sw1' })
  await expect(links.getByRole('listitem')).toHaveCount(3)
  await expect(links.getByRole('listitem', { name: /^Gi1\/0\/48 to dist-eos1 port Ethernet48$/ })).toBeVisible()
  await expect(links.getByRole('listitem', { name: /AP-3F-East/ })).toContainText('not saved')
  await axeCheck(page, 'device panel: neighbors')
  await panel.getByRole('radio', { name: 'Diagram' }).click()

  // A matched neighbor opens its saved session in a tab (keyboard, from the diagram).
  await diagram.getByRole('button', { name: /^dist-eos1 .*Connect/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: /dist-eos1/ })).toBeVisible()

  const audit = await page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<{ source: string; command: string; kind: string }[]> } } }).netaira.audit.list(50))
  expect(audit.filter((a) => a.source === 'neighbors').map((a) => [a.command, a.kind]).sort()).toEqual([['show cdp neighbors detail', 'read'], ['show lldp neighbors detail', 'read']])
})

test('change check: before, a hand-typed shutdown, after: exactly that interface is reported', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Check' }).click()
  await expect(panel.getByRole('list', { name: 'Checks' })).toContainText('show interfaces status')
  await panel.getByRole('button', { name: 'Take before snapshot' }).click()
  await expect(panel.getByRole('button', { name: 'Compare now' })).toBeVisible()

  // Comparing in configuration mode is refused with a plain reason; nothing is sent.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('configure terminal\r')
  await page.keyboard.type('interface GigabitEthernet1/0/3\r')
  await page.keyboard.type('shutdown\r')
  await expect.poll(hop.termText).toMatch(/\(config-if\)#\s*$/)
  await panel.getByRole('button', { name: 'Compare now' }).click()
  await expect(panel.getByRole('alert')).toContainText('configuration mode')

  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('end\r')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await panel.getByRole('button', { name: 'Compare now' }).click()
  const result = panel.getByRole('region', { name: 'Change check result' })
  await expect(result.getByRole('list', { name: 'Findings' })).toContainText('interface Gi1/0/3: status connected → disabled')
  await expect(result.locator('details').filter({ hasText: 'Interfaces' }).first()).toContainText('changed')
  // connected → disabled reads by the ladder (connected is never red for being the old value).
  await expect(result.locator('[data-rung="ok"]', { hasText: 'connected' }).first()).toBeVisible()
  await expect(result.locator('[data-rung="neutral"]', { hasText: 'disabled' }).first()).toBeVisible()
  await axeCheck(page, 'device panel: change check')

  const audit = await page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<{ source: string; kind: string; reason: string }[]> } } }).netaira.audit.list(100))
  const rows = audit.filter((a) => a.source === 'change-check')
  expect(rows.length).toBeGreaterThanOrEqual(8)
  expect(rows.every((r) => r.kind === 'read')).toBe(true)
})

test('change check on a large routing table compares route counts per protocol', async ({ hop }) => {
  const { page } = hop
  // A BGP feed large enough that `show ip route` is past what Netaira keeps (64 KB).
  const peer = hop.sims.ios.device.bgp.find((n) => n.upSince !== undefined)!
  const saved = peer.routes
  peer.routes = [...(saved ?? []), ...Array.from({ length: 1600 }, (_, i) => ({ prefix: `172.${16 + (i >> 8)}.${i & 255}.0`, mask: 24 }))]
  try {
    await hop.connect('core-sw1')
    await page.getByRole('button', { name: 'Show the device panel' }).click()
    const panel = page.getByRole('region', { name: 'Device' })
    await panel.getByRole('radio', { name: 'Check' }).click()
    const checks = panel.getByRole('list', { name: 'Checks' })
    for (const label of ['Interfaces', 'BGP peers', 'OSPF neighbors']) await checks.getByRole('checkbox', { name: label }).uncheck()
    await panel.getByRole('button', { name: 'Take before snapshot' }).click()
    await expect(panel.getByRole('button', { name: 'Compare now' })).toBeVisible({ timeout: 30_000 })
    await expect(checks.getByRole('listitem').filter({ hasText: 'Routing table' })).toContainText('route counts')
    await expect(checks).not.toContainText('too large')

    peer.routes = saved
    await panel.getByRole('button', { name: 'Compare now' }).click()
    const result = panel.getByRole('region', { name: 'Change check result' })
    await expect(result.getByRole('list', { name: 'Findings' })).toContainText(/Routes from bgp \d+: \d+ → \d+/, { timeout: 30_000 })
    await expect(result.locator('details').filter({ hasText: 'Routing table' }).first()).toContainText('route counts per protocol')
    await axeCheck(page, 'device panel: route counts')
  } finally {
    peer.routes = saved
  }
})

test('a narrow device panel lists the neighbors until a view is picked (C06d, round 5)', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await expect(panel.getByRole('radio', { name: 'Diagram' })).toBeChecked()
  // The panel at its narrowest: the diagram would cut names and addresses, so the list shows.
  const sep = page.getByRole('separator', { name: 'Resize device panel' })
  await sep.focus()
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowRight')
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeLessThan(330)
  await expect(panel.getByRole('radio', { name: 'List' })).toBeChecked()
  await expect(panel.getByRole('list', { name: 'Links of core-sw1' })).toBeVisible()
  // A pick holds at any width.
  await panel.getByRole('radio', { name: 'Diagram' }).click()
  await expect(panel.getByRole('group', { name: 'Diagram of the links of core-sw1' })).toBeVisible()
})
