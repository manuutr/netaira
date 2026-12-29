import { WORKSPACE_QUESTION_MAX, type WorkspaceDeviceSuggestion } from '@shared/workspace-chat'
import { ArrowUp, ArrowUpRight, BookOpen, CircleStop, ListChecks, MessageSquare, Network, Route } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Button, cn } from '../../design'
import { AI_INSET, composerAction, composerField, composerInput, questionBubble } from './look'
import { folderPath } from '../../lib/connect'
import { useUi, type Tab } from '../../store'
import { AiSetup } from './AiSetup'
import { SendNextNote, useSendNext } from './useSendNext'
import { focusModelSetup } from './setup-parts'
import { ChatLiveProgress } from './ChatLiveProgress'
import { useStickToBottom } from './useStickToBottom'
import { JumpToLatest } from './JumpToLatest'
import { CopyAnswer } from './CopyAnswer'
import { Markdown } from './Markdown'
import { StreamingAnswer } from './StreamingAnswer'
import { usePersonas } from './personas'
import { ModelPill } from './ModelMenu'
import { staggerIn } from './motion'
import { AiraGreeting } from './AiraGreeting'
import { WORKSPACE_DRAFT } from './drafts'
import { AttachImageButton, ImageChips, ImageStatus, pasteImages, useDraftImages } from './ImageAttachments'
import { askWorkspace, cancelHandoff, confirmHandoff, editWorkspaceQuestion, openRecommendedDevice, pendingCheck, stopWorkspaceQuestion, useWorkspaceChat, recommendedTab, type WorkspaceTurn } from './workspace-chat'

const starterRow = 'flex min-h-11 items-center gap-3 rounded-xl border border-line bg-raised px-3 py-2 text-left text-sm text-fg [overflow-wrap:anywhere] transition-colors hover:border-line-strong hover:bg-hover'

function RecommendedDevice({ turn, device }: { turn: WorkspaceTurn; device: WorkspaceDeviceSuggestion }) {
  const session = useUi((s) => s.sessions.find((item) => item.id === device.sessionId))
  const previous = turn.handoffs[device.sessionId]
  const previousTab = useUi((s) => previous && s.tabs.find((t) => t.tabId === previous.tabId && t.sessionId === device.sessionId))
  const open = useUi((s) => session && recommendedTab(s.tabs, s.activeTabId, session))
  const folder = useUi((s) => session && folderPath(s.folders, session.folderId))
  const otherPending = useWorkspaceChat((s) => {
    const pending = open && pendingCheck(s.turns, open.tabId)
    return !!pending && pending.turnId !== turn.id
  })
  const existing = !!previousTab && previous?.status !== 'failed'
  const label = existing ? 'Open device conversation' : open?.state === 'connected' ? 'Ask' : 'Connect and ask'
  const name = session?.name ?? device.name
  return (
    <div className="min-w-0 rounded-md border border-line bg-raised px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <Network aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
        <span className="truncate font-medium text-fg" title={name}>{name}</span>
      </div>
      {session && <div className="mt-1 break-words text-2xs text-fg-muted">
        {session.protocol.toUpperCase()} · <span className="font-mono">{session.host}{session.protocol !== 'serial' && ':' + session.port}</span>{folder && ' · ' + folder}
      </div>}
      <p className="mt-1.5 text-xs leading-relaxed text-fg-muted">{device.reason}</p>
      <p className="my-2 border-l-2 border-line-strong pl-2 text-xs leading-relaxed text-fg">{device.question}</p>
      {previous?.error && <p role="status" className="mb-2 text-xs text-warn">{previous.error}</p>}
      {session && otherPending && !existing && <p className="mb-2 text-xs text-fg-muted">Another check is queued for this connection.</p>}
      {session ? <Button size="sm" disabled={otherPending && !existing} aria-label={label + (existing ? ' for ' : ' ') + name} onClick={() => openRecommendedDevice(turn.id, device)}>
        {label}<ArrowUpRight aria-hidden />
      </Button> : <span className="text-xs text-fg-subtle">Removed from saved sessions</span>}
    </div>
  )
}

export function PendingDeviceCheck({ tab, platformKnown, busy }: { tab: Tab; platformKnown: boolean; busy: boolean }) {
  const turns = useWorkspaceChat((s) => s.turns)
  const pending = pendingCheck(turns, tab.tabId)
  if (!pending) return null
  const canAsk = tab.state === 'connected' && platformKnown
  const status = tab.state !== 'connected' ? 'Waiting for this connection' : !platformKnown ? 'Waiting for the device platform' : busy ? 'A device check is already running' : 'Continue at the device prompt'
  return <section aria-label="Queued workspace check" className="space-y-1.5 border-t border-line px-3 py-2 text-xs">
    <div className="font-medium text-fg">{status}</div>
    <p className="text-fg-muted">{pending.device.question}</p>
    <div className="flex gap-1.5">
      {canAsk && <Button size="sm" disabled={busy} onClick={() => confirmHandoff(tab)}>Ask now</Button>}
      <Button size="sm" variant="ghost" onClick={() => cancelHandoff(pending.turnId, pending.device.sessionId, tab.tabId)}>Cancel check</Button>
    </div>
  </section>
}

export function WorkspaceChat() {
  const { turns, draft, pendingId, waitingForModel, focusRequest, setupRequest } = useWorkspaceChat()
  const configured = useUi((s) => !!s.settings?.aiConfigured)
  const settings = useUi((s) => s.settings)
  const sessions = useUi((s) => s.sessions)
  // Quotes in an answer link to whichever open terminal printed them (lib/cite).
  const tabIds = useUi(useShallow((s) => s.tabs.map((t) => t.tabId)))
  const aiOpen = useUi((s) => s.aiOpen)
  const persona = usePersonas().active
  const [modelSetup, setModelSetup] = useState(false)
  const setup = !configured && (modelSetup || waitingForModel || setupRequest)
  // Connected: the request is done, so the form does not come back by itself later.
  useEffect(() => {
    if (configured) useWorkspaceChat.setState({ setupRequest: false })
  }, [configured])
  const input = useRef<HTMLTextAreaElement>(null)
  const focusInput = () => input.current?.focus()
  // Images pasted, dropped (AiPanel.tsx) or attached here go with the next question.
  const { blind } = useDraftImages(WORKSPACE_DRAFT)
  const log = useRef<HTMLDivElement>(null)
  const { behind, toLatest } = useStickToBottom(log, pendingId ?? turns.length)
  useEffect(() => {
    if (aiOpen && focusRequest && input.current) {
      input.current.focus()
      useWorkspaceChat.setState({ focusRequest: false })
    }
  }, [focusRequest, aiOpen, setup])
  const next = useSendNext({ running: !!pendingId, draft, mark: () => useWorkspaceChat.getState().turns.findLast((t) => t.reply)?.id, send: () => askWorkspace(draft) })
  const submit = () => {
    if (pendingId && !waitingForModel && draft.trim() && !blind) next.queue()
    else askWorkspace(draft)
  }
  const startWith = (q: string) => {
    useWorkspaceChat.setState({ draft: q })
    input.current?.focus()
  }
  const example = sessions.find((s) => /core/i.test(s.name)) ?? sessions[0]
  const section = useRef<HTMLElement>(null)
  // Esc stops the question from anywhere in the conversation, including after a click on the answer
  // (which leaves focus on the page itself: then only if that click was in the conversation). Not
  // from another field, a dialog or a terminal: the composer handles its own.
  const stoppable = !!pendingId && !waitingForModel && aiOpen
  useEffect(() => {
    if (!stoppable) return
    let clickedIn = false
    const onDown = (e: PointerEvent) => (clickedIn = !!section.current?.contains(e.target as Node))
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement
      if (!(section.current?.contains(t) || (t === document.body && clickedIn))) return
      if (t.closest('input, select, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      void stopWorkspaceQuestion()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [stoppable])
  return <section ref={section} aria-label="Workspace conversation" className="flex min-h-0 flex-1 flex-col">
    <div ref={log} role="log" data-vt-thread="" aria-label="Workspace messages" aria-live="polite" className={cn('min-h-0 flex-1 space-y-4 overflow-y-auto py-3', AI_INSET)}>
      {!turns.length && <div className="mx-auto max-w-md space-y-5 pt-6">
        <AiraGreeting>What are you troubleshooting?</AiraGreeting>
        <div className="flex flex-col gap-2">
          <button type="button" className={cn(starterRow, 'animate-evidence-in')} style={staggerIn(0)} onClick={() => startWith('Users are losing connectivity. Which device should I check first, and why?')}>
            <Route aria-hidden className="size-4 shrink-0 text-accent" />Find a starting device
            <ArrowUpRight aria-hidden className="ml-auto size-3.5 shrink-0 text-fg-subtle" />
          </button>
          <button type="button" className={cn(starterRow, 'animate-evidence-in')} style={staggerIn(1)} onClick={() => startWith(example ? 'Which read-only checks should I run on ' + example.name + ' for an interface problem, and what does each one tell me?' : 'Help me narrow down intermittent packet loss. What should I check first?')}>
            <ListChecks aria-hidden className="size-4 shrink-0 text-accent" />{example ? 'Plan interface checks for ' + example.name : 'Narrow down packet loss'}
            <ArrowUpRight aria-hidden className="ml-auto size-3.5 shrink-0 text-fg-subtle" />
          </button>
          <button type="button" className={cn(starterRow, 'animate-evidence-in')} style={staggerIn(2)} onClick={() => startWith('An OSPF neighbor is stuck in EXSTART. What usually causes that, and how do I confirm it?')}>
            <BookOpen aria-hidden className="size-4 shrink-0 text-accent" />Explain a protocol problem
            <ArrowUpRight aria-hidden className="ml-auto size-3.5 shrink-0 text-fg-subtle" />
          </button>
        </div>
      </div>}
      {turns.map((turn) => <div key={turn.id} className="min-w-0 space-y-3 animate-evidence-in">
        <div className={questionBubble}>
          <span className="sr-only">You</span>
          {turn.images && turn.images.length > 0 && (
            <div className="flex flex-wrap gap-1.5" data-testid="user-images">
              {turn.images.map((src, n) => <img key={n} src={src} alt={`Attached image ${n + 1}`} className="h-16 max-w-28 rounded-sm border border-line object-cover" />)}
            </div>
          )}
          <p className="selectable whitespace-pre-wrap break-words text-sm text-fg">{turn.question}</p>
        </div>
        {/* One element from the first streamed words to the reply, so the end of the answer moves no
            line and replays no entrance. A stopped answer keeps its words. */}
        {(turn.reply || turn.streamed) && <div data-testid="workspace-answer" className="space-y-2 pt-1 animate-evidence-in">
          {/* The header names the persona; a reply names it only when another persona gave it. */}
          {turn.persona && turn.persona.name !== persona.name && <div data-persona-label="" className="text-2xs font-medium text-fg-subtle">{turn.persona.name}</div>}
          {turn.reply ? <Markdown text={turn.reply.text} citeIn={tabIds} />
            : turn.id === pendingId ? <StreamingAnswer text={turn.streamed!} /> : <Markdown text={turn.streamed!} />}
          {turn.reply?.devices.map((device) => <RecommendedDevice key={device.sessionId} turn={turn} device={device} />)}
        </div>}
        {turn.reply?.text && <CopyAnswer text={turn.reply.text} />}
        {turn.error && <p role="alert" className="text-xs text-fg-muted">{turn.error} <button type="button" className="text-accent hover:underline" onClick={() => { editWorkspaceQuestion(turn); focusInput() }}>Edit question</button></p>}
        {turn.id === pendingId && (waitingForModel
          ? <p role="status" className="text-xs text-fg-muted">Waiting for a model connection.</p>
          : <ChatLiveProgress key={pendingId} subscribe={window.netaira.workspaceChat.onProgress} hint="Esc to stop" answering={!!turn.streamed} />)}
      </div>)}
      <JumpToLatest show={behind} onJump={toLatest} />
    </div>
    <div className={cn('max-h-[68%] shrink-0 space-y-1.5 overflow-y-auto pb-3 pt-1', AI_INSET)}>
      {setup ? <>
        <AiSetup pendingQuestion={waitingForModel} greeted={!turns.length} />
        <Button size="sm" variant="ghost" onClick={() => {
          if (waitingForModel) void stopWorkspaceQuestion()
          setModelSetup(false)
          useWorkspaceChat.setState({ setupRequest: false })
        }}>{waitingForModel ? 'Cancel question' : 'Back to chat'}</Button>
      </> : <>
        <ImageChips draftKey={WORKSPACE_DRAFT} focus={focusInput} />
        <form className={composerField} onSubmit={(e) => { e.preventDefault(); submit() }}>
          <textarea ref={input} rows={1} aria-label="Workspace question" placeholder="Ask about your network…" maxLength={WORKSPACE_QUESTION_MAX} value={draft}
            className={composerInput}
            onChange={(e) => useWorkspaceChat.setState({ draft: e.target.value })}
            onPaste={(e) => pasteImages(e, WORKSPACE_DRAFT)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
              if (e.key === 'Escape' && next.queued) { e.preventDefault(); next.unqueue(); return }
              if (e.key === 'Escape' && pendingId && !waitingForModel) { e.preventDefault(); void stopWorkspaceQuestion() }
            }} />
          <div className="@container/attach flex min-w-0 items-center gap-1">
            <AttachImageButton draftKey={WORKSPACE_DRAFT} focus={focusInput} />
            {!configured && <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { setModelSetup(true); focusModelSetup() }}><MessageSquare />Connect a model</Button>}
            {configured && settings && <ModelPill settings={settings} />}
            {pendingId ? <Button size="icon-sm" aria-label="Stop" className={composerAction} onClick={() => void stopWorkspaceQuestion()}><CircleStop /></Button> :
              <Button type="submit" variant="primary" size="icon-sm" aria-label="Send" className={composerAction} disabled={!draft.trim() || !!blind}><ArrowUp /></Button>}
          </div>
        </form>
        <SendNextNote queued={next.queued} />
        <ImageStatus draftKey={WORKSPACE_DRAFT} />
      </>}
    </div>
  </section>
}
