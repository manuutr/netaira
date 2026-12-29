import { connectionName } from '../../lib/tab-title'
import { Clock, Columns3, History, Pencil, RotateCw, WrapText, X } from 'lucide-react'
import { useEffect, useReducer, useRef, useState } from 'react'
import { Roll } from '../../design/Roll'
import { StatusDot } from '../../design/Badge'
import { Button, Kbd, Tooltip, cn, dataText, uiNum } from '../../design'
import type { Session } from '@shared/types'
import { notifyError, openSession, reconnectTab } from '../../lib/connect'
import { editedSince, pointsAt } from '../../lib/endpoint'
import { placeOfTab, PlaceText } from '../sessions/Place'
import { requestCloseFocusedPane } from '../../lib/confirm'
import { terminals } from '../../lib/terminals'
import { sessionById, useUi, type Tab } from '../../store'
import { useSignals } from './liveness'
import { AgentAtWheel, RunTimer } from '../liveness/RunTimer'
import { useAiraActivity } from '../ai/useAiraState'
import { ConnectionDetails } from '../layout/ConnectionDetails'
import { elapsed, fmtTime } from '../../lib/time'
import { decideBy, useChangeWindow, windowTone } from './change-window'
import { failureReason, wasConnected } from '../../lib/failure'

export function EchoLatency({ id }: { id: string }) {
  const sample = useSignals((s) => s[id]?.vitals)
  const hasSample = sample?.connectedAt && sample.echoRtt !== undefined
  return <Tooltip label={hasSample ? 'Device echo round trip, sampled at ' + fmtTime(sample.sampledAt!, true) : 'Waiting for a matching device echo at the prompt'}><span className={cn('inline-flex gap-1', uiNum)} aria-label="Device echo round trip">
    <Roll value={hasSample ? sample.echoRtt! : '—'}>{hasSample ? sample.echoRtt + ' ms' : '—'}</Roll> RTT
  </span></Tooltip>
}

/**
 * A session's state dot and activity blip in lists (tree, switcher, palette). No hint of its own:
 * the row it sits in has the themed tooltip, and the status bar shows the vitals (uptime, echo RTT).
 */
export function SessionSignal({ tab }: { tab?: Tab }) {
  const v = useSignals((s) => (tab ? s[tab.tabId]?.vitals : undefined))
  const activity = Math.max(v?.rxAt ?? 0, v?.txAt ?? 0)
  return <span className="inline-flex shrink-0 items-center gap-1">
    <span className="relative inline-flex size-3 items-center justify-center" data-glyph={tab?.state ?? 'idle'}>
      <StatusDot state={tab?.state ?? 'idle'} />
      {activity > 0 && <span key={activity} aria-hidden className="activity-blip" />}
    </span>
    {tab && <AlertJump tab={tab} />}
  </span>
}

/** The severe-syslog count (severity 0 to 3) with a jump to the newest one. */
export function AlertJump({ tab }: { tab: Tab }) {
  const alert = useSignals((s) => s[tab.tabId]?.alert)
  if (!alert || alert.marker.isDisposed) return null
  return <Tooltip label={alert.label + ' · Jump to line'}><button type="button" aria-label={alert.label + ' · Jump to line'} className="rounded bg-danger-soft px-1 text-2xs font-medium tabular-nums text-danger" onClick={(e) => {
    e.stopPropagation()
    useUi.getState().activate(tab.tabId)
    requestAnimationFrame(() => terminals.get(tab.tabId)?.term.scrollToLine(alert.marker.line))
  }}><Roll value={alert.count} /></button></Tooltip>
}

/** A strip action: its words in a wide strip, its icon (with the same name and a tooltip) below 560 px. */
function StripAction({ label, icon, onClick, children }: { label: string; icon: React.ReactNode; onClick: () => void; children: React.ReactNode }) {
  return <>
    <Button size="sm" variant="ghost" className="shrink-0 @max-[560px]/strip:hidden" onClick={onClick}>{children}</Button>
    <Tooltip label={label}>
      <button type="button" aria-label={label} className="hidden size-6 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg active:bg-active @max-[560px]/strip:flex" onClick={onClick}>{icon}</button>
    </Tooltip>
  </>
}

/** How long the strip shows how the session connected ("Authenticated as admin"). */
const STATUS_FRESH_MS = 5000
/** The fold that takes it away (`.strip-status-out`, --dur-collapse-exit 160 ms), and a frame to spare. */
const STATUS_EXIT_MS = 180

/**
 * "Authenticated as admin" is news for a few seconds after connect: fresh, then folding away, then
 * gone. Timed from `connectedAt` (not the strip's once-a-second clock), so the fold is played once,
 * whole, and a strip shown after the moment has passed never plays it.
 */
function useStatusPhase(connected: boolean, connectedAt: number | undefined): 'fresh' | 'leaving' | 'gone' {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (!connected || !connectedAt) return
    const timers = [STATUS_FRESH_MS, STATUS_FRESH_MS + STATUS_EXIT_MS]
      .map((at) => at - (Date.now() - connectedAt))
      .filter((ms) => ms > 0)
      .map((ms) => setTimeout(redraw, ms))
    return () => timers.forEach(clearTimeout)
  }, [connected, connectedAt])
  if (!connected || !connectedAt) return 'fresh'
  const age = Date.now() - connectedAt
  return age < STATUS_FRESH_MS ? 'fresh' : age < STATUS_FRESH_MS + STATUS_EXIT_MS ? 'leaving' : 'gone'
}

/**
 * The device's configuration mode as its prompt names it (`config-if`, `edit interfaces`): safety
 * state, so warn colour, in the device's own words, in mono. It fades in as the mode starts.
 */
export function ConfigModeChip({ mode }: { mode: string }) {
  return <Tooltip label={`Configuration mode · ${mode}`}>
    <span data-strip-mode={mode} role="status" aria-label={`Configuration mode ${mode}`} className={cn('animate-fade-in min-w-0 max-w-[14rem] shrink truncate rounded-sm bg-warn-soft px-1 text-2xs font-medium leading-4 text-warn', dataText)}>{mode}</span>
  </Tooltip>
}

/** Running ≠ startup: configuration was entered and not saved yet. Netaira never saves by itself. */
export const UNSAVED_HINT = 'Running config differs from startup: it is lost if the device reloads. Netaira never saves by itself.'

export function UnsavedChip() {
  return <Tooltip label={UNSAVED_HINT}>
    <span data-unsaved role="status" aria-label="Unsaved: running config differs from startup" className="shrink-0 rounded-sm px-1 text-2xs font-medium leading-4 text-warn-ink ring-1 ring-inset ring-warn/40">unsaved</span>
  </Tooltip>
}

/** The session was edited while this tab was open: it stays on the device it had. A click opens the session as it is now. */
function EditedChip({ tab, session }: { tab: Tab; session: Session }) {
  const sessions = useUi((s) => s.sessions)
  const old = editedSince(tab, session, sessions)
  if (!old) return null
  const words = old.moved ? 'old address' : 'edited since'
  const hint = `This tab still uses ${old.from}. ${session.name} is now ${old.to}. Open it there`
  return <Tooltip label={hint} side="bottom">
    <button type="button" data-edited-since aria-label={`${words}: ${hint}`} onClick={() => openSession(session)}
      className="inline-flex h-4 shrink-0 items-center rounded-sm px-1 text-2xs font-medium leading-4 text-warn-ink ring-1 ring-inset ring-warn/40 transition-colors @max-[420px]/strip:h-5 @max-[420px]/strip:px-1.5 duration-[var(--dur-fast)] hover:bg-hover">
      {/* Below 420 px the words push the buttons out: an icon, same name and tooltip. */}
      <History aria-hidden className="hidden size-3 @max-[420px]/strip:block" />
      <span className="@max-[420px]/strip:hidden">{words}</span>
    </button>
  </Tooltip>
}

/**
 * The change window clock (E6): "Decide by 21:15", the window's end minus the rollback time. Quiet
 * until 10 minutes before (warn), danger once passed. A reminder only; a click changes or clears it.
 * Below 420 px of strip only the time shows (the name and tooltip keep the words).
 */
export function DecideBy({ tabId }: { tabId: string }) {
  const w = useChangeWindow((s) => s.byTab[tabId])
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!w) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [w])
  if (!w) return null
  const tone = windowTone(w, now)
  const at = fmtTime(decideBy(w))
  const hint = `${tone === 'danger' ? 'The decide-by time has passed. ' : ''}The change window ends at ${fmtTime(w.end)}, and a rollback takes ${w.rollbackMin} min. A reminder only: nothing is blocked.`
  return <Tooltip label={hint} side="bottom">
    <button type="button" data-decide-by data-tone={tone} aria-label={`Decide by ${at}. ${hint} Change or clear the window`} onClick={() => useChangeWindow.getState().edit(tabId)}
      className={cn('inline-flex h-4 shrink-0 items-center gap-1 rounded-sm px-1 text-2xs font-medium leading-4 transition-colors duration-[var(--dur-fast)]', uiNum,
        tone === 'danger' ? 'bg-danger-soft text-danger' : tone === 'warn' ? 'bg-warn-soft text-warn-ink' : 'text-fg-muted hover:bg-hover hover:text-fg')}>
      <Clock aria-hidden className="size-3 @max-[260px]/strip:hidden" />
      <span className="@max-[420px]/strip:hidden">Decide by</span> {at}
    </button>
  </Tooltip>
}

/**
 * The connect bar completes: once connected it fills to 100 % and fades (320 ms) instead of
 * vanishing. A timer, not animationend, takes it away, so reduced motion (no animation) is covered.
 */
function useProgressFinish(connecting: boolean, connected: boolean): boolean {
  const was = useRef(connecting)
  const [finishing, setFinishing] = useState(false)
  useEffect(() => {
    const done = was.current && !connecting && connected
    was.current = connecting
    if (!done) return
    setFinishing(true)
    const timer = setTimeout(() => setFinishing(false), 360)
    return () => clearTimeout(timer)
  }, [connecting, connected])
  return finishing && !connecting
}

/** Output wider than the pane: how many columns are kept, and the switch between scrolling and wrapping. */
export interface WideOutput { cols: number; wrapped: boolean; toggle: () => void }

export function ConnectionStrip({ tab, focused, visible, wide }: { tab: Tab; focused: boolean; visible: boolean; wide?: WideOutput }) {
  const session = useUi((s) => sessionById(s, tab.sessionId))
  const openCount = useUi((s) => s.tabs.filter((t) => t.sessionId === tab.sessionId).length)
  const v = useSignals((s) => s[tab.tabId]?.vitals)
  const paste = useSignals((s) => s[tab.tabId]?.paste)
  const aira = useAiraActivity([tab.tabId])
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!visible || (!v?.retryAt && !v?.connectedAt)) return
    const update = () => setNow(Date.now())
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  }, [visible, v?.retryAt, v?.connectedAt])
  const retry = v?.retryAt && tab.state === 'reconnecting' ? Math.max(0, Math.ceil((v.retryAt - now) / 1000)) : null
  // G7: the whole outage keeps one layout. Between two countdowns the attempt itself is
  // "Reconnecting…", not the connected-style strip flashing back for a second.
  const reconnecting = tab.state === 'reconnecting'
  const lost = tab.state === 'down' || reconnecting
  const gaveUp = tab.state === 'down' && v?.gaveUp ? v.gaveUp : null
  const connecting = !lost && tab.state === 'connecting'
  const steps = v?.steps ?? []
  // Terse state, detail in the tooltip (review F21): the host sends the reason only, the countdown
  // comes from `retryAt`/`retryWait` (one source, shown here and nowhere else).
  const auth = /authentication failed/i.test(tab.detail ?? '') && session
  const detail = auth ? 'Authentication failed for ' + (session.username ? session.username + '@' : '') + session.name : failureReason(tab.detail, session ?? {})
  // The tooltip has the whole of it, with the address that was tried.
  const detailHint = auth ? detail + '. Check the credentials or the device’s AAA configuration.' : tab.detail
  const wait = v?.retryWait ? v.retryWait / 1000 : retry || 1
  const status = tab.state === 'connected' ? steps.at(-1) ?? 'Connected' : steps.join(' › ') || 'Connecting…'
  // P2-2: "Authenticated as admin" is news for a few seconds after connect, then the strip is quiet
  // (the Session popover keeps how it connected). Connecting steps always show. It leaves by folding
  // away at full strength: a fade put the words below 4.5:1 on the way out (axe, 1.9.0).
  const statusPhase = useStatusPhase(tab.state === 'connected', v?.connectedAt)
  const fresh = statusPhase !== 'gone'
  // P1-2: the device's own configuration mode, from its prompt, beside the session name.
  const cfgMode = tab.state === 'connected' && tab.configMode ? tab.cliMode ?? 'config' : undefined
  const finishing = useProgressFinish(connecting, tab.state === 'connected')
  // State text cross-fades as it changes (connecting → connected → lost): keyed, so each new text
  // fades in with the shared cross-fade (.hop-xfade-in, design/motion CrossFade): opacity only, so it
  // is the same under reduced motion, and never inside the xterm canvas.
  const fadeIn = 'hop-xfade-in'
  // One state indicator (G7): the countdown ring while waiting, the spinner while an attempt runs,
  // the dot otherwise; never two at once.
  const indicator = retry !== null
    ? <svg aria-hidden data-retry-ring width="14" height="14" viewBox="0 0 16 16" className="-mx-0.5 shrink-0"><circle cx="8" cy="8" r="6" fill="none" stroke="var(--c-line-strong)" /><circle cx="8" cy="8" r="6" fill="none" stroke="var(--c-warn)" pathLength="100" strokeDasharray={Math.min(100, 100 * retry / wait) + ' 100'} transform="rotate(-90 8 8)" /></svg>
    : <StatusDot state={tab.state} />
  // Cut at its end in a narrow pane, the countdown would lose its seconds first: fewer words there.
  const headline = retry !== null ? <><span className="hidden @max-[420px]/strip:inline">Retry</span><span className="@max-[420px]/strip:hidden">Reconnecting</span> in {retry}s</> : reconnecting ? 'Reconnecting…' : gaveUp ? 'Could not reconnect' : steps.length && !wasConnected(steps) ? 'Could not connect' : 'Disconnected'
  // An edited session's old address is the chip's to say.
  const place = useUi((s) => (session && pointsAt(tab, session) ? placeOfTab(s, tab.tabId) : undefined))
  return <>
  <div data-connection-strip role={lost ? 'status' : undefined} aria-atomic={lost ? false : undefined} className="@container/strip absolute inset-x-0 top-0 flex h-7 items-center gap-2 overflow-hidden border-b border-line bg-surface pl-3 pr-1.5 text-2xs text-fg-muted">
    {indicator}
    {lost ? <>
      {/* One key for the whole outage (countdown and attempts alike): its words change in place
          instead of blanking and fading back at each tick of the reconnect loop. */}
      <span key={reconnecting ? 'reconnecting' : tab.state + (gaveUp ? '-gave-up' : '')} className={cn('flex min-w-0 flex-1 items-center gap-1.5', fadeIn)}>
        {/* Atomic: a screen reader says the phrase, not the bare number that changed. */}
        <strong aria-atomic data-retry={retry !== null || undefined} className="min-w-0 truncate font-medium text-fg">{headline}</strong>
        {/* After the last attempt the panel below says the last error: the strip says it once, not twice. */}
        {detail && !gaveUp && <Tooltip label={detailHint ?? detail}><span className="min-w-0 flex-1 basis-0 truncate">{detail}</span></Tooltip>}
      </span>
      {/* Reconnect goes to the address it had. */}
      {session && <EditedChip tab={tab} session={session} />}
      {/* The window keeps running while the session is down: the reminder stays. */}
      <DecideBy tabId={tab.tabId} />
      {/* After the last attempt the pane's panel holds the actions (one place, not two). */}
      {!gaveUp && <>
        {/* P2-16: below 560 px of strip the three actions fold to icons (same names, tooltips), so the headline keeps its room. */}
        <StripAction label="Reconnect" icon={<RotateCw aria-hidden className="size-3.5" />} onClick={() => reconnectTab(tab)}>Reconnect {focused && <Kbd keys="R" />}</StripAction>
        {/* The narrowest pane keeps Reconnect and Close; the palette and the session's own menu have Edit. */}
        {session && !session.ephemeral && <span className="contents @max-[230px]/strip:hidden"><StripAction label="Edit session" icon={<Pencil aria-hidden className="size-3.5" />} onClick={() => useUi.getState().set({ editing: { session, open: true } })}>Edit session</StripAction></span>}
        <StripAction label="Close" icon={<X aria-hidden className="size-3.5" />} onClick={() => { useUi.getState().activate(tab.tabId); requestCloseFocusedPane() }}>Close</StripAction>
      </>}
    </> : <>
      {/* The session as a tab (design C, docs/design/juice-2026-12-05): its name, the protocol in small
          mono capitals after it, and an accent underline while this pane has focus. A quick connect
          shows the name its tab took (the device's hostname, G6); the address stays in the tooltip.
          In a narrow pane the protocol goes first and the name keeps a readable stub. */}
      {session && <Tooltip label={!session.ephemeral && openCount > 1 ? `${connectionName(tab.title, session.name, openCount)}: one of ${openCount} connections to ${session.name}` : session.ephemeral && tab.title !== session.name ? `${tab.title} · ${session.name}` : session.name}>
        <span data-strip-session data-focused={focused || undefined} className="strip-tab relative flex h-full min-w-14 max-w-[40%] shrink-0 items-center gap-1.5 font-medium text-fg">
          <span data-strip-name className="truncate">{session.ephemeral ? tab.title : connectionName(tab.title, session.name, openCount)}</span>
          <span data-strip-protocol className="shrink-0 text-[10px] font-medium uppercase tracking-[0.06em] text-fg-subtle @max-[420px]/strip:hidden">{session.protocol}</span>
        </span>
      </Tooltip>}
      <PlaceText place={place} className="max-w-[30%]" />
      {session && <EditedChip tab={tab} session={session} />}
      {cfgMode && <ConfigModeChip mode={cfgMode} />}
      {tab.unsaved && tab.state === 'connected' && <UnsavedChip />}
      <DecideBy tabId={tab.tabId} />
      {paste && tab.state === 'connected' ? <>
        <span className="min-w-0 truncate text-fg" role="status" data-paste-progress>Pasting · {paste.sent} of {paste.total} lines sent</span>
        <span aria-hidden className="h-0.5 w-16 shrink-0 overflow-hidden rounded-full bg-line"><span className="block h-full bg-accent transition-[width] duration-[var(--dur-fast)]" style={{ width: `${Math.round(100 * paste.sent / Math.max(1, paste.total))}%` }} /></span>
        <Button size="sm" variant="ghost" onClick={() => window.netaira.term.cancelPaste(tab.tabId)}>Stop paste {focused && <Kbd keys="Escape" />}</Button>
      </> : aira ? (
        // While Aira acts here, her words are the strip's status: one slot, cut at its end, never under the icons.
        <AgentAtWheel activity={aira} />
      ) : fresh ? <Tooltip label={steps.join(' → ')}>
        {/* Keyed by phase, not by text: each connect step fades in as it is added, and the steps
            already shown stay put (the whole line used to blank and fade back for every step). */}
        <span key={tab.state === 'connected' ? 'connected' : 'connecting'} data-strip-status={statusPhase} className={cn('hidden min-w-0 truncate @min-[300px]/strip:block', statusPhase === 'leaving' ? 'strip-status-out' : fadeIn)} role="status">
          {tab.state === 'connected' || !steps.length ? status : steps.map((step, i) => <span key={i} className={i ? fadeIn : undefined}>{i ? ' › ' : ''}{step}</span>)}
        </span>
      </Tooltip> : null}
      {/* Shrinks only through the run timer's command (A28): the hint, buttons and icons keep their width. */}
      <span className="ml-auto flex min-w-0 items-center justify-end gap-3 [&>*:not([data-run-timer])]:shrink-0">
        {wide && (
          // In the strip, not floating over the output: it never covers the last lines.
          <Tooltip label={wide.wrapped ? 'Scroll horizontally to preserve columns' : 'Wrap output to the pane width'} side="bottom">
            <button type="button" data-wide-output aria-label={wide.wrapped ? 'Fit columns' : wide.cols + ' columns · Wrap'} className="shrink-0 rounded px-1.5 py-0.5 tabular-nums text-fg-muted hover:bg-hover hover:text-fg" aria-pressed={!wide.wrapped} onClick={wide.toggle}>
              {/* Below 240 px (a split beside the device panel) the word clipped to "Wr": an icon, same name and tooltip. */}
              {wide.wrapped ? <Columns3 aria-hidden className="hidden size-3.5 @max-[240px]/strip:block" /> : <WrapText aria-hidden className="hidden size-3.5 @max-[240px]/strip:block" />}
              <span className="@max-[240px]/strip:hidden">{wide.wrapped ? 'Fit columns' : <><span className="@max-[520px]/strip:hidden">{wide.cols} columns · </span>Wrap</>}</span>
            </button>
          </Tooltip>
        )}
        {!aira && <RunTimer tabId={tab.tabId} now={now} breakHint={session?.platform === 'ios' || session?.platform === 'iosxe'} />}
        {/* Uptime lives in the status bar's vitals (one home); the strip keeps the session identity. */}
        {session && <ConnectionDetails tab={tab} name={session.name} />}
      </span>
    </>}
    {(connecting || finishing) && <span aria-hidden data-done={finishing || undefined} className="connect-progress absolute inset-x-0 top-0 h-0.5 bg-accent" />}
  </div>
  {gaveUp && <GaveUpPanel tab={tab} focused={focused} attempts={gaveUp.attempts} since={gaveUp.since} detail={detail} />}
  </>
}

/**
 * G7: every automatic attempt failed. One calm panel over the pane says so and holds the three
 * ways on: Reconnect (also R or Enter in the terminal), Edit session, Close. The terminal keeps
 * focus, so typing still works.
 */
function GaveUpPanel({ tab, focused, attempts, since, detail }: { tab: Tab; focused: boolean; attempts: number; since: number; detail?: string }) {
  const session = useUi((s) => sessionById(s, tab.sessionId))
  const name = session?.name ?? tab.title
  return <div className="pointer-events-none absolute inset-x-0 bottom-0 top-7 z-10 flex items-center justify-center p-4">
    <section role="group" aria-labelledby={`gave-up-${tab.tabId}`} data-gave-up className="hop-xfade-in pointer-events-auto w-full max-w-sm rounded-lg border border-line bg-overlay p-4 shadow-e3">
      <h3 id={`gave-up-${tab.tabId}`} className="text-sm font-medium text-fg">Could not reconnect to <span className={dataText}>{name}</span></h3>
      <p className="mt-1 text-xs text-fg-muted">
        Tried {attempts} times over {elapsed(Date.now() - since, { whole: true })}.{detail ? <> Last error: {detail}.</> : null}
      </p>
      <div className="mt-4 flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={() => { useUi.getState().activate(tab.tabId); requestCloseFocusedPane() }}>Close</Button>
        {session && !session.ephemeral && <Button size="sm" variant="secondary" onClick={() => useUi.getState().set({ editing: { session, open: true } })}>Edit session</Button>}
        <Button size="sm" variant="primary" onClick={() => reconnectTab(tab)}>Reconnect {focused && <Kbd keys="R" />}</Button>
      </div>
    </section>
  </div>
}
