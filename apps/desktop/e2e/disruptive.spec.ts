import type { Page } from '@playwright/test'
import type { AuditRow } from '../src/shared/types'
import { MOD, expect, sizeWindow, test, type Netaira } from './fixtures'

const SHOTS = process.env['NETAIRA_SHOTS']
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}

/** Connect a local model (the Ollama fake), with change proposals on or off. */
async function connectModel(hop: Netaira, readOnly: boolean) {
  const { page } = hop
  await page.evaluate((ro) => window.netaira.settings.update({ aiReadOnly: ro }), readOnly)
  await page.reload()
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await expect(composer).toBeVisible()
  return composer
}

const audit = (page: Page) => page.evaluate(() => (window as unknown as { netaira: { audit: { list: (n: number) => Promise<AuditRow[]> } } }).netaira.audit.list(50))

test('disruptive: a red card that runs only after the device hostname is typed', async ({ hop }) => {
  const { page } = hop
  hop.llm.ollama.script.push({ tools: [{ name: 'run_show_command', arguments: { command: 'clear ip bgp *', reason: 'reset the BGP sessions' } }] }, { text: 'BGP sessions were reset.' })
  const composer = await connectModel(hop, false)
  await composer.fill('reset bgp')
  await composer.press('Enter')

  const card = page.locator('[data-proposal="disruptive"]')
  await expect(card).toBeVisible()
  await expect(card.getByText(/^disruptive$/i)).toBeVisible()
  await expect(card.getByRole('list', { name: 'Why it is disruptive' })).toContainText('clear ip bgp *')
  const run = card.getByRole('button', { name: 'Run disruptive' })
  await expect(run).toBeDisabled()
  const confirm = card.getByRole('textbox', { name: 'Type core-sw1 to confirm' })
  // A small window: what it runs, the name to type and the button are on screen together.
  await sizeWindow(hop.app, page, 900, 600)
  await expect(confirm).toBeInViewport({ ratio: 1 })
  await expect(run).toBeInViewport({ ratio: 1 })
  await expect(card.getByTestId('unseen-lines')).toHaveCount(0)
  await expect.poll(() => confirm.evaluate((el) => { const b = el.getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === el })).toBe(true)
  await confirm.fill('core-sw2')
  await expect(run).toBeDisabled()
  await shot(page, 'disruptive-card')
  // Nothing was sent while the card waits.
  expect(await hop.termText()).not.toMatch(/clear ip bgp/)
  await confirm.fill('core-sw1')
  await expect(run).toBeEnabled()
  await run.click()
  await expect(page.getByText('BGP sessions were reset.')).toBeVisible()
  await expect.poll(hop.termText).toMatch(/core-sw1#clear ip bgp \*/)
  const row = (await audit(page)).find((r) => r.command === 'clear ip bgp *')!
  expect(row).toMatchObject({ kind: 'disruptive', decision: 'executed' })
  expect(row.approver).toBeTruthy()
})

test('disruptive: Enter after a list or dialog closes never runs it, with the hostname typed', async ({ hop }) => {
  const { page } = hop
  hop.llm.ollama.script.push({ tools: [{ name: 'run_show_command', arguments: { command: 'clear ip bgp *', reason: 'reset the BGP sessions' } }] }, { text: 'Not run.' })
  const composer = await connectModel(hop, false)
  await composer.fill('reset bgp')
  await composer.press('Enter')
  const card = page.locator('[data-proposal="disruptive"]')
  const run = card.getByRole('button', { name: 'Run disruptive' })
  const confirm = card.getByRole('textbox', { name: 'Type core-sw1 to confirm' })
  await confirm.fill('core-sw1')
  await expect(run).toBeEnabled()
  for (const from of [confirm, run])
    for (const [open, wait] of [['K', 0], ['P', 0], [',', 0], ['K', 400], ['P', 400], [',', 400]] as const) {
      await from.focus()
      await page.keyboard.press(`${MOD}+${open}`)
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.waitForTimeout(300)
      await page.keyboard.press('Escape')
      await page.waitForTimeout(wait)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(400)
      await expect(run, `${open} ${wait}`).toBeEnabled()
    }
  expect(await hop.termText()).not.toMatch(/clear ip bgp/)
})

test('disruptive: Edit, Paste goes into the hostname field, also when the clipboard answers late', async ({ hop }) => {
  test.skip(process.platform === 'darwin', 'macOS has its own menu bar')
  const { page } = hop
  hop.llm.ollama.script.push({ tools: [{ name: 'run_show_command', arguments: { command: 'clear ip bgp *', reason: 'reset the BGP sessions' } }] }, { text: 'Not run.' })
  const composer = await connectModel(hop, false)
  await composer.fill('reset bgp')
  await composer.press('Enter')
  const confirm = page.locator('[data-proposal="disruptive"]').getByRole('textbox', { name: 'Type core-sw1 to confirm' })
  await expect(confirm).toBeVisible()
  for (const ms of [0, 250]) {
    await page.evaluate((late) => {
      const c = (window as unknown as { __netairaTest: { clipboard: { set(t: string): void; slow(ms: number): void } } }).__netairaTest.clipboard
      c.set('pasted-name')
      c.slow(late)
    }, ms)
    await expect(page.locator('[data-menu-content]')).toHaveCount(0)
    await confirm.fill('')
    await confirm.focus()
    await page.getByRole('menubar').getByRole('menuitem', { name: 'Edit', exact: true }).click()
    await expect(page.locator('[data-menu-content]')).toBeVisible()
    await page.locator('[data-menu-content] [data-command="edit.paste"]').click()
    await expect(confirm, `${ms} ms`).toHaveValue('pasted-name')
    expect(await hop.termText()).not.toMatch(/pasted-name/)
  }
})

test('disruptive: read-only mode refuses it without a card', async ({ hop }) => {
  const { page } = hop
  hop.llm.ollama.script.push({ tools: [{ name: 'run_show_command', arguments: { command: 'clear ip bgp *', reason: 'reset' } }] }, { text: 'Refused, as expected.' })
  const composer = await connectModel(hop, true)
  await composer.fill('reset bgp')
  await composer.press('Enter')
  await expect(page.getByText('Refused, as expected.')).toBeVisible()
  await expect(page.locator('[data-proposal]')).toHaveCount(0)
  expect(await hop.termText()).not.toMatch(/clear ip bgp/)
  expect((await audit(page)).find((r) => r.command === 'clear ip bgp *')).toMatchObject({ kind: 'disruptive', decision: 'refused' })
})

test('disruptive: a long change runs only once its last line has been scrolled into view', async ({ hop }) => {
  const { page } = hop
  const commands = Array.from({ length: 12 }, (_, i) => [`interface Gi1/0/${i + 1}`, 'shutdown']).flat()
  hop.llm.ollama.script.push({ tools: [{ name: 'propose_config_change', arguments: { commands, rationale: 'close the ports', rollback: commands.map((c) => (c === 'shutdown' ? 'no shutdown' : c)), verify: [{ command: 'show interfaces status', expect: 'disabled' }] } }] }, { text: 'Done.' })
  const composer = await connectModel(hop, false)
  await sizeWindow(hop.app, page, 900, 600)
  await composer.fill('close the ports')
  await composer.press('Enter')
  const card = page.locator('[data-proposal="disruptive"]')
  const run = card.getByRole('button', { name: 'Run disruptive' })
  const confirm = card.getByRole('textbox', { name: 'Type core-sw1 to confirm' })
  await expect(card).toHaveAttribute('data-armed', 'true', { timeout: 8000 })
  await expect(card.getByTestId('unseen-lines')).toBeVisible()
  await confirm.fill('core-sw1')
  await expect(run).toBeDisabled()
  await confirm.press('Enter')
  await page.waitForTimeout(300)
  await expect(card).toHaveAttribute('data-state', 'pending')
  expect(await hop.termText()).not.toMatch(/configure terminal/)
  // The panel closed and opened again goes to the bottom by itself, past the lines: that is not reading them.
  await card.evaluate((c) => { const log = c.closest('[role=log]')!; log.scrollTop = log.scrollHeight })
  const past = await card.evaluate((c) => [...c.querySelectorAll('[data-line]')].at(-1)!.getBoundingClientRect().bottom <= c.closest('[role=log]')!.getBoundingClientRect().top)
  expect(past).toBe(true)
  await expect(card.getByText('Scroll up to read the change.')).toBeVisible()
  await expect(run).toBeDisabled()
  await card.evaluate((c) => c.scrollIntoView({ block: 'start' }))
  await expect(card.getByTestId('unseen-lines')).toBeVisible()
  await expect(run).toBeDisabled()

  // Typing the name and tabbing to the buttons move nothing: only the user scrolls the change.
  await confirm.fill('')
  const top = () => card.evaluate((c) => c.closest('[role=log]')!.scrollTop)
  const still = await top()
  await confirm.click()
  await confirm.pressSequentially('core-sw1')
  await page.keyboard.press('Tab')
  await page.waitForTimeout(300)
  expect(await top()).toBe(still)
  await expect(run).toBeDisabled()

  // An answer that grows below the card pushes it off the top: still not read.
  await card.evaluate((c) => {
    const log = c.closest<HTMLElement>('[role=log]')!
    const pad = document.createElement('div')
    pad.id = 'tmp-below'
    pad.style.height = '1500px'
    log.append(pad)
    log.scrollTop = log.scrollHeight
  })
  await page.waitForTimeout(300)
  await page.evaluate(() => document.getElementById('tmp-below')!.remove())
  await card.evaluate((c) => c.scrollIntoView({ block: 'start' }))
  await expect(card.getByTestId('unseen-lines')).toBeVisible()
  await expect(run).toBeDisabled()

  // Page Down leaves no line unread behind the bar.
  await confirm.focus()
  const view = () => card.evaluate((c) => { const log = c.closest('[role=log]')!; return { at: log.scrollTop, room: c.querySelector('[data-testid=proposal-actions]')!.getBoundingClientRect().top - log.getBoundingClientRect().top } })
  const before = await view()
  await page.keyboard.press('PageDown')
  await page.waitForTimeout(600)
  const moved = (await view()).at - before.at
  expect(moved).toBeGreaterThan(0)
  expect(moved).toBeLessThanOrEqual(before.room)
  await card.evaluate((c) => c.scrollIntoView({ block: 'start' }))
  // Space on the card pages the same way; on a line's checkbox it ticks and moves nothing.
  const from = await view()
  await card.evaluate((c: HTMLElement) => c.focus({ preventScroll: true }))
  await page.keyboard.press('Space')
  await page.waitForTimeout(600)
  const spaced = (await view()).at - from.at
  expect(spaced).toBeGreaterThan(0)
  expect(spaced).toBeLessThanOrEqual(from.room)
  const box = card.getByRole('checkbox').first()
  await box.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }))
  const held = (await view()).at
  const was = await box.isChecked()
  await page.keyboard.press('Space')
  await expect(box).toBeChecked({ checked: !was })
  expect((await view()).at).toBe(held)
  await page.keyboard.press('Space')
  await expect(box).toBeChecked({ checked: was })
  await card.evaluate((c) => c.scrollIntoView({ block: 'start' }))

  // In small steps: Run turns on only when the bar no longer covers any of the last line.
  const step = () => card.evaluate(async (c) => {
    const log = c.closest('[role=log]')!
    log.scrollTop += 5
    await new Promise((r) => setTimeout(r, 60))
    const on = ![...c.querySelectorAll<HTMLButtonElement>('[data-testid=proposal-actions] button')].find((b) => b.textContent!.includes('Run disruptive'))!.disabled
    return { on, covered: [...c.querySelectorAll('[data-line]')].at(-1)!.getBoundingClientRect().bottom - c.querySelector('[data-testid=proposal-actions]')!.getBoundingClientRect().top }
  })
  await card.locator('[data-line]').last().evaluate((el) => { const log = el.closest('[role=log]')!; log.scrollTop += el.getBoundingClientRect().top - log.getBoundingClientRect().bottom })
  let at = await step()
  expect(at.on).toBe(false)
  for (let i = 0; i < 80 && !at.on; i++) at = await step()
  expect(at.on).toBe(true)
  expect(at.covered).toBeLessThanOrEqual(1)
  await expect(run).toBeEnabled()
  // Read once is enough: back at the top, where the reasons are, it still runs.
  await card.evaluate((c) => c.scrollIntoView({ block: 'start' }))
  await expect(card.getByTestId('unseen-lines')).toBeVisible()
  await expect(run).toBeEnabled()
  await card.getByRole('button', { name: 'Reject' }).click()
})

test('a change with a line unticked: the hint under it never flickers, wherever the view rests', async ({ hop }) => {
  const { page } = hop
  const commands = ['interface Gi1/0/2', ...Array.from({ length: 11 }, (_, i) => `description E2E-${i}`)]
  hop.llm.ollama.script.push({ tools: [{ name: 'propose_config_change', arguments: { commands, rationale: 'label the port', rollback: ['interface Gi1/0/2', 'no description'], verify: [{ command: 'show interfaces status', expect: 'E2E' }] } }] }, { text: 'Done.' })
  const composer = await connectModel(hop, false)
  await sizeWindow(hop.app, page, 900, 600)
  await composer.fill('label the port')
  await composer.press('Enter')
  const card = page.locator('[data-proposal="config"]')
  await expect(card).toHaveAttribute('data-armed', 'true', { timeout: 8000 })
  await card.getByRole('checkbox').last().click()
  const flips = await card.evaluate(async (c) => {
    const log = c.closest('[role=log]')!
    const last = [...c.querySelectorAll('[data-line]')].at(-1)!
    const bar = c.querySelector<HTMLElement>('[data-testid=proposal-actions]')!
    log.scrollTop += last.getBoundingClientRect().bottom - bar.getBoundingClientRect().top - 30
    let most = 0
    const heights = new Set<number>()
    for (let i = 0; i < 30; i++) {
      log.scrollTop += 2
      await new Promise((r) => setTimeout(r, 60))
      let n = 0
      const o = new MutationObserver(() => n++)
      o.observe(bar, { subtree: true, childList: true, characterData: true })
      for (let k = 0; k < 6; k++) { await new Promise((r) => setTimeout(r, 16)); heights.add(bar.offsetHeight) }
      o.disconnect()
      most = Math.max(most, n)
    }
    return { most, heights: [...heights] }
  })
  expect(flips.most).toBeLessThanOrEqual(1)
  expect(flips.heights).toHaveLength(1)
})
