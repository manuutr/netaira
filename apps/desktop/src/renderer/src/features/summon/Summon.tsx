import { focusModelSetup } from '../ai/setup-parts'
import { Check, CircleAlert, Copy, CornerDownLeft, PanelRight, Play, ShieldAlert, X } from 'lucide-react'
import { viewTransition } from '../../design/view-transition'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PLATFORM_LABELS } from '@netaira/guard'
import { Button, cn, Kbd, Tooltip } from '../../design'
import { writeClipboard } from '../../lib/clipboard'
import { notifyError } from '../../lib/connect'
import { isMac, isShortcut, modalOpen } from '../../lib/keys'
import { cliModeLabel } from '../../lib/layout'
import { terminals } from '../../lib/terminals'
import { placeOfTab } from '../sessions/Place'
import { sessionById, useUi } from '../../store'
import { useLive } from '../liveness/store'
import { useTabPlatform } from '../sessions/PlatformDetect'
import { useLocks } from '../trust/store'
import { glassClass } from '../ai/glass'
import { useLiquidGlass } from '../ai/liquid'
import { LiveStatus, RunSummary } from '../ai/LiveStatus'
import { Markdown } from '../ai/Markdown'
import { StepRow } from '../ai/StepRow'
import { StreamingAnswer } from '../ai/StreamingAnswer'
import { UserText } from '../ai/UserText'
import { foldedSteps } from '../ai/fold'
import { liveVerb, runSummary } from '../ai/status'
import { useAi, type Entry } from '../ai/store'
import { useDrafts, WORKSPACE_DRAFT } from '../ai/drafts'
import { ImageChips, ImageStatus, pasteImages, useDraftImages } from '../ai/ImageAttachments'
import { attachImages, isImageFile } from '../ai/images'
import { useStickToBottom } from '../ai/useStickToBottom'
import { askWorkspace, selectDeviceChat, showWorkspaceChat, stopWorkspaceQuestion, useWorkspaceChat } from '../ai/workspace-chat'
import { deriveChips, removeLastChip, type Chip } from './chips'
import { cardCommands, withoutCliFences, withoutCliFencesLive } from './commands'
import { TAP_IDLE, tapStep, type TapEvent, type TapKey } from './doubletap'
import { doubleTapEnabled } from './prefs'
import { usePackets } from '../packets/store'
import { closeSummon, markAsked, openSummon, refreshLast, useSummon } from './store'

/**
 * Ask Netaira (docs/design/SUMMON.md): a bar that floats over the focused pane, asks on the tab's
 * own thread (the panel shows the same conversation), and answers in a card that grows under it.
 * Not a modal: there is no scrim and the terminal stays visible. Approval never happens here; a
 * proposal opens the panel on its card.
 */
export function Summon(): React.JSX.Element | null {
  const open = useSummon((s) => s.open)
  const tabId = useSummon((s) => s.tabId)
  const wsFrom = useSummon((s) => s.wsFrom)
  const running = useAi((s) => !!(tabId && s.byTab[tabId]?.runId))
  const wsPending = useWorkspaceChat((s) => !!s.pendingId)
  const busy = running || (wsFrom !== null && wsPending)
  const tabGone = useUi((s) => !!tabId && !s.tabs.some((t) => t.tabId === tabId))

  useEffect(() => installDoubleTap(), [])

  // The edge ring completes and fades when the run the bar is showing ends.
  const was = useRef(busy)
  useEffect(() => {
    if (was.current && !busy && useSummon.getState().open) useSummon.setState({ answered: true })
    else if (busy && useSummon.getState().answered) useSummon.setState({ answered: false })
    was.current = busy
  }, [busy])

  useEffect(() => {
    if (tabGone) closeSummon()
  }, [tabGone])

  // Bound to the tab it opened over: when another tab or pane takes focus, a running answer
  // shrinks to its status line and anything else closes (Insert and Esc never reach a hidden tab).
  const activeTabId = useUi((s) => s.activeTabId)
  useEffect(() => {
    const s = useSummon.getState()
    if (!s.open || activeTabId === s.tabId) return
    if (busy) useSummon.setState({ collapsed: true })
    else closeSummon()
  }, [activeTabId, busy])

  return open ? <SummonBar /> : null
}

/** Double-tap Ctrl (⌘ on macOS), when Settings › Assistant turns it on. Observes keys only: nothing is prevented or sent. */
function installDoubleTap(): () => void {
  const key: TapKey = isMac ? 'Meta' : 'Control'
  let state = TAP_IDLE
  const feed = (e: TapEvent) => {
    if (!doubleTapEnabled()) {
      state = TAP_IDLE
      return
    }
    const r = tapStep(state, e, key)
    state = r.state
    if (r.fire && !modalOpen()) openSummon()
  }
  const down = (e: KeyboardEvent) => feed({ type: 'down', key: e.key, repeat: e.repeat, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey, t: e.timeStamp })
  const up = (e: KeyboardEvent) => feed({ type: 'up', key: e.key, t: e.timeStamp })
  const reset = () => feed({ type: 'reset' })
  window.addEventListener('keydown', down, true)
  window.addEventListener('keyup', up, true)
  window.addEventListener('pointerdown', reset, true)
  window.addEventListener('blur', reset)
  return () => {
    window.removeEventListener('keydown', down, true)
    window.removeEventListener('keyup', up, true)
    window.removeEventListener('pointerdown', reset, true)
    window.removeEventListener('blur', reset)
  }
}

/** The pane the bar was opened over (or the window, without one), tracked through resizes. */
function useAnchorRect(paneId: string | null): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null)
  useLayoutEffect(() => {
    const el = (paneId ? document.querySelector(`[data-pane-id="${CSS.escape(paneId)}"]`) : null) ?? document.body
    const measure = () => setRect(el.getBoundingClientRect())
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [paneId])
  return rect
}

/** Bring the proposal card into view in the panel and focus it (it renders a frame or two later). */
function focusProposal(id: string, tries = 30): void {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(`[data-proposal-id="${CSS.escape(id)}"]`)
    if (el) {
      el.scrollIntoView({ block: 'nearest' })
      el.focus()
    } else if (tries > 0) focusProposal(id, tries - 1)
  })
}

/** Continue in panel: one View Transition carries the card into the assistant's thread. */
function openPanel(scope: 'device' | 'workspace', setup = false): void {
  // Only the card's exit waits for the transition; the store changes now, so a key pressed in the
  // meantime (Mod+I) sees the panel open. The dock's own transition joins this one (AppShell).
  viewTransition('handoff', () => closeSummon())
  if (scope === 'workspace') {
    if (setup) useWorkspaceChat.setState({ setupRequest: true })
    showWorkspaceChat()
  }
  else {
    selectDeviceChat()
    useUi.getState().set({ aiOpen: true })
  }
  if (setup) focusModelSetup()
}

/** The panel is open on the conversation a question from the bar joins: the answer shows there, not twice. */
function panelShows(scope: 'device' | 'workspace', tabId: string | null): boolean {
  const ui = useUi.getState()
  if (!ui.aiOpen || usePackets.getState().chat) return false
  const tab = ui.tabs.find((t) => t.tabId === ui.activeTabId)
  const shown = tab && sessionById(ui, tab.sessionId) ? useWorkspaceChat.getState().scope : 'workspace'
  return shown === scope && (scope === 'workspace' || ui.activeTabId === tabId)
}

/** The question went to the panel: the bar leaves and the keyboard goes on in the panel's box. */
function handToPanel(): void {
  closeSummon()
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('aside[aria-label="Assistant"] textarea:is([aria-label="Workspace question"], [data-aira-composer])')?.focus())
}

function SummonBar(): React.JSX.Element | null {
  const { tabId, paneId, collapsed, removed, draft, ctx, from, wsFrom, wsAt } = useSummon()
  const tab = useUi((s) => (tabId ? s.tabs.find((t) => t.tabId === tabId) : undefined))
  const session = useUi((s) => (tab ? sessionById(s, tab.sessionId) : undefined))
  const settings = useUi((s) => s.settings)
  const locks = useLocks()
  const readOnly = !!settings?.aiReadOnly || locks.readOnly
  const mode = useLive((s) => (tabId ? s[tabId]?.mode : undefined))
  const platform = useTabPlatform(tab)
  const thread = useAi((s) => (tabId ? s.byTab[tabId] : undefined))
  const wsPending = useWorkspaceChat((s) => s.pendingId)
  const wsTurns = useWorkspaceChat((s) => s.turns)
  const rect = useAnchorRect(paneId)
  const root = useRef<HTMLElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const connected = tab?.state === 'connected'
  const device =
    connected && session
      ? {
          name: session.name,
          mode: cliModeLabel(mode, tab.configMode),
          platform: platform?.state === 'known' ? PLATFORM_LABELS[platform.platform] : undefined,
          platformUnknown: platform?.state === 'unknown'
        }
      : undefined
  const chips = deriveChips({ device, selectionLines: ctx.selectionLines, last: ctx.last, readOnly, removed })
  const has = (id: Chip['id']) => chips.some((c) => c.id === id)
  const deviceScope = !!device && has('device')
  const configured = !!settings?.aiConfigured

  const running = !!thread?.runId
  const entries = from !== null ? (thread?.entries.slice(from) ?? []) : []
  const turns = wsFrom !== null ? wsTurns.slice(wsFrom) : []
  const wsBusy = !!wsPending && turns.some((t) => t.id === wsPending)
  const applying = entries.some((e) => e.kind === 'proposal' && e.change?.phase === 'applying')
  const pendingCard = entries.some((e) => e.kind === 'proposal' && e.state === 'pending')
  const busy = (from !== null && running) || wsBusy
  // Pasted or dropped images join the question's draft: the device conversation's (shared with the
  // panel's composer, same thread) or the workspace question's.
  const imgKey = deviceScope && tabId ? tabId : WORKSPACE_DRAFT
  const { images, blind } = useDraftImages(imgKey)
  const imagesOff = locks.assistantImagesDisabled
  const [dropping, setDropping] = useState(false)
  const canSend = configured && !!draft.trim() && !blind && (deviceScope ? !running : !wsPending)

  // Focus the input when the bar opens or comes back from its status line.
  // At once, so an Esc pressed right after the shortcut reaches the bar, not the device; and again a
  // frame later, in case the surface that opened it (the palette, a menu) handed focus back on close.
  // The bar renders once the pane is measured (`placed`): focus then, not on the first, empty commit.
  const placed = !!rect
  useLayoutEffect(() => {
    if (collapsed || !placed) return
    input.current?.focus()
    const id = requestAnimationFrame(() => {
      if (!root.current?.contains(document.activeElement)) input.current?.focus()
    })
    // A terminal focus queued before the bar opened (a pane's own refocus frame) must not take the
    // keyboard back in the first moments: an Esc or a question typed at once belongs to the bar.
    const until = performance.now() + 500
    const keep = (e: FocusEvent) => {
      const s = useSummon.getState()
      // Closing or collapsing hands the keyboard back on purpose (state changes before that focus).
      if (!s.open || s.collapsed) return
      if (performance.now() < until && (e.target as Element | null)?.closest?.('.xterm')) input.current?.focus()
    }
    window.addEventListener('focusin', keep, true)
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('focusin', keep, true)
    }
  }, [collapsed, placed])

  // The last block can close a moment after the bar opened: keep the "Last:" chip current.
  useEffect(() => {
    const ctl = tabId ? terminals.get(tabId)?.blocks : undefined
    if (!ctl) return
    refreshLast()
    return ctl.onChange(refreshLast)
  }, [tabId])

  // A click elsewhere: a running answer shrinks to its status line; anything else closes.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (!t || root.current?.contains(t)) return
      // Tooltips and menus portal out of the bar.
      if (t.closest('[data-radix-popper-content-wrapper]')) return
      const s = useSummon.getState()
      if (s.collapsed) return
      if (busy) useSummon.setState({ collapsed: true })
      else closeSummon()
    }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [busy])

  const stop = () => {
    if (from !== null && running && !applying && tabId) useAi.getState().cancel(tabId)
    else if (wsBusy) void stopWorkspaceQuestion()
  }

  const send = () => {
    const text = draft.trim()
    if (!canSend || !text) return
    const inPanel = panelShows(deviceScope ? 'device' : 'workspace', tabId)
    if (deviceScope && tabId) {
      const parts: string[] = []
      if (has('last') && ctx.last) parts.push(ctx.last.text)
      if (has('selection') && ctx.selection) parts.push(ctx.selection)
      const note = has('last') && ctx.last ? `\n\n(Attached: the last command \`${ctx.last.command}\`${ctx.last.error ? ', which the device rejected,' : ''} and its output.)` : ''
      markAsked('device')
      // The attachments go once: a follow-up does not send them again.
      useSummon.setState({ draft: '', removed: [...removed, 'selection', 'last'] })
      void useAi.getState().ask(tabId, text + note, parts.join('\n\n') || undefined, text, { ...(inPanel ? {} : { summon: true }), ...(images.length ? { images } : {}) })
      if (images.length) useDrafts.getState().edit(tabId, { images: [], imageNote: undefined })
    } else {
      markAsked('workspace')
      useSummon.setState({ draft: '' })
      askWorkspace(text)
    }
    if (inPanel) handToPanel()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      // A card waiting for approval keeps its run: Esc steps out of the way (the panel has the card).
      if (busy && (pendingCard || applying)) {
        useSummon.setState({ collapsed: true })
        if (tabId) terminals.get(tabId)?.focus()
      } else if (busy) stop()
      else closeSummon(true)
      return
    }
    if (isShortcut(e.nativeEvent, 'Mod+.')) {
      e.preventDefault()
      stop()
    }
  }

  const glass = glassClass(tabId ? terminals.get(tabId)?.term : undefined)
  // The bar and the card bend their backdrop at the rim (features/ai/liquid.ts); solid glass does not.
  useLiquidGlass(root, !!rect && !glass.includes('ai-glass-solid'), `${collapsed}:${!!rect}`)

  if (!rect) return null
  const top = Math.round(rect.top + rect.height * 0.18)
  const cardMax = Math.max(120, Math.min(window.innerHeight * 0.5, window.innerHeight - top - 140))
  const place = { left: rect.left, width: rect.width, top }

  if (collapsed)
    return (
      <div className="summon-layer pointer-events-none fixed flex justify-center px-4" style={place}>
        <section ref={root} aria-label="Ask Aira" data-summon="collapsed" data-ai-busy={busy || undefined} onKeyDown={onKeyDown} className={cn(glass, 'ai-rim hop-pop pointer-events-auto relative flex h-8 min-w-0 max-w-[560px] items-center gap-1 rounded-xl pl-3 pr-1')}>
          {busy ? (
            <LiveStatus
              testId="summon-status"
              className="min-w-0"
              verb={from !== null ? liveVerb(entries, session?.name) : 'Thinking'}
              since={from !== null ? (thread?.run?.at ?? Date.now()) : wsAt}
              hint={pendingCard ? 'Review it in Aira’s panel' : undefined}
            />
          ) : (
            <span role="status" className="text-xs text-fg-muted">Answer ready</span>
          )}
          <Button size="sm" variant="ghost" className="ml-1" onClick={() => useSummon.setState({ collapsed: false })}>
            Show
          </Button>
          <Tooltip label="Close">
            <Button size="icon-sm" variant="ghost" aria-label="Close Ask Aira" onClick={() => closeSummon()}>
              <X />
            </Button>
          </Tooltip>
        </section>
      </div>
    )

  const placeholder = deviceScope && session ? `Ask about ${session.name}…` : 'Ask Aira…'
  const showCard = entries.length > 0 || turns.length > 0
  return (
    <div className="summon-layer pointer-events-none fixed flex justify-center px-4" style={place}>
      <section
        ref={root}
        aria-label="Ask Aira"
        data-summon="open"
        data-ai-busy={busy || undefined}
        data-dropping={dropping || undefined}
        onKeyDown={onKeyDown}
        onDragOver={(e) => {
          if (!configured || imagesOff || !e.dataTransfer.types.includes('Files')) return
          if (![...e.dataTransfer.items].some((it) => it.kind === 'file' && isImageFile(it))) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDropping(true)
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDropping(false)
        }}
        onDrop={(e) => {
          setDropping(false)
          const files = [...e.dataTransfer.files].filter(isImageFile)
          if (!configured || imagesOff || !files.length) return
          e.preventDefault()
          void attachImages(imgKey, files)
          input.current?.focus()
        }}
        className={cn(glass, configured && 'ai-rim', 'hop-pop pointer-events-auto relative flex w-full max-w-[560px] flex-col overflow-hidden rounded-xl')}
      >
        {!configured ? (
          <div className="flex h-11 items-center gap-2 px-3 text-sm text-fg-muted">
            <span className="min-w-0 flex-1">Connect a model to ask Aira.</span>
            <Button
              size="sm"
              variant="primary"
              autoFocus
              // A device chat with a change in it keeps its setup folded (AiPanel): the Workspace chat opens it.
              onClick={() => openPanel(tab && session && !thread?.entries.some((e) => e.kind === 'proposal') ? 'device' : 'workspace', true)}
            >
              Connect a model
            </Button>
          </div>
        ) : (
          <>
            {chips.length > 0 && (
              <ul aria-label="Context" className="flex flex-wrap items-center gap-1 px-3 pt-2.5">
                {chips.map((c) => (
                  <Tooltip key={c.id} label={c.title ?? ''} disabled={!c.title}>
                  <li
                    data-chip={c.id}
                    className={cn(
                      'flex h-6 max-w-full items-center gap-1 rounded-md bg-raised pl-2 text-xs',
                      c.removable ? 'pr-0.5' : 'pr-2',
                      c.tone === 'warn' ? 'text-warn' : 'text-fg-muted',
                      c.id === 'device' && 'font-mono text-fg'
                    )}
                  >
                    {c.id === 'platform' && <ShieldAlert aria-hidden className="size-3 shrink-0" />}
                    <span className="min-w-0 truncate">{c.label}</span>
                    {c.removable && (
                      <button
                        type="button"
                        aria-label={`Remove ${c.label}`}
                        onClick={() => {
                          useSummon.setState({ removed: [...removed, c.id] })
                          input.current?.focus()
                        }}
                        className="grid size-5 shrink-0 place-items-center rounded-sm text-fg-subtle transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg"
                      >
                        <X aria-hidden className="size-3" />
                      </button>
                    )}
                  </li>
                  </Tooltip>
                ))}
              </ul>
            )}
            {images.length > 0 && <div className="px-3 pt-2"><ImageChips draftKey={imgKey} focus={() => input.current?.focus()} /></div>}
            <div className="flex items-start gap-2 px-3 py-2">
              <textarea
                ref={input}
                value={draft}
                rows={1}
                aria-label="Ask Aira"
                placeholder={placeholder}
                onChange={(e) => useSummon.setState({ draft: e.target.value })}
                onPaste={(e) => !imagesOff && pasteImages(e, imgKey)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    send()
                  } else if (e.key === 'Backspace' && !draft && chips.some((c) => c.removable)) {
                    e.preventDefault()
                    useSummon.setState({ removed: removeLastChip(chips, removed) })
                  }
                }}
                className="summon-input min-h-6 min-w-0 flex-1 resize-none bg-transparent py-0.5 text-base leading-6 text-fg [field-sizing:content] placeholder:text-fg-subtle focus:outline-none"
              />
            </div>
            <div className="px-2 empty:hidden [&>p]:mb-1"><ImageStatus draftKey={imgKey} /></div>
            <div aria-hidden className="flex h-6 items-center gap-1.5 border-t border-line px-3 text-2xs text-fg-subtle">
              {busy && (pendingCard || applying) ? (
                // The run waits on the card (or applies it): Esc steps out of the way; an applying change stops from its card.
                <>
                  <Kbd keys="Escape" /> close{!applying && <><span>·</span> <Kbd keys="Mod+." /> stop</>}
                </>
              ) : busy ? (
                <>
                  <Kbd keys="Escape" /> or <Kbd keys="Mod+." /> stop
                </>
              ) : (
                <>
                  <Kbd keys="Enter" /> ask <span>·</span> <Kbd keys="Escape" /> close <span>·</span> <Kbd keys="Mod+." /> stop
                </>
              )}
            </div>
          </>
        )}
        {showCard && (
          <SummonCard
            tabId={tabId}
            sessionName={session?.name}
            entries={entries}
            turns={turns}
            wsBusy={wsBusy}
            wsAt={wsAt}
            readOnly={readOnly}
            connected={connected}
            applying={applying}
            pendingCard={pendingCard}
            maxHeight={cardMax}
            refocus={() => requestAnimationFrame(() => input.current?.focus())}
          />
        )}
      </section>
    </div>
  )
}

function SummonCard({
  tabId,
  sessionName,
  entries,
  turns,
  wsBusy,
  wsAt,
  readOnly,
  connected,
  applying,
  pendingCard,
  maxHeight,
  refocus
}: {
  tabId: string | null
  sessionName?: string
  entries: Entry[]
  turns: ReturnType<typeof useWorkspaceChat.getState>['turns']
  wsBusy: boolean
  wsAt: number
  readOnly: boolean
  connected: boolean
  applying: boolean
  pendingCard: boolean
  maxHeight: number
  /** Keep the keyboard in the bar when a clicked button goes away (Run, Explain the output). */
  refocus: () => void
}): React.JSX.Element {
  const thread = useAi((s) => (tabId ? s.byTab[tabId] : undefined))
  const running = !!thread?.runId
  const place = useUi((s) => placeOfTab(s, tabId ?? undefined))
  const scroller = useRef<HTMLDivElement>(null)
  const lastUser = entries.findLast((e) => e.kind === 'user')?.id ?? turns.at(-1)?.id
  useStickToBottom(scroller, lastUser)
  const folded = foldedSteps(entries)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(t)
  }, [copied])

  // The action row: from the last answer and the suggestions main classified for it.
  const answerAt = entries.findLastIndex((e) => e.kind === 'assistant' && !!e.text.trim())
  const answer = answerAt >= 0 ? (entries[answerAt] as Extract<Entry, { kind: 'assistant' }>) : undefined
  const sug = entries.slice(answerAt + 1).findLast((e): e is Extract<Entry, { kind: 'suggestions' }> => e.kind === 'suggestions')
  const rows = answer && !running ? cardCommands(answer.text, sug?.items, { readOnly, connected }) : []
  const ranAny = !!sug?.ran.length
  const wsAnswer = turns.at(-1)?.reply?.text
  const lastRun = thread?.lastRun
  const deviceDone = !running && !!answer
  const scope: 'device' | 'workspace' = turns.length && !entries.length ? 'workspace' : 'device'

  const insert = (command: string) => {
    const t = useUi.getState().tabs.find((x) => x.tabId === tabId)
    const h = tabId ? terminals.get(tabId) : undefined
    if (!h || t?.state !== 'connected' || useUi.getState().activeTabId !== tabId) return
    // The terminal's own paste path: one line is typed at the prompt without Enter.
    if (h.paste) h.paste(command)
    else h.term.paste(command)
    closeSummon()
    h.focus()
  }

  const copy = async (text: string) => {
    try {
      await writeClipboard(text)
      setCopied(true)
    } catch (e) {
      notifyError('Could not copy the answer', e)
    }
  }

  return (
    <div className="summon-card border-t border-line">
      <div className="min-h-0 overflow-hidden">
        <div ref={scroller} role="log" aria-live="polite" aria-label="Answer" className="space-y-2 overflow-y-auto px-3 py-2.5" style={{ maxHeight }}>
          {entries.map((e, i) => {
            switch (e.kind) {
              case 'user':
                return (
                  <div key={e.id} data-entry="user" className={cn('text-xs text-fg-subtle', i > 0 && 'border-t border-line pt-2')}>
                    <UserText text={e.display ?? e.text} />
                  </div>
                )
              case 'assistant': {
                if (!e.text) return null
                const live = running && i === entries.length - 1
                return (
                  <div key={e.id} data-entry="assistant" data-testid="summon-answer">
                    {live ? <StreamingAnswer text={withoutCliFencesLive(e.text)} /> : <Markdown text={e.id === answer?.id ? withoutCliFences(e.text) : e.text} />}
                  </div>
                )
              }
              case 'step':
                return folded.has(e.id) ? null : <StepRow key={e.id} s={e} device={sessionName} />
              case 'proposal':
                return (
                  <div key={e.id} data-entry="proposal" className="flex h-8 items-center gap-2 text-xs">
                    <ShieldAlert aria-hidden className={cn('size-3.5 shrink-0', e.disruptive ? 'text-danger' : 'text-warn')} />
                    <span className="min-w-0 flex-1 truncate text-fg">
                      {e.state === 'pending' ? 'Change proposed' : e.state === 'approved' ? 'Change approved' : e.state === 'rejected' ? 'Change rejected' : 'Change closed'}
                      {` · ${e.commands.length} line${e.commands.length === 1 ? '' : 's'}`}
                      {sessionName ? ` on ${sessionName}${place && place !== sessionName ? ` (${place})` : ''}` : ''}
                    </span>
                    <Button size="sm" variant={e.state === 'pending' ? 'secondary' : 'ghost'} onClick={() => (openPanel('device'), focusProposal(e.id))}>
                      Review change
                    </Button>
                  </div>
                )
              case 'error':
                return (
                  <div key={e.id} role="alert" className="flex items-start gap-2 text-xs text-danger">
                    <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" /> {e.text}
                  </div>
                )
              default:
                return null
            }
          })}
          {turns.map((t, i) => (
            <div key={t.id} className={cn('space-y-1.5', (i > 0 || entries.length > 0) && 'border-t border-line pt-2')}>
              <div className="text-xs text-fg-subtle">
                <UserText text={t.question} />
              </div>
              {t.reply && (
                <div data-testid="summon-answer">
                  <Markdown text={t.reply.text} />
                </div>
              )}
              {t.error && (
                <div role="alert" className="flex items-start gap-2 text-xs text-danger">
                  <CircleAlert aria-hidden className="mt-px size-3.5 shrink-0" /> {t.error}
                </div>
              )}
            </div>
          ))}
          {!running && lastRun && entries.at(-1)?.id === lastRun.entryId && <RunSummary text={runSummary(lastRun.ms, lastRun.steps)} />}
        </div>
        {running && (
          <LiveStatus
            testId="summon-status"
            className="border-t border-line px-3"
            verb={liveVerb(entries, sessionName)}
            since={thread?.run?.at ?? Date.now()}
          />
        )}
        {/* The keys to stop are on the bar's key row (one place), not again on the status line. */}
        {wsBusy && <LiveStatus testId="summon-status" className="border-t border-line px-3" verb="Thinking" since={wsAt} />}
        {rows.length > 0 && (
          <ul aria-label="Suggested commands" className="border-t border-line px-1.5 py-1">
            {rows.map((r) => {
              const ran = !!r.run && !!sug?.ran.includes(r.run)
              return (
                <li key={r.command} data-summon-command={r.kind ?? 'unclassified'} className="flex h-7 items-center gap-2 rounded-md px-1.5 hover:bg-hover">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs text-fg" title={r.command}>
                    {r.command}
                  </code>
                  <Tooltip label={r.insert ? 'Type it at the prompt. Nothing runs until you press Enter.' : (r.why ?? 'Not available')}>
                    <span>
                      <Button size="sm" variant="ghost" disabled={!r.insert} aria-label={`Insert ${r.command}`} onClick={() => insert(r.command)}>
                        <CornerDownLeft /> Insert
                      </Button>
                    </span>
                  </Tooltip>
                  {r.run &&
                    (ran ? (
                      <span className="flex h-6 items-center gap-1 px-2 text-2xs text-fg-subtle">
                        <Check aria-hidden className="size-3" /> sent
                      </span>
                    ) : (
                      <Tooltip label="Run it on the device: read-only, checked by the guard, logged with your name">
                        <span>
                          <Button size="sm" variant="secondary" disabled={running} aria-label={`Run ${r.command}`} onClick={() => {
                              if (tabId && sug) void useAi.getState().runSuggestion(tabId, sug.id, r.run!)
                              refocus()
                            }}>
                            <Play /> Run
                          </Button>
                        </span>
                      </Tooltip>
                    ))}
                </li>
              )
            })}
          </ul>
        )}
        {(deviceDone || (!wsBusy && wsAnswer)) && (
          <div className="flex flex-wrap items-center gap-1 border-t border-line px-1.5 py-1">
            {ranAny && !running && tabId && (
              <Button size="sm" variant="ghost" onClick={() => {
                  markAsked('device')
                  void useAi.getState().ask(tabId, 'Continue with the output above.', undefined, 'Explain the output.', { summon: true })
                  refocus()
                }}>
                Explain the output
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => openPanel(scope)}>
              <PanelRight /> Continue in panel
            </Button>
            <Button size="sm" variant="ghost" aria-label={copied ? 'Copied' : 'Copy answer'} onClick={() => void copy((scope === 'workspace' ? wsAnswer : answer?.text) ?? '')}>
              <span key={copied ? 'done' : 'copy'} className="hop-swap inline-flex">{copied ? <Check /> : <Copy />}</span> {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
