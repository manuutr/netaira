import { AccountSignIn } from '../ai/AccountSignIn'
import { CLOUD, CLOUD_PROVIDERS, ACCOUNT_PROVIDERS, isAccount, isKeyProvider, providerAllowed, providerName, keyInfo, modelFor } from '@shared/providers'
import { Cloud, HardDrive, RefreshCw } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { DEFAULT_OLLAMA_ENDPOINT, type AiProviderId, type Settings } from '@shared/types'
import { Button, cn, Input, PasswordInput, SelectMenu, Toggle, Tooltip, type SelectOption } from '../../design'
import { GlassSelect } from '../../components/liquid-glass/glass-select'
import { useGlass } from '../../design/glass'
import { hintsEnabled, setHintsEnabled, subscribeHints } from '../../lib/hints'
import { isMac } from '../../lib/keys'
import { doubleTapEnabled, setDoubleTap, subscribeSummonPrefs } from '../summon/prefs'
import { insecureAcked, isInsecureEndpoint, normalizeEndpoint } from '@shared/ollama'
import { EFFORT_HINT, EffortField, ModelField, useModelList, type ModelPatch } from '../ai/ModelPicker'
import { ConnectStatus, EndpointNotice, ollamaOptions, runCheck, TOOL_NOTE, useOllamaModels, type TestState } from '../ai/setup-parts'
import { Row } from './parts'
import { Managed } from '../trust/Managed'
import { useLocks } from '../trust/store'

/**
 * Settings → Assistant: provider, model, key or endpoint, and "Test connection" (which tests the
 * values on screen, with the stored key unless a new one is typed). Changes apply as they are made.
 */
export function AssistantSection({
  form,
  up,
  apiKey,
  setApiKey,
  onRemoveKey,
  vaultMode,
  vaultLocked
}: {
  form: Settings
  up: <K extends keyof Settings>(k: K, v: Settings[K]) => void
  apiKey: string
  setApiKey: (v: string) => void
  onRemoveKey: () => void
  vaultMode?: string
  vaultLocked?: boolean
}): React.JSX.Element {
  const [test, setTest] = useState<TestState>({ kind: 'idle' })
  const locks = useLocks()
  const allowed = (p: AiProviderId) => providerAllowed(p, locks, form.aiLocalOnly)
  const [replacing, setReplacing] = useState(false)
  const ollama = form.aiProvider === 'ollama'
  const cloud = isKeyProvider(form.aiProvider) ? CLOUD[form.aiProvider] : null
  const keyState = isKeyProvider(form.aiProvider) ? keyInfo(form.aiProvider, form) : null
  const model = modelFor(form.aiProvider, form)
  const discovery = useOllamaModels(form.ollamaEndpoint, ollama)
  const models = discovery.result?.ok ? discovery.result.models : []
  const reset = () => setTest({ kind: 'idle' })
  // A provider the policy or Local only refuses: its model and effort are shown but cannot change, and no list is fetched.
  const refused = !allowed(form.aiProvider)
  const modelList = useModelList(form.aiProvider, form.aiProvider !== 'ollama' && !refused)
  const ollamaThinking = models.find((m) => m.name === form.ollamaModel)?.thinking === true
  const apply = (patch: ModelPatch) => {
    for (const [k, v] of Object.entries(patch)) up(k as keyof ModelPatch, v as never)
  }
  // Saved with the form: the acknowledgement names the endpoint, so editing the address voids it.
  const endpoint = normalizeEndpoint(form.ollamaEndpoint)
  const insecure = isInsecureEndpoint(endpoint)
  const acked = insecureAcked(endpoint, form.ollamaInsecureAck)

  const runTest = async () => {
    setTest({ kind: 'testing', label: ollama ? `Asking ${form.ollamaModel || 'the model'}…` : 'Checking with a minimal request…' })
    const result = await runCheck(() =>
      window.netaira.ai.test(
        ollama
          ? { provider: 'ollama', model: form.ollamaModel, endpoint, ...(insecure && acked ? { insecureAck: true } : {}) }
          : { provider: form.aiProvider, model: model.trim(), key: apiKey.trim() || undefined }
      )
    )
    setTest({ kind: 'done', result })
  }

  return (
    <>
      <Row k="aiProvider" label="Provider">
        <ProviderChoice
          disabled={test.kind === 'testing'}
          value={form.aiProvider}
          onValueChange={(v) => {
            setApiKey('')
            setReplacing(false)
            up('aiProvider', v)
            reset()
          }}
          options={[
            ...CLOUD_PROVIDERS.map(value => ({ value, label: value === 'anthropic' ? 'Anthropic (Claude)' : CLOUD[value].label, icon: <Cloud className="size-3.5 text-fg-subtle" />, hint: allowed(value) ? 'cloud' : providerAllowed(value, locks) ? 'off: local only' : 'not allowed by policy', disabled: !allowed(value) })),
            ...ACCOUNT_PROVIDERS.map(value => ({ value, label: providerName(value), hint: allowed(value) || !providerAllowed(value, locks) ? 'subscription' : 'off: local only', disabled: !allowed(value) })),
            { value: 'ollama', label: 'Ollama', icon: <HardDrive className="size-3.5 text-fg-subtle" />, hint: allowed('ollama') ? 'your machine or server' : 'not allowed by policy', disabled: !allowed('ollama') }
          ]}
        />
        {(locks.allowedProviders || locks.aiDisabled) && <Managed className="mt-1" what="Allowed providers" />}
      </Row>

      {isAccount(form.aiProvider) ? <>
        <Row k="aiAccount" label="Account"><AccountSignIn key={form.aiProvider} provider={form.aiProvider} /></Row>
        <Row k="aiModel" label="Model" hint={form.aiProvider === 'copilot' ? 'Default model uses the model your Copilot plan picks. Type another model id your plan includes.' : 'Default model uses the model your ChatGPT plan picks.'}>
          <fieldset disabled={refused} className="contents"><ModelField provider={form.aiProvider} settings={form} list={modelList} onChange={apply} /></fieldset>
        </Row>
      </> : cloud ? (
        <>
          <Row k="apiKey" label="API key" hint="Encrypted in your vault. Never sent to the window or put in a prompt.">
            {keyState?.saved && !replacing ? (
              <div className="flex h-7 items-center gap-2">
                <span data-testid="api-key-saved" className="font-mono text-sm text-fg-muted">
                  Saved · ••••{keyState?.last4 ?? '····'}
                </span>
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setReplacing(true)} disabled={vaultLocked}>
                  Replace
                </Button>
                <Button size="sm" variant="ghost" onClick={onRemoveKey} disabled={vaultLocked}>
                  Remove
                </Button>
              </div>
            ) : (
              <PasswordInput
                aria-label={`${cloud.label} API key`}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value)
                  reset()
                }}
                placeholder={`Paste ${cloud.label} API key`}
                className="font-mono"
              />
            )}
            {vaultMode === 'session' && <div className="mt-1.5 text-2xs text-warn">Session-only vault: a key saved here is forgotten when Netaira quits. Set a master password under Security, or set {form.aiProvider.toUpperCase()}_API_KEY.</div>}
            {vaultLocked && <div className="mt-1.5 text-2xs text-warn">The vault is locked: unlock it to change the key.</div>}
          </Row>
          <Row k="aiModel" label="Model" hint={`Use a model with function calling at ${cloud.host}.`}>
            <fieldset disabled={refused} className="contents"><ModelField provider={form.aiProvider} settings={form} list={modelList} onChange={(patch) => { apply(patch); reset() }} /></fieldset>
          </Row>
        </>
      ) : (
        <>
          <Row k="ollamaEndpoint" label="Ollama server" hint="Device output is redacted before it is sent.">
            <div className="flex gap-2">
              <Input
                aria-label="Ollama server"
                value={form.ollamaEndpoint}
                onChange={(e) => {
                  up('ollamaEndpoint', e.target.value)
                  reset()
                }}
                onBlur={() => endpoint !== form.ollamaEndpoint && up('ollamaEndpoint', endpoint)}
                placeholder={DEFAULT_OLLAMA_ENDPOINT}
                className="font-mono"
              />
              <Tooltip label="Find models">
              <Button size="icon" aria-label="Find models" onClick={discovery.refresh} disabled={discovery.loading}>
                <RefreshCw className={cn(discovery.loading && 'animate-spin')} />
              </Button>
              </Tooltip>
            </div>
            <EndpointNotice
              className="mt-1.5"
              endpoint={endpoint}
              acked={acked}
              onAck={(v) => {
                up('ollamaInsecureAck', v ? endpoint : '')
                reset()
              }}
            />
          </Row>
          <Row k="aiModel" label="Model" hint={TOOL_NOTE}>
            {discovery.result && !discovery.result.ok ? (
              <ConnectStatus state={{ kind: 'done', result: discovery.result }} />
            ) : (
              <SelectMenu
                aria-label="Ollama model"
                value={form.ollamaModel}
                onValueChange={(v) => {
                  up('ollamaModel', v)
                  reset()
                }}
                options={ollamaOptions(models, form.ollamaModel)}
                placeholder={discovery.loading ? 'Looking for models…' : 'Pick a model'}
                disabled={!models.length && !form.ollamaModel}
              />
            )}
          </Row>
        </>
      )}

      {(form.aiProvider !== 'ollama' || ollamaThinking) && (
        <Row k="aiEffort" label="Effort" hint={EFFORT_HINT}>
          <fieldset disabled={refused} className="contents"><EffortField provider={form.aiProvider} settings={form} list={modelList} ollamaThinking={ollamaThinking} onChange={apply} /></fieldset>
        </Row>
      )}

      {!isAccount(form.aiProvider) && <Row k="aiConnection" label="Connection" hint="One minimal request with the values above.">
        <div className="flex min-h-7 items-center gap-3">
          <Button onClick={() => void runTest()} disabled={test.kind === 'testing' || (ollama ? !form.ollamaModel || (insecure && !acked) : !model.trim() || (!keyState?.saved && !apiKey.trim()))}>
            Test connection
          </Button>
          <ConnectStatus state={test} className="min-w-0" />
        </div>
      </Row>}

      <InlineHintsRow />
      <DoubleTapRow />
    </>
  )
}

/**
 * Inline hints (docs/design/LIVENESS-AI.md): the error chip, the selection chip and the catch-up
 * row. A per-machine preference kept by the hint governor (lib/hints.ts), applied at once rather
 * like every setting; turning it back on also clears the "stop offering this" counts.
 */
function InlineHintsRow(): React.JSX.Element {
  const on = useSyncExternalStore(subscribeHints, hintsEnabled)
  return (
    <Row k="inlineHints" label="Inline hints" hint="Explain, Fix and Ask on terminal output. Nothing is sent until you click.">
      <Toggle label="Inline hints" checked={on} onChange={setHintsEnabled} />
    </Row>
  )
}

/**
 * Ask Netaira's optional trigger (docs/design/SUMMON.md): two quick presses of Ctrl (⌘ on macOS) on
 * their own. Off by default; a per-machine preference applied at once (features/summon/prefs.ts).
 */
function DoubleTapRow(): React.JSX.Element {
  const on = useSyncExternalStore(subscribeSummonPrefs, doubleTapEnabled)
  const label = isMac ? 'Double-tap ⌘ to ask' : 'Double-tap Ctrl to ask'
  return (
    <Row k="summonDoubleTap" label={label} hint="Opens Ask Aira.">
      <Toggle label={label} checked={on} onChange={setDoubleTap} />
    </Row>
  )
}

/**
 * The assistant provider: the Liquid Glass select (its list stretches out of the button) where glass
 * draws, our select in high contrast. The row shows the label, so the select's own is for screen readers.
 */
function ProviderChoice({ value, onValueChange, options, disabled }: { value: AiProviderId; onValueChange: (v: AiProviderId) => void; options: SelectOption<AiProviderId>[]; disabled?: boolean }): React.JSX.Element {
  const glass = useGlass()
  if (!glass) return <SelectMenu<AiProviderId> aria-label="Provider" disabled={disabled} value={value} onValueChange={onValueChange} options={options} />
  return (
    <GlassSelect
      label={<span className="sr-only">Provider</span>}
      className="!gap-0 self-start"
      disabled={disabled}
      value={value}
      onValueChange={(v) => v && onValueChange(v as AiProviderId)}
      options={options.map((o) => ({
        value: o.value,
        disabled: o.disabled,
        // The note is drawn, not text: the button shows the chosen option's text, which stays the name.
        label: (
          <span data-hint={o.hint} className="flex min-w-0 flex-1 items-baseline justify-between gap-3 after:shrink-0 after:text-xs after:font-normal after:text-fg-subtle after:content-[attr(data-hint)]">
            {o.label}
          </span>
        )
      }))}
    />
  )
}
