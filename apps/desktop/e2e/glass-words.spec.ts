import { allowSoftwareGlass, expect, MOD, test, waitForWorkspace } from './fixtures'

test('with glass on, an empty pane finds words in any order, and Enter opens the device typed', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    const folder = await window.netaira.sessions.saveFolder({ name: 'Quito', parentId: null })
    for (const name of ['Lima sw10', 'sw10 Lima', 'sw1 Lima']) await window.netaira.sessions.save({ ...rest, name })
    await window.netaira.sessions.save({ ...rest, name: 'edge-7', folderId: folder.id })
  })
  await page.reload()
  await waitForWorkspace(page)
  await allowSoftwareGlass(page)
  const box = page.locator('[data-launcher]')
  const field = box.getByRole('combobox', { name: 'Connect to session' })
  // One word: the glass's own list, every one of them.
  await field.click()
  await page.keyboard.type('sw1', { delay: 15 })
  await expect(page.getByRole('option', { name: /sw10 Lima/ })).toBeVisible()
  // The folder counts too.
  await field.fill('7 quito')
  await expect(page.getByRole('option', { name: /edge-7/ })).toBeVisible()
  await field.fill('')
  await page.keyboard.type('lima sw1', { delay: 15 })
  await expect(page.getByRole('option').first()).toHaveAccessibleName(/^sw1 Lima/)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tab', { name: /^sw1 Lima/ })).toBeVisible()
})

for (const glass of [false, true])
  test(`a pasted ssh command connects to its address, not to a saved one that begins with it${glass ? ', with glass' : ''}`, async ({ hop }) => {
    const { page } = hop
    await page.evaluate(async () => {
      const { sessions } = await window.netaira.sessions.list()
      const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
      await window.netaira.sessions.save({ ...rest, name: 'edge', host: '10.9.9.90' })
    })
    await page.reload()
    await waitForWorkspace(page)
    if (glass) await allowSoftwareGlass(page)
    const field = page.locator('[data-launcher]').getByRole('combobox', { name: 'Connect to session' })
    await field.click()
    await field.fill('ssh -p 2222 admin@10.9.9.9')
    await expect(page.getByRole('option').first()).toHaveAccessibleName(/^Connect to .*admin@10\.9\.9\.9:2222/)
    // The palette says the same.
    await page.keyboard.press(`${MOD}+K`)
    await page.getByRole('combobox', { name: 'Command palette' }).fill('ssh -p 2222 admin@10.9.9.9')
    await expect(page.getByRole('dialog').locator('[cmdk-item][data-selected=true]')).toHaveText(/^Connect to .*admin@10\.9\.9\.9:2222/)
  })
