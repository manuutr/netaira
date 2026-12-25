import { axeCheck } from './support/axe'
import { expect, MOD, test, waitForWorkspace, type Netaira } from './fixtures'

/**
 * Ask Netaira (docs/design/SUMMON.md): the summon bar over the focused pane, its context chips, the
 * answer streaming in place (the panel stays closed), Insert typing a command at the prompt without
 * running it, Esc, and the same thread in the panel afterwards.
 */

async function useModel(hop: Netaira): Promise<void> {
  await hop.page.evaluate(
    (url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b', aiReadOnly: false }),
    hop.llm.ollama.url
  )
  await hop.page.reload()
  // Shortcuts are bound once the workspace is up; a key pressed before that is lost (macOS runner).
  await waitForWorkspace(hop.page)
}

test('summon: shortcut, chips, answer in place, Insert without running, Esc, same thread', async ({ hop }) => {
  const { page } = hop
  await useModel(hop)
  await hop.connect('core-sw1')
  await page.keyboard.type('show ip bgp sumary\r')
  await expect.poll(hop.termText).toMatch(/Invalid input/)

  hop.llm.ollama.script.push({ text: 'The command has a typo: "sumary".\n\nUse this instead:\n\n```cli\nshow ip bgp summary\n```' })

  // Opens with the shortcut, over the pane, with the input focused.
  await page.keyboard.press(`${MOD}+L`)
  const bar = page.getByRole('region', { name: 'Ask Aira' })
  await expect(bar).toBeVisible()
  const input = bar.getByRole('textbox', { name: 'Ask Aira' })
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('placeholder', 'Ask about core-sw1…')
  // The edge ring listens on the focused pane; it never takes a pointer event.
  await expect(page.locator('[data-pane-id] [data-summon-edge="listening"]')).toHaveCount(1)

  // Chips: the device (with mode and platform) and the last command, marked as an error.
  const chips = bar.getByRole('list', { name: 'Context' })
  await expect(chips.locator('[data-chip=device]')).toContainText('core-sw1')
  await expect(chips.locator('[data-chip=last]')).toHaveText(/Last: show ip bgp sumary \(error\)/)
  await axeCheck(page, 'summon bar')

  // Ask: the answer streams in the card under the bar; the panel stays closed.
  await input.fill('Why did that fail?')
  await input.press('Enter')
  const answer = bar.getByTestId('summon-answer')
  await expect(answer).toContainText('The command has a typo')
  await expect(page.getByRole('log', { name: 'Assistant conversation' })).toHaveCount(0)

  // What main sent the model: the attached block, framed as untrusted output, and the summon rules.
  const body = JSON.stringify(hop.llm.ollama.requests.filter((r) => r.path.includes('/api/chat')).at(-1)?.body ?? '')
  expect(body).toContain('show ip bgp sumary')
  expect(body).toContain('terminal_output')
  expect(body).toContain('summon bar')

  // The suggested command is a row: Insert, and Run (main's guard classified it as a read).
  const rows = bar.getByRole('list', { name: 'Suggested commands' })
  await expect(rows.getByRole('listitem')).toHaveCount(1)
  await expect(rows.getByRole('button', { name: 'Insert show ip bgp summary' })).toBeEnabled()
  await expect(rows.getByRole('button', { name: 'Run show ip bgp summary' })).toBeVisible()
  // The fence became the row: the answer text does not repeat it.
  await expect(answer).not.toContainText('show ip bgp summary')
  await axeCheck(page, 'summon answer')

  // Insert types it at the prompt without Enter: nothing runs.
  await rows.getByRole('button', { name: 'Insert show ip bgp summary' }).click()
  await expect(bar).toBeHidden()
  await expect.poll(hop.termText).toMatch(/core-sw1#show ip bgp summary\s*$/)
  await page.waitForTimeout(400)
  expect(await hop.termText()).toMatch(/core-sw1#show ip bgp summary\s*$/)
  // Clear the typed line for the next steps (Ctrl+U at the IOS prompt).
  await page.keyboard.press('Control+U')

  // Esc closes it and gives the keyboard back to the terminal.
  await page.keyboard.press(`${MOD}+L`)
  await expect(bar).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(bar).toBeHidden()
  await expect(page.locator('.xterm-helper-textarea').first()).toBeFocused()

  // The same thread is in the panel.
  await page.keyboard.press(`${MOD}+I`)
  const log = page.getByRole('log', { name: 'Assistant conversation' })
  await expect(log).toContainText('Why did that fail?')
  await expect(log).toContainText('The command has a typo')
})

test('summon: without a model, Connect a model opens the setup, with a tab and without', async ({ hop }) => {
  const { page } = hop
  const bar = page.getByRole('region', { name: 'Ask Aira' })
  const setup = page.getByRole('form', { name: 'Connect a model' })

  // No tab: the workspace chat's setup.
  await page.keyboard.press(`${MOD}+L`)
  await expect(bar).toBeVisible()
  await bar.getByRole('button', { name: 'Connect a model' }).click()
  await expect(bar).toBeHidden()
  await expect(setup).toBeVisible()
  await page.keyboard.press(`${MOD}+I`)
  await expect(setup).toBeHidden()

  // A tab: the device chat's setup.
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+L`)
  await expect(bar).toBeVisible()
  await bar.getByRole('button', { name: 'Connect a model' }).focus()
  await page.keyboard.press('Escape')
  await expect(bar).toBeHidden()
  await page.keyboard.press(`${MOD}+L`)
  await bar.getByRole('button', { name: 'Connect a model' }).click()
  await expect(setup).toBeVisible()
})

test('summon: without a tab it answers general questions; a click elsewhere closes an idle bar', async ({ hop }) => {
  const { page } = hop
  await useModel(hop)
  await page.keyboard.press(`${MOD}+L`)
  const bar = page.getByRole('region', { name: 'Ask Aira' })
  const input = bar.getByRole('textbox', { name: 'Ask Aira' })
  await expect(input).toHaveAttribute('placeholder', 'Ask Aira…')
  await expect(bar.getByRole('list', { name: 'Context' })).toHaveCount(0)
  await page.mouse.click(5, 300)
  await expect(input).toBeHidden()
})

test('summon: opens from the palette and the AI menu; Run keeps the keyboard in the bar', async ({ hop }) => {
  const { page } = hop
  await useModel(hop)
  await hop.connect('core-sw1')
  const bar = page.getByRole('region', { name: 'Ask Aira' })
  const input = bar.getByRole('textbox', { name: 'Ask Aira' })

  // The palette: the question goes to the bar, never to the device.
  await page.keyboard.press(`${MOD}+K`)
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  await palette.fill('>Ask Aira')
  await expect(page.getByRole('option', { name: /^Ask Aira/ }).first()).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(input).toBeFocused()

  hop.llm.ollama.script.push({ text: 'Check the clock first.\n\n```cli\nshow clock\n```' })
  await page.keyboard.type('What time does the device think it is?')
  await page.keyboard.press('Enter')
  await expect(bar.getByTestId('summon-answer')).toContainText('Check the clock first')
  expect(await hop.termText()).not.toMatch(/What time/)

  // Run: a read, by id through the guard; the keyboard stays in the bar, so Esc still works.
  const run = bar.getByRole('button', { name: 'Run show clock' })
  await run.click()
  await expect.poll(hop.termText).toMatch(/core-sw1#show clock/)
  await expect(input).toBeFocused()
  // Esc stops the run if it is still going, otherwise closes; once it has ended, Esc closes.
  await page.keyboard.press('Escape')
  await expect(bar.getByTestId('summon-status')).toHaveCount(0)
  if (await bar.isVisible()) await page.keyboard.press('Escape')
  await expect(bar).toBeHidden()

  // The AI menu (Windows and Linux draw it in the window).
  if (process.platform !== 'darwin') {
    await page.locator('[data-menubar]').getByRole('menuitem', { name: 'Aira', exact: true }).click()
    await page.locator('[data-menu-content] [data-command="ai.summon"]').click()
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(bar).toBeHidden()
  }
})

test('summon: with the panel open on the same conversation, the answer shows there only', async ({ hop }) => {
  const { page } = hop
  await useModel(hop)
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  const log = page.getByRole('log', { name: 'Assistant conversation' })
  await expect(composer.last()).toBeVisible()
  await page.locator('.xterm-helper-textarea').first().focus()
  hop.llm.ollama.script.push({ text: 'Two uplinks are up.' })
  await page.keyboard.press(`${MOD}+L`)
  const bar = page.getByRole('region', { name: 'Ask Aira' })
  await bar.getByRole('textbox', { name: 'Ask Aira' }).fill('which uplinks are up?')
  await page.keyboard.press('Enter')
  await expect(bar).toHaveCount(0)
  await expect(log).toContainText('Two uplinks are up.')
  await expect(page.getByText('Two uplinks are up.')).toHaveCount(1)
  await expect(composer).toBeFocused()
})
