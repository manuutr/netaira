import { MOD, expect, test } from './fixtures'

/**
 * F2 onboarding against local fake LLM servers (no real Anthropic or Ollama). The Anthropic client
 * in main points at the fixture's fake API; the key below never leaves the machine.
 */

const GOOD_KEY = 'sk-ant-e2e-good-key-0000-wxyz'

test('@ai with no provider: connect in the panel (bad key → specific error), then the kept question runs', async ({ hop }) => {
  const { page } = hop
  await hop.connect('core-sw1')
  await page.keyboard.type('@ai why is bgp to 10.0.0.2 down?\r')
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await expect(setup).toBeVisible()
  await expect(page.getByTestId('ai-waiting')).toBeVisible()
  await expect(setup.getByText('Your question is sent once connected')).toBeVisible()
  // Typing kept going to the device: the panel does not steal focus from the terminal.
  await expect(page.getByRole('textbox', { name: 'Terminal input' })).toBeFocused()
  // P2-11: one privacy line, naming where requests go and what is masked.
  await expect(setup.getByText(/masked|masks/)).toHaveCount(1)
  await expect(setup.getByText(/^Requests go to api\.anthropic\.com with recognized secrets/)).toBeVisible()

  // A wrong key: a specific error, nothing saved.
  await setup.getByLabel('API key').fill('sk-ant-e2e-bad-key-0000')
  await setup.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByTestId('ai-connect-status')).toHaveAttribute('data-code', 'invalid_key')
  await expect(page.getByTestId('ai-connect-status')).toHaveText(/Invalid API key/)
  expect((await page.evaluate(() => window.netaira.settings.get())).hasApiKey).toBe(false)

  // No credits: also specific.
  await setup.getByLabel('API key').fill('sk-ant-e2e-nocredit-0000')
  await setup.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByTestId('ai-connect-status')).toHaveAttribute('data-code', 'no_credits')

  // The right key: connected, the composer is back, and the waiting question is answered.
  await setup.getByLabel('API key').fill(GOOD_KEY)
  await setup.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByPlaceholder(/Ask about core-sw1/)).toBeVisible()
  await expect(page.getByText(/Gi1\/0\/2, the uplink to isp-r2, is administratively down/)).toBeVisible()
  await expect(page.getByTestId('ai-waiting')).toHaveCount(0)
  await expect(page.getByTestId('model-pill')).toHaveText('Opus 5.5')

  // The window only ever learns "configured" and the last 4 characters.
  const s = await page.evaluate(() => window.netaira.settings.get())
  expect(s).toMatchObject({ hasApiKey: true, aiConfigured: true, apiKeyLast4: 'wxyz', aiProvider: 'anthropic', aiModel: 'claude-opus-5-5' })
  expect(JSON.stringify(s)).not.toContain(GOOD_KEY)
  // The key was used by main against the fake API (and the question went with it).
  const posts = hop.llm.anthropic.requests.filter((r) => r.method === 'POST')
  expect(posts.some((r) => JSON.stringify(r.body).includes('why is bgp to 10.0.0.2 down?'))).toBe(true)
  expect(posts.every((r) => r.headers['authorization'] === `Bearer ${GOOD_KEY}` || r.headers['x-api-key'] === GOOD_KEY || /bad|nocredit/.test(String(r.headers['authorization'])))).toBe(true)

  // New conversation can be undone from its toast (UX audit F16): the answer comes back as it was.
  const answer = page.getByText(/Gi1\/0\/2, the uplink to isp-r2, is administratively down/)
  await page.getByRole('button', { name: 'New conversation' }).click()
  await expect(answer).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(answer).toBeVisible()

  // P2-11: the empty panel adds no trust card repeating what setup and the approval card say.
  await page.getByRole('button', { name: 'New conversation' }).click()
  await expect(page.getByTestId('ai-intro')).toHaveCount(0)

  // Settings → Assistant shows the saved key by its last 4 and tests the stored key.
  // The provider chip opens the model picker; its last button opens Settings.
  await page.getByTestId('model-pill').click()
  await page.getByRole('button', { name: 'Assistant settings' }).click()
  const dlg = page.getByRole('dialog', { name: 'Settings' })
  await expect(dlg.getByTestId('api-key-saved')).toHaveText('Saved · ••••wxyz')
  await dlg.getByRole('button', { name: 'Test connection' }).click()
  await expect(dlg.getByTestId('ai-connect-status')).toHaveText('Connected to Claude Opus 5.5')
})

test('local model (Ollama): discover models, connect, and a run with a local output filter', async ({ hop }) => {
  const { page } = hop
  hop.llm.ollama.script.push(
    { tools: [{ name: 'run_show_command', arguments: { command: 'show logging', reason: 'recent events', filter: { tail: 3 } } }] },
    { text: 'The last events show Gi1/0/2 going down.' }
  )
  await hop.connect('core-sw1')
  await page.keyboard.press(`${MOD}+I`)
  const setup = page.getByRole('form', { name: 'Connect a model' })
  await setup.getByRole('radio', { name: 'Ollama' }).click()
  await setup.getByLabel('Ollama server').fill(hop.llm.ollama.url)
  // Discovery picks the first tool-capable model; the picker shows tool support and context size.
  await expect(setup.getByRole('combobox', { name: 'Ollama model' })).toHaveText(/qwen3:8b/)
  await expect(setup.getByText(/runs in suggest mode/)).toBeVisible()
  await setup.getByRole('combobox', { name: 'Ollama model' }).click()
  await expect(page.getByRole('option', { name: /llama2:7b/ })).toContainText('suggest mode')
  await expect(page.getByRole('option', { name: /llama2:7b/ })).toContainText('ctx 4k')
  await expect(page.getByRole('option', { name: /qwen3:8b/ })).toContainText('tools')
  await expect(page.getByRole('option', { name: /qwen3:8b/ })).toContainText('ctx 40k (uses 32k)')
  await page.getByRole('option', { name: /qwen3:8b/ }).click()
  await setup.getByRole('button', { name: 'Connect' }).click()
  const composer = page.getByPlaceholder(/Ask about core-sw1/)
  await expect(composer).toBeVisible()
  await expect(page.getByTestId('model-pill')).toHaveText('qwen3:8b')
  // The server is shown once, in the trust bar under the header (review P1-7).
  await expect(page.getByTestId('ai-destination-label')).toHaveText(/^Ollama · 127\.0\.0\.1:\d+$/)

  await composer.fill('anything in the logs?')
  await composer.press('Enter')
  await expect(page.getByText('The last events show Gi1/0/2 going down.')).toBeVisible()
  // Finished steps fold to one line; open it to see the command card.
  await expect(page.getByTestId('step-summary')).toContainText('show logging')
  await page.getByTestId('step-summary').click()
  // The command card shows the plain command and the local filter.
  await expect(page.getByText('show logging', { exact: true })).toBeVisible()
  await expect(page.getByTestId('step-filter')).toHaveText('· last 3 lines')
  // The device got only the plain command.
  await expect.poll(hop.termText).toMatch(/core-sw1#show logging\s*\r?\n/)
  expect(await hop.termText()).not.toMatch(/\| tail|tail 3/)
  // What the model saw: filtered, labelled.
  const chats = hop.llm.ollama.requests.filter((r) => r.path === '/api/chat' && (r.body as { stream?: boolean }).stream !== false)
  expect(JSON.stringify(chats.at(-1)!.body)).toMatch(/\[Netaira filter last 3 lines: showing last 3 of \d+ lines\]/)
})

test('the grep time budget holds inside Electron main (ReDoS bound is real in the shipped runtime)', async ({ hop }) => {
  const code = await hop.app.evaluate(() => {
    const vm = process.getBuiltinModule('node:vm') as typeof import('node:vm')
    const sandbox = vm.createContext({ re: /(a+)+$/, s: 'a'.repeat(5000) + '!' })
    try {
      vm.runInContext('re.test(s)', sandbox, { timeout: 250 })
      return 'finished'
    } catch (e) {
      return (e as { code?: string }).code ?? String(e)
    }
  })
  expect(code).toBe('ERR_SCRIPT_EXECUTION_TIMEOUT')
})

for (const vendor of ['OpenAI', 'Gemini'] as const) {
  test(`connects ${vendor} and shows its destination without carrying a key across providers`, async ({ hop }) => {
    const { page } = hop
    const host = vendor === 'OpenAI' ? 'api.openai.com' : 'generativelanguage.googleapis.com'
    await hop.app.evaluate((_electron, expectedHost) => {
      const original = globalThis.fetch
      globalThis.fetch = async (url, init) => {
        const target = new URL(String(url))
        if (target.hostname !== expectedHost) {
          if (target.hostname === '127.0.0.1') return original(url, init)
          throw new Error('Unexpected external host in test')
        }
        const gemini = expectedHost.startsWith('generativelanguage')
        const headers = new Headers(init?.headers)
        const key = gemini ? headers.get('x-goog-api-key') : headers.get('Authorization')?.replace(/^Bearer /, '')
        if (key !== 'demo-key-for-this-vendor') throw new Error('Wrong account')
        if (init?.method === 'GET') {
          if (/\/models$/.test(target.pathname)) return Response.json(gemini ? { models: [] } : { data: [] })
          return Response.json(gemini ? { name: 'models/lab-model' } : { id: 'lab-model' })
        }
        const body = JSON.parse(String(init?.body))
        // OpenAI: the Responses API; Gemini: its native API. Both stream server-sent events.
        if (gemini ? !target.pathname.endsWith('/models/lab-model:streamGenerateContent') : body.model !== 'lab-model') throw new Error('Wrong model')
        const names: string[] = gemini ? (body.tools?.[0]?.functionDeclarations ?? []).map((t: { name: string }) => t.name) : (body.tools ?? []).map((t: { name: string }) => t.name)
        const check = names.includes('connection_check')
        const events = gemini
          ? [
              ...(check ? [] : [{ candidates: [{ content: { parts: [{ text: 'Reading the interface state.', thought: true }] } }] }]),
              { candidates: [{ content: { parts: [check ? { functionCall: { name: 'connection_check', args: {} } } : { text: 'The interface is administratively down.' }] }, finishReason: 'STOP' }] }
            ].map((e) => 'data: ' + JSON.stringify(e) + '\r\n\r\n')
          : [
              ...(check ? [] : [{ type: 'response.reasoning_summary_text.delta', item_id: 'rs', summary_index: 0, delta: 'Reading the interface state.' }]),
              check
                ? { type: 'response.output_item.done', item: { type: 'function_call', call_id: 'id1', name: 'connection_check', arguments: '{}' } }
                : { type: 'response.output_text.delta', item_id: 'm', delta: 'The interface is administratively down.' },
              { type: 'response.completed', response: { status: 'completed', model: 'lab-model' } }
            ].map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n')
        return new Response(events.join(''), { headers: { 'Content-Type': 'text/event-stream' } })
      }
    }, host)
    await hop.connect('core-sw1')
    await page.keyboard.press(`${MOD}+I`)
    const form = page.getByRole('form', { name: 'Connect a model' })
    await form.getByLabel('API key').fill('demo-key-for-another-vendor')
    await form.getByRole('radio', { name: vendor }).click()
    await expect(form.getByLabel('API key')).toHaveValue('')
    await form.getByLabel('API key').fill('demo-key-for-this-vendor')
    await form.getByLabel(vendor + ' model ID').fill('lab-model')
    await form.getByRole('button', { name: 'Connect' }).click()
    const composer = page.getByPlaceholder(/Ask about core-sw1/)
    await expect(composer).toBeVisible()
    await expect(page.getByTestId('ai-destination-label')).toHaveText(vendor + ' cloud')
    await composer.fill('Explain the interface status')
    await composer.press('Enter')
    await expect(page.getByText('The interface is administratively down.', { exact: true })).toBeVisible()
    // The model's reasoning streamed into the Thinking block (folded once the answer came).
    await page.getByTestId('ai-thinking').getByRole('button', { name: 'Thinking' }).click()
    await expect(page.getByTestId('ai-thinking')).toContainText('Reading the interface state.')

    await page.getByTestId('model-pill').click()
    await page.getByRole('button', { name: 'Assistant settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await expect(settings.getByTestId('api-key-saved')).toContainText('ndor')
    await settings.getByRole('button', { name: 'Test connection' }).click()
    await expect(settings.getByTestId('ai-connect-status')).toHaveText('Connected to lab-model')
    const other = vendor === 'OpenAI' ? 'Gemini' : 'OpenAI'
    await settings.getByRole('combobox', { name: 'Provider', exact: true }).click()
    await page.getByRole('option', { name: new RegExp(other) }).click()
    await expect(settings.getByLabel(other + ' API key')).toHaveValue('')
    await expect(settings.getByTestId('api-key-saved')).toHaveCount(0)
    // The model picker: the vendor's list (none without a key) and "Other model…" for a typed id.
    await settings.getByRole('combobox', { name: other + ' model', exact: true }).click()
    await page.getByRole('option', { name: /Other model/ }).click()
    await settings.getByRole('textbox', { name: other + ' model id' }).fill('second-model')
    await settings.getByRole('textbox', { name: other + ' model id' }).press('Enter')
    await expect(settings.getByRole('combobox', { name: other + ' model', exact: true })).toHaveText(/second-model/)
    await settings.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(settings).toHaveCount(0)
    const saved = await page.evaluate(() => window.netaira.settings.get())
    expect(saved.aiProvider).toBe(other.toLowerCase())
    expect(saved.aiConfigured).toBe(false)
    expect([saved.openaiModel, saved.geminiModel].sort()).toEqual(['lab-model', 'second-model'])
  })
}
