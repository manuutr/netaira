import { axeCheck } from './support/axe'
import { MOD, expect, test } from './fixtures'

/**
 * Citations: inline code in an answer that is a line of this session's output links back to the
 * terminal; Show in terminal scrolls there and selects the line. Other code stays plain.
 */
test('a quoted output line in an answer jumps to the terminal line', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show ip interface brief\r')
  await expect.poll(hop.termText).toMatch(/GigabitEthernet1\/0\/2\s+10\.0\.0\.1/)
  // Push the line out of view, so the jump has to scroll.
  for (let i = 0; i < 3; i++) {
    await page.keyboard.type('show running-config\r')
    await expect.poll(async () => ((await hop.termText()).match(/core-sw1#\s*show running-config/g) ?? []).length).toBe(i + 1)
    await expect.poll(hop.termText).toMatch(/--More--\s*$/)
    await page.keyboard.press('q')
    await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  }

  hop.llm.ollama.script.push({ text: 'Gi1/0/2 is up: `GigabitEthernet1/0/2   10.0.0.1` in the table. Try `show interfaces counters errors` next.' })
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await composer.fill('is Gi1/0/2 up?')
  await composer.press('Enter')

  const cite = page.locator('[data-cite]')
  await expect(cite).toHaveCount(1)
  await expect(cite).toHaveText('GigabitEthernet1/0/2   10.0.0.1')
  // A command that never ran here stays plain code.
  await expect(page.locator('[data-entry="assistant"] code', { hasText: 'show interfaces counters errors' })).toBeVisible()

  await cite.click()
  // The terminal selects the cited line and scrolls it into view.
  const term = () => page.evaluate(() => {
    const t = (window as unknown as { __netairaTest: { raw(): { getSelection(): string; buffer: { active: { viewportY: number } }; rows: number; getSelectionPosition(): { start: { y: number } } | undefined } | null } }).__netairaTest.raw()
    if (!t) return null
    const pos = t.getSelectionPosition()
    return { text: t.getSelection(), row: pos?.start.y ?? -1, top: t.buffer.active.viewportY, rows: t.rows }
  })
  await expect.poll(async () => (await term())?.text ?? '').toMatch(/GigabitEthernet1\/0\/2\s+10\.0\.0\.1/)
  await expect.poll(async () => { const t = (await term())!; return t.row >= t.top && t.row < t.top + t.rows }).toBe(true)
})

test('a line of a fenced code block that is in the terminal links back to it', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show ip interface brief\r')
  await expect.poll(hop.termText).toMatch(/GigabitEthernet1\/0\/2\s+10\.0\.0\.1/)

  // The second line is in the terminal only mid-row ("administratively down"): a block line links
  // only from the start of a row. The third was never printed.
  hop.llm.ollama.script.push({ text: 'From the table:\n\n```\nGigabitEthernet1/0/2   10.0.0.1\nadministratively down\ninterface Loopback99 shutdown\n```\n' })
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await composer.fill('which ip is on Gi1/0/2?')
  await composer.press('Enter')

  const block = page.locator('[data-entry="assistant"] pre')
  // The quoted row links; a line the device never printed stays text, and the block reads the same.
  await expect(block.locator('[data-cite]')).toHaveText('GigabitEthernet1/0/2   10.0.0.1')
  await expect(block).toHaveText('GigabitEthernet1/0/2   10.0.0.1\nadministratively down\ninterface Loopback99 shutdown')
  await axeCheck(page, 'assistant answer with a cited code block line')
  // Dragging across the link to copy part of it selects text; it does not follow the link.
  const link = block.locator('[data-cite]')
  // Start from no terminal selection, so what is checked below can only come from this drag (a slow
  // Windows runner left one from the click into the terminal: "·\nGig", not a whole cited row).
  await page.evaluate(() => (window as unknown as { __netairaTest: { raw(): { clearSelection(): void } | null } }).__netairaTest.raw()?.clearSelection())
  const box = (await link.boundingBox())!
  // From a whole pixel, as a mouse: between a letter's middle and the next pixel Chromium selects nothing.
  await page.mouse.move(Math.floor(box.x) + 4, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toContain('10.0.0')
  // The reveal would land a frame later: give it time before checking that it did not happen.
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => (window as unknown as { __netairaTest: { selection(): string } }).__netairaTest.selection())).toBe('')
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
  await link.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __netairaTest: { raw(): { getSelection(): string } | null } }).__netairaTest.raw()?.getSelection() ?? '')).toMatch(/GigabitEthernet1\/0\/2\s+10\.0\.0\.1/)
})

test('a quote in a workspace answer links to the terminal that printed it, in another tab', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show ip interface brief\r')
  await expect.poll(hop.termText).toMatch(/GigabitEthernet1\/0\/2\s+10\.0\.0\.1/)
  await hop.connect('dist-eos1')
  await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/dist-eos1/)

  hop.llm.ollama.script.push({ text: 'core-sw1 has it: `GigabitEthernet1/0/2   10.0.0.1`.' })
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByPlaceholder(/Ask about dist-eos1/)).toBeVisible()
  await page.getByRole('radiogroup', { name: 'Assistant conversation scope' }).getByRole('radio', { name: 'Workspace' }).click()
  const field = page.getByRole('textbox', { name: 'Workspace question' })
  await field.fill('where is 10.0.0.1?')
  await field.press('Enter')

  const cite = page.getByRole('log', { name: 'Workspace messages' }).locator('[data-cite]')
  await expect(cite).toHaveText('GigabitEthernet1/0/2   10.0.0.1')
  await cite.click()
  // core-sw1's tab comes forward with the line selected.
  await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/core-sw1/)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __netairaTest: { selection(): string } }).__netairaTest.selection())).toMatch(/GigabitEthernet1\/0\/2\s+10\.0\.0\.1/)
})
