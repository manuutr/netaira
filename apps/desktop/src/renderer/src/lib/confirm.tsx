import { useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import { Button, Dialog, Tooltip, cn } from '../design'
import { useAi } from '../features/ai/store'
import { placeOfTab } from '../features/sessions/Place'
import { activeWorkspace, sessionById, useUi } from '../store'
import { saveCommandFor } from './engineer-text'
import { findPane, panes } from './layout'
import { terminals } from './terminals'
import { closePaneAnimated } from './pane-motion'
import { toast } from './notify'
import { useLive } from '../features/liveness/store'
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from '../components/liquid-glass/glass-dialog'

export interface ConfirmOptions {
  /** 'danger' (default) for actions that destroy or disrupt (delete, discard, stop, close a live session);
   *  'primary' for a safe go-ahead (connect, insert, open). A safe action is never red. */
  tone?: 'danger' | 'primary'
  /** Monospace preview under the description (e.g. the lines about to be pasted). */
  preview?: string
  /** Pre-flight: the preview line by line, each marked with what the guard makes of it. */
  checked?: { text: string; kind: 'read' | 'config' | 'disruptive' | 'blocked' | 'comment'; reason: string }[]
  /** A safety warning above everything else, in the danger colour (a paste written for another device). */
  alert?: string
  /** One line above the preview (the pre-flight summary). */
  note?: string
  /** How many lines the preview leaves out. */
  more?: number
  /** Cancel has focus, so Enter does not confirm (stopping a fleet lane or run: review P2). */
  defaultCancel?: boolean
  /** The cancel button's label (default "Cancel"). */
  cancel?: string
  /** A third choice between Cancel and the confirm button (askChoice resolves it as 'alt'). */
  alt?: string
  /** On close, focus goes back where it was (a dialog under this one), not to the terminal. */
  keepFocus?: boolean
}

interface ConfirmRequest extends ConfirmOptions {
  title: string
  description: string
  confirm: string
  resolve: (ok: boolean | 'alt') => void
}
const useConfirm = create<{ req: ConfirmRequest | null }>(() => ({ req: null }))

/** A confirm is showing (a shortcut must not open another one over it and orphan its answer). */
export const confirmOpen = (): boolean => !!useConfirm.getState().req



/** A small yes/no dialog. Enter confirms (the confirm button has focus), Esc cancels. */
export function askConfirm(title: string, description: string, confirm = 'OK', opts: ConfirmOptions = {}): Promise<boolean> {
  useConfirm.getState().req?.resolve(false)
  return new Promise((resolve) => useConfirm.setState({ req: { title, description, confirm, ...opts, resolve: (v) => resolve(v === true) } }))
}

/** Three ways out (Cancel, `opts.alt`, the confirm): which one the user chose. Esc is cancel. */
export function askChoice(title: string, description: string, confirm: string, opts: ConfirmOptions & { alt: string }): Promise<'confirm' | 'alt' | 'cancel'> {
  useConfirm.getState().req?.resolve(false)
  return new Promise((resolve) => useConfirm.setState({ req: { title, description, confirm, ...opts, resolve: (v) => resolve(v === 'alt' ? 'alt' : v ? 'confirm' : 'cancel') } }))
}

/**
 * A plain question (title, description, Cancel and the confirm) asked over the workspace: the Liquid
 * Glass alert. The rest keep the rich dialog, and so does a question asked over another dialog
 * (Settings, Layouts, the fleet view): that dialog's focus trap and outside press would take focus
 * and presses away from a surface that is not one of its own layers.
 */
const isPlain = (r: ConfirmRequest): boolean => !r.preview && !r.checked && !r.alert && !r.note && !r.alt
const overDialog = (): boolean => !!document.querySelector('[role=dialog][data-state=open]:not([data-slot]),[role=alertdialog][data-state=open]:not([data-slot])')

export function ConfirmHost(): React.JSX.Element {
  const req = useConfirm((s) => s.req)
  const ok = useRef<HTMLButtonElement>(null)
  const no = useRef<HTMLButtonElement>(null)
  const keep = useRef(false)
  // What had focus when the question opened: a kept-focus confirm gives it back there.
  const before = useRef<HTMLElement | null>(null)
  // The last question, so the glass alert still says it while it sinks away.
  const shown = useRef<ConfirmRequest | null>(null)
  const glass = useRef(false)
  if (req && req !== shown.current) {
    shown.current = req
    before.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    glass.current = isPlain(req) && !overDialog()
  }
  const done = (v: boolean | 'alt') => {
    // Answered once: a Close part both runs its click and closes the dialog.
    const cur = useConfirm.getState().req
    if (!cur) return
    keep.current = !!cur.keepFocus
    cur.resolve(v)
    // Unmount now (and with it the focus trap), then focus the terminal in the same task: Radix's
    // own close autofocus runs a tick later, and keys typed in that gap would land on the page.
    flushSync(() => useConfirm.setState({ req: null }))
    if (keep.current) return
    const id = useUi.getState().activeTabId
    if (id) terminals.get(id)?.focus()
  }
  // Esc is the confirm's, even over another dialog: Radix handed it to the dialog underneath (the
  // fleet view closed and left the confirm up). A window capture listener runs before Radix's own.
  useEffect(() => {
    if (!req) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopImmediatePropagation()
      done(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  const plain =shown.current && glass.current ? shown.current : null
  if (plain) {
    const open = req === plain
    return (
      <GlassDialog alert open={open} onOpenChange={(o) => !o && done(false)}>
        <GlassDialogContent
          initialFocus={() => (plain.defaultCancel ? no : ok).current}
          // Focus goes to the terminal (done), or back where it was for a confirm over another dialog.
          finalFocus={() => (plain.keepFocus ? before.current : null)}
        >
          <GlassDialogTitle>{plain.title}</GlassDialogTitle>
          {plain.description && <GlassDialogDescription>{plain.description}</GlassDialogDescription>}
          <GlassDialogFooter>
            <GlassDialogClose ref={no} onClick={() => done(false)}>{plain.cancel ?? 'Cancel'}</GlassDialogClose>
            <GlassDialogClose ref={ok} variant={plain.tone === 'primary' ? 'solid' : 'destructive'} onClick={() => done(true)}>
              {plain.confirm}
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    )
  }
  return (
    <Dialog
      open={!!req}
      onOpenChange={(o) => !o && done(false)}
      title={req?.title ?? ''}
      className="w-[min(420px,92vw)]"
      variant="alert"
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        ;(req?.defaultCancel ? no : ok).current?.focus()
      }}
      onCloseAutoFocus={(e) => {
        // Radix puts focus back where it was (inside the dialog under this one).
        if (keep.current) return
        // The element focused before may belong to the terminal that was just closed: focus the active one.
        // Synchronously, so keys typed right after Esc reach the device instead of the page.
        e.preventDefault()
        const id = useUi.getState().activeTabId
        if (id) terminals.get(id)?.focus()
      }}
      footer={
        <>
          <Button ref={no} variant="secondary" onClick={() => done(false)}>
            {req?.cancel ?? 'Cancel'}
          </Button>
          {req?.alt && <Button variant="secondary" onClick={() => done('alt')}>{req.alt}</Button>}
          <Button ref={ok} variant={req?.tone === 'primary' ? 'primary' : 'danger'} onClick={() => done(true)}>
            {req?.confirm}
          </Button>
        </>
      }
    >
      {req?.alert && <p role="alert" data-testid="confirm-alert" className="mb-2 rounded-md bg-danger-soft px-2.5 py-1.5 text-sm font-medium text-danger">{req.alert}</p>}
      {req?.description && <p>{req.description}</p>}
      {req?.note && <p className="mt-2 text-sm text-fg-muted" data-testid="confirm-note">{req.note}</p>}
      {req?.checked ? (
        <div role="list" aria-label="Lines to paste" className="selectable mt-3 max-h-48 overflow-auto rounded-md border border-line bg-term py-1.5 font-mono text-xs leading-5">
          {req.checked.map((l, i) => (
            <div key={i} role="listitem" className="flex items-baseline gap-3 px-2.5">
              <span className={cn('min-w-0 flex-1 whitespace-pre-wrap pl-[4ch] -indent-[4ch] [overflow-wrap:anywhere]', l.kind === 'comment' ? 'text-fg-subtle' : 'text-fg')}>{l.text || ' '}</span>
              {(l.kind === 'config' || l.kind === 'disruptive' || l.kind === 'blocked') && (
                <Tooltip label={l.reason ?? ''} disabled={!l.reason}>
                  {/* One meaning per colour (F11): disruptive and deny-listed are danger, configuration is warn. */}
                  <span className={cn('shrink-0 font-sans', l.kind === 'blocked' || l.kind === 'disruptive' ? 'text-danger' : 'text-warn')}>{l.kind === 'blocked' ? 'deny-listed' : l.kind}</span>
                </Tooltip>
              )}
            </div>
          ))}
          {!!req.more && <div className="px-2.5 text-fg-subtle">… {req.more} more</div>}
        </div>
      ) : req?.preview && (
        <pre className="selectable mt-3 max-h-40 overflow-auto whitespace-pre rounded-md border border-line bg-term px-2.5 py-2 font-mono text-xs leading-5 text-fg">{req.preview}</pre>
      )}
    </Dialog>
  )
}

/**
 * Why closing these terminals needs a confirmation, or undefined when they can close right away.
 * An idle connected session closes at once (Reopen is in the toast, and Mod+T): only work that
 * closing would lose asks first. The assistant working or waiting on an approval, a prompt in
 * configuration mode, or a command still running.
 */
export function liveReason(tabIds: string[]): string | undefined {
  const { tabs } = useUi.getState()
  const ai = useAi.getState().byTab
  const live = useLive.getState()
  const list = tabs.filter((t) => tabIds.includes(t.tabId))
  if (list.some((t) => ai[t.tabId]?.runId || t.agentBusy)) return 'Aira is working on it and will be stopped.'
  if (list.some((t) => ai[t.tabId]?.entries.some((e) => e.kind === 'proposal' && e.state === 'pending'))) return 'A change proposal is waiting for your approval.'
  const connected = list.filter((t) => t.state === 'connected')
  // The tab's own flag (the CFG glyph): the block tracker's mode can lag a prompt behind.
  const config = connected.filter((t) => t.configMode)
  if (config.length > 1) return `${config.length} sessions are in configuration mode. Closing drops anything not yet committed.`
  if (config.length) return `${whichOf([config[0]!.tabId], 'This session')} is in configuration mode. Closing drops anything not yet committed.`
  // A run under two seconds old is usually a command that just returned and whose prompt the
  // tracker has not parsed yet; asking then would be noise, and Reopen covers the rest.
  const now = Date.now()
  const running = connected.filter((t) => { const r = live[t.tabId]?.run; return !!r && now - r.startedAt >= 2000 })
  if (running.length > 1) return `${running.length} sessions are still running a command.`
  const cmd = live[running[0]?.tabId ?? '']?.run?.command.trim() ?? ''
  if (running.length) return `${whichOf([running[0]!.tabId], 'This session')} is still running ${cmd ? `“${cmd.length > 40 ? cmd.slice(0, 39) + '…' : cmd}”` : 'a command'}.`
  // Running ≠ startup: the configuration entered here is lost on the device's next reload.
  const unsaved = connected.filter((t) => t.unsaved)
  if (unsaved.length > 1) return `${unsaved.length} sessions have configuration not saved to startup.`
  if (unsaved.length) return `${whichOf([unsaved[0]!.tabId], 'This session')} has configuration not saved to startup. It is lost if the device reloads.`
  return undefined
}

const titleOf = (tabIds: string[], fallback: string) => useUi.getState().tabs.find((t) => t.tabId === tabIds[0])?.title ?? fallback

/** For the question: which one it is, when another device has the name. */
const whichOf = (tabIds: string[], fallback: string): string => {
  const place = placeOfTab(useUi.getState(), tabIds[0])
  return titleOf(tabIds, fallback) + (place ? ` (${place})` : '')
}

/**
 * Ask before closing live work: Cancel has focus, so Enter never closes by accident. With unsaved
 * configuration (running ≠ startup) a third choice, Save first, keeps the tab and types
 * `write memory` at its prompt for the engineer to send (Enter): Netaira never saves by itself.
 */
async function askClose(title: string, why: string, ids: string[] = []): Promise<boolean> {
  const unsaved = useUi.getState().tabs.find((t) => ids.includes(t.tabId) && t.unsaved && t.state === 'connected')
  if (!unsaved) return askConfirm(title, why, 'Close anyway', { defaultCancel: true })
  const choice = await askChoice(title, why, 'Close anyway', { defaultCancel: true, alt: 'Save first' })
  if (choice !== 'alt') return choice === 'confirm'
  useUi.getState().activate(unsaved.tabId)
  requestAnimationFrame(() => {
    const h = terminals.get(unsaved.tabId)
    h?.focus()
    // From a configuration prompt IOS needs `do` in front.
    // Through the terminal's own paste path (one line, no Enter: nothing runs until you send it).
    const platform = sessionById(useUi.getState(), unsaved.sessionId)?.platform ?? ''
    h?.paste?.(saveCommandFor(platform, !!useUi.getState().tabs.find((t) => t.tabId === unsaved.tabId)?.configMode))
  })
  return false
}

/**
 * After a close, one toast says what went and offers it back. `entries` is how many closed-tab
 * entries the close adds (one per pane or tab that held a session); Reopen pops that many. A split
 * pane closes inside a View Transition, a frame later, so the toast waits for the list to change.
 * Quick connect tabs are never kept, so they get no Reopen.
 */
function closedToast(name: string, entries: number, quick: boolean, before: unknown[]): void {
  const show = (reopen: boolean) =>
    toast(`Closed ${name}`, {
      id: 'closed-tab',
      duration: 6000,
      ...(reopen ? { action: { label: 'Reopen', onClick: () => { for (let i = 0; i < entries; i++) useUi.getState().reopenClosed() } } } : {})
    })
  const reopenable = entries > 0 && !quick
  if (useUi.getState().closed !== before) return void show(reopenable)
  let done = false
  const finish = (changed: boolean) => {
    if (done) return
    done = true
    unsub()
    clearTimeout(timer)
    if (changed || quick) show(changed && reopenable)
  }
  const unsub = useUi.subscribe((s) => s.closed !== before && finish(true))
  const timer = setTimeout(() => finish(false), 1000)
}
const isQuick = (tabIds: string[]) => useUi.getState().tabs.some((t) => tabIds.includes(t.tabId) && t.sessionId.startsWith('quick-'))

/** Close a pane, asking first when closing would lose work (see liveReason). */
export async function requestClosePane(paneId: string): Promise<void> {
  const ws = useUi.getState().workspaces.find((w) => findPane(w.root, paneId))
  const tabId = ws && findPane(ws.root, paneId)?.tabId
  const ids = tabId ? [tabId] : []
  const why = liveReason(ids)
  const multi = !!ws && panes(ws.root).length > 1
  const name = titleOf(ids, 'pane')
  if (why && !(await askClose(`Close ${whichOf(ids, 'pane')}?`, why, ids))) return
  const before = useUi.getState().closed
  const quick = isQuick(ids)
  if (multi) closePaneAnimated(paneId)
  else useUi.getState().closePane(paneId)
  if (ids.length) closedToast(name, 1, quick, before)
}

/** Close the focused pane of the active tab (Mod+W). */
export function requestCloseFocusedPane(): void {
  const ws = activeWorkspace(useUi.getState())
  if (ws) void requestClosePane(ws.focusedPaneId)
}

/** Close several tabs (Close others, Close tabs below): one question for all of them. */
export async function requestCloseWorkspaces(wsIds: string[]): Promise<void> {
  const list = useUi.getState().workspaces.filter((w) => wsIds.includes(w.id))
  if (!list.length) return
  const ids = list.flatMap((ws) => panes(ws.root).flatMap((p) => (p.tabId ? [p.tabId] : [])))
  const why = liveReason(ids)
  const label = `${list.length} tab${list.length === 1 ? '' : 's'}`
  if (why && !(await askClose(`Close ${label}?`, why, ids))) return
  const before = useUi.getState().closed
  const quick = isQuick(ids)
  const entries = list.filter((ws) => panes(ws.root).some((p) => p.tabId)).length
  for (const ws of list) useUi.getState().closeWorkspace(ws.id)
  if (ids.length) closedToast(list.length === 1 ? titleOf(ids, 'tab') : label, entries, quick, before)
}

/** Close a whole tab (all its panes), asking first when closing would lose work. */
export async function requestCloseWorkspace(wsId: string): Promise<void> {
  const ws = useUi.getState().workspaces.find((w) => w.id === wsId)
  if (!ws) return
  const ids = panes(ws.root).flatMap((p) => (p.tabId ? [p.tabId] : []))
  const why = liveReason(ids)
  const focused = findPane(ws.root, ws.focusedPaneId)?.tabId
  const name = titleOf(focused ? [focused] : ids, 'tab')
  const which = whichOf(focused ? [focused] : ids, 'tab')
  const title = ids.length > 1 ? `Close ${which} and ${ids.length - 1} more pane${ids.length > 2 ? 's' : ''}?` : `Close ${which}?`
  if (why && !(await askClose(title, why, ids))) return
  const before = useUi.getState().closed
  const quick = isQuick(ids)
  useUi.getState().closeWorkspace(wsId)
  if (ids.length) closedToast(name, 1, quick, before)
}
