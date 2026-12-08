import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { isAccount, modelFor, providerName } from '@shared/providers'
import { useUi } from '../../store'
import { useTrust } from '../trust/store'
import { activityKey, airaActivity, deriveAiraState, lastRunFailed, parseActivityKey, providerStatus, runPhase, SUCCESS_MS, type AiraActivity, type AiraState, type ProviderProblem } from './aira-state'
import { useAi } from './store'
import { useWorkspaceChat } from './workspace-chat'

/**
 * The composer's one signal to Aira: focused and not empty. A boolean, set only when it flips, so
 * typing never re-renders the panel per keystroke.
 */
const useSignals = create<{ listening: boolean }>(() => ({ listening: false }))
export function setComposerListening(on: boolean): void {
  if (useSignals.getState().listening !== on) useSignals.setState({ listening: on })
}

/** The provider's problem level for the connected model (G5), from the last health check. */
export function useProviderProblem(): ProviderProblem {
  return useProviderStatus().level
}

export function useProviderStatus(): ReturnType<typeof providerStatus> {
  const settings = useUi((s) => s.settings)
  const health = useTrust((s) => s.health)
  if (!settings?.aiConfigured) return { level: 'none', text: '' }
  // Only a result for the provider and model in use counts (a stale one says nothing).
  const fresh = health && health.provider === settings.aiProvider && health.model === modelFor(settings.aiProvider, settings) ? health : null
  return providerStatus(fresh, providerName(settings.aiProvider), isAccount(settings.aiProvider))
}

/** True for SUCCESS_MS after `key` changes to a new truthy value (never on mount). */
function useBlip(key: string | null): boolean {
  const seen = useRef(key)
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (key === seen.current) return
    seen.current = key
    if (!key) return
    setOn(true)
    const t = setTimeout(() => setOn(false), SUCCESS_MS)
    return () => clearTimeout(t)
  }, [key])
  return on
}

/**
 * Aira's state for a device conversation (a tab's thread), from the real assistant state: the run's
 * phase, the last result, a verified change, the provider's health, read-only and the composer.
 */
export function useAiraState(tabId: string | undefined): AiraState {
  const configured = useUi((s) => !!s.settings?.aiConfigured)
  const readOnly = useUi((s) => s.settings?.aiReadOnly ?? true)
  const listening = useSignals((s) => s.listening)
  const provider = useProviderProblem()
  const thread = useAi((s) => (tabId ? s.byTab[tabId] : undefined))
  const entries = thread?.entries ?? []
  const running = !!thread?.runId
  const phase = running ? runPhase(entries.slice(thread?.run?.from ?? 0)) : null
  // Success: a new answered run (its summary entry), or a change the assistant verified.
  const answered = !running && thread?.lastRun ? thread.lastRun.entryId : null
  const verified = entries.filter((e) => e.kind === 'proposal' && e.change?.judgement?.verified).length
  const doneBlip = useBlip(answered)
  const verifyBlip = useBlip(verified ? `v${verified}` : null)
  return deriveAiraState({ configured, provider, readOnly, phase, listening, failed: !running && lastRunFailed(entries), succeeded: doneBlip || verifyBlip })
}

/**
 * What Aira is doing on any of these tabs (the first one she acts on), or null. Selected as one
 * primitive, so a streamed token re-renders nothing; only a change of phase or command does.
 */
export function useAiraActivity(tabIds: readonly string[]): AiraActivity | null {
  const key = useAi((s) => {
    for (const id of tabIds) {
      const k = activityKey(airaActivity(s.byTab[id]))
      if (k) return k
    }
    return ''
  })
  return useMemo(() => parseActivityKey(key), [key])
}

/** Aira's state in the workspace conversation (one-shot questions: thinking, then an answer or an error). */
export function useWorkspaceAiraState(): AiraState {
  const configured = useUi((s) => !!s.settings?.aiConfigured)
  const readOnly = useUi((s) => s.settings?.aiReadOnly ?? true)
  const listening = useSignals((s) => s.listening)
  const provider = useProviderProblem()
  const pending = useWorkspaceChat((s) => !!s.pendingId && !s.waitingForModel)
  // Words of the answer have arrived: writing, as in a device conversation (runPhase).
  const writing = useWorkspaceChat((s) => !!s.pendingId && !!s.turns.find((t) => t.id === s.pendingId)?.streamed)
  const last = useWorkspaceChat((s) => s.turns.at(-1))
  const answered = !pending && last?.reply ? last.id : null
  const blip = useBlip(answered)
  return deriveAiraState({ configured, provider, readOnly, phase: pending ? (writing ? 'writing' : 'thinking') : null, listening, failed: !pending && !!last?.error, succeeded: blip })
}
