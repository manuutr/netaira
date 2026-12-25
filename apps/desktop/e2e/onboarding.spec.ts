import { MOD, expect, launchNetaira, showSessions, sizeWindow, termTextOf, test } from './fixtures'
import { rmSync } from 'node:fs'

const prompt = /core-sw1#\s*$/

test('first run: connect to the lab without a host-key prompt, meet Aira beside the terminal, then the checklist ticks and can be dismissed and reopened', async ({ hop }) => {
  const { page } = hop
  const steps = page.locator('[data-first-run]')
  await expect(steps).toBeVisible()
  // Privacy was answered (the fixture's profile): the connect step is current, privacy ticked.
  await expect(steps).toContainText('Step 2 of 3')
  await expect(steps.locator('[data-step="connect"]')).toHaveAttribute('aria-current', 'step')
  await expect(steps.locator('[data-step]')).toHaveCount(3)
  // Non-modal: the launcher's search keeps focus, the tree stays usable.
  await expect(page.locator('[data-launcher] input')).toBeFocused()
  await steps.getByRole('button', { name: 'Connect to core-sw1' }).click()

  // The bundled lab: a new port, a key main already trusts (no host-key dialog), the seeded password.
  const termText = termTextOf(page)
  const pw = page.locator('[role=dialog] input[type=password]')
  await expect.poll(async () => (await pw.isVisible()) || prompt.test(await termText()), { timeout: 20_000 }).toBe(true)
  if (await pw.isVisible()) {
    await pw.fill('admin')
    await pw.press('Enter')
  }
  await expect.poll(termText).toMatch(prompt)
  await expect(page.getByText(/host key/i)).toHaveCount(0)
  const lab = await page.evaluate(() => window.netaira.lab!.info())
  expect(lab.running).toBe(true)
  const { sessions } = await page.evaluate(() => window.netaira.sessions.list())
  const core = sessions.find((s) => s.id === lab.sessionIds[0])!
  expect(core.name).toBe('core-sw1')
  expect(core.host).toBe('127.0.0.1')
  expect(core.port).not.toBe(hop.sims.ios.port)

  // Connected: the steps are done for good, the checklist shows in the sidebar with "connect" ticked.
  await showSessions(page)
  // Connected from the steps: Aira's step follows at the foot of the sidebar, without taking the keyboard.
  const meet = page.getByRole('region', { name: 'Meet Aira' })
  await expect(meet).toBeVisible()
  await expect(meet).toContainText('Step 3 of 3')
  await expect(meet).toContainText('Nothing runs without your OK.')
  await expect(page.locator('[data-meet-aira-card] :focus')).toHaveCount(0)
  // One onboarding card at a time: Getting started waits until she is met.
  await expect(page.locator('[data-checklist]')).toHaveCount(0)
  // Opening her panel any way (here the shortcut; the card's Ask Aira is the test below) meets her:
  // the panel offers to connect a model (nothing is asked), and the card leaves.
  await page.keyboard.press(`${MOD}+I`)
  await expect(meet).toHaveCount(0)
  const hello = page.locator('#ai').getByText('Ask about core-sw1.')
  await expect(hello).toBeVisible()
  await page.keyboard.press(`${MOD}+I`)
  await expect(hello).toHaveCount(0)
  // Met is met: closing her panel does not bring the card back.
  await expect(meet).toHaveCount(0)

  const list = page.locator('[data-checklist]')
  await expect(list).toContainText('Getting started')
  await expect(list).toContainText('1 of 4')
  // One flow (F13): the first run hands off to the checklist, which arrives as one collapsed line (P1-7).
  const toggle = list.getByRole('button', { name: /Getting started/ })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(list.locator('[data-item=connect][data-done]')).toHaveCount(1)
  await expect(list.getByRole('button', { name: 'Take the workspace tour' })).toBeVisible()
  // The palette ticks its item.
  await page.keyboard.press(`${MOD}+K`)
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list).toContainText('2 of 4')

  // Dismissed, it stays gone across a reload; the palette brings it back.
  await list.getByRole('button', { name: 'Close getting started' }).click()
  await expect(list).toHaveCount(0)
  await page.reload()
  await page.waitForSelector('text=Lab (simulator)')
  await expect(page.locator('[data-checklist]')).toHaveCount(0)
  await expect(page.locator('[data-first-run]')).toHaveCount(0)
  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('Show getting started')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-checklist]')).toContainText('2 of 4')
  await expect(page.locator('[data-checklist] [data-item=palette][data-done]')).toHaveCount(1)
  // Settings: the same checklist as a switch (on while it shows); off hides it, on brings it back.
  // The palette has to be gone first: a key pressed while it closes can land in it (Windows CI).
  await expect(page.getByRole('combobox', { name: 'Command palette' })).toHaveCount(0)
  const settingsDlg = page.getByRole('dialog', { name: 'Settings' })
  await expect(async () => {
    if (!(await settingsDlg.isVisible())) await page.keyboard.press(`${MOD}+Comma`)
    await expect(settingsDlg).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
  const sw = settingsDlg.getByRole('switch', { name: 'Show the getting started checklist' })
  await expect(sw).toBeChecked()
  await sw.click()
  await expect(sw).not.toBeChecked()
  await expect(page.locator('[data-checklist]')).toHaveCount(0)
  await sw.click()
  // On again: Settings steps aside so the checklist it brings back is in view (onboarding/store.ts, reopen).
  await expect(settingsDlg).toBeHidden()
  await expect(page.locator('[data-checklist]')).toContainText('2 of 4')
})

test('first run: adding a host offers it first; Skip reaches Meet Aira; Skip setup hides the steps for good', async () => {
  const { app, page, dir } = await launchNetaira()
  try {
    const steps = page.locator('[data-first-run]')
    await expect(steps).toBeVisible()
    // One place to add a host: the launcher's Connection actions. The step points there instead
    // of repeating them (1.9.1).
    await expect(steps.getByRole('button', { name: /Add host|Import/ })).toHaveCount(0)
    await expect(steps).toContainText('Try the lab, or add a session')
    // An option in the plain launcher, a button in the glass one (design/glass-gpu.ts).
    await page.locator('[data-launcher]').getByText('New session…', { exact: true }).click()
    const dlg = page.getByRole('dialog', { name: 'New session' })
    await dlg.getByPlaceholder('core-sw1').fill('edge-lab')
    await dlg.getByPlaceholder('10.0.0.1 or hostname').fill('192.0.2.10')
    await dlg.getByRole('button', { name: 'Add session' }).click()
    await expect(steps).toContainText('Step 2 of 3')
    await expect(steps.getByRole('button', { name: 'Connect to edge-lab' })).toBeVisible()
    // Before Meet Aira, the launcher's header keeps its Ask Aira (workspace chat)...
    const launcher = page.locator('[data-launcher]')
    await expect(launcher.getByRole('button', { name: 'Ask Aira', exact: true })).toHaveCount(1)
    // Skip: Aira's step, in the launcher, with her avatar and one line.
    await steps.getByRole('button', { name: 'Skip', exact: true }).click()
    await expect(steps).toContainText('Step 3 of 3')
    await expect(steps.locator('[data-meet-aira] [data-aira-state="idle"]')).toHaveCount(1)
    await expect(steps.getByRole('button', { name: 'Ask Aira' })).toBeVisible()
    // ...and on it, hers is the only one on screen.
    await expect(launcher.getByRole('button', { name: 'Ask Aira', exact: true })).toHaveCount(1)
    await steps.getByRole('button', { name: 'Skip setup' }).click()
    await expect(launcher.getByRole('button', { name: 'Ask Aira', exact: true })).toHaveCount(1)
    await expect(steps).toHaveCount(0)
    // P1-7: skipping setup skips the getting-started checklist too.
    await expect(page.locator('[data-checklist]')).toHaveCount(0)
    await page.reload()
    await page.waitForSelector('text=Lab (simulator)')
    await expect(page.locator('[data-first-run]')).toHaveCount(0)
    await expect(page.locator('[data-checklist]')).toHaveCount(0)
    // The palette still brings it back.
    await page.keyboard.press(`${MOD}+K`)
    await page.keyboard.type('Show getting started')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-checklist]')).toContainText('Getting started')
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.describe('without an OS keychain (Linux without a keyring)', () => {
  test.use({ hopEnv: { NETAIRA_E2E_NO_KEYCHAIN: '1' } })

  test('every checklist step can be done in a session-only vault: 1/4 after the first connect is the same as with a keychain', async ({ hop }) => {
    const { page } = hop
    // The vault asks first: session only keeps secrets in memory until Netaira quits.
    await page.getByRole('button', { name: 'Session only' }).click()
    const steps = page.locator('[data-first-run]')
    await steps.getByRole('button', { name: 'Connect to core-sw1' }).click()
    const termText = termTextOf(page)
    await expect.poll(termText, { timeout: 20_000 }).toMatch(prompt)
    await showSessions(page)
    // Meet Aira comes first; Getting started follows once she is met.
    await page.getByRole('region', { name: 'Meet Aira' }).getByRole('button', { name: 'Done' }).click()
    const list = page.locator('[data-checklist]')
    await expect(list).toContainText('1 of 4')

    // The palette, then a run on the lab folder (the open tab is reused, dist-eos1 connects in the background).
    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill('#Lab')
    await page.getByRole('option', { name: /^Lab \(simulator\)/ }).click()
    await page.getByRole('option', { name: /Run a show command on these 5/ }).click()
    const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
    await dlg.getByLabel('Show command').fill('show version')
    await dlg.getByRole('button', { name: /^Preview/ }).click()
    await dlg.getByRole('button', { name: /^Run on/ }).click()
    await expect(dlg.getByTestId('multi-progress')).toHaveText('4 of 5 answered', { timeout: 30_000 })
    await page.keyboard.press('Escape')
    await expect(list).toContainText('3 of 4')

    // The assistant: a local model, one question.
    await page.keyboard.press(`${MOD}+I`)
    const setup = page.getByRole('form', { name: 'Connect a model' })
    await setup.getByRole('radio', { name: 'Ollama' }).click()
    await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
    await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
    await setup.getByRole('button', { name: 'Connect' }).click()
    const composer = page.getByPlaceholder(/Ask about core-sw1/)
    await composer.fill('is bgp up?')
    await composer.press('Enter')
    await expect(list).toContainText('4 of 4')
  })

  test('after a restart the session-only vault has a new key: the lab writes its login again, so background runs still log in', async () => {
    const env = { NETAIRA_E2E_NO_KEYCHAIN: '1' }
    const first = await launchNetaira({ env })
    try {
      await first.page.getByRole('button', { name: 'Session only' }).click()
      const steps = first.page.locator('[data-first-run]')
      await steps.getByRole('button', { name: 'Skip setup' }).click()
      await first.page.evaluate(() => window.netaira.lab!.start())
    } finally {
      await first.app.close()
    }
    const { app, page } = await launchNetaira({ env, dir: first.dir })
    try {
      // Session only was chosen last time: no question now, just a new key.
      // No tab is open: every device connects in the background with the stored login.
      await page.evaluate(() => window.netaira.lab!.start())
      await page.keyboard.press(`${MOD}+K`)
      await page.getByRole('combobox', { name: 'Command palette' }).fill('#Lab')
      await page.getByRole('option', { name: /^Lab \(simulator\)/ }).click()
      await page.getByRole('option', { name: /Run a show command on these 5/ }).click()
      const dlg = page.getByRole('dialog', { name: 'Run on many devices' })
      await dlg.getByLabel('Show command').fill('show version')
      await dlg.getByRole('button', { name: /^Preview/ }).click()
      await dlg.getByRole('button', { name: /^Run on/ }).click()
      for (const n of ['core-sw1', 'dist-eos1']) await expect(dlg.locator(`[role=option][data-target="${n}"]`)).toHaveAttribute('data-status', 'ok', { timeout: 30_000 })
    } finally {
      await app.close()
      rmSync(first.dir, { recursive: true, force: true })
    }
  })
})

test('first run: Ask Aira in step 3 opens her panel with the composer ready, and finishes the steps', async () => {
  const { app, page, dir } = await launchNetaira()
  try {
    const steps = page.locator('[data-first-run]')
    await expect(steps).toBeVisible()
    await steps.getByRole('button', { name: 'Skip', exact: true }).click()
    await expect(steps).toContainText('Step 3 of 3')
    await steps.getByRole('button', { name: 'Ask Aira' }).click()
    await expect(steps).toHaveCount(0)
    // Her panel opens with the composer focused; nothing was asked.
    await expect(page.locator('#ai textarea').first()).toBeFocused()
    await expect(page.locator('#ai textarea').first()).toHaveValue('')
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Meet Aira in the narrowest sidebar: both buttons are whole', async ({ hop }) => {
  const { app, page } = hop
  await sizeWindow(app, page, 900, 600)
  await hop.connect('core-sw1')
  await showSessions(page)
  const card = page.locator('[data-meet-aira-card]')
  await expect(card).toBeVisible()
  await page.waitForTimeout(400)
  const right = (await card.boundingBox())!
  for (const name of ['Ask Aira', 'Done']) {
    const b = (await card.getByRole('button', { name, exact: true }).boundingBox())!
    expect(b.x + b.width).toBeLessThanOrEqual(right.x + right.width - 4)
  }
})
