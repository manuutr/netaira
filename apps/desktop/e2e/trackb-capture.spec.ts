import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, MOD, sizeWindow, test, type Netaira } from './fixtures'

/**
 * Track B evidence (docs/ui-polish/after/trackB-*): screenshots of Aira and the assistant, and
 * frame sequences for the two recordings. Manual only: skipped unless NETAIRA_TRACKB_CAPTURE names
 * the output folder for the frames (the PNGs go to docs/ui-polish/after/).
 */
const FRAMES = process.env['NETAIRA_TRACKB_CAPTURE']
const AFTER = join(__dirname, '../../../docs/ui-polish/after')
const panel = (page: Page) => page.locator('aside[aria-label=Assistant]')

async function shot(page: Page, name: string, target: 'panel' | 'window' = 'panel') {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(450)
  if (target === 'window') await page.screenshot({ path: join(AFTER, `trackB-${name}.png`) })
  else await panel(page).screenshot({ path: join(AFTER, `trackB-${name}.png`) })
}

/** Screenshots of the panel every ~100 ms while `until` is false (or `ms` passes): frames for a recording. */
async function record(page: Page, dir: string, until: () => Promise<boolean>, ms = 14_000) {
  mkdirSync(dir, { recursive: true })
  const box = (await panel(page).boundingBox())!
  const clip = { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 560) }
  const end = Date.now() + ms
  let n = 0
  while (Date.now() < end) {
    await page.screenshot({ path: join(dir, `${String(n++).padStart(4, '0')}.png`), clip })
    if (await until()) break
    await page.waitForTimeout(60)
  }
  // A short tail so the last state reads.
  for (let i = 0; i < 10; i++) {
    await page.screenshot({ path: join(dir, `${String(n++).padStart(4, '0')}.png`), clip })
    await page.waitForTimeout(100)
  }
}

async function connectModel(hop: Netaira, readOnly: boolean) {
  const { page } = hop
  await page.evaluate((ro) => window.netaira.settings.update({ aiReadOnly: ro, aiIntroDismissed: true }), readOnly)
  await page.reload()
  await sizeWindow(hop.app, page, 1440, 900)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  await shot(page, 'connect-model')
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await expect(composer).toBeVisible()
  return composer
}

test('track B capture: Aira through a run, the timeline, read-only and a rejected card', async ({ hop }) => {
  test.skip(!FRAMES)
  test.setTimeout(180_000)
  const { page } = hop
  const composer = await connectModel(hop, true)
  await shot(page, 'empty-state')
  await panel(page).locator('[data-panel-title]').first().screenshot({ path: join(AFTER, 'trackB-header.png') })

  // A real (fake-LLM) run: think, read on the device, think again, write, done.
  hop.llm.ollama.script.push(
    { tools: [{ name: 'run_show_command', arguments: { command: 'show ip bgp summary', reason: 'check the sessions' } }], thinking: 'The user asks about BGP. I will read the summary first.', delayMs: 1500 },
    { tools: [{ name: 'run_show_command', arguments: { command: 'show ip interface brief', reason: 'check the uplinks' } }], delayMs: 1200 },
    { text: 'Both BGP neighbours are **Established**. The uplinks Gi1/0/1 and Gi1/0/2 are up/up, so nothing on core-sw1 needs attention right now.', delayMs: 2600 }
  )
  await composer.click()
  await composer.fill('Is BGP healthy on core-sw1?')
  await page.waitForTimeout(500)
  const done = () => page.getByTestId('ai-run-summary').isVisible()
  const rec = record(page, join(FRAMES!, 'run'), done)
  await composer.press('Enter')
  await expect(page.getByTestId('step-timeline')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('ai-status')).toContainText(/Writing|Thinking/, { timeout: 20_000 })
  await shot(page, 'timeline-mid-run')
  await rec
  await expect(page.getByTestId('ai-run-summary')).toBeVisible()
  await shot(page, 'timeline-folded')

  // The provider problem: Ollama stops.
  await page.getByRole('button', { name: 'New conversation' }).click()
  await hop.llm.ollama.close()
  await page.getByTestId('ai-destination').click()
  await expect(page.getByTestId('ai-provider-problem')).toBeVisible({ timeout: 15_000 })
  // Let the "Conversation cleared" toast go, so it doesn't cover the composer.
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Conversation cleared')).toBeHidden({ timeout: 30_000 })
  await shot(page, 'provider-problem')
})

test('track B capture: the diff review, read-only on a pending card, a folded rejected card', async ({ hop }) => {
  test.skip(!FRAMES)
  test.setTimeout(180_000)
  const { page } = hop
  const composer = await connectModel(hop, false)
  hop.llm.ollama.script.push(
    {
      tools: [
        {
          name: 'propose_config_change',
          arguments: {
            commands: ['interface Gi1/0/2', 'description UPLINK-DIST1', 'no shutdown'],
            rationale: 'Label the uplink and bring it up.',
            rollback: ['interface Gi1/0/2', 'no description', 'shutdown'],
            verify: [{ command: 'show running-config interface Gi1/0/2', expect: 'description UPLINK-DIST1' }]
          }
        }
      ],
      delayMs: 800
    },
    { text: 'Not applied.' }
  )
  const card = page.locator('[data-proposal="config"]')
  const rec = record(page, join(FRAMES!, 'diff'), async () => (await card.getByTestId('backup-diff').textContent())?.includes('UPLINK-DIST1') ?? false, 12_000)
  await composer.fill('label Gi1/0/2 as the uplink to dist1 and bring it up')
  await composer.press('Enter')
  await expect(card.getByTestId('backup-diff')).toContainText('UPLINK-DIST1', { timeout: 20_000 })
  await rec
  await card.scrollIntoViewIfNeeded()
  await shot(page, 'diff-proposal')
  // Untick a line: the predicted after follows the ticks.
  await card.getByRole('checkbox', { name: /no shutdown/ }).click()
  await page.waitForTimeout(600)
  await record(page, join(FRAMES!, 'diff-untick'), async () => true, 1)

  // Read-only on with the card pending.
  await page.getByTestId('read-only-status').click()
  await expect(card.getByTestId('proposal-read-only')).toBeVisible()
  await shot(page, 'readonly-pending', 'window')
  await card.getByTestId('proposal-allow-changes').click()
  await page.getByTestId('read-only-confirm').getByRole('button', { name: 'Allow changes' }).click()

  await card.getByRole('button', { name: 'Reject' }).click()
  await expect(card.getByTestId('proposal-folded')).toBeVisible()
  await shot(page, 'rejected-folded')
})
