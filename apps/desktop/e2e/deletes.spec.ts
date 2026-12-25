import { expect, MOD, openSettings, test, waitForWorkspace } from './fixtures'

test('deleting saved history and a backup schedule asks first; Cancel deletes nothing', async ({ hop }) => {
  const { page } = hop
  const ask = (name: RegExp) => page.getByRole('alertdialog', { name }).or(page.getByRole('dialog', { name }))
  const saved = () => page.evaluate(async () => {
    const s = (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'core-sw1')!
    return (await window.netaira.scrollback.load(s.id))?.data ?? null
  })
  await page.evaluate(async () => {
    const s = (await window.netaira.sessions.list()).sessions.find((x) => x.name === 'core-sw1')!
    await window.netaira.scrollback.save(s.id, 'kept line\r\n')
    await window.netaira.backups.saveSchedule({ kind: 'folder', target: s.folderId!, cadence: 'daily', weekday: 1, time: '02:00', enabled: false })
  })
  const dlg = await openSettings(page)
  await dlg.getByRole('tab', { name: 'Terminal', exact: true }).click()
  const button = dlg.getByRole('button', { name: 'Delete saved history' })
  await button.click()
  await ask(/Delete saved terminal history/).getByRole('button', { name: 'Cancel' }).click()
  // Back where it was, in Settings, and nothing is gone.
  await expect(button).toBeFocused()
  expect(await saved()).toContain('kept line')
  await button.click()
  await ask(/Delete saved terminal history/).getByRole('button', { name: 'Delete history' }).click()
  await expect.poll(saved).toBeNull()
  await expect(button).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dlg).toBeHidden()

  await page.keyboard.press(`${MOD}+K`)
  await page.getByRole('combobox', { name: 'Command palette' }).fill('>Config backups')
  await page.keyboard.press('Enter')
  const backups = page.getByRole('dialog', { name: 'Config backups' })
  await backups.getByRole('tab', { name: /Schedules/ }).or(backups.getByRole('button', { name: /Schedules/ })).or(backups.getByRole('radio', { name: /Schedules/ })).first().click()
  const count = () => page.evaluate(async () => (await window.netaira.backups.schedules()).length)
  await backups.getByRole('button', { name: 'Delete schedule' }).click()
  await ask(/Delete the schedule for Lab/).getByRole('button', { name: 'Cancel' }).click()
  expect(await count()).toBe(1)
  await backups.getByRole('button', { name: 'Delete schedule' }).click()
  await ask(/Delete the schedule for Lab/).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect.poll(count).toBe(0)
})

test('a new workspace conversation can be undone; asking again makes it final and starts clean', async ({ hop }) => {
  const { page, llm } = hop
  await page.evaluate((url) => window.netaira.settings.update({ aiProvider: 'ollama', ollamaEndpoint: url, ollamaModel: 'qwen3:8b', aiReadOnly: true }), llm.ollama.url)
  await page.reload()
  await waitForWorkspace(page)
  await page.keyboard.press(`${MOD}+I`)
  const input = page.getByRole('textbox', { name: 'Workspace question' })
  const log = page.getByRole('log', { name: 'Workspace messages' })
  const clear = page.getByRole('button', { name: 'New workspace conversation' })
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  const askAndSee = async (q: string, a: string) => {
    llm.ollama.script.push({ text: a })
    await input.fill(q)
    await input.press('Enter')
    await expect(log).toContainText(a)
  }
  await askAndSee('What is a zebra trunk?', 'First answer.')
  await clear.click()
  await expect(page.getByText('First answer.')).toHaveCount(0)
  await undo.click()
  await expect(log).toContainText('First answer.')
  // Undone: the model still has the conversation.
  await askAndSee('And then?', 'Second answer.')
  expect(JSON.stringify(llm.ollama.requests.at(-1))).toContain('zebra')
  // Cleared, and asked again before the undo ends: the old conversation goes to nobody.
  await clear.click()
  await askAndSee('Something else', 'Third answer.')
  expect(JSON.stringify(llm.ollama.requests.at(-1))).not.toContain('zebra')
  await expect(undo).toHaveCount(0)
  await expect(page.getByText('First answer.')).toHaveCount(0)
})
