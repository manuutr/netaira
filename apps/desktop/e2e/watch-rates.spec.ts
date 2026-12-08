import { expect, test } from './fixtures'

test('watch show interfaces: rates from counters between two reads, the port taking errors in warn with the words', async ({ hop }) => {
  const { page } = hop
  // A port with a bad cable: CRC and input errors rise between reads (about 5 per 5 s).
  hop.sims.ios.device.interfaces.find((i) => i.short === 'Gi1/0/5')!.crcRate = 60
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Watch' }).click()
  await panel.getByRole('textbox', { name: 'Show command' }).fill('show interfaces')
  await panel.getByRole('combobox', { name: 'Interval' }).selectOption('5')
  await panel.getByRole('button', { name: 'Start watching' }).click()
  // Without a stored credential (no keychain in CI) the background connection fails: watch in the tab.
  const rates = panel.getByRole('region', { name: 'Rates' })
  const inTab = panel.getByRole('button', { name: 'Watch in this tab' })
  await expect(panel.getByLabel('Latest output').or(inTab)).toBeVisible({ timeout: 15_000 })
  if (await inTab.isVisible()) await inTab.click()
  // The first read has nothing to compare with: the output, and "waiting" said once (under Changes), no Rates switch yet.
  await expect(panel.getByLabel('Latest output')).toContainText('packets input', { timeout: 15_000 })
  await expect(panel.getByText('Waiting for a second read.')).toHaveCount(1)
  await expect(panel.getByRole('radio', { name: 'Rates' })).toHaveCount(0)
  // The second read: rates over the measured interval.
  await expect(rates).toContainText(/Over \d+(\.\d)? s between the last two reads, busiest first/, { timeout: 20_000 })
  const row = (name: string) => rates.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) })
  await expect(row('Gi1/0/1')).toContainText(/\d+(\.\d+)? kbps/)
  await expect(row('Gi1/0/1')).toContainText('none')
  const bad = row('Gi1/0/5')
  await expect(bad).toHaveAttribute('data-rung', 'warn')
  await expect(bad).toContainText(/\d+ input errors, \d+ CRC/)
  // Admin down: no traffic.
  await expect(row('Gi1/0/2')).toContainText('0 bps')
  // Sorted by errors, the bad port comes first.
  await rates.getByRole('button', { name: 'Errors' }).click()
  await expect(rates).toContainText('most errors first')
  await expect(rates.getByRole('row').nth(1)).toContainText('Gi1/0/5')
  // The output is one click away.
  await panel.getByRole('radio', { name: 'Output' }).click()
  await expect(panel.getByLabel('Latest output')).toContainText('packets input')
  await panel.getByRole('button', { name: 'Stop' }).click()
  await expect(panel.getByRole('status').filter({ hasText: 'Stopped' })).toBeVisible()
})

test('watch a filtered show interfaces: no rates, and the panel says why', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.getByRole('button', { name: 'Show the device panel' }).click()
  const panel = page.getByRole('region', { name: 'Device' })
  await panel.getByRole('radio', { name: 'Watch' }).click()
  await panel.getByRole('textbox', { name: 'Show command' }).fill('show interfaces | include errors')
  await panel.getByRole('combobox', { name: 'Interval' }).selectOption('5')
  await panel.getByRole('button', { name: 'Start watching' }).click()
  const inTab = panel.getByRole('button', { name: 'Watch in this tab' })
  await expect(panel.getByLabel('Latest output').or(inTab)).toBeVisible({ timeout: 15_000 })
  if (await inTab.isVisible()) await inTab.click()
  await expect(panel.getByLabel('Latest output')).toContainText('input errors', { timeout: 15_000 })
  await expect(panel.getByText(/Rates need the unfiltered command/)).toBeVisible()
  await expect(panel.getByRole('region', { name: 'Rates' })).toHaveCount(0)
})
