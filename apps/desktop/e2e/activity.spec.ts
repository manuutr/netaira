import type { Page } from '@playwright/test'
import type { OllamaChatBody, OllamaTurn } from '../test/fake-llm'
import { MOD, expect, test, type Netaira } from './fixtures'

/**
 * The "Needs you" activity list (status bar item, popover, activity.next): derived in the window,
 * navigation only. A background tab's approval shows up and Enter goes there without approving; a
 * fleet run that ends with its view closed lands in Finished. The model is the Ollama fake.
 */

const SHOTS = process.env['NETAIRA_SHOTS']
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

async function connectModel(hop: Netaira, device: string) {
  const { page } = hop
  await page.evaluate(() => window.netaira.settings.update({ aiReadOnly: false }))
  await page.reload()
  await hop.connect(device)
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(new RegExp(`Ask about ${device}`))
  await expect(composer).toBeVisible()
  return composer
}

test('a background approval: "1 needs you", the list jumps to the card, and nothing in it approves', async ({ hop }) => {
  const { page } = hop
  hop.llm.ollama.script.push({
    tools: [{ name: 'propose_config_change', arguments: { commands: ['interface Gi1/0/2', 'description E2E-INBOX'], rationale: 'label the port', rollback: ['interface Gi1/0/2', 'no description'], verify: [{ command: 'show running-config interface Gi1/0/2', expect: 'description E2E-INBOX' }] } }]
  })
  const composer = await connectModel(hop, 'core-sw1')
  const status = page.getByTestId('activity-status')
  await expect(status).toHaveCount(0)
  await composer.fill('label Gi1/0/2')
  await composer.press('Enter')
  const card = page.locator('[data-proposal="config"]')
  await expect(card).toBeVisible()

  // Another tab comes to the front: the approval is now in the background.
  await hop.connect('dist-eos1')
  await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/dist-eos1/)
  await expect(status).toHaveText(/^1 needs you$/)
  // The waiting tab carries the approval glyph.
  await expect(page.getByRole('tab', { name: /core-sw1/ }).locator('[data-glyph="approval"]')).toBeVisible()
  await shot(page, 'activity-status-item')

  await status.click()
  const list = page.getByTestId('activity-list')
  await expect(list).toBeVisible()
  const row = list.locator('[data-activity="approval"]')
  await expect(row).toContainText('core-sw1')
  await expect(row).toContainText('waits for your approval')
  await expect(row).toContainText('just now')
  // Navigation only: no Approve (or Reject) anywhere in the list.
  await expect(list.getByRole('button', { name: /Approve|Reject/ })).toHaveCount(0)
  await expect(list.getByText(/Approve/)).toHaveCount(0)
  await expect(row).toBeFocused()
  await shot(page, 'activity-popover')

  await page.keyboard.press('Enter')
  await expect(list).toBeHidden()
  await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/core-sw1/)
  await expect(card).toBeFocused()
  // Enter on the list only navigated: the card still waits.
  await expect(card).toHaveAttribute('data-state', 'pending')

  // activity.next from another tab comes back to it.
  await page.keyboard.press(`${MOD}+Alt+N`)
  await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/core-sw1/)
  await page.getByRole('tab', { name: /dist-eos1/ }).click()
  await page.keyboard.press(`${MOD}+Alt+N`)
  await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/core-sw1/)
  await expect(card).toBeFocused()
})

// Review F01: one switch ("Aira can propose changes"). Loosening asks first; tightening is one
// click and says so.
test('the session Aira acts on is marked: pane edge, strip, Open connections, Mod+P and the palette', async ({ hop }) => {
  const { page } = hop
  hop.llm.ollama.script.push(
    // A slow read (an unreachable ping: 400 ms a probe), so "reading" is on screen long enough to see.
    { tools: [{ name: 'run_show_command', arguments: { command: 'ping 192.0.2.1 repeat 8', reason: 'check reachability' } }], delayMs: 1500 },
    { tools: [{ name: 'propose_config_change', arguments: { commands: ['interface Gi1/0/2', 'description E2E-MARK'], rationale: 'label the port', rollback: ['interface Gi1/0/2', 'no description'], verify: [{ command: 'show running-config interface Gi1/0/2', expect: 'description E2E-MARK' }] } }] },
    { text: 'Not applied.' }
  )
  const composer = await connectModel(hop, 'core-sw1')
  await hop.connect('dist-eos1')
  await page.getByRole('tab', { name: /core-sw1/ }).click()
  const rail = page.locator('[data-agent-rail]')
  const wheel = page.locator('[data-agent-wheel]')
  const row = page.getByRole('tab', { name: /core-sw1/ })
  await expect(rail).toHaveCount(0)

  await composer.fill('is the uplink reachable?')
  await composer.press('Enter')
  // Thinking: the pane's edge, the strip's words, and her mark on the row.
  await expect(rail).toHaveAttribute('data-aira-on', 'thinking')
  await expect(wheel).toHaveText('Aira is thinking…')
  // The strip says how to stop her from here (Stop Aira's key, not Esc, which goes to the device).
  await expect(page.locator('[data-agent-stop-hint]')).toContainText('to stop')
  await expect(row.locator('[data-aira-on="thinking"]')).toBeVisible()
  // The other connection carries nothing.
  await expect(page.getByRole('tab', { name: /dist-eos1/ }).locator('[data-aira-on]')).toHaveCount(0)

  // Reading on the device: the command in the strip, the glow breathes.
  await expect(wheel).toHaveText(/^Aira is reading\s*ping 192\.0\.2\.1 repeat 8$/, { timeout: 15_000 })
  await expect(rail).toHaveAttribute('data-aira-on', 'working')
  await expect(row.locator('[data-aira-on="working"]')).toBeVisible()

  // A card waits for you: the same words everywhere, and the row keeps the approval hook.
  const card = page.locator('[data-proposal="config"]')
  await expect(card).toBeVisible({ timeout: 20_000 })
  await expect(rail).toHaveAttribute('data-aira-on', 'waiting')
  await expect(wheel).toHaveText('Aira is waiting for you')
  await expect(row.locator('[data-glyph="approval"][data-aira-on="waiting"]')).toBeVisible()
  await expect(row).toHaveAttribute('aria-description', /Aira is waiting for you/)

  // Mod+P and the palette's Open connections carry the same mark.
  await page.keyboard.press(`${MOD}+P`)
  const switcher = page.getByRole('dialog').filter({ has: page.locator('[cmdk-input]') })
  await expect(switcher.locator('[cmdk-item]').filter({ hasText: 'core-sw1' }).locator('[data-aira-on="waiting"]').first()).toBeVisible()
  await expect(switcher.locator('[cmdk-item]').filter({ hasText: 'dist-eos1' }).locator('[data-aira-on]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(switcher).toBeHidden()
  await page.keyboard.press(`${MOD}+K`)
  const palette = page.getByRole('dialog').filter({ has: page.locator('[cmdk-input]') })
  await expect(palette.locator('[cmdk-item]').filter({ hasText: 'core-sw1' }).locator('[data-aira-on="waiting"]').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(palette).toBeHidden()

  // Done: every mark leaves with the run.
  await card.getByRole('button', { name: 'Reject' }).click()
  await expect(rail).toHaveCount(0, { timeout: 15_000 })
  await expect(wheel).toHaveCount(0)
  await expect(row.locator('[data-aira-on]')).toHaveCount(0)
})

test('the read-only control is one switch: loosening asks, tightening is one click', async ({ hop }) => {
  const { page } = hop
  const ctl = page.getByTestId('read-only-status')
  await expect(ctl).toHaveRole('switch')
  await expect(ctl).toHaveAccessibleName('Aira can propose changes')
  await expect(ctl).toHaveAttribute('aria-checked', 'false')
  await expect(ctl).toHaveText('Aira read-only')
  // Keep read-only: nothing changes.
  await ctl.click()
  const ask = page.getByTestId('read-only-confirm')
  await expect(ask).toHaveAccessibleName('Let Aira propose changes?')
  await expect(ask).toContainText('Every change still waits for your approval and is logged with your name.')
  await expect(ask.getByRole('button', { name: 'Keep read-only' })).toBeFocused()
  await ask.getByRole('button', { name: 'Keep read-only' }).click()
  await expect(ctl).toHaveAttribute('aria-checked', 'false')
  expect((await page.evaluate(() => window.netaira.settings.get())).aiReadOnly).toBe(true)
  // Allow changes.
  await ctl.click()
  await ask.getByRole('button', { name: 'Allow changes' }).click()
  await expect(ctl).toHaveAttribute('aria-checked', 'true')
  await expect(ctl).toHaveText('Changes allowed')
  expect((await page.evaluate(() => window.netaira.settings.get())).aiReadOnly).toBe(false)
  // Back to read-only: no question, a toast.
  await ctl.click()
  await expect(ctl).toHaveAttribute('aria-checked', 'false')
  // The toast itself (its words also stay in the screen reader's live region).
  const tightened = page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Aira is read-only. She can read and explain, not change.' })
  await expect(tightened).toBeVisible()
  await expect(ask).toHaveCount(0)
  // G10: asking again right away, the toast leaves rather than covering the confirm.
  await ctl.click()
  await expect(ask).toBeVisible()
  await expect(tightened).toHaveCount(0)
  await ask.getByRole('button', { name: 'Keep read-only' }).click()
  // The lock and the word stay at any width (G10): no icon-only switch below 1000 px.
  await page.setViewportSize({ width: 900, height: 700 })
  await expect(ctl).toHaveText('Aira read-only')
  await expect(ctl.getByText('Aira read-only')).toBeVisible()
})

test('toasts step aside from an open popover or dialog, and come back when it closes', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const box = async (l: ReturnType<typeof page.locator>) => (await l.boundingBox())!
  const apart = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
  // Any toast (here: copying the address from the status bar, the in-memory e2e clipboard).
  const copied = page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: 'Connection address copied' })
  for (const size of [{ width: 1440, height: 900 }, { width: 1100, height: 700 }]) {
    await page.setViewportSize(size)
    await page.getByRole('button', { name: /copy address/ }).click()
    await expect(copied).toBeVisible()
    // Where it rests once it has grown in (it arrives a little smaller than its size).
    let last = { x: -1, y: -1, width: 0, height: 0 }
    await expect.poll(async () => { const b = await box(copied); const same = Math.round(b.x) === Math.round(last.x) && Math.round(b.width) === Math.round(last.width); last = b; return same }).toBe(true)
    const rest = last
    // The read-only confirm opens from the status bar's right side, where toasts rest.
    await page.getByTestId('read-only-status').click()
    const ask = page.getByTestId('read-only-confirm')
    await expect(ask).toBeVisible()
    await expect(page.locator('[data-slot="toast-region"][data-toast-avoid]')).toHaveCount(1)
    await expect.poll(async () => apart(await box(copied), await box(ask))).toBe(true)
    expect(apart(await box(copied), await box(ask.getByRole('button', { name: 'Allow changes' })))).toBe(true)
    await ask.getByRole('button', { name: 'Keep read-only' }).click()
    await expect(ask).toHaveCount(0)
    // Closed: the stack goes back to its place.
    await expect(page.locator('[data-slot="toast-region"][data-toast-avoid]')).toHaveCount(0)
    await expect.poll(async () => Math.round((await box(copied)).x)).toBe(Math.round(rest.x))
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-slot="toast"] button[aria-label="Close"]').forEach((b) => b.click()))
    await expect(copied).toHaveCount(0, { timeout: 10_000 })
  }
  // Aira's panel open: a toast sits beside it, never over her composer or a card's buttons.
  await page.keyboard.press(`${MOD}+I`)
  const aside = page.locator('aside[aria-label=Assistant]')
  await expect(aside).toHaveAttribute('data-shown', 'true')
  await page.getByRole('button', { name: /copy address/ }).click()
  await expect(copied).toBeVisible()
  await expect.poll(async () => apart(await box(copied), await box(aside))).toBe(true)
})

const call = (name: string, args: unknown): OllamaTurn => ({ tools: [{ name, arguments: args }] })
const turnOf = (b: OllamaChatBody) => (b.messages ?? []).filter((m) => m.role === 'assistant').length

test('a fleet run that ends with its view closed lands in Finished; Enter reopens it', async ({ hop }) => {
  const { page } = hop
  hop.llm.ollama.route.fn = (b) => {
    const coordinator = /fleet coordinator/.test(b.messages?.[0]?.content ?? '')
    const n = turnOf(b)
    if (coordinator) {
      // A short wait first, so the view can be closed while the run is live.
      if (n === 0) return { ...call('dispatch_tasks', { tasks: [{ device: 'core-sw1', task: 'Check the clock' }] }), delayMs: 1500 }
      return { text: 'The clock is set.' }
    }
    return n === 0 ? call('run_show_command', { command: 'show clock', reason: 'check' }) : call('submit_report', { status: 'not_found', findings: ['clock read'], evidence: [], confidence: 'medium' })
  }
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b' }), hop.llm.ollama.url)
  await page.reload()
  await page.waitForSelector('text=Lab (simulator)')
  await page.getByRole('treeitem', { name: /Lab \(simulator\)/ }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Investigate across devices…' }).click()
  const view = page.getByRole('dialog', { name: 'Investigate across devices' })
  await view.getByRole('button', { name: 'Preview devices' }).click()
  await view.getByLabel('Question').fill('What time is it?')
  await view.getByRole('button', { name: /Investigate \d+ devices?/ }).click()
  await expect(view.getByTestId('fleet-status')).toHaveText(/^(Starting|Running)/)

  // Close the view while it runs: the status bar says so, in the run's own words.
  await view.getByTestId('fleet-answer').click()
  await page.keyboard.press('Escape')
  await expect(view).toBeHidden()
  await expect(page.getByTestId('fleet-status-item')).toHaveText(/Fleet · Running · \d+\/\d+ devices · \d+:\d\d$/)

  const status = page.getByTestId('activity-status')
  await expect(status).toHaveText(/^1 finished$/, { timeout: 60_000 })
  await expect(page.getByTestId('fleet-status-item')).toHaveCount(0)
  await status.click()
  const list = page.getByTestId('activity-list')
  const row = list.locator('[data-activity="fleet"]')
  await expect(list.locator('[data-activity-group="finished"]')).toContainText('Finished')
  await expect(row).toContainText('Fleet run')
  await expect(row).toContainText(/finished · \d+ devices? · \d+(m \d\d)?s/)
  await expect(row).toBeFocused()
  await shot(page, 'activity-popover-finished')
  await page.keyboard.press('Enter')
  await expect(view).toBeVisible()
  await expect(view.getByTestId('fleet-status')).toHaveText(/^Finished · /)
  // Seen: the row is gone, and so is the status item.
  await page.keyboard.press('Escape')
  await expect(status).toHaveCount(0)
})
