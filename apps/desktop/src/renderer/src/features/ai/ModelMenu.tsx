import { ChevronDown, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { localOnlyRefusal, localOnlySource } from '@shared/local-only'
import { normalizeEndpoint } from '@shared/ollama'
import { type AiProviderId, type ModelList, type OllamaModel, type Settings } from '@shared/types'
import { EFFORT_LABELS, isAccount, isModelId, keyInfo, PROVIDERS, providerAllowed, providerName } from '@shared/providers'
import { cn, MenuCheck, menuItem, menuLabel, menuSeparator, Popover, PopoverContent, PopoverTrigger, Tooltip } from '../../design'
import { openSettings } from '../../lib/settings-nav'
import { useUi } from '../../store'
import { useLocks } from '../trust/store'
import { curatedChoices, EffortField, loadModelList, modelPatch, modelValue, type ModelPatch } from './ModelPicker'
import { modelDisplayName } from './status'
import { useAi } from './store'

/**
 * The model menu: one or two clicks to switch model, like other assistant apps. It opens from the
 * composer pill, the header chip and the palette ("Switch model…"), lists the current provider's
 * models first, then every other provider that is connected and allowed, and ends with the effort.
 * Typing filters; arrows and Enter pick. Main still checks every value it saves.
 */

/**
 * Which trigger has the menu open (one at a time). The model is picked only in the composer (UX
 * audit F18): 'header' is kept for callers that still ask for it and opens the composer pill.
 */
export const useModelMenu = create<{ open: 'composer' | 'header' | null; setOpen: (o: 'composer' | 'header' | null) => void }>((set) => ({
  open: null,
  setOpen: (open) => set({ open: open === 'header' ? 'composer' : open })
}))

/** The short model name a pill shows ("Opus 5.5 · Low", "gpt-6.2-sol", "Default model"). */
export function modelShort(s: Settings, reported: Record<string, string>): { text: string; title: string } {
  const p = s.aiProvider
  const id = modelValue(p, s)
  let name = modelDisplayName(p, id)
  let title = `${providerName(p)} · ${name}`
  if (isAccount(p) && !id) {
    name = reported[p] || 'Default model'
    title = reported[p] ? `${providerName(p)} · ${reported[p]} (the account's default, last reported)` : `${providerName(p)} · the model your plan picks`
  }
  const effort = s.aiEffort?.[p]
  const text = effort && effort !== 'default' ? `${name} · ${EFFORT_LABELS[effort]}` : name
  return { text, title: effort && effort !== 'default' ? `${title}, ${EFFORT_LABELS[effort].toLowerCase()} effort` : title }
}

/** Has what it needs to answer: a key, a sign-in or a picked Ollama model. */
function connected(p: AiProviderId, s: Settings): boolean {
  if (p === 'ollama') return !!s.ollamaModel
  if (isAccount(p)) return !!s.connectedAccounts?.[p]
  return keyInfo(p, s).saved
}

interface Row {
  key: string
  provider: AiProviderId
  id: string
  label: string
  hint?: string
}

/** Lists for the given providers, fetched only while `enabled`; Ollama from its server. */
function useLists(providers: AiProviderId[], s: Settings, enabled: boolean): { lists: Partial<Record<AiProviderId, ModelList>>; ollama: OllamaModel[] | null } {
  const [lists, setLists] = useState<Partial<Record<AiProviderId, ModelList>>>({})
  const [ollama, setOllama] = useState<OllamaModel[] | null>(null)
  const want = providers.join(',')
  useEffect(() => {
    if (!enabled) return
    let live = true
    for (const p of providers) {
      if (p === 'ollama') {
        window.netaira.ai
          .ollamaModels(normalizeEndpoint(s.ollamaEndpoint))
          .then((r) => live && setOllama(r.ok ? r.models : []))
          .catch(() => live && setOllama([]))
      } else void loadModelList(p).then((r) => live && setLists((x) => ({ ...x, [p]: r })))
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `want` stands for `providers`
  }, [want, enabled, s.ollamaEndpoint])
  return { lists, ollama }
}

function ModelMenuBody({ settings, onDone }: { settings: Settings; onDone: () => void }): React.JSX.Element {
  const reported = useAi((x) => x.reported)
  const locks = useLocks()
  const current = settings.aiProvider
  const source = localOnlySource(locks, settings)
  const refused = (p: AiProviderId) =>
    !providerAllowed(p, locks) || (!!source && !!localOnlyRefusal(p, p === 'ollama' ? settings.ollamaEndpoint : null, source))
  // Local only and the policy: a refused provider is not listed, and its list is never asked for.
  const others = PROVIDERS.filter((p) => p !== current && connected(p, settings))
  const providers = [current, ...others.filter((p) => !refused(p))]
  const hidden = others.filter(refused)
  const { lists, ollama } = useLists(providers, settings, true)
  const [query, setQuery] = useState('')
  // -1: the highlight starts on the model in use (on the first match once the user types).
  const [active, setActive] = useState(-1)
  const [error, setError] = useState('')
  const listId = useId()
  const listRef = useRef<HTMLDivElement>(null)

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase()
    const match = (r: Row) => !q || r.label.toLowerCase().includes(q) || r.id.toLowerCase().includes(q) || providerName(r.provider).toLowerCase().includes(q)
    return providers
      .map((p) => {
        const rows: Row[] = []
        if (p === 'ollama') {
          const names = (ollama ?? []).map((m) => m.name)
          if (settings.ollamaModel && !names.includes(settings.ollamaModel)) names.unshift(settings.ollamaModel)
          for (const n of names) rows.push({ key: `${p}:${n}`, provider: p, id: n, label: n })
        } else {
          if (isAccount(p)) rows.push({ key: `${p}:`, provider: p, id: '', label: 'Default model', hint: reported[p] ? reported[p] : 'your plan picks' })
          const choices = lists[p]?.models ?? curatedChoices(p)
          for (const m of choices) rows.push({ key: `${p}:${m.id}`, provider: p, id: m.id, label: m.label, hint: m.label !== m.id ? m.id : undefined })
          const value = modelValue(p, settings)
          if (value && !choices.some((m) => m.id === value)) rows.push({ key: `${p}:${value}`, provider: p, id: value, label: value, hint: 'typed' })
        }
        const shown = rows.filter(match)
        // A typed id for the current provider: "Use … with ChatGPT" (validated like every model id).
        if (p === current && p !== 'ollama' && query.trim() && isModelId(query.trim()) && !rows.some((r) => r.id === query.trim()))
          shown.push({ key: `${p}:custom`, provider: p, id: query.trim(), label: `Use “${query.trim()}”`, hint: 'other model' })
        return { provider: p, rows: shown }
      })
      .filter((x) => x.rows.length)
  }, [providers.join(','), lists, ollama, query, settings, reported, current])

  const flat = sections.flatMap((x) => x.rows)
  const inUse = (r: Row) => r.provider === current && r.id === modelValue(current, settings)
  const at = active < 0 ? Math.max(0, flat.findIndex(inUse)) : Math.min(active, Math.max(0, flat.length - 1))
  const typed = useRef(query)
  useEffect(() => {
    if (typed.current !== query) setActive(0)
    typed.current = query
  }, [query])
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${at}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [at])

  const save = async (patch: ModelPatch & { aiProvider?: AiProviderId }) => {
    setError('')
    try {
      useUi.getState().setSettings(await window.netaira.settings.update(patch))
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '') : String(e))
      return false
    }
  }
  const pick = async (r: Row) => {
    const patch = { ...modelPatch(r.provider, settings, r.id), ...(r.provider !== current ? { aiProvider: r.provider } : {}) }
    if (await save(patch)) onDone()
  }
  const selected = inUse
  const ollamaThinking = (ollama ?? []).find((m) => m.name === settings.ollamaModel)?.thinking === true

  let index = -1
  return (
    <div className="flex max-h-[min(480px,var(--radix-popover-content-available-height,480px))] flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 px-2.5 [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-fg-subtle">
        <Search aria-hidden />
        <input
          autoFocus
          role="combobox"
          aria-label="Find a model"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={flat.length ? `${listId}-${at}` : undefined}
          value={query}
          placeholder="Find a model…"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (flat.length) setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length)
            } else if (e.key === 'Home' && !query) {
              e.preventDefault()
              setActive(0)
            } else if (e.key === 'End' && !query) {
              e.preventDefault()
              setActive(flat.length - 1)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              const r = flat[at]
              if (r) void pick(r)
            }
          }}
          className="h-full w-full min-w-0 bg-transparent text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
        />
      </div>
      <div className={menuSeparator} />
      <div ref={listRef} id={listId} role="listbox" aria-label="Models" className="min-h-0 overflow-y-auto">
        {sections.map((sec) => (
          <div key={sec.provider} role="group" aria-label={providerName(sec.provider)}>
            <div className={menuLabel} aria-hidden>
              {providerName(sec.provider)}
            </div>
            {sec.rows.map((r) => {
              index++
              const i = index
              return (
                <div
                  key={r.key}
                  id={`${listId}-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={i === at}
                  data-highlighted={i === at ? '' : undefined}
                  data-menu-check=""
                  onPointerMove={() => i !== at && setActive(i)}
                  onClick={() => void pick(r)}
                  className={cn(menuItem, 'pl-8')}
                >
                  <MenuCheck on={selected(r)} />
                  <span className="min-w-0 flex-1 truncate">{r.label}</span>
                  {r.hint && <span className="max-w-[45%] shrink-0 truncate pl-4 text-xs text-fg-subtle">{r.hint}</span>}
                </div>
              )
            })}
          </div>
        ))}
        {!flat.length && <div className="px-2.5 py-1.5 text-sm text-fg-subtle">No model matches. Type a full model id to use it.</div>}
      </div>
      {hidden.length > 0 && (
        <p data-testid="model-menu-hidden" className="px-2.5 pt-1.5 text-2xs leading-snug text-fg-subtle">
          {source ? 'Local only' : 'Team policy'}: {hidden.map(providerName).join(', ')} {hidden.length === 1 ? 'is' : 'are'} not offered.
        </p>
      )}
      {error && (
        <div role="alert" className="px-2.5 pt-1.5 text-2xs text-danger">
          {error}
        </div>
      )}
      {(current !== 'ollama' || ollamaThinking) && (
        <>
          <div className={menuSeparator} />
          <div className="flex items-center justify-between gap-3 px-2.5 py-1">
            <span className="text-xs text-fg-subtle">Effort</span>
            <EffortField provider={current} settings={settings} list={lists[current] ?? null} ollamaThinking={ollamaThinking} onChange={(patch) => void save(patch)} />
          </div>
        </>
      )}
      <div className={menuSeparator} />
      <button
        type="button"
        className={cn(menuItem, 'w-full text-left hover:bg-active hover:text-fg focus-visible:bg-active focus-visible:text-fg')}
        onClick={() => {
          onDone()
          openSettings('aiProvider')
        }}
      >
        Assistant settings
      </button>
    </div>
  )
}

/** The menu around a trigger. `place` names the trigger, so the palette can open the visible one. */
export function ModelMenu({ settings, place, children, align = 'end' }: { settings: Settings; place: 'composer' | 'header'; children: React.ReactNode; align?: 'start' | 'end' }): React.JSX.Element {
  const open = useModelMenu((x) => x.open === place)
  const setOpen = useModelMenu((x) => x.setOpen)
  return (
    <Popover open={open} onOpenChange={(o) => setOpen(o ? place : null)}>
      {children}
      <PopoverContent align={align} aria-label="Switch model" className="w-80 p-1 text-fg-muted" onCloseAutoFocus={(e) => {
        if (place !== 'composer') return
        e.preventDefault()
        // Assistant settings opened a dialog: it has focus.
        if (document.querySelector('[role=dialog]')) return
        // Back to the question being typed (the pill sits under it), never to the page.
        const pill = document.querySelector<HTMLElement>('[data-testid="model-pill"]')
        const field = pill?.parentElement?.parentElement?.querySelector<HTMLTextAreaElement>('textarea')
        ;(field ?? pill)?.focus()
      }}>
        <ModelMenuBody settings={settings} onDone={() => setOpen(null)} />
      </PopoverContent>
    </Popover>
  )
}

/** The pill under the composer: the model and effort, one click to the menu. */
export function ModelPill({ settings }: { settings: Settings }): React.JSX.Element {
  const reported = useAi((x) => x.reported)
  const { text, title } = modelShort(settings, reported)
  return (
    <ModelMenu settings={settings} place="composer">
      <Tooltip label={`${title}. Click to switch model.`}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="model-pill"
            aria-label={`Model: ${text}. Switch model`}
            className="ml-auto flex h-7 min-w-0 max-w-[60%] items-center gap-1 rounded-md px-1.5 text-xs text-fg-muted transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg active:bg-active focus-visible:outline-ring data-[state=open]:bg-hover data-[state=open]:text-fg"
          >
            <span className="truncate">{text}</span>
            <ChevronDown aria-hidden className="size-3 shrink-0 text-fg-subtle" />
          </button>
        </PopoverTrigger>
      </Tooltip>
    </ModelMenu>
  )
}

