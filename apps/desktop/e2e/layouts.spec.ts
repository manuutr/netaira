import { rmSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { makeEosDevice, makeIosDevice, startSim, type RunningSim } from '../../../packages/simulator/src/index.ts'
import { MOD, expect, launchNetaira, showSessions, treeRow, test } from './fixtures'

/**
 * Saved layouts (docs/guide/terminal.md#layouts): save a split tab, reopen it on launch with a
 * locked vault (one unlock prompt, not one per pane; declining is not asked again), and skip a
 * session deleted since the layout was saved.
 */

const MASTER = 'correct-horse-battery'
let ios: RunningSim
let eos: RunningSim
test.beforeAll(async () => {
  ios = await startSim({ device: makeIosDevice(), port: 0 })
  eos = await startSim({ device: makeEosDevice(), port: 0 })
})
test.afterAll(async () => {
  await ios.close()
  await eos.close()
})

type HopWindow = Window & { __netairaTest: { text: (tabId?: string) => string } }
const textOf = (page: Page, tabId: string) => page.evaluate((id) => (window as unknown as HopWindow).__netairaTest.text(id), tabId)
const panes = (page: Page) => page.locator('[data-terminal-area] [data-pane-id]')
const tabIdOf = async (page: Page, nth: number) => (await panes(page).nth(nth).getAttribute('data-tab-id'))!
const unlockDialog = (page: Page) => page.getByRole('dialog', { name: 'Unlock Netaira' })
/** The device's password prompt (PromptDialog), not the vault's unlock dialog. */
const devicePassword = (page: Page) => page.locator('[role=dialog]').filter({ hasNot: page.getByText('Master password', { exact: true }) }).locator('input[type=password]')
const seedPorts = () => `${ios.port},${eos.port},1`

const toast = (page: Page, text: string) => page.getByRole('region', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: text })

async function saveAs(page: Page, name: string) {
  await runCommand(page, 'Save layout as')
  const prompt = page.getByRole('dialog', { name: 'Save layout as' })
  await prompt.getByRole('textbox').fill(name)
  await prompt.getByRole('textbox').press('Enter')
  await expect(toast(page, `Saved layout ${name}`)).toBeVisible()
}

async function runCommand(page: Page, title: string) {
  await page.keyboard.press(`${MOD}+K`)
  const input = page.getByRole('combobox', { name: 'Command palette' })
  await input.fill(`>${title}`)
  await page.getByRole('option', { name: new RegExp(`^${title}`) }).first().click()
}

test('layouts: save a split tab, reopen it on launch with one unlock prompt, skip a deleted session', async () => {
  test.setTimeout(180_000)
  const first = await launchNetaira({ seedPorts: seedPorts() })
  const dir = first.dir
  try {
    const { page } = first
    // A master password, so the next launch starts with the vault locked.
    await page.keyboard.press(`${MOD}+Comma`)
    await page.getByRole('tab', { name: 'Security' }).click()
    await page.getByRole('radio', { name: 'Master password' }).click()
    const set = page.getByRole('dialog', { name: 'Set a master password' })
    await set.getByLabel('Master password', { exact: true }).fill(MASTER)
    await set.getByLabel('Repeat it').fill(MASTER)
    await set.getByRole('button', { name: 'Set master password' }).click()
    await expect(set).toBeHidden()
    await page.getByRole('button', { name: 'Close', exact: true }).last().click()

    // Save core-sw1 alone as "Core" from the palette.
    await showSessions(page)
    await treeRow(page, 'core-sw1').first().dblclick()
    const core = await tabIdOf(page, 0)
    await expect.poll(() => textOf(page, core)).toMatch(/core-sw1#\s*$/)
    await saveAs(page, 'Core')

    // Split right with dist-eos1 (focused), then update "Core" with the current tabs.
    await page.locator('.xterm:visible').first().click()
    await page.keyboard.press(`${MOD}+D`)
    const launcher = page.locator('[data-launcher] input')
    await expect(launcher).toBeFocused()
    await launcher.fill('dist-eos1')
    await page.keyboard.press('Enter')
    await expect.poll(() => tabIdOf(page, 1)).not.toBe('')
    const dist = await tabIdOf(page, 1)
    await expect.poll(() => textOf(page, dist)).toMatch(/dist-eos1[#>]\s*$/)
    await runCommand(page, 'Update layout Core with current')
    await expect(toast(page, 'Updated layout Core')).toBeVisible()
    await saveAs(page, 'Scratch')

    // The list: rename one, delete the other (each asks over the list, which stays open).
    await runCommand(page, 'Open layout')
    const dlg = page.getByRole('dialog', { name: 'Layouts' })
    await expect(dlg.locator('[data-layout="Core"]')).toContainText('1 tab · 2 panes')
    await dlg.getByRole('button', { name: 'Rename Core' }).click()
    const rename = page.getByRole('dialog', { name: 'Rename layout' })
    await rename.getByRole('textbox').fill('Core pair')
    await rename.getByRole('textbox').press('Enter')
    await expect(dlg.locator('[data-layout="Core pair"]')).toBeVisible()
    await dlg.getByRole('button', { name: 'Delete Scratch' }).click()
    await page.getByRole('dialog', { name: 'Delete layout Scratch?' }).getByRole('button', { name: 'Delete' }).click()
    await expect(dlg.locator('[data-layout="Scratch"]')).toHaveCount(0)
    await expect(dlg).toBeVisible()

    // Opening adds its tab after the open one; nothing is closed.
    await dlg.getByRole('button', { name: 'Open layout Core pair' }).click()
    await expect(dlg).toBeHidden()
    await expect(page.getByRole('tab')).toHaveCount(2)
    await expect(panes(page)).toHaveCount(2)
    expect(await textOf(page, core)).toMatch(/core-sw1#\s*$/)

    await page.evaluate(() => window.netaira.settings.update({ reopenLastLayout: true }))
  } finally {
    await first.app.close()
  }

  // Launch: locked vault, the layout reopens. One unlock prompt, then both panes log in with the
  // stored credential; the focused pane is the one that was focused when saved.
  const again = await launchNetaira({ dir, seedPorts: seedPorts() })
  try {
    const { page } = again
    await expect(panes(page)).toHaveCount(2)
    const [core, dist] = [await tabIdOf(page, 0), await tabIdOf(page, 1)]
    await expect(unlockDialog(page)).toBeVisible()
    // Held until the vault question is answered: nothing has connected yet.
    expect(await textOf(page, core)).not.toMatch(/core-sw1#/)
    await unlockDialog(page).getByLabel('Master password').fill(MASTER)
    await unlockDialog(page).getByLabel('Master password').press('Enter')
    await expect(unlockDialog(page)).toBeHidden()
    await expect.poll(() => textOf(page, dist)).toMatch(/dist-eos1[#>]\s*$/)
    await expect.poll(() => textOf(page, core)).toMatch(/core-sw1#\s*$/)
    await expect(unlockDialog(page)).toBeHidden()
    await expect(devicePassword(page)).toHaveCount(0)
    await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName('core-sw1 + dist-eos1')
    await expect(page.locator('[data-terminal-area] [data-pane-id][data-focused]')).toHaveAttribute('data-tab-id', dist)
  } finally {
    await again.app.close()
  }

  // Launch again and decline the unlock: neither pane asks for the master password again; each
  // device prompts for its own password instead.
  const third = await launchNetaira({ dir, seedPorts: seedPorts() })
  try {
    const { page } = third
    await expect(panes(page)).toHaveCount(2)
    const [core, dist] = [await tabIdOf(page, 0), await tabIdOf(page, 1)]
    await expect(unlockDialog(page)).toBeVisible()
    await unlockDialog(page).getByRole('button', { name: 'Not now' }).click()
    await expect(unlockDialog(page)).toBeHidden()
    // The focused pane (dist-eos1) is let through first; core-sw1 waits for its turn.
    for (const name of ['dist-eos1', 'core-sw1']) {
      await expect(devicePassword(page)).toBeVisible()
      await expect(page.getByRole('dialog').filter({ has: page.locator('input[type=password]') })).toContainText(name)
      await expect(unlockDialog(page)).toBeHidden()
      await devicePassword(page).fill('admin')
      await devicePassword(page).press('Enter')
      await expect(devicePassword(page)).toBeHidden()
    }
    await expect.poll(() => textOf(page, dist)).toMatch(/dist-eos1[#>]\s*$/)
    await expect.poll(() => textOf(page, core)).toMatch(/core-sw1#\s*$/)
    await expect(unlockDialog(page)).toBeHidden()

    // Delete dist-eos1; the next launch skips it and says so.
    await page.evaluate(async () => {
      const { sessions } = await window.netaira.sessions.list()
      await window.netaira.sessions.remove(sessions.find((s) => s.name === 'dist-eos1')!.id)
    })
  } finally {
    await third.app.close()
  }

  const fourth = await launchNetaira({ dir, seedPorts: seedPorts() })
  try {
    const { page } = fourth
    await expect(toast(page, 'Skipped dist-eos1')).toBeVisible()
    await expect(panes(page)).toHaveCount(1)
    await unlockDialog(page).getByLabel('Master password').fill(MASTER)
    await unlockDialog(page).getByLabel('Master password').press('Enter')
    const core = await tabIdOf(page, 0)
    await expect.poll(() => textOf(page, core)).toMatch(/core-sw1#\s*$/)
  } finally {
    await fourth.app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
