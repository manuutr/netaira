import type { Page } from '@playwright/test'
import { expect, MOD, test } from './fixtures'

const setClipboard = (page: Page, text: string) =>
  page.evaluate((t) => (window as unknown as { __netairaTest: { clipboard: { set: (t: string) => void } } }).__netairaTest.clipboard.set(t), text)
const clip = (page: Page) => page.evaluate(() => (window as unknown as { __netairaTest: { clipboard: { get: () => string } } }).__netairaTest.clipboard.get())
const focusTerm = async (page: Page) => page.locator('.xterm-helper-textarea').first().focus()

test('a paste written for another device says so and needs an explicit choice', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await setClipboard(page, 'hostname dist-eos1\ninterface Ethernet1\n')
  await page.keyboard.press('Control+Shift+V')
  const ask = page.getByRole('dialog', { name: 'Paste 2 lines into core-sw1?' })
  await expect(ask.getByTestId('confirm-alert')).toHaveText('This looks like config for dist-eos1; you are on core-sw1.')
  // The title has the count; the lines carry their tags: no sentence repeats either. Config lines at
  // an exec prompt get the one caveat that applies (round 3).
  await expect(ask.getByTestId('confirm-note')).toHaveText("You're at exec; these lines need configure terminal.")
  await expect(ask).not.toContainText('Each line is sent as a command')
  // Enter does not paste: Cancel has focus; the confirm names the device it goes to.
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await expect(ask.getByRole('button', { name: 'Paste into core-sw1 anyway' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ask).toBeHidden()
  expect(await hop.termText()).not.toContain('hostname dist-eos1')
  // Config that names this device pastes as usual.
  await setClipboard(page, 'core-sw1#show clock\nshow users\n')
  await page.keyboard.press('Control+Shift+V')
  const ok = page.getByRole('dialog', { name: 'Paste 2 lines into core-sw1?' })
  await expect(ok).toBeVisible()
  await expect(ok.getByTestId('confirm-alert')).toHaveCount(0)
  await ok.getByRole('button', { name: 'Cancel' }).click()
})

test('Ctrl+Shift+V pastes once: the browser does not paste the same text again', async ({ hop }) => {
  test.skip(process.platform === 'darwin', 'macOS pastes with ⌘V, through the native event only')
  const { page } = hop
  await hop.connect('core-sw1')
  // A native paste would read the real clipboard: counted here and swallowed, never sent.
  await page.evaluate(() => {
    const w = window as unknown as { __nativePastes: number }
    w.__nativePastes = 0
    window.addEventListener('paste', (e) => {
      w.__nativePastes++
      e.preventDefault()
      e.stopImmediatePropagation()
    }, true)
  })
  await setClipboard(page, 'show clock')
  await page.keyboard.press('Control+Shift+V')
  await expect.poll(hop.termText).toMatch(/core-sw1#show clock\s*$/)
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => (window as unknown as { __nativePastes: number }).__nativePastes)).toBe(0)
  expect((await hop.termText()).match(/show clock/g)).toHaveLength(1)
})

test('a paced paste stops at the first line the device rejects and names it', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.evaluate(() => window.netaira.settings.update({ pasteLineDelayMs: 600 }))
  await setClipboard(page, 'show clock\nshow bogus-thing\nshow users\nshow history\n')
  await page.keyboard.press('Control+Shift+V')
  const ask = page.getByRole('dialog', { name: 'Paste 4 lines into core-sw1?' })
  await ask.getByRole('button', { name: 'Paste' }).click()
  await focusTerm(page)
  await expect.poll(hop.termText, { timeout: 15_000 }).toMatch(/Paste stopped at line 2 \(show bogus-thing\): % Invalid input/)
  await page.waitForTimeout(1500)
  expect(await hop.termText()).not.toMatch(/show users|show history/)
})

test('running ≠ startup: unsaved after config, cleared by a confirmed write; closing asks with Save first', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  const strip = page.locator('[data-connection-strip]')
  await page.keyboard.type('configure terminal\r', { delay: 15 })
  await expect(strip.locator('[data-strip-mode]')).toHaveText('config')
  await expect(strip.locator('[data-unsaved]')).toHaveCount(0)
  await page.keyboard.type('interface gi1/0/3\r', { delay: 15 })
  // Moving into a sub-mode changes nothing; a rejected line changes nothing.
  await expect(strip.locator('[data-strip-mode]')).toHaveText('config-if')
  await page.keyboard.type('descriptionn x\r', { delay: 15 })
  await expect.poll(hop.termText).toMatch(/% Invalid input[\s\S]*\(config-if\)#\s*$/)
  await page.waitForTimeout(300)
  await expect(strip.locator('[data-unsaved]')).toHaveCount(0)
  await page.keyboard.type('description modes-test\r', { delay: 15 })
  await expect(strip.locator('[data-unsaved]')).toBeVisible()
  await page.keyboard.type('end\r', { delay: 15 })
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  // Out of config mode as far as the app knows too, or closing asks about that instead.
  await expect(strip.locator('[data-strip-mode]')).toHaveCount(0)
  await expect(page.locator('[role=tab] [data-unsaved]').first()).toBeVisible()
  // The same marker, with the same words, in Open connections and the session tree (round 3).
  for (const where of ['[data-open-connections]', '#session-tree']) await expect(page.locator(`${where} [data-unsaved]`).first()).toHaveAttribute('aria-label', 'Unsaved: running config differs from startup')
  // Closing asks, with Save first: it keeps the tab and types the save for you to send.
  await page.keyboard.press(`${MOD}+W`)
  const ask = page.getByRole('dialog', { name: 'Close core-sw1?' })
  await expect(ask).toContainText('not saved to startup')
  await ask.getByRole('button', { name: 'Save first' }).click()
  await expect.poll(hop.termText).toMatch(/core-sw1#write memory$/)
  await expect(strip.locator('[data-unsaved]')).toBeVisible()
  await focusTerm(page)
  await page.keyboard.press('Enter')
  await expect.poll(hop.termText).toMatch(/\[OK\][\s\S]*core-sw1#\s*$/)
  await expect(strip.locator('[data-unsaved]')).toHaveCount(0)
})

test('copy as config strips prompts and the pager; interface names expand', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show running-config interface GigabitEthernet1/0/2\r', { delay: 10 })
  await expect.poll(hop.termText).toMatch(/end[\s\S]*core-sw1#\s*$/)
  await expect.poll(() => page.evaluate(() => (window as unknown as { __netairaTest: { blocks: () => { command: string }[] } }).__netairaTest.blocks().map((b) => b.command))).toEqual(['show running-config interface GigabitEthernet1/0/2'])
  await page.keyboard.press(`${MOD}+ArrowUp`)
  await expect(page.getByTestId('block-toolbar')).toBeVisible()
  const rail = (await page.getByTestId('block-rail').boundingBox())!
  const screen = (await page.locator('.xterm-screen').first().boundingBox())!
  await page.mouse.click(screen.x + 40, rail.y + Math.min(rail.height / 2, 30), { button: 'right' })
  // The selection's item is first (disabled with no selection); the block's is under its command.
  await page.getByRole('menuitem', { name: 'Copy as config' }).last().click()
  await expect.poll(() => clip(page)).toMatch(/^!?\n?interface GigabitEthernet1\/0\/2\n/m)
  const copied = await clip(page)
  expect(copied).not.toMatch(/core-sw1#|Building configuration|Current configuration|--More--/)
})

test('an abbreviated interface shows its full name on hover; Mod+click offers Copy full name', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('show interfaces status\r', { delay: 10 })
  await expect.poll(hop.termText).toMatch(/Gi1\/0\/1[\s\S]*core-sw1#\s*$/)
  const point = await page.evaluate(() => {
    const term = (window as unknown as { __netairaTest: { raw: () => import('@xterm/xterm').Terminal } }).__netairaTest.raw()
    const buffer = term.buffer.active
    const rect = term.element!.querySelector('.xterm-screen')!.getBoundingClientRect()
    for (let y = 0; y < term.rows; y++) {
      const text = buffer.getLine(buffer.viewportY + y)?.translateToString(true) ?? ''
      const x = text.indexOf('Gi1/0/1 ')
      if (x >= 0) return { x: rect.left + (x + 2.5) * rect.width / term.cols, y: rect.top + (y + 0.5) * rect.height / term.rows }
    }
    throw new Error('Gi1/0/1 is outside the viewport')
  })
  await page.mouse.move(point.x, point.y)
  await expect(page.locator('.hop-link-tip')).toHaveText('GigabitEthernet1/0/1')
  await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control')
  await page.mouse.click(point.x, point.y)
  await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control')
  // Round 3: a popover anchored where the name was clicked, not a centred dialog.
  const dialog = page.getByRole('dialog', { name: 'Interface Gi1/0/1' })
  await expect(dialog).toContainText('GigabitEthernet1/0/1')
  // A31: the hover tip is not drawn over the popover while it is open, even with the pointer still on the name.
  await page.mouse.move(point.x + 1, point.y)
  await expect(page.locator('.hop-link-tip')).toBeHidden()
  const box = (await dialog.boundingBox())!
  expect(Math.abs(box.x - point.x)).toBeLessThan(40)
  expect(box.y).toBeGreaterThan(point.y - 4)
  expect(box.y - point.y).toBeLessThan(40)
  await dialog.getByRole('button', { name: 'Copy full name' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => clip(page)).toBe('GigabitEthernet1/0/1')
  await page.mouse.move(2, 2)
  await expect(page.locator('.hop-link-tip')).toBeHidden()
})

test('a ping past 5 s on IOS says how to stop it, and Ctrl+Shift+6 stops it', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('ping 10.0.0.2 repeat 200\r', { delay: 10 })
  const hint = page.locator('[data-connection-strip] [data-break-hint]')
  await expect(hint).toBeVisible({ timeout: 10_000 })
  await expect(hint).toContainText('to stop')
  // The strip names the verb only, never a target cut inside its address ("ping 10.").
  await expect(page.getByText('ping …', { exact: true })).toBeVisible()
  await page.keyboard.press('Control+Shift+6')
  await expect.poll(hop.termText, { timeout: 5000 }).toMatch(/Success rate[\s\S]*core-sw1#\s*$/)
  await expect(hint).toBeHidden()
  // The break key stopped it: fewer than the 200 asked for went out.
  const sent = Number(/Success rate is \d+ percent \(\d+\/(\d+)\)/.exec(await hop.termText())?.[1])
  expect(sent).toBeGreaterThan(0)
  expect(sent).toBeLessThan(200)
})

test('a pasted change marks the session unsaved too', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await setClipboard(page, 'configure terminal\ninterface GigabitEthernet1/0/3\nshutdown\nend\n')
  await page.keyboard.press('Control+Shift+V')
  const ask = page.getByRole('dialog', { name: 'Paste 4 lines into core-sw1?' })
  await ask.getByRole('button', { name: 'Paste' }).click()
  await expect.poll(hop.termText).toMatch(/\(config-if\)#end\s*core-sw1#\s*$/)
  await expect(page.locator('[data-connection-strip] [data-unsaved]')).toBeVisible()
})
