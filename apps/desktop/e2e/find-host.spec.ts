import type { Page } from '@playwright/test'
import { makeDevice, plantHost, startSim, type RunningSim } from '../../../packages/simulator/src/index.ts'
import type { AuditRow, CredentialInfo, Folder, Session, SessionInput } from '../src/shared/types'
import { MOD, expect, test } from './fixtures'
import { axeCheck } from './support/axe'

/**
 * Find host (E1), end to end: one end host behind core-sw1 (IOS-XE) → dist-eos1 (EOS) → leaf1
 * (NX-OS) in the simulator lab. The walk starts on the open tab's device and reads the others
 * over background connections with the stored credential, only once their host key is stored.
 */

type W = {
  netaira: {
    audit: { list: (n: number) => Promise<AuditRow[]> }
    credentials: { list: () => Promise<CredentialInfo[]> }
    sessions: { list: () => Promise<{ folders: Folder[]; sessions: Session[] }>; save: (s: SessionInput) => Promise<Session> }
  }
}

let leaf: RunningSim
test.beforeEach(async () => {
  leaf = await startSim({ device: makeDevice('nxos'), port: 0 })
})
test.afterEach(async () => {
  await leaf.close()
})

/** leaf1 in the lab folder with the lab's credential, like the seeded sessions. */
async function addLeaf(page: Page, port: number) {
  await page.evaluate(async (p) => {
    const h = (window as unknown as W).netaira
    const cred = (await h.credentials.list()).find((c) => c.name === 'Simulator admin')!
    const lab = (await h.sessions.list()).folders.find((f) => f.name === 'Lab (simulator)')!
    await h.sessions.save({ folderId: lab.id, host: '127.0.0.1', protocol: 'ssh', username: 'admin', credentialId: cred.id, logToFile: false, notes: '', options: {}, tags: [], name: 'leaf1', port: p, platform: 'nxos' } as unknown as SessionInput)
  }, port)
}

const clip = (page: Page) => page.evaluate(() => (window as unknown as { __netairaTest: { clipboard: { get: () => string } } }).__netairaTest.clipboard.get())

test('find host: from the palette, ARP then MAC table then LLDP across two hops to the access port; read-only, audited', async ({ hop }) => {
  const { page } = hop
  plantHost({ ip: '10.10.30.57', mac: 'aabb.cc00.0230', vlan: 30, name: 'desk 3F-21' }, [
    { device: hop.sims.ios.device, port: 'GigabitEthernet1/0/48' },
    { device: hop.sims.eos.device, uplink: 'Ethernet48', port: 'Ethernet45' },
    { device: leaf.device, uplink: 'Ethernet1/47', port: 'Ethernet1/5' }
  ])
  await addLeaf(page, leaf.port)
  await page.reload()
  await page.waitForSelector('text=Lab (simulator)')
  await hop.connect('core-sw1')
  const shown = await hop.termText()

  // Palette entry point: the device panel opens on Find host, the address field focused.
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('Find host')
  await page.getByRole('option', { name: /Find host…/ }).first().click()
  const panel = page.getByRole('region', { name: 'Device' })
  await expect(panel.getByRole('radio', { name: 'Find host' })).toBeChecked()
  const field = panel.getByLabel('IP or MAC address')
  await expect(field).toBeFocused()
  await field.fill('10.10.30.57')
  await field.press('Enter')

  // dist-eos1 was never connected, so its host key is not stored: named, not contacted.
  const result = panel.getByRole('region', { name: 'Find host result' })
  await expect(result).toHaveAttribute('data-state', 'stopped')
  await expect(result.getByTestId('host-path')).toHaveText('core-sw1 Gi1/0/48 (VLAN 30)')
  await expect(result).toContainText('leads to dist-eos1, which has no stored host key. Connect to it once, then find the host again.')
  // The reads ran on a second connection: the terminal shows none of them.
  expect(await hop.termText()).toBe(shown)

  // Connected once, each switch can be read in the background.
  await hop.connect('dist-eos1')
  await hop.connect('leaf1')
  await page.getByRole('tab', { name: /core-sw1/ }).first().click()
  await expect(panel.getByLabel('IP or MAC address')).toHaveValue('10.10.30.57')
  // Coming back to the tab does not pull the keyboard into the address field.
  await expect(panel.getByLabel('IP or MAC address')).not.toBeFocused()
  await panel.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(result).toHaveAttribute('data-state', 'next')
  await expect(result).toContainText('core-sw1 Gi1/0/48 (VLAN 30) leads to dist-eos1.')
  await panel.getByRole('button', { name: 'Follow to dist-eos1' }).click()
  await expect(result.getByTestId('host-path')).toHaveText('core-sw1 Gi1/0/48 → dist-eos1 Et45 (VLAN 30)')
  await panel.getByRole('button', { name: 'Follow to leaf1' }).click()
  await expect(result).toHaveAttribute('data-state', 'found')
  await expect(result.getByTestId('host-path')).toHaveText('core-sw1 Gi1/0/48 → dist-eos1 Et45 → leaf1 Eth1/5 (VLAN 30)')
  await expect(result).toContainText('Access port: leaf1 Eth1/5 (VLAN 30) has no CDP or LLDP neighbor.')
  // Each device lists the commands that answered, with the line.
  const hops = result.getByRole('list', { name: 'Devices on the way' })
  await expect(hops.getByRole('listitem', { name: /^core-sw1 / })).toBeVisible()
  await hops.getByRole('listitem', { name: /^core-sw1 / }).locator('summary').click()
  await expect(result.getByRole('list', { name: 'Reads on core-sw1' })).toContainText('show ip arp 10.10.30.57')
  await expect(result.getByRole('list', { name: 'Reads on core-sw1' })).toContainText('aabb.cc00.0230 ARPA Vlan30')
  await axeCheck(page, 'device panel: find host')

  // Follow saved switches: the whole path in one go.
  await panel.getByText('Follow saved switches').click()
  await panel.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(panel.getByRole('button', { name: /^Follow to/ })).toHaveCount(0)
  await expect(result).toHaveAttribute('data-state', 'found')
  await expect(panel.getByRole('button', { name: 'Stop' })).toHaveCount(0)
  await expect(result.getByTestId('host-path')).toHaveText('core-sw1 Gi1/0/48 → dist-eos1 Et45 → leaf1 Eth1/5 (VLAN 30)')
  await page.mouse.move(600, 500)
  if (process.env['NETAIRA_SHOTS']) await page.screenshot({ path: `${process.env['NETAIRA_SHOTS']}/find-host.png` })

  await result.getByRole('button', { name: 'Copy host path for ticket' }).click()
  const md = await clip(page)
  expect(md).toContain('# Find host')
  expect(md).toContain('    core-sw1 Gi1/0/48 → dist-eos1 Et45 → leaf1 Eth1/5 (VLAN 30)')
  expect(md).toContain('    $ show mac address-table address aabb.cc00.0230')

  // An IPv6 address: the neighbor table gives the MAC, then the same path as its IPv4 address.
  await panel.getByLabel('IP or MAC address').fill('2001:DB8:10:0::57')
  await panel.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(result).toHaveAttribute('data-state', 'found')
  await expect(result.getByTestId('host-path')).toHaveText('core-sw1 Gi1/0/5 (VLAN 10)')
  await result.getByRole('list', { name: 'Devices on the way' }).getByRole('listitem', { name: /^core-sw1 / }).locator('summary').click()
  await expect(result.getByRole('list', { name: 'Reads on core-sw1' })).toContainText('show ipv6 neighbors 2001:db8:10::57')
  await expect(result.getByRole('list', { name: 'Reads on core-sw1' })).toContainText('aabb.cc00.0110')

  // Not in the ARP table: the reason, no lone device row pretending to be a path.
  await panel.getByLabel('IP or MAC address').fill('10.10.30.99')
  await panel.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(result).toHaveAttribute('data-state', 'stopped')
  await expect(result.getByTestId('host-path')).toHaveCount(0)
  await expect(result.getByRole('list', { name: 'Devices on the way' })).toHaveCount(0)
  await result.getByText('Commands on').click()
  await expect(result.getByRole('list', { name: 'Reads on core-sw1' })).toContainText('show ip arp 10.10.30.99')

  // A bad address is refused before anything is sent.
  await panel.getByLabel('IP or MAC address').fill('10.10.30')
  await panel.getByRole('button', { name: 'Find', exact: true }).click()
  await expect(panel.getByRole('alert')).toContainText('Enter an IPv4 address')

  const audit = (await page.evaluate(() => (window as unknown as W).netaira.audit.list(200))).filter((r) => r.source === 'find-host')
  expect(audit.length).toBeGreaterThan(0)
  expect(audit.every((r) => r.kind === 'read' && r.decision === 'executed')).toBe(true)
  expect(new Set(audit.map((r) => r.sessionName))).toEqual(new Set(['core-sw1', 'dist-eos1', 'leaf1']))
  expect(audit.some((r) => r.command === 'show ip arp 10.10.30.57' && r.sessionName === 'core-sw1')).toBe(true)
  // leaf1 was read twice (Follow by hand, then Follow saved switches): its MAC table, CDP and LLDP each time.
  expect(audit.filter((r) => r.sessionName === 'leaf1').map((r) => r.command).sort()).toEqual([...Array(2)].flatMap(() => ['show cdp neighbors detail', 'show lldp neighbors detail', 'show mac address-table address aabb.cc00.0230']).sort())

  // At its narrowest the device panel names its views by icon (tooltips and accessible names stay).
  const sep = page.getByRole('separator', { name: 'Resize device panel' })
  await sep.focus()
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowRight')
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeLessThan(300)
  const views = panel.getByRole('radiogroup', { name: 'Device view' })
  await expect(views.getByRole('radio', { name: 'Find host' })).toBeChecked()
  const bar = await views.boundingBox()
  expect(bar!.x + bar!.width).toBeLessThanOrEqual((await panel.boundingBox())!.x + (await panel.boundingBox())!.width)
})

test('find host: a saved switch that answers as another device is not read', async ({ hop }) => {
  const { page } = hop
  plantHost({ ip: '10.10.30.57', mac: 'aabb.cc00.0230', vlan: 30, name: 'desk 3F-21' }, [
    { device: hop.sims.ios.device, port: 'GigabitEthernet1/0/48' },
    { device: hop.sims.eos.device, uplink: 'Ethernet48', port: 'Ethernet45' },
    { device: leaf.device, uplink: 'Ethernet1/47', port: 'Ethernet1/5' }
  ])
  await addLeaf(page, leaf.port)
  await page.reload()
  await page.waitForSelector('text=Lab (simulator)')
  // Host keys stored for every hop, then leaf1's saved address starts reaching another switch:
  // dist-eos1's LLDP still reports leaf1 on Et48.
  await hop.connect('dist-eos1')
  await hop.connect('leaf1')
  await hop.connect('core-sw1')
  leaf.device.hostname = 'leaf9'

  const panel = page.getByRole('region', { name: 'Device' })
  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('Find host')
  await page.getByRole('option', { name: /Find host…/ }).first().click()
  await panel.getByText('Follow saved switches').click()
  await panel.getByLabel('IP or MAC address').fill('10.10.30.57')
  await panel.getByRole('button', { name: 'Find', exact: true }).click()
  const result = panel.getByRole('region', { name: 'Find host result' })
  await expect(result).toHaveAttribute('data-state', 'stopped')
  await expect(result).toContainText('dist-eos1 Et45 (VLAN 30) leads to leaf1, but saved session leaf1 reached "leaf9". Netaira did not read it')
  await expect(result.getByTestId('host-path')).toHaveText('core-sw1 Gi1/0/48 → dist-eos1 Et45 (VLAN 30)')
  await expect(panel.getByRole('button', { name: /^Follow to/ })).toHaveCount(0)

  const audit = (await page.evaluate(() => (window as unknown as W).netaira.audit.list(200))).filter((r) => r.source === 'find-host')
  expect(new Set(audit.map((r) => r.sessionName))).toEqual(new Set(['core-sw1', 'dist-eos1']))
})
