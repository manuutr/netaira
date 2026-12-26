import { toast } from './notify'
import type { Folder, Session } from '@shared/types'
import { useUi, type Tab } from '../store'
import { askText } from './prompt'
import { rememberEndpoint } from './quick-history'
import { quickSessionInput, type QuickTarget } from './quickconnect'
import { baseTitle, markAddressNamed, uniqueTitle } from './tab-title'
import { endpointOf } from './endpoint'
import { errorText } from './errors'

/**
 * Open a saved session: focus its tab if it is already open (in a tab or a split pane), otherwise
 * connect in a new tab. Every way of opening a session (tree, palette, menus, first run, deep link)
 * goes through here, so one device never ends up in two tabs by accident. A tab that is down is
 * focused too: its strip offers Reconnect, and Enter in it reconnects. A tab opened before the
 * session was edited to point elsewhere does not count.
 */
export function openSession(s: Session): void {
  const ui = useUi.getState()
  // Only a tab still pointing where the session points: one opened before the session was edited
  // (another host, port, user or jump chain) would connect to the old address.
  const endpoint = endpointOf(s)
  const same = ui.tabs.filter((t) => t.sessionId === s.id && (t.endpoint === undefined || t.endpoint === endpoint))
  const open = same.find((t) => t.tabId === ui.activeTabId) ?? same[0]
  if (open) ui.activate(open.tabId)
  else openAnother(s)
}

/** A second (third…) connection to the same session, on purpose: a new tab, numbered "core-sw1 · 2". */
export function openAnother(s: Session): void {
  const ui = useUi.getState()
  const tabId = crypto.randomUUID()
  ui.addTab({ tabId, sessionId: s.id, title: uniqueTitle(s.name, ui.tabs.map((t) => t.title)), state: 'connecting', endpoint: endpointOf(s) })
}

/** Kept for callers that name the behaviour: the same as `openSession`. */
export const focusOrOpen = openSession

/** Whether the session has an open tab (for "Open another connection" entries). */
export const isOpen = (sessionId: string): boolean => useUi.getState().tabs.some((t) => t.sessionId === sessionId)

/** Open a session in a new pane split to the right of the focused one (or a new tab if none). */
export function openInSplit(s: Session): void {
  const ui = useUi.getState()
  const paneId = ui.split('row')
  if (paneId) ui.openInPane(paneId, s)
  else openSession(s)
}

/** "Lab / Core": the folder path of a session, for secondary text. */
export function folderPath(folders: Folder[], folderId: string | null): string {
  const parts: string[] = []
  let id = folderId
  for (let depth = 0; id && depth < 32; depth++) {
    const f = folders.find((x) => x.id === id)
    if (!f) break
    parts.unshift(f.name)
    id = f.parentId
  }
  return parts.join(' / ')
}

export function notifyError(title: string, e: unknown): void {
  toast.error(title, { description: errorText(e) })
}

/** By tab id: how to open a tab that main refused to open (an update about to install, say) and so does not know. */
export const reopeners = new Map<string, () => Promise<void>>()

/** Rejects when it fails. A tab that never opened is opened now. */
export async function reconnect(tabId: string): Promise<void> {
  if (!(await window.netaira.term.reconnect(tabId))) await reopeners.get(tabId)?.()
}

/** Reconnect, wherever it is chosen. */
export function reconnectTab(tab: Pick<Tab, 'tabId' | 'title'>): void {
  void reconnect(tab.tabId).catch((e) => notifyError('Could not reconnect to ' + tab.title, e))
}

/**
 * Quick connect: main registers an unsaved session (same path to the session host as a saved one)
 * and a tab opens for it. SSH without a user asks for one first.
 */
export async function quickConnect(target: QuickTarget): Promise<Session | undefined> {
  const s = await createQuickSession(target)
  if (s) openAnother(s)
  return s
}

/** Register a quick-connect session with main without opening it (the empty-pane launcher opens it in place). */
export async function createQuickSession(target: QuickTarget): Promise<Session | undefined> {
  let t = target
  if (t.protocol === 'ssh' && !t.username) {
    const user = (await askText(`Username for ${t.label}`, '', { description: 'Add it next time as user@host.', action: 'Connect' }))?.trim()
    if (!user) return undefined
    t = { ...t, username: user, label: `${user}@${t.label}` }
  }
  try {
    let s = await window.netaira.sessions.createEphemeral(quickSessionInput(t))
    const ui = useUi.getState()
    // G6: a quick connect to a saved session's host and port shows under that session's name; any
    // other is named by its address until the device's prompt shows a hostname.
    const saved = savedFor(ui.sessions, s)
    if (saved) s = { ...s, name: saved.name }
    else markAddressNamed(s.id)
    // Callers open a tab right away (same tick): the store drops quick sessions no tab uses.
    ui.set({ quick: [...ui.quick, s] })
    rememberEndpoint(t)
    return s
  } catch (e) {
    notifyError('Quick connect failed', e)
    return undefined
  }
}

const DEFAULT_PORT: Partial<Record<Session['protocol'], number>> = { ssh: 22, telnet: 23 }

/** The saved session a quick connect goes to: same protocol, host (any case) and port. */
export function savedFor(sessions: Session[], q: Pick<Session, 'protocol' | 'host' | 'port'>): Session | undefined {
  if (q.protocol === 'serial') return undefined
  const port = (s: Pick<Session, 'protocol' | 'port'>) => s.port || DEFAULT_PORT[s.protocol] || 0
  return sessions.find((s) => s.protocol === q.protocol && s.host.toLowerCase() === q.host.toLowerCase() && port(s) === port(q))
}

/** Tab context menu: keep a quick-connect session. The tab stays connected; it now points at the saved one. */
export async function saveQuickSession(id: string): Promise<void> {
  const ui = useUi.getState()
  const q = ui.quick.find((x) => x.id === id)
  if (!q) return
  // G6: the name the tab shows (the device's hostname once its prompt showed one), not the address.
  const shown = ui.tabs.find((t) => t.sessionId === id)?.title
  const name = (await askText('Save as session', shown && baseTitle(shown) ? baseTitle(shown) : q.name, { description: `${q.protocol.toUpperCase()} ${q.username ? q.username + '@' : ''}${q.host}${q.port ? ':' + q.port : ''}` }))?.trim()
  if (!name) return
  try {
    const saved = await window.netaira.sessions.saveEphemeral(id, { name, folderId: null })
    await useUi.getState().load()
    const now = useUi.getState()
    useUi.setState({
      quick: now.quick.filter((x) => x.id !== id),
      tabs: now.tabs.map((t) => (t.sessionId === id ? { ...t, title: saved.name } : t))
    })
    toast.success(`Saved ${saved.name}`, { action: { label: 'Edit', onClick: () => useUi.getState().set({ editing: { open: true, session: saved } }) } })
  } catch (e) {
    notifyError('Could not save session', e)
  }
}

/** Why something meant for the device went nowhere, and what to do: "Reconnect, then paste again." */
export function notConnected(tabId: string, again: 'paste' | 'run it'): string {
  const state = useUi.getState().tabs.find((t) => t.tabId === tabId)?.state
  return state === 'connecting' || state === 'reconnecting'
    ? `This session is still ${state}. Once it is connected, ${again} again.`
    : `This session has ended. Reconnect, then ${again} again.`
}
