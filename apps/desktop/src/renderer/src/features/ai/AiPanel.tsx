import { CircleAlert, Clock, FileUp, MessageSquare, SquarePen, Terminal } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { reducedMotion } from '../../design/theme'
import { productionTab } from '../../lib/endpoint'
import { missingOllamaModel } from '@shared/ollama'
import { silenceVerb, ThinkingBlock, usePhaseSince, useSilence } from './RunProgress'
import { AiField, Button, cn, PanelHeader, Segmented, Tooltip } from '../../design'
import { activeTab, sessionById, useUi } from '../../store'
import { PlatformNotice } from '../sessions/PlatformNotice'
import { openSettings } from '../../lib/settings-nav'
import { AssistantComposer } from './AssistantComposer'
import { AiSetup } from './AiSetup'
import { focusModelSetup } from './setup-parts'
import { ScreenQuestions } from './ScreenQuestions'
import { StreamingAnswer } from './StreamingAnswer'
import { CopyAnswer } from './CopyAnswer'
import { Markdown } from './Markdown'
import { ProposalCard } from './ProposalCard'
import { useAi, type Entry } from './store'
import { SuggestionList } from './Suggestions'
import { TrustBar } from './TrustBar'
import { PendingDeviceCheck, WorkspaceChat } from './WorkspaceChat'
import { resetWorkspaceChat, selectDeviceChat, useWorkspaceChat } from './workspace-chat'
import { DeviceFindings } from './DeviceFindings'
import { decisionOpen, foldedSteps } from './fold'
import { pageByRoom } from './page-keys'
import { LiveStatus, RunSummary } from './LiveStatus'
import { groupSteps, StepTimeline } from './StepTimeline'
import { isWaitingVerb, liveVerb, runSummary } from './status'
import { useStickToBottom } from './useStickToBottom'
import { JumpToLatest } from './JumpToLatest'
import { UserText } from './UserText'
import { PersonaMenu } from './PersonaMenu'
import { usePersonas } from './personas'
import { CaptureChat } from '../packets/CaptureChat'
import { attachCapture, usePackets } from '../packets/store'
import { attachImages, isImageFile } from './images'
import { CAPTURE_DRAFT, WORKSPACE_DRAFT } from './drafts'
import { AI_INSET, questionBubble } from './look'
import { useAiraState, useWorkspaceAiraState } from './useAiraState'
import { MissingModel } from './MissingModel'
import { DocumentSources } from './DocumentSources'
import { answerSources } from './sources'

/**
 * GitHub Copilot CLI streams no reasoning in prompt mode on most models: until anything arrives the
 * line names who is being waited for, not a model "thinking".
 */
function waitingVerb(verb: string, provider: string | undefined, run: readonly Entry[]): string {
  if (verb !== 'Thinking' || provider !== 'copilot' || run.some((e) => e.kind === 'assistant' && e.thinking)) return verb
  return 'Waiting for GitHub Copilot'
}

/** Main's "nothing connected" error (a race with the renderer's queue): a neutral row, not a danger card. */
const isNoProvider = (text: string) => /No AI provider is connected/.test(text)

/**
 * `shown` is whether the dock is open on screen (AppShell's, which lags the store until the panel
 * transition captures the old state): what the panel renders follows it, so a closing panel slides
 * out as it looked, not already emptied.
 */
export function AiPanel({ shown }: { shown?: boolean } = {}): React.JSX.Element {
  const tab = useUi(activeTab)
  const { settings, sessions, quick, aiOpen } = useUi()
  const onScreen = shown ?? aiOpen
  const thread = useAi((s) => (tab ? s.byTab[tab.tabId] : undefined))
  const persona = usePersonas().active
  const clear = useAi((s) => s.clear)
  const scroller = useRef<HTMLDivElement>(null)
  const session = tab && sessionById({ sessions, quick }, tab.sessionId)
  const running = !!thread?.runId
  const entries = thread?.entries ?? []
  const notConfigured = !!settings && !settings.aiConfigured
  const waiting = !!thread?.waiting
  // With no model, a change you planned yourself still shows here: the setup form steps aside while it
  // needs a decision (the form left it a strip where Approve showed without the lines), then folds to a button.
  const deciding = entries.some(decisionOpen)
  const lastCard = entries.findLast((e) => e.kind === 'proposal')?.id
  const [setupAfter, setSetupAfter] = useState<string>()
  const connectButton = useRef<HTMLButtonElement>(null)
  const setupShown = !deciding && (!lastCard || waiting || setupAfter === lastCard)
  const silence = useSilence(tab?.tabId)
  /** What a drag would do: attach images to a question, or open a packet capture. */
  const [dragging, setDragging] = useState<'capture' | 'images' | null>(null)
  const captureChat = usePackets((s) => s.chat)
  const captureBusy = usePackets((s) => s.busy)
  const captureId = usePackets((s) => s.view?.id)
  const scope = useWorkspaceChat((s) => s.scope)
  const workspaceHasTurns = useWorkspaceChat((s) => !!s.turns.length)
  const workspaceBusy = useWorkspaceChat((s) => !!s.pendingId)
  const conversation = captureChat ? 'capture' : !tab || !session ? 'workspace' : scope
  // Where dropped images go: the capture question while an attached capture's conversation is showing,
  // the device question when the device chat is showing, otherwise the workspace question. A drop
  // never switches away from the conversation on screen.
  const captureView = usePackets((s) => !!s.view)
  const imagesTo = conversation === 'capture' && captureView ? 'capture' : conversation === 'device' || (conversation === 'capture' && tab && session) ? 'device' : 'workspace'
  // Aira's state follows the conversation on screen (G2): the device thread, the workspace chat, or a capture being read.
  const deviceAira = useAiraState(tab?.tabId)
  const workspaceAira = useWorkspaceAiraState()
  const readOnly = settings?.aiReadOnly ?? true
  const airaState = conversation === 'device' ? deviceAira : conversation === 'workspace' ? workspaceAira : captureBusy ? 'thinking' : readOnly ? 'readonly' : 'idle'
  const folded = foldedSteps(entries)
  const runFrom = thread?.run?.from ?? 0
  const lastRun = thread?.lastRun
  // The status line's phase and its own timer (usePhaseSince).
  const phase = liveVerb(entries.slice(thread?.run?.from ?? 0), session?.name)
  const phaseSince = usePhaseSince(phase, thread?.run?.at ?? 0)
  // Follow the conversation while the reader is at the bottom; asking something (or coming back to
  // this conversation) goes back to the bottom. A reply never moves a view scrolled up to read.
  const lastUser = entries.findLast((e) => e.kind === 'user')?.id
  const { behind, toLatest } = useStickToBottom(scroller, `${conversation}:${tab?.tabId}:${aiOpen}:${lastUser}`)
  // Esc stops the run from anywhere in the conversation (not from a card's own fields, and not
  // while an approved change is being applied: that stops through its card).
  const applying = entries.some((e) => e.kind === 'proposal' && e.change?.phase === 'applying')
  const stopOnEsc = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !running || applying || !tab) return
    const t = e.target as HTMLElement
    if (t.closest('input, select, [contenteditable="true"]')) return
    e.preventDefault()
    e.stopPropagation()
    useAi.getState().cancel(tab.tabId)
  }

  // F19: while a card waits for the engineer the timer stops (the run's time so far) and the line
  // links to the card.
  const waitingForYou = isWaitingVerb(phase)
  // The last entry is an answer whose words are streaming in: the field steps aside for them.
  const lastEntry = entries.at(-1)
  const answerStreaming = lastEntry?.kind === 'assistant' && !!lastEntry.text
  const showCard = () => {
    const cards = scroller.current?.querySelectorAll<HTMLElement>('[data-proposal-id]')
    const target = cards?.[cards.length - 1]
    target?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
    target?.focus({ preventScroll: true })
  }
  // Round 5: the panel opening (its button, "needs you", a key) or another tab coming forward while
  // a card waits shows that card from its top, not the bottom of the thread (C06b). After the open's
  // view transition and any make-room step have settled; a scroll the reader makes meanwhile wins.
  const cardWaits = useRef(false)
  cardWaits.current = waitingForYou
  useEffect(() => {
    if (!aiOpen || !cardWaits.current) return
    const el = scroller.current
    let moved = false
    const onWheel = () => (moved = true)
    el?.addEventListener('wheel', onWheel, { passive: true })
    const go = () => {
      if (moved || !cardWaits.current) return
      const cards = el?.querySelectorAll<HTMLElement>('[data-proposal-id]')
      cards?.[cards.length - 1]?.scrollIntoView({ block: 'start' })
    }
    const raf = requestAnimationFrame(() => requestAnimationFrame(go))
    const t = setTimeout(go, 500)
    return () => {
      cancelAnimationFrame(raf)
      clearTimeout(t)
      el?.removeEventListener('wheel', onWheel)
    }
  }, [aiOpen, tab?.tabId, conversation])

  return (
    <div className="ai-panel relative flex h-full flex-col bg-surface" onDragOver={(e) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      // Images go to a question (imagesTo); anything else is a capture.
      const images = [...e.dataTransfer.items].some((it) => it.kind === 'file' && isImageFile(it))
      const busy = !images && captureBusy
      e.dataTransfer.dropEffect = busy ? 'none' : 'copy'
      setDragging(busy ? null : images ? 'images' : 'capture')
    }} onDragLeave={(e) => {
      if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(null)
    }} onDrop={(e) => {
      setDragging(null)
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      const all = [...e.dataTransfer.files]
      const images = all.filter(isImageFile)
      if (images.length && imagesTo === 'capture') void attachImages(CAPTURE_DRAFT, images)
      else if (images.length && imagesTo === 'device' && tab) {
        // Back to the device conversation (from a capture), where the composer shows the chips.
        usePackets.setState({ chat: false })
        selectDeviceChat()
        void attachImages(tab.tabId, images)
      } else if (images.length) {
        // The workspace chat is showing, or a capture with no device conversation behind it: the workspace question.
        usePackets.setState({ chat: false })
        useWorkspaceChat.setState({ scope: 'workspace' })
        void attachImages(WORKSPACE_DRAFT, images)
      }
      if (images.length === all.length) return
      const rest = all.filter((f) => !isImageFile(f))
      if (captureBusy || !rest.length) return
      if (rest.length !== 1) { usePackets.setState({ chat: true, error: 'Attach one PCAP or PCAPNG at a time.' }); return }
      if (rest[0]) void attachCapture(rest[0])
    }}>
      {dragging && <div className="pointer-events-none absolute inset-1 z-10 grid place-items-center rounded-md border border-dashed border-accent bg-surface/95 text-sm font-medium text-fg">{dragging === 'images' ? `Drop images to ask about them${imagesTo === 'device' && session ? ` (${session.name})` : ''}` : 'Drop a PCAP or PCAPNG'}</div>}
      <PanelHeader title={<PersonaMenu state={airaState} readOnly={readOnly} />} titleClassName="mr-auto min-w-0 flex-initial overflow-visible" className={cn('@container h-12 gap-0.5 @[22rem]:gap-1', settings?.aiConfigured && !(session || captureId || captureChat) && 'border-b-0', AI_INSET)}>
        <Tooltip label="Attach packet capture"><Button variant="ghost" size="icon-sm" aria-label="Attach packet capture" disabled={captureBusy} onClick={() => void attachCapture()}><FileUp /></Button></Tooltip>
        {/* G10: read-only has one control, in the status bar; here it shows as Aira's lock and pose. The model is picked only in the composer (F18). */}
        {conversation === 'device' && tab && entries.length > 0 && (
          <Tooltip label="New conversation">
            <Button variant="ghost" size="icon-sm" aria-label="New conversation" disabled={running} onClick={() => clear(tab.tabId)}>
              <SquarePen />
            </Button>
          </Tooltip>
        )}
        {conversation === 'workspace' && workspaceHasTurns && (
          <Tooltip label="New workspace conversation">
            <Button variant="ghost" size="icon-sm" aria-label="New workspace conversation" disabled={workspaceBusy} onClick={() => void resetWorkspaceChat()}><SquarePen /></Button>
          </Tooltip>
        )}
      </PanelHeader>
      {(session || captureId || captureChat) && <div className={cn('flex min-w-0 border-b border-line py-1.5', AI_INSET)}>
        <Segmented<'workspace' | 'device' | 'capture'>
          label="Assistant conversation scope" size="sm" value={conversation}
          className="max-w-full"
          items={[
            { value: 'workspace', label: 'Workspace' },
            ...(session ? [{ value: 'device' as const, label: session.name }] : []),
            ...(captureId || captureChat ? [{ value: 'capture' as const, label: 'Capture' }] : [])
          ]}
          onChange={(next) => {
            if (next === 'workspace') {
              usePackets.setState({ chat: false })
              useWorkspaceChat.setState({ scope: 'workspace' })
            }
            else if (next === 'device') selectDeviceChat()
            else usePackets.setState({ chat: true })
          }}
        />
      </div>}
      {settings?.aiConfigured && <TrustBar settings={settings} usage={conversation === 'device' ? thread?.usage : undefined} suggest={conversation === 'device' ? thread?.suggest : false} />}

      {captureChat ? <CaptureChat key={captureId} /> : conversation === 'workspace' || !tab || !session ? (
        <WorkspaceChat />
      ) : (
        <>
          <div ref={scroller} role="log" data-vt-thread="" aria-live="polite" aria-label="Assistant conversation" onKeyDown={(e) => { pageByRoom(e); stopOnEsc(e) }} className={cn('flex-1 space-y-2.5 overflow-y-auto py-3', AI_INSET)}>
            {entries.length === 0 && (
              <div className="space-y-3 pt-1 animate-fade-in">
                {onScreen && <ScreenQuestions key={tab.tabId} tabId={tab.tabId} name={session.name} />}
              </div>
            )}

            {groupSteps(entries, folded).map((item) => {
              // Owner item 6: consecutive device commands are one timeline (open while its run is live).
              if (item.kind === 'steps') return <StepTimeline key={item.steps[0]!.id} steps={item.steps} live={running && item.index >= runFrom} device={session.name} />
              const e = item.entry
              const i = item.index
              switch (e.kind) {
                case 'user':
                  return (
                    <div key={e.id} data-entry="user" className={cn(questionBubble, 'animate-evidence-in')}>
                      <div className="sr-only">You</div>
                      {e.images && e.images.length > 0 && (
                        <div className="mb-1 flex flex-wrap gap-1.5" data-testid="user-images">
                          {e.images.map((src, n) => <img key={n} src={src} alt={`Attached image ${n + 1}`} className="h-16 max-w-28 rounded border border-line object-cover" />)}
                        </div>
                      )}
                      <UserText text={e.display ?? e.text} />
                      {e.selection && (
                        <div className="mt-1 flex items-center gap-1 text-2xs text-fg-subtle">
                          <Terminal className="size-3" /> with selected terminal output
                        </div>
                      )}
                    </div>
                  )
                case 'assistant':
                  return (
                    <div key={e.id} data-entry="assistant" className={cn('space-y-1.5 animate-evidence-in', i > 0 && entries[i - 1]?.kind === 'user' && 'pt-2')}>
                      {/* The header names the persona; an answer names it only when another persona gave it. */}
                      {(i === 0 || entries[i - 1]?.kind === 'user') && e.persona && e.persona.name !== persona.name && <div data-persona-label="" className="-mb-1 text-2xs font-medium text-fg-subtle">{e.persona.name}</div>}
                      {e.thinking && <ThinkingBlock text={e.thinking} live={running && i === entries.length - 1 && !e.text} />}
                      {e.text && (running && i === entries.length - 1 ? <StreamingAnswer text={e.text} /> : <Markdown text={e.text} tabId={tab.tabId} />)}
                      {e.text && !(running && i === entries.length - 1) && <CopyAnswer text={e.text} />}
                      {!(running && i === entries.length - 1) && <DocumentSources key={e.id} {...answerSources(entries, i)} />}
                    </div>
                  )
                case 'step':
                  // Grouped above; an approved card's own lines are shown in the card, not again as rows.
                  return null
                case 'proposal':
                  return <ProposalCard key={e.id} e={e} tabId={tab.tabId} sessionName={session.name} platform={session.platform} />
                case 'suggestions':
                  return <SuggestionList key={e.id} e={e} tabId={tab.tabId} busy={running} readOnly={!!settings?.aiReadOnly || productionTab(tab, session)} production={!settings?.aiReadOnly} />
                case 'error': {
                  const missing = missingOllamaModel(e.text)
                  if (missing) return <MissingModel key={e.id} model={missing} />
                  if (isNoProvider(e.text))
                    return (
                      <div key={e.id} className="flex items-center gap-2 px-1 text-xs text-fg-muted animate-fade-in">
                        <Clock className="size-3.5 shrink-0 text-fg-subtle" /> Not sent: no model was connected yet. Ask again.
                      </div>
                    )
                  return (
                    <div key={e.id} role="alert" className="flex items-start gap-2 rounded-md border border-danger/30 px-2.5 py-1.5 text-xs text-danger animate-evidence-in">
                      <CircleAlert className="mt-px size-3.5 shrink-0" /> {e.text}
                    </div>
                  )
                }
              }
            })}
            {/* F19: no empty "Thinking…" block in the thread; the status line under it is the one run status. A Thinking block appears with the reasoning itself. */}
            {waiting && (
              <div data-testid="ai-waiting" className="flex items-center gap-2 px-1 text-xs text-fg-muted animate-fade-in">
                <Clock className="size-3.5 shrink-0 text-fg-subtle" /> {deciding ? 'Waiting for a model. Decide the change above first.' : 'Waiting for a model. Connect one below and this question is sent.'}
              </div>
            )}
            {/* The timeline's live tail: what she is doing now ("Reading show version on R1", "Writing the
                answer"), its own timer and the stop hint. Waiting for you: a link to the card and no timer. */}
            {running && (
              <LiveStatus
                className="step-timeline-tail"
                verb={silence ? silenceVerb(silence) : waitingVerb(phase, thread?.run?.wait?.provider, entries.slice(runFrom))}
                since={phaseSince}
                noTime={waitingForYou}
                link={waitingForYou ? { label: 'Show card', onClick: showCard } : undefined}
                hint={applying || waitingForYou ? undefined : 'Esc to stop'}
              />
            )}
            {/* Under the status line, as an image generator shows its canvas: for the whole run until
                words of an answer stream in (her reads included), the field marks where the answer forms.
                Decorative: the status line stays the one run status. Not while a card waits for the
                engineer, a change applies or the provider is silent. */}
            {running && !waitingForYou && !applying && !silence && !answerStreaming && (
              <AiField testId="ai-answer-field" className="w-full" />
            )}
            {!running && lastRun && entries.at(-1)?.id === lastRun.entryId && <RunSummary text={runSummary(lastRun.ms, lastRun.steps, lastRun.model)} />}
            {/* While a card waits, the status line's Show card is the way down; no second pointer. */}
            <JumpToLatest show={behind && !waitingForYou} onJump={toLatest} />
          </div>

          <PlatformNotice tab={tab} />
          <PendingDeviceCheck tab={tab} platformKnown={session.platform !== 'auto'} busy={running || waiting} />
          <DeviceFindings tabId={tab.tabId} sessionName={session.name} />
          {/* The setup scrolls in a short window (or zoomed in), as in the Workspace chat: Connect was below the edge. */}
          <div className={cn('pb-3 pt-1', notConfigured && 'max-h-[68%] shrink-0 overflow-y-auto', AI_INSET)}>
            {notConfigured ? (
              <>
                {/* Hidden, not removed: a key typed before the change arrived is still there. */}
                <div className={cn(!setupShown && 'hidden')}>
                  <AiSetup pendingQuestion={waiting} greeted={entries.length === 0 && onScreen} />
                  {lastCard && !waiting && <Button size="sm" variant="ghost" className="mt-1.5" onClick={() => { setSetupAfter(undefined); requestAnimationFrame(() => connectButton.current?.focus()) }}>Back to chat</Button>}
                </div>
                {!setupShown && !deciding && <Button ref={connectButton} size="sm" variant="ghost" onClick={() => { setSetupAfter(lastCard); focusModelSetup() }}><MessageSquare />Connect a model</Button>}
              </>
            ) : (
              <div onKeyDown={stopOnEsc}>
                <AssistantComposer key={tab.tabId} tabId={tab.tabId} sessionName={session.name} running={running} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
