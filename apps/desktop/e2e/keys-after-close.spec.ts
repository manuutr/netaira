import { expect, MOD, test, waitForWorkspace } from './fixtures'

/** The first keys after a list closes used to go to the list fading out, or (Find from Go to session) to the device. */
for (const [list, key] of [['Go to session', 'P'], ['the palette', 'K']] as const)
  test(`Keys right after ${list} closes: Find opens in the terminal, and typing goes where it was`, async ({ hop }) => {
    const { page } = hop
    await waitForWorkspace(page)
    await hop.connect('core-sw1')
    const terminal = page.locator('.xterm-helper-textarea').first()
    const field = page.getByRole('dialog').getByRole('combobox')
    const find = page.getByRole('textbox', { name: 'Find in scrollback' })
    const open = async () => {
      await terminal.focus()
      await page.keyboard.press(`${MOD}+${key}`)
      await expect(field).toBeFocused()
      // Past the first moment, in which Escape has a handler of its own.
      await page.waitForTimeout(300)
    }
    await open()
    await page.keyboard.press('Escape')
    await page.keyboard.press(`${MOD}+F`)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(find).toBeFocused()
    await page.keyboard.type('zqx')
    await expect(find).toHaveValue('zqx')
    expect(await hop.termText()).not.toContain('zqx')
    await page.keyboard.press('Escape')

    // Typed at once after Escape: every letter.
    await open()
    await page.keyboard.press('Escape')
    await page.keyboard.type('show clock')
    await expect.poll(() => hop.termText()).toMatch(/core-sw1#show clock\s*$/)
    for (let i = 0; i < 10; i++) await page.keyboard.press('Backspace')

    // A whole command typed at once: its Enter is for the device.
    await open()
    await page.keyboard.press('Escape')
    await page.keyboard.type('show clock\r')
    await expect.poll(() => hop.termText()).toMatch(/UTC[\s\S]*core-sw1#\s*$/)

    // Opened again while it fades out: the keyboard is in the list, not in the terminal behind it.
    for (const wait of [0, 30, 60, 90, 120, 200]) {
      await open()
      await page.keyboard.press('Escape')
      await page.waitForTimeout(wait)
      await page.keyboard.press(`${MOD}+${key}`)
      await expect(field).toBeFocused()
      await page.waitForTimeout(250)
      await expect(field, `reopened after ${wait} ms`).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(terminal).toBeFocused()
    }

    // From another field: back there, not to the device.
    const search = page.locator('#session-search')
    await search.focus()
    await page.keyboard.press(`${MOD}+${key}`)
    await expect(field).toBeFocused()
    await page.waitForTimeout(300)
    await page.keyboard.press('Escape')
    await page.keyboard.type('zqx')
    await expect(search).toHaveValue('zqx')
    await page.waitForTimeout(300)
    await expect(search).toBeFocused()
    await search.fill('')

    // A second Esc leaves the field and its text alone; from a button, the keyboard goes to the terminal.
    await search.fill('core')
    await page.keyboard.press(`${MOD}+${key}`)
    await expect(field).toBeFocused()
    await page.waitForTimeout(300)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('core')
    await search.fill('')
    await page.locator('#sidebar').getByRole('button').first().focus()
    await page.keyboard.press(`${MOD}+${key}`)
    await expect(field).toBeFocused()
    await page.waitForTimeout(300)
    await page.keyboard.press('Escape')
    await expect(terminal).toBeFocused()

    // A second Esc or Enter, or one held down, was meant for the list.
    await page.evaluate(() => {
      const w = window as unknown as { __keys: string[] }
      w.__keys = []
      document.querySelector('.xterm-helper-textarea')!.addEventListener('keydown', (e) => w.__keys.push((e as KeyboardEvent).key), true)
    })
    const reached = () => page.evaluate(() => (window as unknown as { __keys: string[] }).__keys.filter((k) => k === 'Escape' || k === 'Enter').length)
    for (const k of ['Escape', 'Enter']) {
      await open()
      if (k === 'Enter') await page.keyboard.type('core-sw1')
      await page.keyboard.press(k)
      await page.keyboard.press(k)
      await page.keyboard.down(k)
      for (let i = 0; i < 12; i++) {
        await page.keyboard.down(k)
        await page.waitForTimeout(40)
      }
      await page.keyboard.up(k)
      await expect(terminal).toBeFocused()
      expect(await reached(), k).toBe(0)
      // The next one is for the device.
      await page.keyboard.press(k)
      expect(await reached(), k).toBe(1)
      await page.evaluate(() => ((window as unknown as { __keys: string[] }).__keys = []))
    }

    // After Enter on the open tab, Find too; a second Enter does not reach the device.
    await open()
    await page.keyboard.type('core-sw1')
    const prompts = async () => ((await hop.termText()).match(/core-sw1#/g) ?? []).length
    const before = await prompts()
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.press(`${MOD}+F`)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(find).toBeFocused()
    await page.waitForTimeout(300)
    await expect(find).toBeFocused()
    expect(await prompts()).toBe(before)

    // Asked for again: from the terminal and from Find itself, the field with its text selected.
    await page.keyboard.type('up')
    for (const from of [terminal, find]) {
      await from.focus()
      await page.keyboard.press(`${MOD}+F`)
      await expect(find).toBeFocused()
      await page.keyboard.type('down')
      await expect(find).toHaveValue('down')
    }
  })
