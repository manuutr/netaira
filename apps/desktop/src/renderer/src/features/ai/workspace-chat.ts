import { create } from 'zustand'
import type { Session } from '@shared/types'
import { WORKSPACE_QUESTION_MAX, type WorkspaceChatReply, type WorkspaceDeviceSuggestion } from '@shared/workspace-chat'
import { notifyError, openSession } from '../../lib/connect'
import { errorText } from '../../lib/errors'
import { markChecklist } from '../../lib/checklist'
import { activeTab, useUi, type Tab } from '../../store'
import { usePackets } from '../packets/store'
import type { AgentImage } from '@shared/images'
import { useTrust } from '../trust/store'
import { useDrafts, WORKSPACE_DRAFT } from './drafts'
import { visionBlock, wireImage, type DraftImage } from './images'
import { CLEAR_UNDO_MS, personaStamp, useAi, type PersonaStamp } from './store'
import { toast } from '../../lib/notify'

// A live connection can outlive edits to its saved endpoint. Reuse only a matching connection.
const tabEndpoints = new Map<string, string>()
const endpointOf = (session: Session) => JSON.stringify([session.protocol, session.host, session.port, session.username])
export function recommendedTab(tabs: Tab[], activeId: string | null, session: Session) {
  const endpoint = endpointOf(session)
  const matches = tabs.filter((t) => t.sessionId === session.id && tabEndpoints.get(t.tabId) === endpoint)
  return matches.find((t) => t.tabId === activeId) ?? matches.find((t) => t.state === 'connected') ?? matches[0]
}

type Handoff = { tabId: string; status: 'waiting' | 'sent' | 'failed'; error?: string }
export interface WorkspaceTurn {
  id: string
  question: string
  /** Small data: URL thumbnails of the attached images (the images themselves are not kept here). */
  images?: string[]
  reply?: WorkspaceChatReply
  /**
   * The answer so far while it streams (main's sanitised snapshot: names, redaction, no devices
   * footer). Replaced by `reply` when it lands; kept beside `error` when the question is stopped
   * or fails, as the device thread keeps a stopped answer's words.
   */
  streamed?: string
  error?: string
  handoffs: Record<string, Handoff>
  /** Who answers this turn, captured when it was asked (older turns fall back to the current persona). */
  persona?: PersonaStamp
}

interface WorkspaceChatState {
  turns: WorkspaceTurn[]
  draft: string
  scope: 'workspace' | 'device'
  focusRequest: boolean
  pendingId: string | null
  /** The pending question's images, until it is sent (it can wait for a model connection). */
  pendingImages: AgentImage[]
  waitingForModel: boolean
  /** Show the model setup in the workspace chat (Ask Netaira's "Connect a model" without a tab). */
  setupRequest: boolean
}

export const useWorkspaceChat = create<WorkspaceChatState>(() => ({
  turns: [], draft: '', scope: 'device', focusRequest: false, pendingId: null, pendingImages: [], waitingForModel: false, setupRequest: false
}))

export function showWorkspaceChat() {
  usePackets.setState({ chat: false })
  useWorkspaceChat.setState({ scope: 'workspace', focusRequest: true })
  useUi.getState().set({ aiOpen: true })
}

export function selectDeviceChat() {
  usePackets.setState({ chat: false })
  useWorkspaceChat.setState({ scope: 'device', focusRequest: false })
}

/**
 * The images a question went with, by turn, until it is answered: a question main refused or the
 * user stopped can be edited with its images back in the composer. Answered turns drop theirs.
 */
const askedImages = new Map<string, DraftImage[]>()

function updateTurn(id: string, edit: (t: WorkspaceTurn) => WorkspaceTurn) {
  const map = (turns: WorkspaceTurn[]) => turns.map((t) => (t.id === id ? edit(t) : t))
  useWorkspaceChat.setState((s) => ({ turns: map(s.turns) }))
  // A device check started before a clear can still end during its undo.
  if (cleared) cleared = map(cleared)
}

async function dispatchWorkspaceQuestion(id: string, question: string) {
  const images = useWorkspaceChat.getState().pendingImages
  useWorkspaceChat.setState({ waitingForModel: false, pendingImages: [] })
  try {
    markChecklist('assistant')
    if (staleInMain) {
      await commitWorkspaceClear()
      if (useWorkspaceChat.getState().pendingId !== id) return // stopped meanwhile
    }
    const reply = await window.netaira.workspaceChat.ask({ question, ...(images.length ? { images } : {}) })
    askedImages.delete(id)
    if (useWorkspaceChat.getState().pendingId === id) updateTurn(id, ({ streamed: _, ...t }) => ({ ...t, reply }))
  } catch (err) {
    if (useWorkspaceChat.getState().pendingId === id) updateTurn(id, (t) => ({ ...t, error: errorText(err) }))
  } finally {
    if (useWorkspaceChat.getState().pendingId === id) useWorkspaceChat.setState({ pendingId: null })
  }
}

export function askWorkspace(text: string) {
  const state = useWorkspaceChat.getState()
  const question = text.trim()
  if (!question || question.length > WORKSPACE_QUESTION_MAX || state.pendingId) return
  // The composer's images (ImageAttachments.tsx); not sent when the window can tell the model can't read them.
  const images = useDrafts.getState().byTab[WORKSPACE_DRAFT]?.images ?? []
  if (images.length && visionBlock(useUi.getState().settings, useTrust.getState().health)) return
  const id = crypto.randomUUID()
  const waitingForModel = !useUi.getState().settings?.aiConfigured
  useWorkspaceChat.setState({
    turns: [...state.turns, { id, question, handoffs: {}, persona: personaStamp(), ...(images.length ? { images: images.map((i) => i.thumb) } : {}) }],
    draft: '', pendingId: id, pendingImages: images.map(wireImage), waitingForModel
  })
  if (images.length) askedImages.set(id, images)
  useDrafts.getState().clear(WORKSPACE_DRAFT)
  if (!waitingForModel) void dispatchWorkspaceQuestion(id, question)
}

/** Edit question on a refused or stopped turn: its text and images go back to the composer. */
export function editWorkspaceQuestion(turn: Pick<WorkspaceTurn, 'id' | 'question'>) {
  useWorkspaceChat.setState({ draft: turn.question })
  const images = askedImages.get(turn.id)
  if (images?.length) useDrafts.getState().edit(WORKSPACE_DRAFT, { images, imageNote: undefined })
}

export async function stopWorkspaceQuestion() {
  const { pendingId, waitingForModel } = useWorkspaceChat.getState()
  if (!pendingId) return
  try {
    if (!waitingForModel) await window.netaira.workspaceChat.cancel()
    if (useWorkspaceChat.getState().pendingId !== pendingId) return
    updateTurn(pendingId, (t) => ({ ...t, error: 'Question stopped.' }))
    useWorkspaceChat.setState({ pendingId: null, pendingImages: [], waitingForModel: false })
  } catch (e) { notifyError('Could not stop the question', e) }
}

/** The conversation a clear took away, until its undo ends. Main still has it too: it forgets on commit. */
let cleared: WorkspaceTurn[] | null = null
/** Main holds a conversation this window no longer shows: the next question must not go into it. */
let staleInMain = false
const CLEAR_TOAST = 'workspace-clear'

/** Make a clear final: main forgets the conversation. A failed one is tried again before the next question. */
async function commitWorkspaceClear(): Promise<void> {
  if (cleared) {
    for (const t of cleared) askedImages.delete(t.id)
    cleared = null
    toast.dismiss(CLEAR_TOAST)
  }
  if (!staleInMain) return
  await window.netaira.workspaceChat.reset()
  staleInMain = false
}

/** New conversation, with an undo like a device conversation's (store.ts › clear). An unsent draft stays. */
export function resetWorkspaceChat() {
  const { pendingId, turns } = useWorkspaceChat.getState()
  if (pendingId || !turns.length) return
  // One undo at a time, for the latest clear.
  if (cleared) for (const t of cleared) askedImages.delete(t.id)
  cleared = turns
  // An older conversation main still has to forget stays that way, whatever happens to this one.
  const wasStale = staleInMain
  staleInMain = true
  useWorkspaceChat.setState({ turns: [] })
  const commit = () => { if (cleared?.[0]?.id === turns[0]?.id) void commitWorkspaceClear().catch(() => {}) }
  toast('Conversation cleared', {
    id: CLEAR_TOAST,
    duration: CLEAR_UNDO_MS,
    action: { label: 'Undo', onClick: () => undoWorkspaceClear(turns, wasStale) },
    onAutoClose: commit,
    onDismiss: commit
  })
}

function undoWorkspaceClear(turns: WorkspaceTurn[], wasStale: boolean) {
  if (!cleared || cleared[0]?.id !== turns[0]?.id || useWorkspaceChat.getState().turns.length) return
  const back = cleared
  cleared = null
  staleInMain = wasStale
  toast.dismiss(CLEAR_TOAST)
  useWorkspaceChat.setState({ turns: back })
  // Its connection may have come up, or gone, while the conversation was away.
  followHandoffs(back, useUi.getState(), [])
}

function saveHandoff(turnId: string, sessionId: string, handoff: Handoff) {
  updateTurn(turnId, (t) => ({ ...t, handoffs: { ...t.handoffs, [sessionId]: handoff } }))
}

export function pendingCheck(turns: WorkspaceTurn[], tabId: string) {
  for (const turn of turns) {
    const device = turn.reply?.devices.find((d) => {
      const handoff = turn.handoffs[d.sessionId]
      return handoff?.status === 'waiting' && handoff.tabId === tabId
    })
    if (device) return { turnId: turn.id, device }
  }
  return undefined
}

export function cancelHandoff(turnId: string, sessionId: string, tabId: string) {
  saveHandoff(turnId, sessionId, { tabId, status: 'failed', error: 'Check cancelled.' })
}

function dispatchHandoff(turn: WorkspaceTurn, tab: Tab, device: WorkspaceDeviceSuggestion, operatorReady = false) {
  const session = useUi.getState().sessions.find((s) => s.id === device.sessionId)
  if (!session || tab.sessionId !== session.id) return
  if (tabEndpoints.get(tab.tabId) !== endpointOf(session)) {
    saveHandoff(turn.id, session.id, { tabId: tab.tabId, status: 'failed', error: 'Saved connection details changed. Review the destination and try again.' })
    return
  }
  if (tab.state !== 'connected' || session.platform === 'auto') return
  // A connected Telnet socket or serial port may still be waiting at its login prompt.
  if (session.protocol !== 'ssh' && !operatorReady) return
  if (useAi.getState().byTab[tab.tabId]?.runId || useAi.getState().byTab[tab.tabId]?.waiting) return
  saveHandoff(turn.id, session.id, { tabId: tab.tabId, status: 'sent' })
  void useAi.getState().ask(tab.tabId, device.question)
}

export function confirmHandoff(tab: Tab) {
  const state = useWorkspaceChat.getState()
  const pending = pendingCheck(state.turns, tab.tabId)
  const turn = state.turns.find((t) => t.id === pending?.turnId)
  if (pending && turn) dispatchHandoff(turn, tab, pending.device, true)
}

export function openRecommendedDevice(turnId: string, device: WorkspaceDeviceSuggestion) {
  const turn = useWorkspaceChat.getState().turns.find((t) => t.id === turnId)
  const session = useUi.getState().sessions.find((s) => s.id === device.sessionId)
  if (!turn || !session) return
  const previous = turn.handoffs[session.id]
  if (previous && previous.status !== 'failed' && useUi.getState().tabs.some((t) => t.tabId === previous.tabId && t.sessionId === session.id)) {
    useUi.getState().activate(previous.tabId)
    selectDeviceChat()
    return
  }
  const ui = useUi.getState()
  const open = recommendedTab(ui.tabs, ui.activeTabId, session)
  if (open) ui.activate(open.tabId)
  else openSession(session)
  const tab = activeTab(useUi.getState())
  if (!tab || tab.sessionId !== session.id) return
  selectDeviceChat()
  if (pendingCheck(useWorkspaceChat.getState().turns, tab.tabId)) return
  saveHandoff(turnId, session.id, { tabId: tab.tabId, status: 'waiting' })
  if (tab.state === 'down' || tab.state === 'idle') {
    void window.netaira.term.reconnect(tab.tabId).catch((err) => {
      if (useWorkspaceChat.getState().turns.find((t) => t.id === turnId)?.handoffs[session.id]?.status === 'waiting') {
        saveHandoff(turnId, session.id, { tabId: tab.tabId, status: 'failed', error: errorText(err) })
      }
    })
  } else dispatchHandoff(turn, tab, device)
}

/** Device checks waiting for their connection: sent once it is ready, failed once it is gone. */
function followHandoffs(turns: WorkspaceTurn[], ui: Pick<ReturnType<typeof useUi.getState>, 'tabs' | 'sessions'>, tabsBefore: Tab[]) {
  for (const turn of turns) {
    for (const device of turn.reply?.devices ?? []) {
      const handoff = turn.handoffs[device.sessionId]
      if (handoff?.status !== 'waiting') continue
      const tab = ui.tabs.find((t) => t.tabId === handoff.tabId && t.sessionId === device.sessionId)
      if (!tab || !ui.sessions.some((s) => s.id === device.sessionId) || (tab.state === 'down' && tabsBefore.find((t) => t.tabId === tab.tabId)?.state !== 'down')) {
        saveHandoff(turn.id, device.sessionId, { ...handoff, status: 'failed', error: tab?.detail || 'Connection closed before the question was sent.' })
      } else dispatchHandoff(turn, tab, device)
    }
  }
}

export function wireWorkspaceChat() {
  // The answer streams onto the pending turn; a snapshot replaces the last (main sends the whole text
  // so far). Main sends none after a stop, and a turn that is no longer pending takes none.
  window.netaira.workspaceChat.onProgress((e) => {
    if (e.kind !== 'answer') return
    const { pendingId } = useWorkspaceChat.getState()
    if (pendingId) updateTurn(pendingId, (t) => (t.reply || t.error ? t : { ...t, streamed: e.text }))
  })
  useUi.subscribe((ui, before) => {
    if (ui.tabs !== before.tabs) {
      const live = new Set(ui.tabs.map((t) => t.tabId))
      for (const tab of ui.tabs) {
        if (tabEndpoints.has(tab.tabId)) continue
        const session = ui.sessions.find((s) => s.id === tab.sessionId)
        if (session) tabEndpoints.set(tab.tabId, endpointOf(session))
      }
      for (const id of tabEndpoints.keys()) if (!live.has(id)) tabEndpoints.delete(id)
    }
    const { turns, waitingForModel, pendingId } = useWorkspaceChat.getState()
    if (waitingForModel && ui.settings?.aiConfigured && !before.settings?.aiConfigured) {
      const turn = turns.find((t) => t.id === pendingId)
      if (turn) void dispatchWorkspaceQuestion(turn.id, turn.question)
    }
    if (ui.tabs === before.tabs && ui.sessions === before.sessions) return
    followHandoffs(turns, ui, before.tabs)
  })
  // “Attach to AI” can originate in a command block or in terminal history.
  useDrafts.subscribe((s, prev) => {
    const id = useUi.getState().activeTabId
    if (id && s.byTab[id]?.attachment && s.byTab[id]?.attachment !== prev.byTab[id]?.attachment) selectDeviceChat()
  })
}
