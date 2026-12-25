import { AccountSignIn } from './AccountSignIn'
import { accountModel, CLOUD, PROVIDERS, isAccount, isKeyProvider, keyInfo, modelFor, providerAllowed, providerName } from '@shared/providers'
import { Cloud, HardDrive, RefreshCw } from 'lucide-react'
import { Managed } from '../trust/Managed'
import { policyName, policyPath, useLocks, useTrust } from '../trust/store'
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_OLLAMA_ENDPOINT, type AiProviderId } from '@shared/types'
import { Button, cn, Input, PasswordInput, Segmented, SelectMenu, Tooltip } from '../../design'
import { useUi } from '../../store'
import { Aira } from './Aira'
import { usePersonas } from './personas'
import { insecureAcked, isInsecureEndpoint, normalizeEndpoint } from '@shared/ollama'
import { anthropicOptions, ConnectStatus, EndpointNotice, ollamaOptions, runCheck, TOOL_NOTE, useOllamaModels, type TestState } from './setup-parts'

/**
 * F2: connect inside the panel. Replaces the composer while no provider is configured (P1-7).
 * Anthropic: paste a key, Netaira makes a real minimal request, then saves it in the vault.
 * Ollama: point at a local server, pick a discovered model. Nothing blocks: the panel's question
 * (if any) waits above and is sent once this succeeds.
 */
/** `greeted`: the empty conversation above already says hello, so the setup goes straight to the form. */
export function AiSetup({ pendingQuestion, greeted = false }: { pendingQuestion: boolean; greeted?: boolean }): React.JSX.Element {
  const settings = useUi((s) => s.settings)
  const persona = usePersonas().active
  const vault = useUi((s) => s.vault)
  const locks = useLocks()
  const policy = useTrust((s) => s.policy)
  const allowed = (p: AiProviderId) => providerAllowed(p, locks, !!settings?.aiLocalOnly)
  const [provider, setProvider] = useState<AiProviderId>(() => {
    const want = settings?.aiProvider ?? 'anthropic'
    return allowed(want) ? want : PROVIDERS.find(allowed) ?? want
  })
  const [key, setKey] = useState('')
  const [model, setModel] = useState(() => modelFor(provider, settings))
  const [endpoint, setEndpoint] = useState(settings?.ollamaEndpoint || DEFAULT_OLLAMA_ENDPOINT)
  const [localModel, setLocalModel] = useState(settings?.ollamaModel ?? '')
  const [state, setState] = useState<TestState>({ kind: 'idle' })
  // Remote plain-http: the user must accept unencrypted traffic to exactly this endpoint (main checks too).
  const [ackFor, setAckFor] = useState(settings?.ollamaInsecureAck ?? '')
  const insecure = isInsecureEndpoint(normalizeEndpoint(endpoint))
  const acked = insecureAcked(normalizeEndpoint(endpoint), ackFor)
  const discovery = useOllamaModels(endpoint, provider === 'ollama')
  const models = discovery.result?.ok ? discovery.result.models : []
  // A model with tool calling first; one without runs in suggest mode.
  const pickLocal = localModel || models.find((m) => m.tools === true)?.name || models[0]?.name || ''
  const cloud = isKeyProvider(provider) ? CLOUD[provider] : null
  const keyState = isKeyProvider(provider) ? keyInfo(provider, settings) : null
  const savedKey = !!keyState?.saved
  const busy = state.kind === 'testing'

  const form = useRef<HTMLFormElement>(null)
  // The button that led here ("Connect a model") is gone: the form takes the keyboard it left behind,
  // never one that is somewhere (the terminal, when the panel is just shown).
  useEffect(() => {
    // The ask box holds it for a moment more, while it leaves.
    let left = 60
    let id = requestAnimationFrame(function look() {
      if (document.activeElement === document.body) form.current?.querySelector<HTMLElement>('[role=radio][aria-checked=true]')?.focus()
      else if (--left) id = requestAnimationFrame(look)
    })
    return () => cancelAnimationFrame(id)
  }, [])
  // Connected: the question box takes this form's place, and the keyboard goes on there. The button
  // that had it is gone, and what was typed next went nowhere.
  const goOn = () => {
    const panel = form.current?.parentElement?.parentElement
    let tries = 10
    const look = () => {
      if (document.activeElement !== document.body && !form.current?.contains(document.activeElement)) return
      const box = form.current?.isConnected ? null : panel?.querySelector<HTMLTextAreaElement>('textarea')
      if (box) box.focus()
      else if (--tries) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  }

  const connect = async () => {
    if (busy) return
    if (cloud && (!model.trim() || (!key.trim() && !savedKey))) return
    if (provider === 'ollama' && (!pickLocal || (insecure && !acked))) return
    setState({ kind: 'testing', label: isAccount(provider) ? 'Connecting your account…' : cloud ? 'Checking the key with a minimal request…' : `Loading ${pickLocal} (the first request can take a minute)…` })
    const result = await runCheck(() =>
      window.netaira.ai.connect(isAccount(provider) ? { provider, model: accountModel(provider, settings) } : cloud ? { provider, model: model.trim(), key: key.trim() || undefined } : { provider, model: pickLocal, endpoint: normalizeEndpoint(endpoint), ...(insecure && acked ? { insecureAck: true } : {}) })
    )
    setState({ kind: 'done', result })
    if (result.settings) {
      setKey('')
      // Flips aiConfigured: the store sends any waiting question and the composer comes back.
      goOn()
      useUi.getState().setSettings(result.settings)
    }
  }

  const pick = (id: AiProviderId) => {
    if (busy || provider === id) return
    setKey('')
    setModel(modelFor(id, settings))
    setProvider(id)
    setState({ kind: 'idle' })
  }

  if (policy.state === 'invalid' || locks.aiDisabled)
    return (
      <div data-testid="ai-off-by-policy" role="status" className="text-xs text-danger">
        Aira is off: the team policy file is invalid. Read-only mode is on. Ask your administrator to fix {policyPath(policy.source)}.
      </div>
    )
  if (!PROVIDERS.some(allowed))
    return (
      <div data-testid="ai-off-by-policy" role="status" className="text-xs text-fg-muted">
        Aira is turned off by {policyName(policy)}: no model provider is allowed. <Managed />
      </div>
    )

  return (
    <form
      ref={form}
      aria-label="Connect a model"
      className="space-y-2.5"
      onSubmit={(e) => {
        e.preventDefault()
        void connect()
      }}
    >
      {/* Round 7: under an empty conversation's greeting the setup does not greet again (one fact, one place). */}
      {!greeted && (
        <div data-testid="aira-intro" className="flex items-center gap-2.5">
          <Aira state="idle" avatar={persona.avatar} size={28} />
          <p className="min-w-0 text-xs text-fg">Hi, I'm {persona.name}. Connect a model and I'll read your devices with you.</p>
        </div>
      )}
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-medium text-fg">Connect a model</h2>
        {pendingQuestion && <span className="text-2xs text-fg-subtle">Your question is sent once connected</span>}
      </div>
      <Segmented
        label="Model provider"
        value={provider}
        onChange={pick}
        className="grid h-auto w-full grid-cols-2 gap-0.5 [&>button]:h-7 [&>button]:justify-start [&>button]:px-2.5"
        items={PROVIDERS.map(value => ({
          value, label: providerName(value),
          icon: value === 'ollama' ? <HardDrive /> : <Cloud />, disabled: busy || !allowed(value)
        }))}
      />
      {locks.allowedProviders && <Managed what={`Allowed: ${locks.allowedProviders.join(', ') || 'none'}`} />}
      {settings?.aiLocalOnly && !locks.assistantLocalOnly && (
        <p data-testid="ai-local-only" className="text-2xs leading-snug text-fg-muted">
          Keep the assistant on this machine is on: only Ollama at a localhost address can be used. Turn it off in Settings › Assistant.
        </p>
      )}
      {/* P2-11: one privacy line. A cloud key says where requests go in its own line below. */}
      {!cloud && (
        <p className="text-2xs leading-snug text-fg-muted">
          Netaira masks recognized secrets, device names and interface descriptions. Network addresses and free-form notes can still reach the model.
        </p>
      )}

      {isAccount(provider) ? <AccountSignIn key={provider} provider={provider} onUse={() => void connect()} /> : cloud ? (
        <div className="space-y-2">
          <div className="space-y-1">
            <label htmlFor="ai-api-key" className="text-2xs font-medium text-fg-muted">
              API key
            </label>
            <PasswordInput
              id="ai-api-key"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={savedKey ? `Saved key ••••${keyState?.last4 ?? ''} · paste to replace` : `Paste ${cloud.label} API key`}
              className="font-mono"
            />
          </div>
          {provider === 'anthropic'
            ? <SelectMenu aria-label="Claude model" value={model} onValueChange={setModel} options={anthropicOptions(model)} />
            : <label className="block space-y-1 text-2xs text-fg-muted">{cloud.label} model ID
                <Input value={model} onChange={(e) => setModel(e.target.value)} className="font-mono" />
              </label>}
          <p className="text-2xs leading-snug text-fg-muted">
            Requests go to {cloud.host} with recognized secrets, device names and interface descriptions masked; network addresses and free-form notes can still reach the model. The key is encrypted in your vault.
          </p>
          {vault?.mode === 'session' && <p className="text-2xs text-warn">Session-only vault: the key is forgotten when Netaira quits.</p>}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="space-y-1">
            <label htmlFor="ai-ollama-endpoint" className="text-2xs font-medium text-fg-muted">
              Ollama server
            </label>
            <div className="flex gap-1.5">
              <Input id="ai-ollama-endpoint" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} onBlur={() => setEndpoint(normalizeEndpoint(endpoint))} className="font-mono" placeholder={DEFAULT_OLLAMA_ENDPOINT} />
              <Tooltip label="Find models">
              <Button size="icon" aria-label="Find models" onClick={discovery.refresh} disabled={discovery.loading}>
                <RefreshCw className={cn(discovery.loading && 'animate-spin')} />
              </Button>
              </Tooltip>
            </div>
          </div>
          {discovery.result && !discovery.result.ok ? (
            <ConnectStatus state={{ kind: 'done', result: discovery.result }} />
          ) : (
            <SelectMenu
              aria-label="Ollama model"
              value={pickLocal}
              onValueChange={(v) => {
                setLocalModel(v)
                setState({ kind: 'idle' })
              }}
              options={ollamaOptions(models, localModel)}
              placeholder={discovery.loading ? 'Looking for models…' : discovery.result?.ok && !models.length ? 'No models installed: ollama pull qwen3' : 'Pick a model'}
              disabled={!models.length && !localModel}
            />
          )}
          <EndpointNotice endpoint={normalizeEndpoint(endpoint)} acked={acked} onAck={(v) => setAckFor(v ? normalizeEndpoint(endpoint) : '')} />
          <p className="text-2xs leading-snug text-fg-subtle">{TOOL_NOTE}</p>
        </div>
      )}

      <div className="flex items-center gap-2">
        {!isAccount(provider) && <Button
          type="submit"
          variant="primary"
          className="shrink-0"
          disabled={busy || (cloud ? !model.trim() || (!key.trim() && !savedKey) : !pickLocal || (insecure && !acked)) || (!!cloud && !!vault?.locked)}
        >
          {busy ? 'Connecting…' : 'Connect'}
        </Button>}
        <ConnectStatus state={state} className="min-w-0" />
        {cloud && vault?.locked && state.kind === 'idle' && <span className="text-2xs text-warn">Unlock the vault to save a key.</span>}
      </div>
    </form>
  )
}
