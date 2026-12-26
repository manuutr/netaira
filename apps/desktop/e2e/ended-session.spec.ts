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
  await expect(page.getByText('Nothing was pasted')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Into a question it still goes: that is Netaira's own text.
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('@ai why ')
  await paste('did it drop')
  await expect.poll(hop.termText).toMatch(/@ai why did it drop\s*$/)
  await page.keyboard.press('Escape')
  expect((await hop.termText()).match(/authenticated/g)).toHaveLength(1)

  // Connected again, a paste reaches the device.
  await page.keyboard.press('r')
  await expect.poll(hop.termText).toMatch(/authenticated[\s\S]*authenticated[\s\S]*core-sw1#\s*$/)
  await paste('show clock')
  await expect.poll(hop.termText).toMatch(/core-sw1#show clock\s*$/)
})
