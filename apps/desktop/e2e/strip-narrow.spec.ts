import type { Page } from '@playwright/test'
import { MOD, expect, test, showSessions, treeRow } from './fixtures'

/** 180 px is the narrowest a pane gets. */
const WIDTHS = [180, 200, 230, 260, 300, 420, 505, 530, 560, 700]

const strip = (page: Page) => page.locator('[data-connection-strip]').first()

/** The session points elsewhere now: its open tab has the "old address" chip. */
async function moveSession(page: Page): Promise<void> {
  await showSessions(page)
  await treeRow(page, 'core-sw1').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit…', exact: true }).click()
  const form = page.getByRole('dialog', { name: /Edit core-sw1/ })
  await form.getByLabel('Host', { exact: true }).fill('10.9.9.9')
  await form.getByRole('button', { name: /^Save/ }).first().click()
  await expect(form).toHaveCount(0)
  await expect(page.locator('[data-edited-since]')).toBeVisible()
}

async function setWindow(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('change window')
  await page.getByRole('option', { name: /Set a change window/ }).first().click()
  const dlg = page.getByRole('dialog', { name: /Change window on/ })
  await dlg.getByRole('button', { name: 'Set' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('[data-decide-by]')).toBeVisible()
}

/** At this pane width: nothing overlaps or leaves the strip, both ways on are there; says whether the headline is whole. */
async function fits(page: Page, w: number): Promise<boolean> {
  await page.locator('[data-terminal-area]').evaluate((el, w) => (el.style.width = `${w}px`), w)
  await page.waitForTimeout(80)
  const r = await strip(page).evaluate((el) => {
    const box = el.getBoundingClientRect()
    const items = [...el.querySelectorAll<HTMLElement>('strong, [data-edited-since], button')].filter((e) => e.offsetWidth).map((e) => {
      const b = e.getBoundingClientRect()
      return { n: (e.getAttribute('aria-label') ?? e.innerText).slice(0, 14), x: Math.round(b.x - box.x), r: Math.round(b.right - box.x) }
    })
    const head = el.querySelector('strong')!
    return { over: items.some((i, k) => k > 0 && i.x < items[k - 1]!.r - 0.5), out: items.some((i) => i.r > box.width + 0.5), items, whole: head.scrollWidth <= head.clientWidth }
  })
  const said = `${w} px: ${JSON.stringify(r.items)}`
  expect({ over: r.over, out: r.out }, said).toEqual({ over: false, out: false })
  expect(r.items.map((i) => i.n), said).toEqual(expect.arrayContaining([expect.stringMatching(/^Reconnect/), 'Close']))
  // Edit session is given up only in the very narrowest.
  expect(r.items.some((i) => i.n.startsWith('Edit')), said).toBe(w > 230)
  return r.whole
}

/** A connection that is down, on a session edited since, with a change window: the strip at its fullest. */
test('nothing in the strip of a lost connection overlaps or leaves it, however narrow the pane', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await moveSession(page)
  await page.locator('.xterm').first().click()
  await page.keyboard.type('exit\r')
  await expect(strip(page).locator('strong')).toBeVisible()
  for (const w of WIDTHS) {
    const whole = await fits(page, w)
    if (w >= 260) expect(whole, `headline whole at ${w} px`).toBe(true)
  }
  await page.locator('[data-terminal-area]').evaluate((el) => (el.style.width = ''))
  await setWindow(page)
  for (const w of WIDTHS) {
    const whole = await fits(page, w)
    if (w >= 420) expect(whole, `headline whole at ${w} px with a change window`).toBe(true)
  }
})

test('a countdown keeps its seconds in a narrow pane', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await moveSession(page)
  hop.sims.ios.faults.refuse(60_000)
  hop.sims.ios.faults.drop('close')
  const head = strip(page).locator('strong')
  await expect(head).toHaveAttribute('aria-atomic', 'true')
  for (const w of [230, 260, 300, 505, 560, 700]) {
    await expect(strip(page).locator('[data-retry]')).toBeVisible({ timeout: 15_000 })
    expect(await fits(page, w), `seconds shown at ${w} px`).toBe(true)
    // The width is the point, not the moment: between two countdowns it says "Reconnecting…".
    await expect(head).toHaveText(/in \d+s/, { timeout: 15_000 })
    expect(await head.evaluate((el) => el.scrollWidth <= el.clientWidth), `whole at ${w} px`).toBe(true)
  }
})

test('the palette edits the session in front, and offers nothing for a quick connect', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+K`)
  await page.keyboard.type('edit session')
  await expect(page.getByRole('option', { name: /^Edit session…/ }).first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  const form = page.getByRole('dialog', { name: /Edit core-sw1/ })
  await expect(form).toBeVisible()
  await expect(form.getByLabel('Host', { exact: true })).toHaveValue('127.0.0.1')
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)

  // Unsaved, though it is the same device.
  await page.keyboard.press(`${MOD}+O`)
  const box = page.getByRole('textbox', { name: 'Quick connect' })
  await box.fill(`admin@127.0.0.1:${hop.sims.ios.port}`)
  await box.press('Enter')
  await expect(page.locator('.xterm')).toHaveCount(2)
  // It has no saved password, and asks; the tab stays without one.
  const ask = page.getByRole('dialog', { name: /^Sign in to/ })
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toHaveCount(0)
  await page.keyboard.press(`${MOD}+K`)
  // The palette is up and answering: another command is found, this one is not.
  const palette = page.getByRole('combobox', { name: 'Command palette' })
  await palette.fill('new session')
  await expect(page.getByRole('option', { name: /^New session…/ }).first()).toBeVisible()
  await palette.fill('edit session')
  await expect(page.getByRole('option', { name: /^New session…/ })).toHaveCount(0)
  await expect(page.getByRole('option', { name: /^Edit session…/ })).toHaveCount(0)
})
