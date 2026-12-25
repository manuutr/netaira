import { CircleStop, FileUp, MessageSquare, RotateCcw, SquareTerminal } from 'lucide-react'
import { registerActions } from '../../lib/actions'
import { activeTab, sessionById, useUi } from '../../store'
import { usePackets } from '../packets/store'
import { useAi } from './store'
import { resetWorkspaceChat, selectDeviceChat, showWorkspaceChat, stopWorkspaceQuestion, useWorkspaceChat } from './workspace-chat'
import { orSay } from '../../lib/report'

type Conversation = 'workspace' | 'device' | 'capture'

const ui = () => useUi.getState()

/** The active tab and its session, when the tab belongs to one (the device conversation). */
function deviceTab() {
  const s = ui()
  const tab = activeTab(s)
  const session = tab && sessionById(s, tab.sessionId)
  return tab && session ? tab : undefined
}

/** The conversation the assistant panel shows (the same rule as AiPanel's scope switch). */
export function shownConversation(): Conversation {
  if (usePackets.getState().chat) return 'capture'
  return deviceTab() ? useWorkspaceChat.getState().scope : 'workspace'
}

const hasCapture = () => !!usePackets.getState().view?.id || usePackets.getState().chat

/** The device run in the active tab, unless an approved change is being applied (its card stops that). */
function deviceRun(): string | undefined {
  const tab = deviceTab()
  const thread = tab && useAi.getState().byTab[tab.tabId]
  if (!tab || !thread?.runId) return undefined
  if (thread.entries.some((e) => e.kind === 'proposal' && e.change?.phase === 'applying')) return undefined
  return tab.tabId
}

const workspaceAsking = () => !!useWorkspaceChat.getState().pendingId
const captureBusy = () => usePackets.getState().busy

/** What Stop would stop: the shown conversation first, then the terminal's own run, then the rest. */
function stopTarget(): (() => void) | undefined {
  const device = deviceRun()
  const stops: Record<Conversation, (() => void) | undefined> = {
    device: device ? () => useAi.getState().cancel(device) : undefined,
    workspace: workspaceAsking() ? () => void stopWorkspaceQuestion() : undefined,
    capture: captureBusy() ? () => void orSay('Could not stop the capture', window.netaira.packets.cancel()) : undefined
  }
  const shown = shownConversation()
  return stops[shown] ?? stops.device ?? stops.workspace ?? stops.capture
}

/** Ask Netaira has its own Stop on the same key while it has the keyboard (Summon.tsx). */
const inSummon = () => !!document.activeElement?.closest('[data-summon]')

function newConversation(): void {
  const c = shownConversation()
  if (c === 'workspace') return void resetWorkspaceChat()
  const tab = deviceTab()
  if (c === 'device' && tab) useAi.getState().clear(tab.tabId)
}

function canStartOver(): boolean {
  const c = shownConversation()
  if (c === 'workspace') {
    const w = useWorkspaceChat.getState()
    return w.turns.length > 0 && !w.pendingId
  }
  const tab = deviceTab()
  const thread = tab && useAi.getState().byTab[tab.tabId]
  return c === 'device' && !!thread?.entries.length && !thread.runId
}

const openPanel = () => ui().set({ aiOpen: true })

let installed = false
/**
 * Assistant commands the panel only offered to the pointer: stop, start over and the conversation
 * scope (Workspace, the device, a capture). Each one does what the panel's own control does.
 */
export function installAssistantActions(): void {
  if (installed) return
  installed = true
  registerActions([
    {
      id: 'ai.stop',
      title: 'Stop Aira',
      category: 'Assistant',
      icon: CircleStop,
      keywords: 'ai cancel stop run halt abort question',
      keys: ['Mod+.'],
      when: () => !inSummon() && !!stopTarget(),
      run: () => stopTarget()?.()
    },
    {
      id: 'ai.newConversation',
      title: 'New conversation with Aira',
      category: 'Assistant',
      icon: RotateCcw,
      keywords: 'ai reset clear start over chat thread',
      keys: ['Mod+Alt+X'],
      when: canStartOver,
      run: newConversation
    },
    {
      id: 'ai.scope.workspace',
      title: 'Aira: workspace chat',
      category: 'Assistant',
      icon: MessageSquare,
      keywords: 'ai scope conversation workspace all sessions ask chat',
      keys: ['Mod+Alt+1'],
      run: showWorkspaceChat
    },
    {
      id: 'ai.scope.device',
      title: () => `Aira: ${(deviceTab() && sessionById(ui(), deviceTab()!.sessionId)?.name) || 'this device'}`,
      category: 'Assistant',
      icon: SquareTerminal,
      keywords: 'ai scope conversation device session tab',
      keys: ['Mod+Alt+2'],
      when: () => !!deviceTab(),
      run: () => {
        selectDeviceChat()
        openPanel()
      }
    },
    {
      id: 'ai.scope.capture',
      title: 'Aira: capture chat',
      category: 'Assistant',
      icon: FileUp,
      keywords: 'ai scope conversation capture pcap packets',
      keys: ['Mod+Alt+3'],
      when: hasCapture,
      run: () => {
        usePackets.setState({ chat: true })
        openPanel()
      }
    }
  ])
}
