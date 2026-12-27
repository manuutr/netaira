import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makeIosDevice, startSim, type RunningSim } from '../../../packages/simulator/src/index.ts'
import { MOD, expect, stubDialogs, test, waitForWorkspace } from './fixtures'

/**
 * A credential profile that reads its password from 1Password. The `op` here is a fake in a temp
 * folder (NETAIRA_E2E_OP_DIR, honoured only in e2e dev builds): the real 1Password CLI never runs.
 */
const SECRET = 'Op-Sim-Canary-Pw-7731'
const REF = 'op://Lab/Core switch/password'
const opDir = mkdtempSync(join(tmpdir(), 'netaira-fake-op-'))
writeFileSync(
  join(opDir, 'op'),
  [
    '#!/bin/sh',
    `echo "$1 $2" >> "${opDir}/runs"`,
    `if [ "$1" = read ] && [ "$2" = "${REF}" ]; then printf '%s\\n' '${SECRET}'; exit 0; fi`,
    `echo '[ERROR] 2026/12/01 10:00:00 could not read secret: "Nope" isn'"'"'t an item in the "Lab" vault.' >&2`,
    'exit 1'
  ].join('\n') + '\n'
)
chmodSync(join(opDir, 'op'), 0o755)

let sim: RunningSim
test.skip(process.platform === 'win32', 'the fake op is a shell script')
test.use({ hopEnv: { NETAIRA_E2E_OP_DIR: opDir } })
test.beforeAll(async () => {
  sim = await startSim({ device: makeIosDevice(), port: 0, password: SECRET })
})
test.afterAll(async () => {
  await sim.close()
  rmSync(opDir, { recursive: true, force: true })
})

async function openCredentials(page: Page) {
  await waitForWorkspace(page)
  await page.keyboard.press(`${MOD}+Comma`)
  await page.getByRole('tab', { name: 'Credentials' }).click()
}

/** Every file under the profile folder that holds the text (database, logs, scrollback). */
function filesContaining(dir: string, text: string): string[] {
  const hits: string[] = []
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = statSync(p)
      if (st.isDirectory()) walk(p)
      else if (st.size < 64 * 1024 * 1024 && readFileSync(p).includes(Buffer.from(text))) hits.push(p)
    }
  }
  walk(dir)
  return hits
}

test('a profile reads its password from 1Password at connect time; the value never reaches the renderer or disk', async ({ hop }) => {
  const { page, dir } = hop
  await openCredentials(page)
  await page.getByRole('button', { name: 'Add profile' }).click()
  const dlg = page.getByRole('dialog', { name: 'New credential profile' })
  await dlg.getByLabel('Profile name').fill('Core from 1Password')
  await dlg.getByLabel('Username').fill('admin')
  await dlg.getByRole('radio', { name: 'From 1Password' }).click()
  const ref = dlg.getByLabel('1Password reference')
  const testBtn = dlg.getByRole('button', { name: 'Test', exact: true })
  const add = dlg.getByRole('button', { name: 'Add profile' })

  // Not a reference: nothing can run, nothing can be saved.
  await ref.fill('--account evil')
  await expect(testBtn).toBeDisabled()
  await expect(add).toBeDisabled()
  // A reference 1Password does not know: a specific message, nothing op printed.
  await ref.fill('op://Lab/Nope/password')
  await testBtn.click()
  await expect(dlg.getByRole('alert')).toContainText('could not find that item or field')
  await expect(dlg.getByRole('alert')).not.toContainText('Nope')
  // The right one: success only, never the value.
  await ref.fill(REF)
  await testBtn.click()
  await expect(dlg.getByRole('status')).toContainText('Read from 1Password')
  await add.click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('[data-credential="Core from 1Password"]')).toContainText('from 1Password')
  // Main confirmed the new reference profile natively, naming the item (review M10; the fixture says yes).
  const asked = await hop.app.evaluate(() => (globalThis as { __netairaAsked?: string[] }).__netairaAsked ?? [])
  expect(asked.some((a) => a.startsWith(`Read "Core from 1Password" from 1Password?\nNetaira will read ${REF} with 1Password CLI`))).toBe(true)

  // Editing shows the reference (not a secret) back.
  await page.locator('[data-credential="Core from 1Password"]').getByRole('button', { name: /Edit/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit Core from 1Password' })
  await expect(edit.getByLabel('1Password reference')).toHaveValue(REF)
  await edit.getByRole('button', { name: 'Cancel' }).click()
  // Gone, or the last Close is still its own.
  await expect(edit).toHaveCount(0)
  await page.getByRole('button', { name: 'Close', exact: true }).last().click()

  // A session with the profile: main reads the password when it connects (first binding confirmed by the fixture's dialog stub).
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const s = page.getByRole('dialog', { name: 'New session' })
  await s.getByPlaceholder('core-sw1').fill('op-sw')
  await s.getByPlaceholder('10.0.0.1 or hostname').fill('127.0.0.1')
  await s.locator('input[type=number]').first().fill(String(sim.port))
  await s.getByRole('combobox', { name: 'Credentials' }).click()
  await page.getByRole('option').filter({ hasText: 'Core from 1Password' }).filter({ hasText: 'admin · 1Password' }).click()
  await s.getByRole('button', { name: 'Add session' }).click()
  await expect(s).toBeHidden()
  await page.getByText('op-sw', { exact: true }).first().dblclick()
  // This connect spawns the 1Password CLI (the fixture's script) before SSH: slower than a plain
  // connect on a busy macOS runner, so it gets more than the default 10 s.
  await expect.poll(hop.termText, { timeout: 30_000 }).toMatch(/core-sw1#\s*$/)
  expect(await hop.termText()).toContain('authenticated with password')
  await expect(page.locator('[role=dialog] input[type=password]')).toHaveCount(0)

  // The audit log names the profile and the reference.
  const audit = await page.evaluate(() => (window as unknown as { netaira: { audit: { list(n: number): Promise<{ command: string; reason: string }[]> } } }).netaira.audit.list(50))
  expect(audit.find((r) => r.command === '(credential from 1Password)')?.reason).toContain(`profile "Core from 1Password" from 1Password (${REF})`)

  // The value went to the device and nowhere else this side can see or keep.
  const rendererState = await page.evaluate(async () => {
    const h = (window as unknown as { netaira: { credentials: { list(): Promise<unknown> }; audit: { list(n: number): Promise<unknown> } } }).netaira
    return JSON.stringify([document.body.innerText, [...document.querySelectorAll('input')].map((i) => i.value), { ...localStorage }, await h.credentials.list(), await h.audit.list(200)])
  })
  expect(rendererState).not.toContain(SECRET)
  expect(filesContaining(dir, SECRET)).toEqual([])
  const reads = () => readFileSync(join(opDir, 'runs'), 'utf8').split('\n').filter((l) => l === `read ${REF}`).length
  // One read for Test, one for the connect.
  expect(reads()).toBe(2)

  // The session host kept nothing: a reconnect reads 1Password again, through main.
  // A new session identifies its platform first (it types `show version`): keys sent while that runs
  // are not the user's line. Wait for it to finish and the prompt to come back.
  await expect.poll(hop.termText, { timeout: 30_000 }).toMatch(/show version[\s\S]*core-sw1#\s*$/)
  await expect(page.getByText('detecting platform')).toHaveCount(0)
  await page.locator('.xterm:visible').first().click()
  await page.keyboard.type('exit\r')
  await expect.poll(hop.termText).toMatch(/Press Enter to reconnect\.\s*$/)
  await page.keyboard.type('\r')
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
  await expect(page.locator('[role=dialog] input[type=password]')).toHaveCount(0)
  expect(reads()).toBe(3)
})

test('a reference 1Password does not know leaves the tab down with why; fixing it and reconnecting signs in', async ({ hop }) => {
  const { page, app } = hop
  await openCredentials(page)
  await page.getByRole('button', { name: 'Add profile' }).click()
  const dlg = page.getByRole('dialog', { name: 'New credential profile' })
  await dlg.getByLabel('Profile name').fill('Wrong item')
  await dlg.getByLabel('Username').fill('admin')
  await dlg.getByRole('radio', { name: 'From 1Password' }).click()
  await dlg.getByLabel('1Password reference').fill('op://Lab/Nope/password')
  await dlg.getByRole('button', { name: 'Add profile' }).click()
  await expect(dlg).toBeHidden()
  await page.getByRole('button', { name: 'Close', exact: true }).last().click()

  await page.getByRole('button', { name: 'New session', exact: true }).click()
  const s = page.getByRole('dialog', { name: 'New session' })
  await s.getByPlaceholder('core-sw1').fill('wrong-sw')
  await s.getByPlaceholder('10.0.0.1 or hostname').fill('127.0.0.1')
  await s.locator('input[type=number]').first().fill(String(sim.port))
  await s.getByRole('combobox', { name: 'Credentials' }).click()
  await page.getByRole('option').filter({ hasText: 'Wrong item' }).filter({ hasText: 'admin · 1Password' }).click()
  await s.getByRole('button', { name: 'Add session' }).click()
  await expect(s).toBeHidden()
  await page.getByText('wrong-sw', { exact: true }).first().dblclick()
  const strip = page.getByRole('status').filter({ hasText: 'Disconnected' })
  await expect(strip).toContainText('Wrong item: 1Password could not find that item or field')

  // Point the profile at the right item. Sessions use it, so main asks first (answered yes here).
  await stubDialogs(app, {})
  await openCredentials(page)
  await page.locator('[data-credential="Wrong item"]').getByRole('button', { name: /Edit/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit Wrong item' })
  await expect(edit.getByLabel('1Password reference')).toHaveValue('op://Lab/Nope/password')
  await edit.getByLabel('1Password reference').fill(REF)
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  await page.getByRole('button', { name: 'Close', exact: true }).last().click()
  await strip.getByRole('button', { name: /Reconnect/ }).click()
  await expect.poll(hop.termText).toMatch(/core-sw1#\s*$/)
})
