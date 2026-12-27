import { expect, MOD, test, waitForWorkspace } from './fixtures'

test('a search says how much it found to screen readers, and finds words in any order', async ({ hop }) => {
  const { page } = hop
  await page.evaluate(async () => {
    const { sessions } = await window.netaira.sessions.list()
    const { id: _id, ...rest } = sessions.find((s) => s.name === 'core-sw1')!
    const folder = await window.netaira.sessions.saveFolder({ name: '10.30 Lima', parentId: null })
    for (let i = 0; i < 205; i++) await window.netaira.sessions.save({ ...rest, name: `many-${i}` })
    await window.netaira.sessions.save({ ...rest, name: 'only-one', folderId: folder.id })
  })
  await page.reload()
  await waitForWorkspace(page)
  const said = page.getByRole('dialog').getByTestId('found-status')

  await page.keyboard.press(`${MOD}+P`)
  const go = page.getByPlaceholder('Go to session…')
  await expect(go).toBeFocused()
  await expect(said).toHaveText('')
  await go.fill('many-')
  await expect(said).toHaveText('First 200 of 205. Type more to narrow the list.')
  await go.fill('only-one')
  await expect(said).toHaveText('1 result')
  await go.fill('zzzqqq')
  await expect(said).toHaveText('No results')
  await go.fill('')
  await expect(said).toHaveText('')
  await page.keyboard.press('Escape')

  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('#lima 10.30')
  await expect(page.getByRole('option', { name: /10\.30 Lima/ })).toBeVisible()
  await expect(said).toHaveText('1 result')
  // Ask Aira is still offered, but it is not something found.
  await page.getByRole('combobox', { name: 'Command palette' }).fill('zzzqqq')
  await expect(page.getByRole('option', { name: /Ask Aira/ })).toBeVisible()
  await expect(said).toHaveText('No results')
})
