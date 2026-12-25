import { expect, MOD, test, waitForWorkspace } from './fixtures'

/**
 * The palette as the hub (Track C): with nothing typed, Suggested, Open connections, then Sessions;
 * an open device is listed once and picking it focuses its tab (G1); typing ranks devices and
 * commands together; a question offers "Ask Aira", which only drafts it in the Ask Aira bar.
 */
test('palette: open devices listed once and focused, one ranked list, Ask Aira drafts without sending', async ({ hop }) => {
  const { page } = hop
  const asked: string[] = []
  await page.evaluate(
    (url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b' }),
    hop.llm.ollama.url
  )
  hop.llm.ollama.route.fn = (body) => {
    asked.push(JSON.stringify(body))
    return { text: 'ok' }
  }
  await page.reload()
  await hop.connect('core-sw1')
  const tabsBefore = await page.evaluate(() => document.querySelectorAll('[data-pane-id]').length)

  await page.keyboard.press(`${MOD}+K`)
  const input = page.getByRole('combobox', { name: 'Command palette' })
  const list = page.locator('[cmdk-list]')
  const headings = list.locator('[cmdk-group-heading]')
  await expect(headings.nth(0)).toHaveText('Suggested')
  await expect(headings.nth(1)).toHaveText('Open connections')
  await expect(headings.nth(2)).toHaveText('Sessions')
  // core-sw1 is open: it is under Open connections only.
  await expect(list.locator('[cmdk-group]', { hasText: 'Sessions' }).getByRole('option', { name: /^core-sw1 \d/ })).toHaveCount(0)
  await expect(list.locator('[cmdk-group]', { hasText: 'Sessions' }).getByRole('option', { name: /dist-eos1/ })).toHaveCount(1)

  // Typing: one ranked list. The open device appears once and Enter focuses its tab.
  await input.fill('core-sw1')
  await expect(headings.first()).toHaveText('Results')
  await expect(page.getByRole('option', { name: /core-sw1 Open$/ })).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(input).toHaveCount(0)
  expect(await page.evaluate(() => document.querySelectorAll('[data-pane-id]').length)).toBe(tabsBefore)

  // An exact command title: the command is first and Ask Aira last, so Enter runs the command.
  const toggle = page.getByRole('button', { name: 'Toggle Aira' })
  const shown = await toggle.getAttribute('aria-pressed')
  // The toggle says what it will do: Hide Aira while her panel is open, Show Aira otherwise.
  const title = shown === 'true' ? 'Hide Aira' : 'Show Aira'
  await page.keyboard.press(`${MOD}+K`)
  await input.fill(title)
  const options = list.getByRole('option')
  await expect(options.first()).toHaveAccessibleName(new RegExp(`^${title}`))
  await expect(options.last()).toHaveAccessibleName(`Ask Aira: “${title}”`)
  await page.keyboard.press('Enter')
  await expect(input).toHaveCount(0)
  // The command ran (her panel toggled); no question was drafted.
  await expect(toggle).toHaveAttribute('aria-pressed', shown === 'true' ? 'false' : 'true')
  await expect(page.getByRole('region', { name: 'Ask Aira' })).toHaveCount(0)

  // A question: Ask Aira is offered last; it drafts the question in the bar and sends nothing.
  await page.keyboard.press(`${MOD}+K`)
  await input.fill('why is the bgp neighbor flapping')
  const askRow = page.getByRole('option', { name: 'Ask Aira: “why is the bgp neighbor flapping”' })
  await expect(askRow).toBeVisible()
  await askRow.click()
  const bar = page.getByRole('region', { name: 'Ask Aira' })
  await expect(bar.getByRole('textbox', { name: 'Ask Aira' })).toHaveValue('why is the bgp neighbor flapping')
  await page.waitForTimeout(500)
  expect(asked).toEqual([])
  expect(await hop.termText()).not.toMatch(/flapping/)
  await page.keyboard.press('Escape')

  // No match in a prefixed mode: one line and one action.
  await page.keyboard.press(`${MOD}+K`)
  await input.fill('>qqqzzz')
  await expect(page.locator('[cmdk-empty]')).toContainText('Nothing matches.')
  await page.locator('[cmdk-empty]').getByRole('button', { name: 'Clear search' }).click()
  await expect(input).toHaveValue('>')
})

test('the palette loosens read-only only through the status bar confirm (G10)', async ({ hop }) => {
  const { page } = hop
  const readOnly = () => page.evaluate(async () => (await window.netaira.settings.get()).aiReadOnly)
  await page.keyboard.press(`${MOD}+K`)
  const input = page.getByRole('combobox', { name: 'Command palette' })
  await input.fill('read-only')
  await page.getByRole('option', { name: /Turn read-only mode off/ }).click()
  const ask = page.getByTestId('read-only-confirm')
  await expect(ask).toBeVisible()
  expect(await readOnly()).toBe(true)
  await ask.getByRole('button', { name: 'Allow changes' }).click()
  await expect.poll(readOnly).toBe(false)
  // Tightening from the palette is one step, no question.
  await page.keyboard.press(`${MOD}+K`)
  await input.fill('read-only')
  await page.getByRole('option', { name: /Turn read-only mode on/ }).click()
  await expect.poll(readOnly).toBe(true)
  await expect(ask).toHaveCount(0)
})

test('running a command fades a still copy of the palette; the dialog it opens keeps Escape', async ({ hop }) => {
  const { page } = hop
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Shortcuts are bound once the workspace is up (a key pressed before that is lost on macOS).
  await waitForWorkspace(page)
  await page.keyboard.press(`${MOD}+K`)
  await expect(page.locator('[data-command-surface]')).toBeVisible()
  await page.keyboard.type('Backup schedules')
  await page.keyboard.press('Enter')
  // The palette itself is gone at once; a copy fades: inert, hidden from assistive tech, no ids.
  await expect(page.locator('[data-command-surface]')).toHaveCount(0)
  const copy = page.locator('[data-command-exit]')
  const seen = await copy.evaluate((el) => ({ inert: (el as HTMLElement).inert, hidden: el.getAttribute('aria-hidden'), ids: el.querySelectorAll('[id]').length + (el.id ? 1 : 0) })).catch(() => null)
  if (seen) expect(seen).toEqual({ inert: true, hidden: 'true', ids: 0 })
  await expect(copy).toHaveCount(0)
  // The command's dialog has the keyboard: Escape closes it, not a palette that is already gone.
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})
