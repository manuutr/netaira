import { expect, test } from './fixtures'

test('an ended session: the menu offers only what works, and a paste says why it went nowhere', async ({ hop }) => {
  const { page } = hop
  const paste = async (text: string) => {
    await page.evaluate((t) => (window as unknown as { __netairaTest: { clipboard: { set: (t: string) => void } } }).__netairaTest.clipboard.set(t), text)
    await page.locator('.xterm:visible').first().click({ button: 'right', position: { x: 300, y: 200 } })
    await page.getByRole('menuitem', { name: 'Paste', exact: true }).click()
    // Fully closed: opened again while it fades, it would not give the focus back.
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  const menuHas = async (n: number) => {
    await page.locator('.xterm:visible').first().click({ button: 'right', position: { x: 300, y: 200 } })
    await expect(page.getByRole('menuitem', { name: 'Copy command' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Re-run' })).toHaveCount(n)
    await expect(page.getByRole('menuitem', { name: 'Paste to device…' })).toHaveCount(n)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
  }
  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Version[\s\S]*core-sw1#\s*$/)
  await menuHas(1)
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('exit\r')
  await expect.poll(hop.termText).toMatch(/Press Enter to reconnect\.\s*$/)
  await menuHas(0)

  // Several lines: no question about sending them, and no new connection.
  await paste('show clock\nshow version\n')
  await expect(page.getByText('Nothing was pasted').first()).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Into a question it still goes: that is Netaira's own text.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('@ai')
  await paste(' why ')
  await paste('did it drop')
  await expect.poll(hop.termText).toMatch(/@ai why did it drop\s*$/)
  await page.keyboard.press('Escape')
  expect((await hop.termText()).match(/authenticated/g)).toHaveLength(1)

  // A question with more lines after it would reconnect and lose them.
  await paste('@ai why\nshow clock\n')
  await page.waitForTimeout(500)
  await expect(page.getByRole('dialog').or(page.getByRole('alertdialog'))).toHaveCount(0)
  expect((await hop.termText()).match(/authenticated/g)).toHaveLength(1)

  // Connected again, a paste reaches the device.
  await page.keyboard.press('r')
  await expect.poll(hop.termText).toMatch(/authenticated[\s\S]*authenticated[\s\S]*core-sw1#\s*$/)
  await paste('show clock')
  await expect.poll(hop.termText).toMatch(/core-sw1#show clock\s*$/)
})

test('a session that ends while the paste question is open does not reconnect and lose the lines', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  // The device hangs up a moment after the question opens.
  await page.evaluate(() => {
    const w = window as unknown as { __netairaTest: { clipboard: { set: (t: string) => void } } }
    w.__netairaTest.clipboard.set('show clock\nshow version\n')
  })
  await page.locator('.xterm:visible').first().click({ button: 'right', position: { x: 300, y: 200 } })
  await page.getByRole('menuitem', { name: 'Paste', exact: true }).click()
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog'))
  await expect(ask.getByRole('button', { name: 'Paste', exact: true })).toBeVisible()
  await page.evaluate(() => {
    const id = document.querySelector<HTMLElement>('[data-tab-id]')?.dataset['tabId']
    if (!id) throw new Error('no tab id')
    window.netaira.term.write(id, 'exit\r')
  })
  await expect.poll(hop.termText).toMatch(/Press Enter to reconnect\.\s*$/)
  await ask.getByRole('button', { name: 'Paste', exact: true }).click()
  await expect(page.getByText('Nothing was pasted').first()).toBeVisible()
  expect((await hop.termText()).match(/authenticated/g)).toHaveLength(1)
})

test('while the link is down: a paste says so, and a question typed meanwhile is still there afterwards', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('show version\r')
  await expect.poll(hop.termText).toMatch(/Version[\s\S]*core-sw1#\s*$/)
  hop.sims.ios.faults.refuse(6_000)
  hop.sims.ios.faults.drop('close')
  const strip = page.locator('[data-connection-strip]')
  await expect(strip).toContainText(/Reconnecting in \d+s/)

  const clip = (text: string) => page.evaluate((t) => (window as unknown as { __netairaTest: { clipboard: { set: (t: string) => void } } }).__netairaTest.clipboard.set(t), text)
  await clip('show clock\nshow version\n')
  await page.locator('.xterm:visible').first().click({ button: 'right', position: { x: 300, y: 200 } })
  await expect(page.getByRole('menuitem', { name: 'Copy command' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Re-run' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Paste', exact: true }).click()
  await expect(page.getByText('This session is still reconnecting. Once it is connected, paste again.').first()).toBeVisible()
  await expect(page.getByRole('menu')).toHaveCount(0)

  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('@ai why did the Router drop')
  await expect.poll(hop.termText).toMatch(/Reconnecting…\s*\n\s*@ai why did the Router drop\s*$/)
  await expect(strip).toContainText('Authenticated as admin', { timeout: 30_000 })
  // It moved on to the new prompt, whole; Enter asks and the prompt is clean.
  await expect.poll(hop.termText).toMatch(/core-sw1#\s?@ai why did the Router drop\s*$/)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('ai').getByText('why did the Router drop')).toBeVisible()
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
})
