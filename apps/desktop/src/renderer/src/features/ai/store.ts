import { create } from 'zustand'
import { activePersona } from '@shared/persona'
import type { AgentEvent, AgentSuggestion, ChangeAction, ChangeNet, ChangePlanRequest, ChangeUpdate, StepStatus } from '@shared/types'
import type { DocumentSource } from '@shared/documents'
import { useUi } from '../../store'
import { useTrust } from '../trust/store'
import { markChecklist } from '../../lib/checklist'
import { batchStream } from './event-batch'
import { selectDeviceChat, wireWorkspaceChat } from './workspace-chat'
import { explainDisplay } from './status'
import { foldedSteps } from './fold'
import { wireImage, type DraftImage } from './images'
import { toast } from '../../lib/notify'
import { errorText } from '../../lib/errors'

export type Entry =
  /** `display`: what the thread shows when it differs from the prompt sent (an explain intent). */
  | { kind: 'user'; id: string; text: string; display?: string; selection?: boolean; /** Small data: URL thumbnails of the attached images (the images themselves are not kept here). */ images?: string[] }
  /** `persona`: who answered, captured when the run started (older entries fall back to the current persona). */
  | { kind: 'assistant'; id: string; text: string; thinking: string; persona?: PersonaStamp }
  | { kind: 'step'; id: string; command: string; status: StepStatus; cmdKind?: string; reason?: string; durationMs?: number; bytes?: number; preview?: string; filter?: string; filterNote?: string; target?: string; sources?: DocumentSource[] }
  | {
      kind: 'proposal'
      id: string
      commands: string[]
      rationale: string
      wrapper?: { before: string[]; after: string[]; abort?: string[]; candidate?: boolean }
      disruptive?: { reasons: string[]; confirm: string }
      exec?: boolean
      /** Proposals v2 (ProposalCard.tsx). */
      rollback?: string[]
      verify?: { command: string; expect: string }[]
      net?: ChangeNet
      copied?: { section: 'commands' | 'rollback' | 'verify'; index: number; from: string }[]
      notice?: string
      unknown?: number[]
      groups?: { head: number; members: number[] }[]
      /** G3: the running config of the stanzas it changes (or why it could not be read). */
      current?: Extract<AgentEvent, { type: 'proposal' }>['current']
      /** A change plan the user wrote (Plan a change). */
      authored?: boolean
      /** An outside tool call waiting for Approve (Settings › Outside tools). */
      outside?: { server: string; destination: string }
      /** After the approval: the applied change (arm, apply, verify, confirm or rollback). */
      change?: ChangeUpdate
      state: 'pending' | 'approved' | 'rejected' | 'expired'
      /** Why an expired proposal closed without a decision here (timeout, cancel, run ended). */
      closed?: string
    }
  | { kind: 'error'; id: string; text: string }
  /** Suggest mode: commands the model proposed; each runs (in main, by id) only when clicked. */
  | { kind: 'suggestions'; id: string; items: AgentSuggestion[]; ran: string[] }

/** A change or command that still needs you: waiting for approval, being applied, or not yet confirmed or rolled back. */
export function decisionOpen(e: Entry): boolean {
  if (e.kind !== 'proposal') return false
  if (e.state === 'pending') return true
  return !!e.change && !['confirmed', 'rolled-back', 'expired', 'failed'].includes(e.change.phase)
}

/** The persona that answers a run: its name and avatar id at the moment the run started. */
export interface PersonaStamp {
  name: string
  avatar: string
}
export function personaStamp(): PersonaStamp {
  const s = useUi.getState().settings
  // Under the team policy's `personas: "builtin"` stored personas are ignored, as in main.
  const only = useTrust.getState().policy.locks.builtinPersonasOnly
  const p = activePersona({ assistantPersonas: only ? [] : s?.assistantPersonas, assistantPersonaId: s?.assistantPersonaId })
  return { name: p.name, avatar: p.avatar }
}

/** The per-run token budget meter (Trust UX). */
export interface RunUsage {
  used: number
  budget: number
  inputTokens: number
  outputTokens: number
  costUsd: number | null
  closing?: boolean
}

interface Thread {
  entries: Entry[]
  /** The last run's token use against its budget. */
  usage?: RunUsage
  /** The last run was on a model without tool calling. */
  suggest?: boolean
  /** 'pending' between asking and main returning the run id. */
  runId?: string
  /** F2: asked before any provider was connected; sent as soon as one is. */
  waiting?: { prompt: string; selection?: string; entryId: string; opts?: AskOptions }
  /**
   * When the current run started (the status line's timer) and how many entries came before it.
   * `wait`: a model request is open (main's `turn` start), with the time anything last arrived
   * from the provider: the "No response from …" notice reads it. `model`: what answers.
   */
  run?: { at: number; from: number; wait?: { provider: string; last: number }; model?: RunModel; persona?: PersonaStamp }
  /** Stop was asked: when main has not returned the run id yet, cancel as soon as it does. */
  stopAsked?: boolean
  /** The last run that answered without an error: "Answered in 6.2s · 3 steps · gpt-6.2-sol · medium" after `entryId`. */
  lastRun?: { ms: number; steps: number; entryId: string; model?: RunModel }
  /** A new value each time a run ends without an error or a stop, whether or not it wrote an answer (a plan, a clicked suggestion): a queued question goes on it. */
  endedWell?: string
}

/**
 * The model an account's default last answered with, kept per window profile so the pill can name
 * it after a restart (a convenience: model ids only, never content; empty when storage is blocked).
 */
const REPORTED_KEY = 'hopline.reportedModels'
function loadReported(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(REPORTED_KEY) ?? '{}')
    if (!v || typeof v !== 'object') return {}
    return Object.fromEntries(Object.entries(v).filter((x): x is [string, string] => typeof x[1] === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/.test(x[1])))
  } catch {
    return {}
  }
}
function saveReported(r: Record<string, string>): void {
  try {
    localStorage.setItem(REPORTED_KEY, JSON.stringify(r))
  } catch {
    /* storage blocked: the pill says "Default model" */
  }
}

/** Per run: whether its current turn uses the account default model (no model chosen). */
const turnOnDefault = new Map<string, boolean>()

/** The model of a run: reported by the provider when it did, else the one selected ('' for an account's default). */
export interface RunModel {
  provider: string
  model: string
  effort?: string
  reported?: boolean
}

interface AiState {
  byTab: Record<string, Thread>
  /** Per provider, the model it last reported answering with (the header chip shows it). */
  reported: Record<string, string>
  /** `display`: the line the thread shows instead of `prompt` (explain intents). */
  ask: (tabId: string, prompt: string, selection?: string, display?: string, opts?: AskOptions) => Promise<void>
  /** Send every question that waited for a provider (called when one gets connected). */
  flushWaiting: () => void
  cancel: (tabId: string) => void
  /** Forget the conversation now, here and in main (no undo). */
  reset: (tabId: string) => void
  /**
   * New conversation with an undo (UX audit F16): the thread is hidden at once and kept, whole, for
   * CLEAR_UNDO_MS; main forgets it only when that time is up or before this tab's next run.
   */
  clear: (tabId: string) => void
  /** Bring back the thread `clear` hid, on the same tab and device only. False when it can't. */
  undoClear: (tabId: string) => boolean
  /**
   * `ack`: the hostname typed for a disruptive proposal (main checks it; a mismatch keeps it
   * pending). `lines`: the ticked line indexes (main re-checks the subset).
   */
  decide: (tabId: string, proposalId: string, approve: boolean, ack?: string, lines?: number[]) => Promise<void>
  /** Confirm or roll back an applied change. */
  act: (proposalId: string, action: ChangeAction) => Promise<void>
  /** Suggest mode: run one suggestion by id (main holds the command). */
  runSuggestion: (tabId: string, entryId: string, suggestionId: string) => Promise<void>
  /** Plan a change: the user's own lines go to main, which checks them and shows the card. Throws main's refusal. */
  runPlan: (req: ChangePlanRequest) => Promise<void>
  apply: (e: AgentEvent) => void
}

/** `summon`: asked from the summon bar (docs/design/SUMMON.md); main offers its ```cli commands as suggestions. */
export interface AskOptions {
  summon?: boolean
  /** Images attached in the composer (features/ai/images.ts). */
  images?: DraftImage[]
}

const uid = () => crypto.randomUUID()

/** Main's answer when a proposal already timed out, was cancelled or was decided elsewhere. */
export const NO_LONGER_OPEN = 'This proposal is no longer open'

const CLOSED_TEXT: Record<'timeout' | 'cancelled' | 'run-ended' | 'gone', string> = {
  timeout: 'The approval timed out. Nothing was applied.',
  cancelled: 'The run was cancelled. Nothing was applied.',
  'run-ended': 'The run ended. Nothing was applied.',
  gone: `${NO_LONGER_OPEN}. Nothing was applied.`
}

/** Close every still-pending proposal (or just `id`) as expired, with the reason shown on the card. */
function expire(entries: Entry[], why: keyof typeof CLOSED_TEXT, id?: string): Entry[] {
  return entries.map((e) => (e.kind === 'proposal' && e.state === 'pending' && (id === undefined || e.id === id) ? { ...e, state: 'expired', closed: CLOSED_TEXT[why] } : e))
}

/** How long "Conversation cleared" offers Undo. */
export const CLEAR_UNDO_MS = 8000

/**
 * Threads hidden by `clear`, by tab, with the session the tab showed: Undo restores to that tab
 * only, and only while it still shows the same device (never into another device's conversation).
 */
const cleared = new Map<string, { thread: Thread; sessionId: string | undefined }>()
const clearToastId = (tabId: string) => `ai-clear:${tabId}`

/** Make a pending clear final: main forgets the conversation. Awaited before this tab's next run. */
export async function commitClear(tabId: string): Promise<void> {
  if (!cleared.delete(tabId)) return
  toast.dismiss(clearToastId(tabId))
  await window.netaira.agent.reset(tabId)
}

/** A clear waits for its undo window on this tab (tests, and the panel's Undo). */
export const clearPending = (tabId: string): boolean => cleared.has(tabId)

/** Reasoning text kept per answer in the panel (main caps it per turn too; a long run has many turns). */
export const MAX_PANEL_THINKING = 200_000

export const useAi = create<AiState>((set, get) => {
  const patch = (tabId: string, f: (t: Thread) => Thread) =>
    set((s) => ({ byTab: { ...s.byTab, [tabId]: f(s.byTab[tabId] ?? { entries: [] }) } }))

  /** Start a run whose user entry is already shown. */
  const run = async (tabId: string, prompt: string, selection?: string, opts?: AskOptions) => {
    try {
      // A cleared conversation is forgotten in main before the next question reaches it (only then
      // is there anything to wait for: the usual path stays synchronous up to the IPC call).
      if (cleared.has(tabId)) await commitClear(tabId)
      markChecklist('assistant')
      const { runId } = await window.netaira.agent.run({ tabId, prompt, selection, ...(opts?.summon ? { summon: true } : {}), ...(opts?.images?.length ? { images: opts.images.map(wireImage) } : {}) })
      // Events may already have arrived (or the run may already be done): only fill in a still-pending id.
      patch(tabId, (t) => (t.runId === 'pending' ? { ...t, runId } : t))
      settleStop(tabId, runId)
    } catch (e) {
      const text = errorText(e)
      patch(tabId, (t) => ({ ...t, runId: undefined, entries: [...t.entries, { kind: 'error', id: uid(), text }] }))
    }
  }

  /** A Stop pressed while the run id was still pending (Esc right after sending). */
  const settleStop = (tabId: string, runId: string) => {
    if (get().byTab[tabId]?.stopAsked) stop(tabId, runId)
  }
  /** A Stop that did not reach main is not one: the run goes on, and its end counts as an answer again. */
  const stop = (tabId: string, runId: string) =>
    void window.netaira.agent.cancel(runId).catch((e: unknown) => {
      patch(tabId, (t) => (t.runId === runId ? { ...t, stopAsked: undefined } : t))
      toast.error('Could not stop the run', { description: errorText(e) })
    })
  const started = (t: Thread): Thread['run'] => ({ at: Date.now(), from: t.entries.length, persona: personaStamp() })

  return {
    byTab: {},
    reported: loadReported(),

    ask: async (tabId, prompt, selection, display, opts) => {
      const cur = get().byTab[tabId]
      if (cur?.runId) return
      const user: Entry = { kind: 'user', id: uid(), text: prompt, display: display && display !== prompt ? display : undefined, selection: !!selection, ...(opts?.images?.length ? { images: opts.images.map((i) => i.thumb) } : {}) }
      if (!useUi.getState().settings?.aiConfigured) {
        // No dead end: open the panel on the connect card and keep the question for after.
        // Asking again before connecting replaces the waiting question (the last one wins).
        patch(tabId, (t) => ({
          ...t,
          waiting: { prompt, selection, entryId: user.id, ...(opts ? { opts } : {}) },
          entries: [...t.entries.filter((e) => e.id !== t.waiting?.entryId), user]
        }))
        useUi.getState().set({ aiOpen: true })
        return
      }
      patch(tabId, (t) => ({ ...t, runId: 'pending', stopAsked: false, run: started(t), entries: [...t.entries, user] }))
      await run(tabId, prompt, selection, opts)
    },

    flushWaiting: () => {
      for (const [tabId, t] of Object.entries(get().byTab)) {
        if (!t.waiting || t.runId) continue
        const { prompt, selection, opts } = t.waiting
        // The waiting question is already the last entry: the run starts before it.
        patch(tabId, (x) => ({ ...x, waiting: undefined, runId: 'pending', stopAsked: false, run: { at: Date.now(), from: Math.max(0, x.entries.length - 1) } }))
        void run(tabId, prompt, selection, opts)
      }
    },


    cancel: (tabId) => {
      const runId = get().byTab[tabId]?.runId
      if (!runId) return
      // Remembered to the end of the run too: a stopped run did not answer (no summary, no queued question).
      patch(tabId, (t) => ({ ...t, stopAsked: true }))
      if (runId !== 'pending') stop(tabId, runId)
    },

    reset: (tabId) => {
      cleared.delete(tabId)
      toast.dismiss(clearToastId(tabId))
      void window.netaira.agent.reset(tabId)
      patch(tabId, () => ({ entries: [] }))
    },

    clear: (tabId) => {
      const t = get().byTab[tabId]
      if (!t || t.runId || !t.entries.length) return
      // An earlier clear on this tab is final now: one undo at a time, for the latest clear.
      if (cleared.has(tabId)) void commitClear(tabId)
      const sessionId = useUi.getState().tabs.find((x) => x.tabId === tabId)?.sessionId
      cleared.set(tabId, { thread: t, sessionId })
      set((s) => ({ byTab: { ...s.byTab, [tabId]: { entries: [] } } }))
      toast('Conversation cleared', {
        id: clearToastId(tabId),
        duration: CLEAR_UNDO_MS,
        action: { label: 'Undo', onClick: () => void get().undoClear(tabId) },
        // The toast's own end makes it final (its timer pauses while hovered, so this never runs early).
        onAutoClose: () => void commitClear(tabId),
        onDismiss: () => void commitClear(tabId)
      })
    },

    undoClear: (tabId) => {
      const kept = cleared.get(tabId)
      if (!kept) return false
      cleared.delete(tabId)
      toast.dismiss(clearToastId(tabId))
      const tab = useUi.getState().tabs.find((x) => x.tabId === tabId)
      const cur = get().byTab[tabId]
      // The tab is gone, shows another device, or has a new conversation: nothing to restore into.
      if (!tab || tab.sessionId !== kept.sessionId || cur?.runId || cur?.entries.length) {
        void window.netaira.agent.reset(tabId)
        return false
      }
      set((s) => ({ byTab: { ...s.byTab, [tabId]: kept.thread } }))
      return true
    },

    act: (proposalId, action) => window.netaira.agent.change(proposalId, action),

    decide: async (tabId, proposalId, approve, ack, lines) => {
      try {
        await window.netaira.agent.decide(proposalId, approve, ack, lines)
      } catch (e) {
        // Timed out or cancelled in main before this click: the card must not claim a decision.
        if (e instanceof Error && e.message.includes(NO_LONGER_OPEN)) {
          patch(tabId, (t) => ({ ...t, entries: expire(t.entries, 'gone', proposalId) }))
          return
        }
        throw e
      }
      patch(tabId, (t) => ({
        ...t,
        entries: t.entries.map((e) => (e.kind === 'proposal' && e.id === proposalId && e.state === 'pending' ? { ...e, state: approve ? 'approved' : 'rejected' } : e))
      }))
    },

    runSuggestion: async (tabId, entryId, suggestionId) => {
      const cur = get().byTab[tabId]
      if (cur?.runId) return
      if (cleared.has(tabId)) await commitClear(tabId)
      patch(tabId, (t) => ({
        ...t,
        runId: 'pending',
        stopAsked: false,
        run: started(t),
        entries: t.entries.map((x) => (x.kind === 'suggestions' && x.id === entryId ? { ...x, ran: [...x.ran, suggestionId] } : x))
      }))
      try {
        const { runId } = await window.netaira.agent.runSuggestion(suggestionId)
        patch(tabId, (t) => (t.runId === 'pending' ? { ...t, runId } : t))
        settleStop(tabId, runId)
      } catch (e) {
        const text = errorText(e)
        patch(tabId, (t) => ({ ...t, runId: undefined, entries: [...t.entries, { kind: 'error', id: uid(), text }] }))
      }
    },

    runPlan: async (req) => {
      const tabId = req.tabId
      if (get().byTab[tabId]?.runId) throw new Error('Aira is working on this session; wait for it to finish or stop it first')
      if (cleared.has(tabId)) await commitClear(tabId)
      patch(tabId, (t) => ({ ...t, runId: 'pending', stopAsked: false, run: started(t) }))
      try {
        const { runId } = await window.netaira.agent.plan(req)
        patch(tabId, (t) => (t.runId === 'pending' ? { ...t, runId } : t))
        settleStop(tabId, runId)
      } catch (e) {
        patch(tabId, (t) => (t.runId === 'pending' ? { ...t, runId: undefined } : t))
        throw e
      }
    },

    apply: (e) => {
      const tabId = e.tabId
      if (!tabId) return
      // A run main started on its own on a cleared tab: the clear is final (no undo into a live run).
      if (e.type !== 'change' && cleared.has(tabId)) void commitClear(tabId)
      // The agent drives this tab from its first step or card until the run is done: the terminal
      // must not adopt its echoed commands as the user's line (autocomplete, "@ai").
      if (e.type === 'step' || e.type === 'proposal') {
        if (!useUi.getState().tabs.find((t) => t.tabId === tabId)?.agentBusy) useUi.getState().updateTab({ tabId, agentBusy: true })
      } else if (e.type === 'done') {
        useUi.getState().updateTab({ tabId, agentBusy: false })
        // A failed run (Ollama stopped, a network error): check the provider again, so the trust
        // bar's dot does not stay green after a failure (review P2).
        if (e.error) void useTrust.getState().checkHealth()
      }
      // The chip names the account default by what the provider reported; a turn on a chosen model never does.
      if (e.type === 'turn' && e.state === 'start') turnOnDefault.set(e.runId, e.model === '')
      if (e.type === 'turn' && e.state === 'end' && e.reported && e.model && turnOnDefault.get(e.runId))
        set((s) => {
          if (s.reported[e.provider] === e.model) return s
          const reported = { ...s.reported, [e.provider]: e.model }
          saveReported(reported)
          return { reported }
        })
      if (e.type === 'done') turnOnDefault.delete(e.runId)
      if (e.type === 'change') {
        // May arrive after the run ended (a confirm from the card): it never marks a run active.
        const { type: _t, runId: _r, tabId: _tab, proposalId, ...u } = e
        const withChange = (t: Thread): Thread => ({ ...t, entries: t.entries.map((x) => (x.kind === 'proposal' && x.id === proposalId ? { ...x, state: x.state === 'pending' ? 'approved' : x.state, change: u } : x)) })
        patch(tabId, withChange)
        // A cleared thread keeps its change cards current, so Undo brings back what is true now.
        const kept = cleared.get(tabId)
        if (kept) kept.thread = withChange(kept.thread)
        return
      }
      patch(tabId, (t0) => {
        // A run main started on its own (no ask here): its timer starts with its first event.
        const t = e.type === 'done' ? t0 : { ...t0, runId: e.runId, run: t0.run ?? started(t0) }
        const entries = [...t.entries]
        const last = entries.at(-1)
        // Anything from the provider while a request is open: it is alive.
        const alive = (x: Thread): Thread => (x.run?.wait ? { ...x, run: { ...x.run, wait: { ...x.run.wait, last: Date.now() } } } : x)
        switch (e.type) {
          case 'turn': {
            const run = t.run ?? started(t)!
            const model: RunModel = { provider: e.provider, model: e.model, ...(e.effort ? { effort: e.effort } : {}), ...(e.reported ? { reported: true } : {}) }
            return e.state === 'start'
              ? { ...t, run: { ...run, wait: { provider: e.provider, last: Date.now() }, model: run.model?.provider === e.provider && run.model.reported ? run.model : model } }
              : { ...t, run: { ...run, wait: undefined, model: e.reported || !run.model?.reported ? model : run.model } }
          }
          case 'activity':
            return alive(t)
          case 'text':
          case 'thinking': {
            const target =
              last?.kind === 'assistant' ? { ...last } : ({ kind: 'assistant', id: uid(), text: '', thinking: '', ...(t.run?.persona ? { persona: t.run.persona } : {}) } as Extract<Entry, { kind: 'assistant' }>)
            if (e.type === 'text') target.text += e.text
            else if (target.thinking.length < MAX_PANEL_THINKING) target.thinking += e.text.slice(0, MAX_PANEL_THINKING - target.thinking.length)
            if (last?.kind === 'assistant') entries[entries.length - 1] = target
            else entries.push(target)
            return alive({ ...t, entries })
          }
          case 'step': {
            const i = entries.findIndex((x) => x.kind === 'step' && x.id === e.stepId)
            const prev = i >= 0 ? (entries[i] as Extract<Entry, { kind: 'step' }>) : undefined
            const step: Entry = {
              kind: 'step',
              id: e.stepId,
              command: e.command,
              status: e.status,
              cmdKind: e.kind,
              reason: e.reason ?? prev?.reason,
              filter: e.filter ?? prev?.filter,
              filterNote: e.filterNote ?? prev?.filterNote,
              ...((e.target ?? prev?.target) ? { target: e.target ?? prev?.target } : {}),
              ...((e.sources ?? prev?.sources) ? { sources: e.sources ?? prev?.sources } : {}),
              durationMs: e.durationMs,
              bytes: e.bytes,
              preview: e.preview
            }
            if (i >= 0) entries[i] = step
            else entries.push(step)
            return { ...t, entries }
          }
          case 'proposal':
            entries.push({ kind: 'proposal', id: e.proposalId, commands: e.commands, rationale: e.rationale, wrapper: e.wrapper, disruptive: e.disruptive, exec: e.exec, rollback: e.rollback, verify: e.verify, net: e.net, copied: e.copied, notice: e.notice, unknown: e.unknown, groups: e.groups, ...(e.current ? { current: e.current } : {}), ...(e.authored ? { authored: true } : {}), ...(e.outside ? { outside: e.outside } : {}), state: 'pending' })
            return { ...t, entries }
          case 'proposal-closed':
            // 'decided': the click that decided it updates the card (approved/rejected).
            if (e.reason === 'decided') return t
            return { ...t, entries: expire(entries, e.reason, e.proposalId) }
          case 'done': {
            // Only a run that answered gets the quiet summary (an error or a stop does not).
            const from = t.run?.from ?? entries.length
            // An answer is assistant text; a clicked suggestion or a rejected card alone is not one.
            // Steps count as the thread shows them: not the lines folded into an approved card.
            const answered = entries.slice(from).some((x) => x.kind === 'assistant' && x.text.trim())
            const folded = foldedSteps(entries)
            const lastRun =
              !e.error && !t.stopAsked && t.run && answered
                ? { ms: Date.now() - t.run.at, steps: entries.slice(from).filter((x) => x.kind === 'step' && !folded.has(x.id)).length, entryId: entries.at(-1)!.id, ...(t.run.model ? { model: t.run.model } : {}) }
                : undefined
            if (e.error) entries.push({ kind: 'error', id: uid(), text: e.error })
            return { entries: expire(entries, 'run-ended'), runId: undefined, usage: t.usage, suggest: t.suggest, lastRun: e.error ? undefined : lastRun, endedWell: e.error || t.stopAsked ? undefined : uid() }
          }
          case 'usage':
            return { ...t, usage: { used: e.used, budget: e.budget, inputTokens: e.inputTokens, outputTokens: e.outputTokens, costUsd: e.costUsd, closing: e.closing } }
          case 'mode':
            return { ...t, suggest: e.suggest }
          case 'suggestions':
            entries.push({ kind: 'suggestions', id: uid(), items: e.items, ran: [] })
            return { ...t, entries }
          default:
            return t
        }
      })
    }
  }
})

let wired = false
export function wireAgentEvents(): void {
  if (wired) return
  wired = true
  wireWorkspaceChat()
  window.netaira.agent.onEvent(batchStream((e) => useAi.getState().apply(e)))
  // A provider just got connected (panel card or Settings): send the questions that waited for it.
  useUi.subscribe((s, prev) => {
    if (s.settings?.aiConfigured && !prev.settings?.aiConfigured) useAi.getState().flushWaiting()
    // A closed tab can't be restored into: its pending clear is final.
    if (s.tabs !== prev.tabs) for (const tabId of cleared.keys()) if (!s.tabs.some((t) => t.tabId === tabId)) void commitClear(tabId)
  })
  // "@ai" from the terminal and "Explain this output". Wired here, not in the panel, so they work while it is collapsed.
  window.addEventListener('netaira:explain', (ev) => {
    const { tabId, text, intent = 'explain', subject } = (ev as CustomEvent<ExplainDetail>).detail
    selectDeviceChat()
    useUi.getState().set({ aiOpen: true })
    void useAi.getState().ask(tabId, explainPrompt(intent, subject), text, explainDisplay(intent, subject))
  })
  window.addEventListener('netaira:ask', (ev) => {
    const { tabId, text } = (ev as CustomEvent<{ tabId: string; text: string }>).detail
    selectDeviceChat()
    void useAi.getState().ask(tabId, text)
  })
}

/**
 * `netaira:explain` (docs/design/LIVENESS-AI.md): the inline chips, the block toolbar, the selection
 * menu and the catch-up row all ask through this one event. `text` is the attached device output
 * (scrubbed by the caller); `subject` names what it is ("show ip bgp summary", "the last 12 minutes").
 */
export type ExplainIntent = 'explain' | 'why-error' | 'fix' | 'summarize'
export interface ExplainDetail {
  tabId: string
  text: string
  intent?: ExplainIntent
  subject?: string
}

export function explainPrompt(intent: ExplainIntent, subject?: string): string {
  const of = subject ? ` of ${subject}` : ''
  switch (intent) {
    case 'why-error':
      return `Why did the device reject this${subject ? ` (${subject})` : ''}? Name the cause in one or two sentences.`
    case 'fix':
      return `The device rejected this${subject ? ` (${subject})` : ''}. Propose the corrected command for this platform. Do not run anything that changes configuration without a proposal.`
    case 'summarize':
      return `Summarize what happened in this output${of}. Lead with anything that needs attention: state changes, errors and syslog alerts.`
    default:
      return 'Explain this output. Point out anything abnormal.'
  }
}

/** Dispatch helper for callers: `askAbout({ tabId, text, intent: 'fix', subject: 'show run int Gi0/1' })`. */
export function askAbout(detail: ExplainDetail): void {
  window.dispatchEvent(new CustomEvent<ExplainDetail>('netaira:explain', { detail }))
}
