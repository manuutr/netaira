import type { ElectronApplication, Page } from '@playwright/test'
import { MOD, expect, sizeWindow, test } from './fixtures'

/** Side panel widths: yours when you move a divider, fitted by the app otherwise (lib/panel-sizes.ts). */
const PANEL = { sidebar: 'aside[aria-label="Sessions"]', ai: 'aside[aria-label="Assistant"]', device: '[role=region][aria-label="Device"]', column: '[data-terminal-column]' }
const DIVIDER = { sidebar: 'Resize session sidebar', ai: 'Resize assistant panel', device: 'Resize device panel' }
type Hop = Parameters<Parameters<typeof test>[2]>[0]['hop']

async function start(hop: Hop, width: number, open: { sidebar?: boolean; ai?: boolean; device?: boolean }, saved: Record<string, number> = { sidebar: 260, ai: 380, device: 360 }) {
  const { app, page } = hop
  await sizeWindow(app, page, width, 900)
  await page.evaluate((s) => localStorage.setItem('hopline.panelSizes', JSON.stringify(s)), saved)
  await page.reload()
  await hop.connect('core-sw1')
  await toggle(page, 'Toggle Aira', !!open.ai)
  if (open.device) await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  await toggle(page, 'Toggle session sidebar', open.sidebar !== false)
  await page.waitForTimeout(900)
}
async function toggle(page: Page, name: string, on: boolean) {
  const b = page.getByRole('button', { name })
  if (((await b.getAttribute('aria-pressed')) === 'true') !== on) await b.click()
  await expect(b).toHaveAttribute('aria-pressed', String(on))
}
const px = (page: Page, p: keyof typeof PANEL) => page.locator(PANEL[p]).evaluate((e) => Math.round(e.getBoundingClientRect().width))
const near = (page: Page, p: keyof typeof PANEL, want: number, by = 4) => expect.poll(async () => Math.abs((await px(page, p)) - want), { message: `${p} at ${want}` }).toBeLessThanOrEqual(by)
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('hopline.panelSizes') ?? '{}') as Record<string, number>)
async function drag(page: Page, which: keyof typeof DIVIDER, dx: number) {
  const b = (await page.getByRole('separator', { name: DIVIDER[which] }).boundingBox())!
  const x = b.x + b.width / 2
  await page.mouse.move(x, 500)
  await page.mouse.down()
  await page.mouse.move(x + dx, 500, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(200)
}
const nudge = async (app: ElectronApplication, page: Page, width: number) => { await sizeWindow(app, page, width, 900); await page.waitForTimeout(300) }

test('with the device panel open, a dragged sidebar and Aira keep their new width', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1900, { ai: true, device: true })
  await drag(page, 'sidebar', 80)
  await drag(page, 'ai', -80)
  await drag(page, 'device', -40)
  await nudge(app, page, 1910)
  await near(page, 'sidebar', 340)
  await near(page, 'ai', 460)
  await near(page, 'device', 400)
  await page.reload()
  await near(page, 'sidebar', 340)
})

test('a drag that pushes the other panel, or a click on its divider, does not change that panel’s width', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1200, { ai: true })
  await drag(page, 'sidebar', 215)
  expect((await saved(page)).ai).toBe(380)
  await drag(page, 'ai', 0)
  expect((await saved(page)).ai).toBe(380)
  await nudge(app, page, 1700)
  await near(page, 'ai', 380)
})

test('the terminal keeps its room when the sidebar opens beside both right panels, and after a reset', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1350, { sidebar: false, ai: true, device: true })
  await near(page, 'device', 360)
  await toggle(page, 'Toggle session sidebar', true)
  await expect.poll(() => px(page, 'column')).toBeGreaterThanOrEqual(516)
  await start(hop, 1100, { ai: true }, { sidebar: 320, ai: 500 })
  await page.evaluate(() => { localStorage.removeItem('hopline.panelSizes'); window.dispatchEvent(new Event('netaira:panel-sizes-reset')) })
  await near(page, 'column', 520)
  await near(page, 'ai', 342, 6)
})

test('a reset reaches the device panel; Enter on a divider opens at the saved width and gives the room back', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1600, { device: true }, { sidebar: 400, device: 500 })
  await near(page, 'device', 500)
  await toggle(page, 'Toggle session sidebar', false)
  await page.evaluate(() => { localStorage.removeItem('hopline.panelSizes'); window.dispatchEvent(new Event('netaira:panel-sizes-reset')) })
  await near(page, 'device', 360)
  await page.getByRole('separator', { name: DIVIDER.sidebar }).press('Enter')
  await near(page, 'sidebar', 260)
  await start(hop, 1000, { ai: true })
  await near(page, 'ai', 300)
  await page.getByRole('separator', { name: DIVIDER.sidebar }).press('Enter')
  await near(page, 'ai', 380)
  await near(page, 'sidebar', 0)
})

test('Aira opened over the device panel in a narrow window leaves the terminal its room', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1100, { device: true })
  await toggle(page, 'Toggle Aira', true)
  await expect(page.locator(PANEL.device)).toHaveCount(0)
  await near(page, 'column', 520)
})

test('a split keeps two readable panes when the window changes by a hair', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 900, {})
  await page.keyboard.press(`${MOD}+D`)
  const launcher = page.locator('[data-launcher] input')
  await expect(launcher).toBeFocused()
  await launcher.fill('dist-eos1')
  await page.keyboard.press('Enter')
  await expect(page.locator('.xterm:visible')).toHaveCount(2, { timeout: 15_000 })
  await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  await page.waitForTimeout(1500)
  await nudge(app, page, 901)
  for (const w of await page.locator('.xterm:visible').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().width))) expect(w).toBeGreaterThanOrEqual(280)
  await near(page, 'device', 275, 14)
})

test('double-clicking a divider puts its panel back to the default width, for good', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1440, { ai: true }, { sidebar: 340, ai: 500 })
  await page.getByRole('separator', { name: DIVIDER.sidebar }).dblclick()
  await near(page, 'sidebar', 260)
  await nudge(app, page, 1500)
  await near(page, 'sidebar', 260)
  await near(page, 'ai', 500)
})
