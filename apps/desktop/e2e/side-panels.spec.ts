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

async function split(page: Page, key = 'D') {
  const n = await page.locator('.xterm:visible').count()
  await page.keyboard.press(`${MOD}+${key}`)
  const launcher = page.locator('[data-launcher] input')
  await expect(launcher).toBeFocused()
  await launcher.fill('dist-eos1')
  await page.keyboard.press('Enter')
  await expect(page.locator('.xterm:visible')).toHaveCount(n + 1, { timeout: 15_000 })
  await page.waitForTimeout(400)
}

test('three panes: the device panel opened beside Aira still takes her place', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1400, {})
  await split(page)
  await split(page)
  await toggle(page, 'Toggle Aira', true)
  await page.waitForTimeout(900)
  await toggle(page, 'Toggle session sidebar', true)
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  await expect(page.getByRole('button', { name: 'Toggle Aira' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator(PANEL.device)).toBeVisible()
})

test('Aira saved wide opens in a narrow window at what fits, and the sessions stay', async ({ hop }) => {
  const { app, page } = hop
  for (const ai of [560, 720]) {
    await start(hop, 1000, {}, { sidebar: 260, ai })
    await toggle(page, 'Toggle Aira', true)
    await near(page, 'ai', 300)
    await near(page, 'sidebar', 180)
    await expect(page.getByRole('button', { name: 'Toggle session sidebar' })).toHaveAttribute('aria-pressed', 'true')
  }
  // Closed wide, opened narrow.
  await nudge(app, page, 1900)
  await near(page, 'ai', 720)
  await toggle(page, 'Toggle Aira', false)
  await nudge(app, page, 1000)
  await toggle(page, 'Toggle Aira', true)
  await near(page, 'ai', 300)
  await near(page, 'sidebar', 180)
})

test('a window changed while a divider is held: fitted on release, nothing saved', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1700, { ai: true })
  const b = (await page.getByRole('separator', { name: DIVIDER.sidebar }).boundingBox())!
  await page.mouse.move(b.x + b.width / 2, 500)
  await page.mouse.down()
  await nudge(app, page, 1000)
  await page.mouse.up()
  await expect.poll(() => px(page, 'column')).toBeGreaterThan(495)
  await near(page, 'sidebar', 180)
  expect(await saved(page)).toMatchObject({ sidebar: 260, ai: 380 })
})

test('a key that moves nothing saves nothing', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1000, { ai: true })
  await near(page, 'sidebar', 180)
  await page.getByRole('separator', { name: DIVIDER.sidebar }).press('ArrowLeft')
  await page.waitForTimeout(300)
  expect(await saved(page)).toMatchObject({ sidebar: 260, ai: 380 })
  await nudge(app, page, 1440)
  await near(page, 'sidebar', 260)
})

test('the other two opens: a wide device panel and a wide sidebar take what fits', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1000, { device: true }, { sidebar: 260, device: 640 })
  await near(page, 'sidebar', 180)
  await near(page, 'device', 264, 40)
  await start(hop, 1000, { sidebar: false, ai: true }, { sidebar: 480, ai: 380 })
  await near(page, 'ai', 380)
  await toggle(page, 'Toggle session sidebar', true)
  await near(page, 'ai', 300)
  await near(page, 'sidebar', 180)
  await expect(page.getByRole('button', { name: 'Toggle Aira' })).toHaveAttribute('aria-pressed', 'true')
})

test('the device panel dragged closed and open again in one go keeps where it was let go', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1700, { device: true }, { sidebar: 260, device: 440 })
  await near(page, 'device', 440)
  const b = (await page.getByRole('separator', { name: DIVIDER.device }).boundingBox())!
  const x = b.x + b.width / 2
  await page.mouse.move(x, 500)
  await page.mouse.down()
  await page.mouse.move(x + 420, 500, { steps: 10 })
  await expect(page.locator(PANEL.device)).toHaveCount(0)
  for (let to = x + 410; to > x + 150 && !(await page.locator(PANEL.device).count()); to -= 4) { await page.mouse.move(to, 500); await page.waitForTimeout(60) }
  await page.mouse.up()
  await page.waitForTimeout(300)
  const now = await px(page, 'device')
  expect(now).toBeLessThan(280)
  expect((await saved(page)).device).toBe(now)
  await nudge(app, page, 1710)
  await near(page, 'device', now)
})

test('a panel asked for while a divider is held opens when it is let go, or not if asked away again', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1700, { sidebar: false, ai: true })
  const b = (await page.getByRole('separator', { name: DIVIDER.ai }).boundingBox())!
  for (const presses of [1, 2]) {
    await page.mouse.move(b.x + b.width / 2, 500)
    await page.mouse.down()
    for (let i = 0; i < presses; i++) { await page.keyboard.press(`${MOD}+B`); await page.waitForTimeout(400) }
    await page.mouse.up()
    await near(page, 'sidebar', presses === 1 ? 260 : 0)
    await toggle(page, 'Toggle session sidebar', false)
    await near(page, 'sidebar', 0)
  }
})

test('the window loses focus while the sidebar is dragged shut: the shortcut still opens it', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1700, {})
  const b = (await page.getByRole('separator', { name: DIVIDER.sidebar }).boundingBox())!
  await page.mouse.move(b.x + b.width / 2, 500)
  await page.mouse.down()
  await page.mouse.move(10, 500, { steps: 8 })
  await near(page, 'sidebar', 0)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.waitForTimeout(300)
  await page.keyboard.press(`${MOD}+B`)
  await near(page, 'sidebar', 260)
  await page.mouse.up()
})

test('a panel squeezed for a split takes its width back when the split closes', async ({ hop }) => {
  const { page } = hop
  await start(hop, 900, {})
  await split(page)
  await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  await near(page, 'device', 264)
  await page.waitForTimeout(1200)
  await near(page, 'device', 264)
  await page.locator('.xterm:visible').last().click()
  await page.keyboard.press(`${MOD}+W`)
  await expect(page.locator('.xterm:visible')).toHaveCount(1)
  await near(page, 'device', 360)
})

test('after a reset, Enter opens Aira at the default beside the device panel', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1900, { ai: true }, { sidebar: 260, ai: 600, device: 360 })
  await near(page, 'ai', 600)
  await toggle(page, 'Toggle Aira', false)
  await page.getByRole('button', { name: 'Show the device panel' }).first().click()
  await near(page, 'device', 360)
  await page.evaluate(() => { localStorage.removeItem('hopline.panelSizes'); window.dispatchEvent(new Event('netaira:panel-sizes-reset')) })
  await page.getByRole('separator', { name: DIVIDER.ai }).press('Enter')
  await near(page, 'ai', 380)
})

test('a window snapped narrow keeps the sessions beside a wide Aira, and both come back', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1900, { ai: true }, { sidebar: 260, ai: 720 })
  await near(page, 'ai', 720)
  for (let i = 0; i < 2; i++) {
    await nudge(app, page, 1000)
    await near(page, 'sidebar', 180)
    await near(page, 'ai', 300)
    await expect(page.getByRole('button', { name: 'Toggle session sidebar' })).toHaveAttribute('aria-pressed', 'true')
    await nudge(app, page, 1900)
    await near(page, 'sidebar', 260)
    await near(page, 'ai', 720)
  }
})

test('a window snapped narrow keeps a wide device panel', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1900, { device: true }, { sidebar: 480, device: 640 })
  await near(page, 'device', 640)
  await nudge(app, page, 1000)
  await near(page, 'sidebar', 189)
  await expect.poll(() => px(page, 'column')).toBeGreaterThan(495)
  await expect.poll(() => px(page, 'device')).toBeGreaterThanOrEqual(260)
  await nudge(app, page, 1900)
  await near(page, 'device', 640)
  await near(page, 'sidebar', 480)
})

test('snapped narrow with both right panels open: the terminal keeps what the minimums leave', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1920, { ai: true, device: true })
  await near(page, 'device', 360)
  for (const w of [1000, 960]) {
    await nudge(app, page, w)
    await near(page, 'device', 264)
    // 180 + 300 + 264 beside it.
    await expect.poll(() => px(page, 'column')).toBeGreaterThanOrEqual(w - 180 - 300 - 264 - 20)
    await nudge(app, page, 1920)
    await near(page, 'device', 360)
    await near(page, 'ai', 380)
    await near(page, 'sidebar', 260)
  }
})

test('zoomed in until the sidebar has no room: its button says so', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1000, { ai: true })
  // 150 % zoom leaves the layout two thirds of the window.
  await page.setViewportSize({ width: 667, height: 600 })
  await page.waitForTimeout(500)
  const on = (await page.getByRole('button', { name: 'Toggle session sidebar' }).getAttribute('aria-pressed')) === 'true'
  expect(on).toBe((await px(page, 'sidebar')) > 0)
  void app
})

test('Enter on a divider while the window is changing closes the panel for good', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1700, { ai: true, device: true })
  for (const which of ['sidebar', 'device'] as const) {
    const divider = page.getByRole('separator', { name: DIVIDER[which] })
    await divider.focus()
    await page.evaluate(async (label) => {
      const main = document.querySelector<HTMLElement>('[role=main]')!
      const d = document.querySelector<HTMLElement>(`[role=separator][aria-label="${label}"]`)!
      for (let i = 0; i < 20; i++) {
        main.style.width = `${main.parentElement!.clientWidth - i}px`
        await new Promise((r) => requestAnimationFrame(r))
        if (i === 10) d.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      }
      main.style.width = ''
    }, DIVIDER[which])
    await page.waitForTimeout(500)
    if (which === 'sidebar') await near(page, 'sidebar', 0)
    else await expect(page.locator(PANEL.device)).toHaveCount(0)
  }
  await expect(page.getByRole('button', { name: 'Toggle session sidebar' })).toHaveAttribute('aria-pressed', 'false')
})

test('snapped narrow while a divider is held: the sessions are there after the release', async ({ hop }) => {
  const { app, page } = hop
  await start(hop, 1900, { ai: true }, { sidebar: 260, ai: 720 })
  const b = (await page.getByRole('separator', { name: DIVIDER.ai }).boundingBox())!
  await page.mouse.move(b.x + b.width / 2, 500)
  await page.mouse.down()
  await nudge(app, page, 1000)
  await page.mouse.up()
  await near(page, 'sidebar', 180)
  await near(page, 'ai', 300)
})

test('a key on a divider right after the window changed keeps its new width', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1700, {})
  let want = 260
  // The fits for a new window size run over a few frames: a key on any of them counts.
  for (const frames of [0, 1, 2, 3, 4, 5]) {
    const key = frames % 2 ? 'ArrowLeft' : 'ArrowRight'
    want += frames % 2 ? -96 : 96
    await page.evaluate(async ({ frames, key, label }) => {
      const main = document.querySelector<HTMLElement>('[role=main]')!
      main.style.width = main.style.width ? '' : `${main.parentElement!.clientWidth - 20}px`
      for (let i = 0; i < frames; i++) await new Promise((r) => requestAnimationFrame(r))
      document.querySelector(`[role=separator][aria-label="${label}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, bubbles: true, cancelable: true }))
    }, { frames, key, label: DIVIDER.sidebar })
    await page.waitForTimeout(300)
    // The window's own change moves the width a few pixels first.
    await near(page, 'sidebar', want, 12)
    expect(Math.abs((await saved(page)).sidebar! - (await px(page, 'sidebar')))).toBeLessThanOrEqual(1)
  }
})

test('keys on a divider in quick succession all count: opened then sized, sized then closed', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1700, {}, { sidebar: 330 })
  const keys = (list: (string | number)[]) => page.evaluate(async ({ list, label }) => {
    const sep = document.querySelector(`[role=separator][aria-label="${label}"]`)!
    for (const k of list) {
      // 0: later, but before the next frame.
      if (k === 0) await new Promise((r) => setTimeout(r))
      else if (typeof k === 'number') for (let i = 0; i < k; i++) await new Promise((r) => requestAnimationFrame(r))
      else sep.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey: k.startsWith('Arrow'), bubbles: true, cancelable: true }))
    }
  }, { list, label: DIVIDER.sidebar })
  let want = 330
  // Steps are 96 px; reopening rounds by a pixel each time.
  for (const frames of [0, 1, 2, 3]) {
    await keys(['Enter', 6])
    await near(page, 'sidebar', 0)
    const wider = frames % 2 === 0
    want += wider ? 96 : -96
    await keys(['Enter', frames >> 1, wider ? 'ArrowRight' : 'ArrowLeft'])
    await page.waitForTimeout(300)
    await near(page, 'sidebar', want, 12)
    expect(Math.abs((await saved(page)).sidebar! - want)).toBeLessThanOrEqual(12)
    // Sized, closed `frames` later, opened again.
    want += wider ? -96 : 96
    await keys([wider ? 'ArrowLeft' : 'ArrowRight', frames >> 1, 'Enter', 6, 'Enter'])
    await page.waitForTimeout(300)
    await near(page, 'sidebar', want, 12)
  }
})

test('a key with no room, then a smaller window: the chosen width stays', async ({ hop }) => {
  const { page } = hop
  await start(hop, 1700, {}, { sidebar: 480 })
  await near(page, 'sidebar', 480, 12)
  for (const frames of [1, 2]) {
    await page.evaluate(async ({ frames, label }) => {
      const main = document.querySelector<HTMLElement>('[role=main]')!
      document.querySelector(`[role=separator][aria-label="${label}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      for (let i = 0; i < frames; i++) await new Promise((r) => requestAnimationFrame(r))
      main.style.width = '700px'
      await new Promise((r) => setTimeout(r, 400))
      main.style.width = ''
    }, { frames, label: DIVIDER.sidebar })
    await page.waitForTimeout(400)
    await near(page, 'sidebar', 480, 12)
    expect((await saved(page)).sidebar).toBeGreaterThan(468)
  }
})
