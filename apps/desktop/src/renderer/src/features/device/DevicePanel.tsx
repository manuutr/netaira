import { terminals } from '../../lib/terminals'
import { useEffect, useMemo, useRef, useState } from 'react'
import { cellRung, ladderSpans, RUNG_TEXT } from '../../lib/status-ladder'
import { Roll } from '../../design/Roll'
import { Check, ClipboardCopy, Eye, GitCompareArrows, LocateFixed, Network, NotebookPen, RefreshCw, X } from 'lucide-react'
import { addressNote, hostPath, WATCH_IN_TAB, type ChangeReport, type CheckDiff, type FindHostHop, type FindHostView, type NeighborLink, type NeighborView } from '@shared/device-reads'
import { errorDelta, errorWords, fmtBps, fmtPps, ratesText, shortIfName, sortRates, type RateRow, type RateSort, type RatesView } from '@shared/interface-rates'
import { Checkbox, Badge, Button, Input, PanelHeader, Segmented, Select, Tooltip, cn, dataText, uiNum } from '../../design'
import { writeClipboard } from '../../lib/clipboard'
import { focusOrOpen, notifyError } from '../../lib/connect'
import { scrubTerminalText } from '../../lib/command-evidence'
import { changeReportTicket, findHostTicket, neighborsTicket, watchTicket } from '../../lib/device-ticket'
import { useCopied } from '../../lib/copied'
import { activeTab, sessionById, useUi } from '../../store'
import { askAbout } from '../ai/store'
import { NeighborDiagram } from './NeighborDiagram'
import { fmtDelta, fmtValue, sparkPoints, trends, type TrendRow } from './trends'
import { clearWatch, closeDevice, setNeighborDraw, compareNow, discardBefore, findHost, followHost, listenWatches, loadNeighbors, loadPlan, saveNotes, setFollow, startWatch, stopRead, stopWatch, takeBefore, toggleCheck, useDevice, type DeviceView, type WatchState } from './store'
import { ago, elapsed, fmtTime } from '../../lib/time'
import { askConfirm } from '../../lib/confirm'

/** Discard goes away with the snapshot: the keyboard moves to the button in its place. */
const focusTake = () => requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-take-before]')?.focus())

/** Why losing a before snapshot asks first. */
const LOST_BEFORE = 'After a change, the device cannot be read as it was before it.'

const VIEWS = [
  { value: 'neighbors', label: 'Neighbors', icon: <Network /> },
  { value: 'check', label: 'Check', icon: <GitCompareArrows /> },
  { value: 'watch', label: 'Watch', icon: <Eye /> },
  { value: 'find', label: 'Find host', icon: <LocateFixed /> },
  { value: 'notes', label: 'Notes', icon: <NotebookPen /> }
] as const
const LABELS = VIEWS.map(({ value, label }) => ({ value, label }))

/** Under this width the five labels don't fit: the views show as icons, named by their tooltips. */
const VIEWS_MIN_PX = 330

/** Copy Markdown for a ticket (local clipboard only). */
function CopyTicket({ text, what }: { text: () => string; what: string }) {
  // Confirmed in place: the icon turns into a check for a moment (same width, nothing shifts).
  const [copied, markCopied] = useCopied()
  return (
    <Tooltip label={`Copy ${what} for a ticket (Markdown, secrets masked)`}>
      <Button size="sm" variant="ghost" aria-label={`Copy ${what} for ticket`} onClick={() => void writeClipboard(text()).then(markCopied, (e: unknown) => notifyError('Could not copy', e))}>
        <span key={copied ? 'done' : 'copy'} className={cn('hop-swap inline-flex', copied && 'text-ok')}>{copied ? <Check /> : <ClipboardCopy />}</span> Copy
      </Button>
    </Tooltip>
  )
}

/** Reads are minutes apart and often compared, so the device panel shows seconds ("22:35:15"). */
const time = (at: number) => fmtTime(at, true)

/** The clock, re-read every `ms` (0: not ticking). Real time only: nothing here animates on its own. */
function useNow(ms: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!ms) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

/** Hand device output to the assistant (masked again here; nothing leaves until the user clicked). */
const MAX_ASK = 8000
const askText = (text: string) => {
  const t = scrubTerminalText(text)
  return t.length > MAX_ASK ? `${t.slice(0, MAX_ASK)}\n…` : t
}

/**
 * Live reads of the focused tab's device, docked beside the terminal: its CDP/LLDP links, and a
 * before/after check for a change typed by hand. Everything shown was read just now through the
 * guard; nothing is saved.
 */
export function DevicePanel(): React.JSX.Element {
  const view = useDevice((s) => s.view)
  const tab = useUi(activeTab)
  const session = useUi((s) => sessionById(s, tab?.sessionId))
  const connected = tab?.state === 'connected'
  const setView = (v: DeviceView) => {
    useDevice.setState({ view: v })
    if (tab && connected) {
      const s = useDevice.getState()
      if (v === 'neighbors' && !s.neighbors[tab.tabId]) void loadNeighbors(tab.tabId)
      if (v === 'check' && !s.plans[tab.tabId]) void loadPlan(tab.tabId)
    }
  }
  // B24: the view is shared, the reads are per tab. Focusing another connection (a second one to the
  // same device, a split) with Check open loads that tab's checks; they were only loaded on a click.
  const tabId = tab?.tabId
  const bar = useRef<HTMLDivElement>(null)
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const ro = new ResizeObserver(() => setCompact(el.clientWidth < VIEWS_MIN_PX))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (!tabId || !connected || view !== 'check') return
    const s = useDevice.getState()
    if (!s.plans[tabId] && !s.errors[tabId]) void loadPlan(tabId)
  }, [tabId, connected, view])
  return (
    // Escape goes back to the terminal, as from Aira's box (a list or menu open in here takes it first).
    <aside role="region" aria-label="Device" data-device-panel className="flex h-full min-w-0 flex-col bg-surface"
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) tabId && terminals.get(tabId)?.focus() }}>
      <PanelHeader title={session ? <span>Device · <span className="font-mono text-fg">{session.name}</span></span> : 'Device'}>
        <Tooltip label="Close the device panel">
          <Button variant="ghost" size="icon-sm" aria-label="Close the device panel" onClick={closeDevice}><X /></Button>
        </Tooltip>
      </PanelHeader>
      <div ref={bar} className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <Segmented label="Device view" size="sm" value={view} onChange={setView} items={compact ? VIEWS : LABELS} iconOnly={compact} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-sm">
        {view === 'notes' && session ? (
          <Notes key={session.id} sessionId={session.id} name={session.name} saved={!session.ephemeral && useUi.getState().sessions.some((x) => x.id === session.id)} notes={session.notes} />
        ) : view === 'notes' && tab ? (
          <p className="text-fg-muted">This session no longer exists.</p>
        ) : !tab || !connected ? (
          <p className="text-fg-muted">Connect to use the device tools.</p>
        ) : view === 'neighbors' ? (
          <Neighbors tabId={tab.tabId} session={session?.name ?? ''} />
        ) : view === 'check' ? (
          <ChangeCheck tabId={tab.tabId} session={session?.name ?? ''} />
        ) : view === 'find' ? (
          <FindHost key={tab.tabId} tabId={tab.tabId} session={session?.name ?? ''} />
        ) : (
          <Watch tabId={tab.tabId} session={session?.name ?? ''} />
        )}
      </div>
    </aside>
  )
}

function Status({ tabId }: { tabId: string }) {
  // One read at a time across tabs: a read on another tab (often its Neighbors, read when the panel
  // opened there) is shown here too, named, so a disabled Start or Find has its reason on screen.
  const owner = useDevice((s) => s.busy?.tabId)
  const what = useDevice((s) => s.busy?.what ?? '')
  const other = useUi((s) => (owner && owner !== tabId ? sessionById(s, s.tabs.find((t) => t.tabId === owner)?.sessionId ?? '')?.name : undefined))
  const busy = owner ? (other ? `${other}: ${what}` : what) : ''
  const error = useDevice((s) => s.errors[tabId])
  return (
    <>
      <div className={cn('flex items-center gap-2', !busy && 'sr-only')}>
        <div role="status" className="min-w-0 flex-1 text-xs text-fg-muted">{busy}</div>
        {owner && <Button size="sm" variant="ghost" onClick={() => stopRead(owner)}>Stop</Button>}
      </div>
      {error && <div role="alert" className="whitespace-pre-wrap break-words rounded-md bg-danger-soft px-2.5 py-1.5 text-xs text-danger">{error}</div>}
    </>
  )
}

// ------------------------------------------------------------------ neighbors

function Neighbors({ tabId, session }: { tabId: string; session: string }) {
  const v = useDevice((s) => s.neighbors[tabId])
  const busy = useDevice((s) => !!s.busy)
  // The age of the read, every 30 s. Reading again stays a click: neighbors are never polled.
  const now = useNow(v ? 30_000 : 0)
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-pretty text-xs leading-4 text-fg-subtle" title={v ? `Read at ${time(v.at)}` : undefined}>{v ? `Read ${ago(v.at, Math.max(now, v.at))}` : 'CDP/LLDP, read from this device'}</span>
        {v?.supported && <CopyTicket what="neighbors" text={() => neighborsTicket(v, session)} />}
        <Tooltip label={v ? 'Read the neighbors again' : 'Read the neighbors'}>
          <Button size="sm" disabled={busy} onClick={() => void loadNeighbors(tabId)}><RefreshCw /> {v ? 'Refresh' : 'Read'}</Button>
        </Tooltip>
      </div>
      <Status tabId={tabId} />
      {v && <NeighborList v={v} />}
    </div>
  )
}

const DRAWS = [
  { value: 'diagram', label: 'Diagram' },
  { value: 'list', label: 'List' }
] as const

/** Content narrower than this (a device panel under about 344 px, its minimum is 264), the diagram cuts names and addresses (C06d): the list is the default. */
const DIAGRAM_MIN_PX = 320

function NeighborList({ v }: { v: NeighborView }) {
  const chosen = useDevice((s) => s.draw)
  const drawChosen = useDevice((s) => s.drawChosen)
  const box = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setNarrow(el.getBoundingClientRect().width < DIAGRAM_MIN_PX))
    ro.observe(el)
    return () => ro.disconnect()
  }, [v.supported])
  // Until the engineer picks one, the panel's width decides; their pick holds at any width.
  const draw = drawChosen ? chosen : narrow ? 'list' : 'diagram'
  if (!v.supported) return <p className="text-fg-muted">Netaira has no neighbor commands for this platform ({v.platform || 'not set'}).</p>
  const failed = v.steps.filter((s) => s.status !== 'ok')
  return (
    <div ref={box} className="space-y-2">
      {failed.map((s) => (
        <p key={s.command} className="text-xs text-warn"><span className="font-mono">{s.command}</span>: {s.reason || s.status}</p>
      ))}
      {!v.links.length ? (
        <p className="text-fg-muted">{failed.length === v.steps.length ? 'No neighbor table could be read.' : 'No CDP or LLDP neighbors.'}</p>
      ) : (
        <div className="space-y-2">
          <Segmented label="Show neighbors as" size="sm" value={draw} onChange={setNeighborDraw} items={DRAWS} />
          {draw === 'diagram' ? (
            <NeighborDiagram v={v} />
          ) : (
            <div>
              <div className="flex items-center gap-2 pb-1">
                <span className="size-2 rounded-sm bg-accent" aria-hidden />
                <span className="font-mono text-sm text-fg">{v.device || 'this device'}</span>
                <span className="text-xs text-fg-subtle">{v.links.length} link{v.links.length === 1 ? '' : 's'}</span>
              </div>
              <ul aria-label={`Links of ${v.device || 'this device'}`} className="ml-[3px] border-l border-line-strong">
                {v.links.map((l, i) => <LinkRow key={`${l.localPort ?? ''}-${l.name}-${i}`} l={l} />)}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function LinkRow({ l }: { l: NeighborLink }) {
  const session = useUi((s) => (l.session ? sessionById(s, l.session.id) : undefined))
  const label = `${l.localPort ?? 'unknown port'} to ${l.name}${l.remotePort ? ` port ${l.remotePort}` : ''}`
  return (
    <li aria-label={label} className="group relative py-1.5 pl-3 before:absolute before:top-[15px] before:left-0 before:h-px before:w-2.5 before:bg-line-strong">
      <div className="flex min-w-0 items-center gap-2">
        <span className="max-w-[40%] shrink-0 truncate font-mono text-xs text-fg-muted" title={l.localPort}>{l.localPort ?? '—'}</span>
        <span className="h-px min-w-3 flex-1 bg-line-strong" aria-hidden />
        <span className={cn('min-w-0 truncate font-mono text-sm', session ? 'text-fg' : 'text-fg-muted')} title={l.name}>{l.name}</span>
      </div>
      <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-fg-subtle">
        {/* Round 7: wraps rather than cutting the address, the part an engineer copies. */}
        <span className="min-w-0 flex-1 break-words" title={[l.remotePort, l.platform, l.ip, l.via.join(' + ')].filter(Boolean).join(' · ')}>
          {[l.remotePort && <span key="p" className="font-mono">{l.remotePort}</span>, l.platform, l.ip && <span key="ip" className="font-mono">{l.ip}</span>, l.via.join(' + ')]
            .filter(Boolean)
            .flatMap((x, i) => (i ? [' · ', x] : [x]))}
        </span>
        {session ? (
          <Tooltip label={`Open ${session.name} (matched by ${l.session!.by})`}>
            <Button size="sm" variant="ghost" className="-my-1 shrink-0" onClick={() => focusOrOpen(session)}>Connect</Button>
          </Tooltip>
        ) : (
          <span className="shrink-0">not saved</span>
        )}
      </div>
    </li>
  )
}

// ------------------------------------------------------------------ change check

function ChangeCheck({ tabId, session }: { tabId: string; session: string }) {
  const plan = useDevice((s) => s.plans[tabId])
  const report = useDevice((s) => s.reports[tabId])
  const busy = useDevice((s) => !!s.busy)
  const skip = useDevice((s) => s.skip)
  const error = useDevice((s) => s.errors[tabId])
  if (!plan) return (
    <>
      <Status tabId={tabId} />
      {!error && <p className="text-xs text-fg-muted">Reading the checks for {session || 'this device'}…</p>}
    </>
  )
  if (!plan.checks.length) return <p className="text-fg-muted">Netaira has no change-check commands for this platform ({plan.platform || 'not set'}).</p>
  const before = plan.before
  return (
    <div className="space-y-3">
      <p className="text-xs text-fg-muted">{before ? 'Make your change, then compare.' : 'Snapshot, make your change, then compare.'}</p>
      <ul aria-label="Checks" className="space-y-0.5">
        {plan.checks.map((c) => {
          const b = before?.checks.find((x) => x.id === c.id)
          // Before a snapshot, each check can be left out; after it, only the ones it took are listed.
          if (before && !b) return null
          const note = b ? (b.truncated ? 'too large' : b.counts ? 'route counts' : b.status === 'ok' ? `${b.rows ?? '—'} rows` : b.status) : ''
          const hint = b?.truncated ? 'Larger than Netaira keeps (64 KB): it cannot be compared. Discard and leave it out.' : b?.counts ? `The routing table is larger than Netaira keeps (64 KB), so route counts per protocol are compared instead (${b.command}).` : b?.reason
          return (
            <li key={c.id} className="flex min-h-6 min-w-0 items-center gap-2 text-xs">
              {before ? (
                <span className="w-32 shrink-0 text-fg">{c.label}</span>
              ) : (
                <Checkbox className="w-32 shrink-0 text-xs" checked={!skip.includes(c.id)} disabled={busy} onChange={(e) => toggleCheck(c.id, e.target.checked)} label={c.label} />
              )}
              <span className="min-w-0 flex-1 truncate font-mono text-fg-subtle" title={c.command}>{c.command}</span>
              {b && <span className={cn('shrink-0', b.status === 'ok' && !b.truncated ? 'text-fg-subtle' : 'text-warn')} title={hint}>{note}</span>}
            </li>
          )
        })}
      </ul>
      {before && <p className="text-xs text-fg-subtle">Before: {time(before.at)} on <span className="font-mono">{before.device || 'this device'}</span></p>}
      <div className="flex flex-wrap gap-2">
        {before ? (
          <>
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void compareNow(tabId)}>Compare now</Button>
            <Button size="sm" disabled={busy} onClick={() => void askConfirm('Replace the before snapshot?', LOST_BEFORE, 'Replace', { keepFocus: true }).then((yes) => { if (yes) void takeBefore(tabId) })}>Retake before</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void askConfirm('Discard the before snapshot?', LOST_BEFORE, 'Discard', { keepFocus: true }).then((yes) => { if (yes) void discardBefore(tabId).then(focusTake) })}>Discard</Button>
          </>
        ) : (
          <Tooltip label="Read-only commands on this tab. Kept in memory until Netaira quits.">
            <Button data-take-before variant="primary" size="sm" disabled={busy || plan.checks.every((c) => skip.includes(c.id))} onClick={() => void takeBefore(tabId)}>Take before snapshot</Button>
          </Tooltip>
        )}
      </div>
      <Status tabId={tabId} />
      {report && <Report r={report} session={session} tabId={tabId} />}
    </div>
  )
}

export const OUTCOME: Record<CheckDiff['outcome'], { text: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  same: { text: 'no change', tone: 'ok' },
  changed: { text: 'changed', tone: 'warn' },
  unreadable: { text: 'could not compare', tone: 'danger' },
  unavailable: { text: 'not available', tone: 'neutral' }
}

function Report({ r, session, tabId }: { r: ChangeReport; session: string; tabId: string }) {
  const moved = addressNote(r)
  const differs = r.checks.some((c) => c.outcome === 'changed' || c.outcome === 'unreadable')
  return (
    <section aria-label="Change check result" className="space-y-3 border-t border-line pt-3">
      <div className="flex items-center gap-2 text-xs text-fg-subtle">
        <span className="min-w-0 flex-1">After: {time(r.after.at)} · compared with {time(r.before.at)}</span>
        <Tooltip label="Ask Aira to summarize this report (masked; nothing is sent until you click)">
          <Button size="sm" variant="ghost" onClick={() => askAbout({ tabId, text: askText(changeReportTicket(r, session, true)), intent: 'summarize', subject: 'change check' })}>Explain report</Button>
        </Tooltip>
        <CopyTicket what="change check" text={() => changeReportTicket(r, session)} />
      </div>
      {moved && <p data-address-note className="break-words text-xs text-warn-ink">{moved}</p>}
      {differs ? (
        <ul aria-label="Findings" className="space-y-1">
          {r.headline.map((h, i) => <li key={i} className="break-words text-sm text-fg">{h}</li>)}
        </ul>
      ) : (
        <p className="text-sm text-ok">No change in the checks since the before snapshot.</p>
      )}
      <div className="space-y-2">
        {r.checks.map((c) => <CheckResult key={c.id} c={c} />)}
      </div>
    </section>
  )
}

export function CheckResult({ c }: { c: CheckDiff }) {
  const o = OUTCOME[c.outcome]
  const detail = c.outcome === 'changed'
  return (
    <details open={detail} className="group rounded-md">
      <summary className="flex cursor-default list-none items-center gap-2 rounded px-1 py-0.5 hover:bg-hover">
        <span className="min-w-0 flex-1 truncate text-sm text-fg">{c.label}</span>
        <Badge tone={o.tone}>{o.text}</Badge>
      </summary>
      <div className="space-y-1 pt-1 pl-1 text-xs">
        <div className="truncate text-fg-subtle" title={c.command}><span className="font-mono">{c.command}</span>{c.mode === 'text' && c.outcome !== 'unavailable' ? ' · compared as text' : c.mode === 'counts' ? ' · route counts per protocol' : ''}</div>
        {c.reason && <p className={cn('break-words', c.outcome === 'unreadable' ? 'text-danger' : 'text-fg-muted')}>{c.reason}</p>}
        {c.removed.map((row, i) => <DiffRow key={`r${i}`} op="del" text={rowText(row)} />)}
        {c.changed.map((x) => (
          <div key={x.key} className="font-mono">
            <span className="text-warn">~ </span><span className="text-fg">{x.key}</span>
            {/* A state keeps its ladder colour on both sides (connected is never red because it was before). */}
            {x.changes.map((ch) => <div key={ch.column} className="pl-4 text-fg-muted">{ch.column.toLowerCase().replace(/_/g, ' ')}: <Value text={ch.before} fallback="text-fg-muted" /> → <Value text={ch.after} fallback="text-fg" /></div>)}
          </div>
        ))}
        {c.added.map((row, i) => <DiffRow key={`a${i}`} op="add" text={rowText(row)} />)}
        {c.lines?.map((l, i) => <DiffRow key={`l${i}`} op={l.op} text={l.text} />)}
        {c.summary.filter((s) => s.includes('prefix count')).map((s) => <p key={s} className="text-fg-subtle">{s}</p>)}
      </div>
    </details>
  )
}

const rowText = (row: string[]) => row.filter((x) => x && x.trim()).join('  ')

function DiffRow({ op, text }: { op: 'add' | 'del'; text: string }) {
  return (
    <div className="truncate font-mono" title={text}>
      <span className={op === 'add' ? 'text-ok' : 'text-danger'}>{op === 'add' ? '+ ' : '− '}</span>
      <span className="text-fg-muted"><Laddered text={text} /></span>
    </div>
  )
}

/** Plain device text with its status words in their ladder colour (lib/status-ladder). */
function Laddered({ text }: { text: string }) {
  return <>{ladderSpans(text).map((s, i) => (s.rung ? <span key={i} data-rung={s.rung} className={RUNG_TEXT[s.rung]}>{s.text}</span> : s.text))}</>
}

function Value({ text, fallback }: { text: string; fallback: string }) {
  const rung = cellRung(text)
  return <span data-rung={rung} className={rung ? RUNG_TEXT[rung] : fallback}>{text || '(empty)'}</span>
}

// ------------------------------------------------------------------ watch

const INTERVALS = [5, 10, 30, 60, 300] as const
const every = (sec: number) => (sec < 60 ? `${sec} s` : `${sec / 60} min`)

function Watch({ tabId, session }: { tabId: string; session: string }) {
  const w = useDevice((s) => s.watches[tabId])
  const busy = useDevice((s) => !!s.busy)
  const starting = useDevice((s) => s.busy?.tabId === tabId && s.busy.what.startsWith('Starting the watch'))
  const error = useDevice((s) => s.errors[tabId])
  const [command, setCommand] = useState('')
  const [interval, setIntervalSec] = useState<number>(10)
  const [untilChange, setUntilChange] = useState(false)
  useEffect(listenWatches, [])
  if (w) return <WatchView w={w} tabId={tabId} session={session} />
  const canStart = !!command.trim() && !busy
  const start = (inTab = false) => canStart && void startWatch(tabId, command.trim(), interval, inTab, untilChange)
  return (
    <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), start())}>
      <p className="text-xs text-fg-muted">Repeats a show command and marks what changed. Stops after an hour.</p>
      <label className="block space-y-1">
        <span className="text-xs font-medium text-fg-muted">Show command</span>
        <Input value={command} maxLength={512} spellCheck={false} className="w-full font-mono" placeholder="e.g. show interfaces Gi1/0/1 | include rate|errors" onChange={(e) => setCommand(e.target.value)} />
      </label>
      <label className="flex items-center gap-2">
        <span className="text-xs font-medium text-fg-muted">Every</span>
        <Select value={interval} onChange={(e) => setIntervalSec(Number(e.target.value))} aria-label="Interval">
          {INTERVALS.map((s) => <option key={s} value={s}>{every(s)}</option>)}
        </Select>
      </label>
      <Checkbox className="w-fit text-xs" checked={untilChange} onChange={(e) => setUntilChange(e.target.checked)} label="Stop when the output changes" />
      <div className="flex flex-wrap gap-2">
        {/* Review F02: a disabled start says why; enabled, the tooltip says where it runs. */}
        {canStart ? (
          <Tooltip label="Runs on a second connection, so your terminal stays quiet">
            <Button type="submit" variant="primary" size="sm">Start watching</Button>
          </Tooltip>
        ) : (
          <Button type="submit" variant="primary" size="sm" disabled disabledReason={starting ? 'Connecting for the first read' : busy ? 'Wait for the current read to finish' : 'Enter a show command to watch'}>{starting ? 'Starting…' : 'Start watching'}</Button>
        )}
        {error && error.includes(WATCH_IN_TAB) && <Button size="sm" disabled={!canStart} onClick={() => start(true)}>Watch in this tab</Button>}
      </div>
      <Status tabId={tabId} />
    </form>
  )
}

function WatchView({ w, tabId, session }: { w: WatchState; tabId: string; session: string }) {
  const last = w.reads.at(-1)
  const lastOk = [...w.reads].reverse().find((r) => r.status === 'ok')
  const changes = w.reads.filter((r) => r.changedCount || r.status !== 'ok').reverse()
  const added = new Set(lastOk === last ? (lastOk?.addedLines ?? []) : [])
  const rows = useMemo(() => trends(w.reads.flatMap((r) => (r.status === 'ok' && r.output !== undefined ? [r.output] : []))), [w.reads])
  // A read that lands while the panel is open is marked once; the reads it opened with are not.
  const openedAt = useRef(last?.run)
  const landed = !!last && last.run !== openedAt.current
  const interval = w.info.intervalSec * 1000
  // Main reads again one interval after the last read finished.
  const now = useNow(w.ended ? 0 : 1000)
  const left = last ? Math.min(w.info.intervalSec, Math.ceil((last.at + interval - Math.max(now, last.at)) / 1000)) : 0
  const explain = () => askAbout({ tabId, text: askText(watchChangesText(w, changes, rows)), intent: 'summarize', subject: `watch of ${w.info.command}` })
  // Rates (E4): shown in place of the output once a read parses as interface counters; Output is one click away.
  // Until a second read there are no rates: the output shows, and Changes says it waits (said once).
  const rates = lastOk?.rates?.state === 'ok' ? lastOk.rates : undefined
  const [show, setShow] = useState<'rates' | 'output'>('rates')
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg" title={w.info.command}>{w.info.command}</span>
          <CopyTicket what="watch" text={() => watchTicket(w, session)} />
          {w.ended ? <Button size="sm" onClick={() => clearWatch(tabId)}>New watch</Button> : <Button size="sm" onClick={() => stopWatch(tabId)}>Stop</Button>}
        </div>
        {!w.ended && last && <WatchProgress key={last.run ?? last.at} at={last.at} interval={interval} />}
      </div>
      <div className="flex items-baseline gap-2 text-xs text-fg-subtle">
        <div role="status" className="min-w-0 flex-1">
          {/* Keyed by the read, so the settle plays once per read that lands. */}
          <span key={landed ? `r${last.run ?? last.at}` : 'opened'} className={cn(landed && 'watch-landed')}>
            {/* Round 8: short enough to sit on one line beside "next in"; the second connection is the default (its toggle says so). */}
            {w.ended ? `Stopped: ${w.ended}. ` : `Every ${every(w.info.intervalSec)}${w.info.background ? '' : ' in this tab'}${w.info.untilChange ? ', until the output changes' : ''} · `}
            {w.info.runs} read{w.info.runs === 1 ? '' : 's'}{last ? `, last ${time(last.at)}` : ''}
          </span>
        </div>
        {!w.ended && <span className="shrink-0 tabular-nums">{left > 0 ? `next in ${elapsed(left * 1000, { whole: true })}` : 'reading…'}</span>}
      </div>
      {last && last.status !== 'ok' && <p className="text-xs text-warn">{last.status}: {last.reason}</p>}
      {rates && <Segmented size="sm" label="Show" value={show} onChange={setShow} items={[{ value: 'rates', label: 'Rates' }, { value: 'output', label: 'Output' }]} />}
      {lastOk?.ratesHint && <p className="text-xs text-fg-subtle">{lastOk.ratesHint}</p>}
      {rates && show === 'rates' ? <Rates v={rates} /> : lastOk?.output !== undefined && (
        <pre aria-label="Latest output" className="selectable max-h-80 overflow-auto rounded-md border border-line bg-term px-2.5 py-2 font-mono text-xs leading-5 text-fg-muted">
          {lastOk.output.split('\n').map((line, i) => (
            <div key={i} className={cn('whitespace-pre', added.has(i) && 'bg-warn/12 text-fg')}>{line ? <Laddered text={line} /> : ' '}</div>
          ))}
        </pre>
      )}
      {/* With Rates on screen, the raw counters that moved would say the same thing twice. */}
      {rows.length > 0 && !(rates && show === 'rates') && <Trends rows={rows} />}
      <section aria-label="Changes between reads" className="space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-xs font-medium text-fg-muted">Changes</span>
          {(changes.length > 0 || rows.length > 0) && (
            <Tooltip label="Ask Aira to summarize what changed (masked; nothing is sent until you click)">
              <Button size="sm" variant="ghost" className="-my-1" onClick={explain}>Explain changes</Button>
            </Tooltip>
          )}
        </div>
        {!changes.length ? (
          <p className="text-xs text-fg-subtle">{w.info.runs > 1 ? 'No change between reads.' : 'Waiting for a second read.'}</p>
        ) : (
          changes.slice(0, 20).map((r) => (
            <div key={`${r.run}-${r.at}`} className="text-xs">
              <div className="text-fg-subtle">
                {time(r.at)} ·{' '}
                {r.status === 'ok' ? (
                  <span className={cn(landed && r === last && 'watch-changed')}>{`${r.changedCount} line${r.changedCount === 1 ? '' : 's'} changed`}</span>
                ) : (
                  `${r.status}: ${r.reason ?? ''}`
                )}
              </div>
              {(r.changed ?? []).slice(0, 8).map((c, i) => (
                <div key={i} className="truncate font-mono" title={c.text}><span className={c.op === 'add' ? 'text-ok' : 'text-danger'}>{c.op === 'add' ? '+ ' : '− '}</span><span className="text-fg-muted"><Laddered text={c.text} /></span></div>
              ))}
            </div>
          ))
        )}
      </section>
    </div>
  )
}

const SORT_CAPTION: Record<RateSort, string> = { total: 'busiest first', in: 'highest input first', out: 'highest output first', errors: 'most errors first' }

/**
 * Per-interface rates between the last two reads (shared/interface-rates.ts computes them in main).
 * Sorted busiest first; In, Out and Errors sort by that column (again: back to busiest). A row whose
 * errors rose takes warn and says which counters, in words.
 */
function Rates({ v }: { v: RatesView }) {
  const [by, setBy] = useState<RateSort>('total')
  const sorted = useMemo(() => sortRates(v.rows, by), [v.rows, by])
  const device = v.deviceWindow ? `device ${v.deviceWindow} average` : 'device average'
  const head = (key: RateSort, label: string, className: string) => (
    <th scope="col" aria-sort={by === key ? 'descending' : 'none'} className={cn('py-1 font-medium', className)}>
      <button type="button" className={cn('rounded-sm hover:text-fg', by === key && 'text-fg')} onClick={() => setBy(by === key ? 'total' : key)}>{label}</button>
    </th>
  )
  return (
    <section aria-label="Rates" className="space-y-1.5">
      <div className={cn('text-xs text-fg-subtle', uiNum)}>
        {v.state === 'waiting' ? 'Waiting for a second read.' : `Over ${v.intervalSec} s between the last two reads, ${SORT_CAPTION[by]}.`}
      </div>
      {v.state === 'ok' && <div className="max-h-80 overflow-auto rounded-md border border-line">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-raised text-left text-fg-muted">
            <tr className="border-b border-line">
              <th scope="col" className="py-1 pl-2.5 font-medium">Interface</th>
              {head('in', 'In', 'text-right')}
              {head('out', 'Out', 'text-right')}
              {head('errors', 'Errors', 'pl-3 pr-2.5')}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => <RateLine key={r.name} r={r} device={device} />)}
          </tbody>
        </table>
      </div>}
    </section>
  )
}

function RateLine({ r, device }: { r: RateRow; device: string }) {
  const warn = r.state === 'ok' && errorDelta(r) > 0
  const dev = (bps: number | undefined) => (bps === undefined ? undefined : `${fmtBps(bps)} ${device}`)
  return (
    <tr data-rung={warn ? 'warn' : undefined} className="border-b border-line last:border-0">
      <td className={cn('whitespace-nowrap py-1 pl-2.5 align-top', dataText, warn ? 'text-warn' : 'text-fg')} title={r.name}>{shortIfName(r.name)}</td>
      {r.state === 'ok' ? (
        <>
          <td className={cn('whitespace-nowrap py-1 pl-2 text-right align-top', uiNum)} title={dev(r.deviceInBps)}>
            <div className="text-fg">{fmtBps(r.inBps!)}</div>
            <div className="text-fg-subtle">{fmtPps(r.inPps!)}</div>
          </td>
          <td className={cn('whitespace-nowrap py-1 pl-2 text-right align-top', uiNum)} title={dev(r.deviceOutBps)}>
            <div className="text-fg">{fmtBps(r.outBps!)}</div>
            <div className="text-fg-subtle">{fmtPps(r.outPps!)}</div>
          </td>
          <td className={cn('py-1 pl-3 pr-2.5 align-top', uiNum, warn ? RUNG_TEXT.warn : 'text-fg-subtle')}>{warn ? errorWords(r) : 'none'}</td>
        </>
      ) : (
        <td colSpan={3} className="py-1 pl-2 pr-2.5 text-right text-fg-subtle">
          {r.state === 'cleared' ? 'counters cleared' : 'new since the last read'}
        </td>
      )}
    </tr>
  )
}

/** 1 px line under the watch header that fills over one interval; restarted by its key on each read. */
function WatchProgress({ at, interval }: { at: number; interval: number }) {
  // Joining mid-interval (panel opened, view switched): start the fill where the interval already is.
  const [delay] = useState(() => Math.min(interval, Math.max(0, Date.now() - at)))
  return (
    <div className="watch-progress" aria-hidden>
      <span style={{ animationDuration: `${interval}ms`, animationDelay: `-${delay}ms` }} />
    </div>
  )
}

/** Numbers that moved between reads: value, change since the read before, the last 20 reads. Static. */
function Trends({ rows }: { rows: TrendRow[] }) {
  return (
    <section aria-label="Numbers that changed" className="watch-trends space-y-0.5">
      <div className="text-xs font-medium text-fg-muted">Numbers</div>
      <ul className="space-y-0.5">
        {rows.map((r) => (
          <li key={r.key} title={r.line} aria-label={`${r.label}: ${fmtValue(r.value)}, ${fmtDelta(r.delta)}`} className="flex min-w-0 items-center gap-2 text-xs">
            <span className="min-w-0 flex-1 truncate font-mono text-fg-muted">{r.label}</span>
            <span className="shrink-0 font-mono text-fg">{fmtValue(r.value)}</span>
            <span className={cn('w-14 shrink-0 text-right font-mono', r.warn ? 'text-warn' : 'text-fg-subtle')}><Roll value={fmtDelta(r.delta)} /></span>
            <svg width="40" height="12" viewBox="0 0 40 12" aria-hidden className={cn('shrink-0', r.warn ? 'text-warn' : 'text-fg-subtle')}>
              <polyline points={sparkPoints(r.series)} fill="none" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** What "Explain changes" hands over: the recent changes, oldest first, and the numbers that moved. */
function watchChangesText(w: WatchState, changes: WatchState['reads'], rows: TrendRow[]): string {
  const out = [`Watched command: ${w.info.command}, every ${w.info.intervalSec} s, ${w.info.runs} reads.`]
  for (const r of changes.slice(0, 10).reverse()) {
    out.push('', `${time(r.at)}: ${r.status === 'ok' ? `${r.changedCount} line${r.changedCount === 1 ? '' : 's'} changed` : `${r.status}: ${r.reason ?? ''}`}`)
    for (const c of (r.changed ?? []).slice(0, 20)) out.push(`${c.op === 'add' ? '+' : '-'} ${c.text}`)
  }
  const last = [...w.reads].reverse().find((r) => r.status === 'ok')
  const rates = last?.rates ? ratesText(last.rates) : ''
  if (rates) out.push('', rates)
  if (rows.length) {
    out.push('', 'Numbers that moved (latest value, change since the read before):')
    for (const r of rows) out.push(`${r.line}  [${r.label}: ${fmtValue(r.value)}, ${fmtDelta(r.delta)}]`)
  }
  return out.join('\n')
}

// ------------------------------------------------------------------ find host

const FIND_TONE: Record<FindHostView['state'], string> = { found: 'text-ok', behind: 'text-fg-muted', next: 'text-fg-muted', stopped: 'text-warn' }

function FindHost({ tabId, session }: { tabId: string; session: string }) {
  const v = useDevice((s) => s.finds[tabId])
  const busy = useDevice((s) => !!s.busy)
  const follow = useDevice((s) => s.follow)
  const [query, setQuery] = useState(v?.query ?? '')
  const field = useRef<HTMLInputElement>(null)
  // Focus the field only when Find host… was chosen, never on a tab switch or while arrowing through the views.
  const focus = useDevice((s) => s.focusFind)
  useEffect(() => {
    if (!focus) return
    field.current?.focus()
    useDevice.setState({ focusFind: false })
  }, [focus])
  const can = !!query.trim() && !busy
  return (
    <div className="space-y-3">
      <form className="space-y-2" onSubmit={(e) => (e.preventDefault(), can && void findHost(tabId, query.trim()))}>
        <label htmlFor="find-host-query" className="block text-xs font-medium text-fg-muted">IP or MAC address</label>
        <div className="flex gap-2">
          <Input ref={field} id="find-host-query" value={query} maxLength={64} spellCheck={false} autoComplete="off" className={cn('min-w-0 flex-1', dataText)} placeholder="10.10.30.57 or aabb.cc00.0230" onChange={(e) => setQuery(e.target.value)} />
          <Button type="submit" variant="primary" size="sm" disabled={!can} disabledReason={busy ? 'Wait for the current read to finish' : 'Enter an IP or MAC address'}>Find</Button>
        </div>
        <Tooltip label="Read each saved switch on the way without asking, inside this session's folder and tags">
          <div className="w-fit">
            <Checkbox className="text-xs" checked={follow} onChange={(e) => setFollow(e.target.checked)} label="Follow saved switches" />
          </div>
        </Tooltip>
      </form>
      <Status tabId={tabId} />
      {v && <FindResult v={v} tabId={tabId} session={session} />}
    </div>
  )
}

function FindResult({ v, tabId, session }: { v: FindHostView; tabId: string; session: string }) {
  const busy = useDevice((s) => !!s.busy)
  const path = hostPath(v)
  return (
    <section aria-label="Find host result" data-state={v.state} className="space-y-2 border-t border-line pt-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-fg-subtle">
          <span className={dataText}>{v.query}{v.ip && v.mac ? ` · ${v.mac}` : ''}{v.vrf ? ` · VRF ${v.vrf}` : ''}</span> · {time(v.at)}
        </span>
        <CopyTicket what="host path" text={() => findHostTicket(v, session)} />
      </div>
      {path && <p data-testid="host-path" className={cn('selectable break-words text-sm text-fg', dataText)}>{path}</p>}
      <p className={cn('break-words text-xs', FIND_TONE[v.state])}>{v.reason}</p>
      {v.state === 'next' && v.next && (
        <Tooltip label={`Read ${v.next.name} over a background connection (matched by ${v.next.by})`}>
          <Button size="sm" disabled={busy} onClick={() => void followHost(tabId)}>Follow to {v.next.name}</Button>
        </Tooltip>
      )}
      {path ? (
        <ol aria-label="Devices on the way" className="space-y-1">
          {v.hops.map((h, i) => <HopRow key={`${h.sessionId}-${i}`} h={h} />)}
        </ol>
      ) : (
        // Stopped before any port: no path to draw, only what was read and why it stopped.
        v.hops.map((h, i) => (
          <details key={`${h.sessionId}-${i}`} className="group">
            <summary className="cursor-default list-none rounded-sm px-1 py-0.5 text-xs text-fg-subtle hover:bg-hover">Commands on <span className={dataText}>{h.device}</span></summary>
            <Reads h={h} />
          </details>
        ))
      )}
    </section>
  )
}

function HopRow({ h }: { h: FindHostHop }) {
  const where = [h.port, h.vlan && `VLAN ${h.vlan}`].filter(Boolean).join(' · ')
  return (
    <li aria-label={`${h.device}${where ? ` ${where}` : ''}`}>
      <details className="group rounded-md">
        <summary className={cn('flex min-w-0 cursor-default list-none items-baseline gap-2 rounded-sm px-1 py-0.5 hover:bg-hover', dataText)}>
          <span className="shrink-0 text-sm text-fg">{h.device}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-fg-muted" title={h.members?.length ? `${h.port}: ${h.members.join(', ')}` : h.port}>{where}</span>
          {h.neighbor && <span className="min-w-0 max-w-[45%] truncate font-sans text-xs text-fg-subtle" title={h.neighbor.name}>{h.neighbor.session ? `to ${h.neighbor.session.name}` : h.neighbor.name}</span>}
        </summary>
        <Reads h={h} />
      </details>
    </li>
  )
}

/** The commands a device ran for the search, each with the line that answered. */
function Reads({ h }: { h: FindHostHop }) {
  return (
    <ul aria-label={`Reads on ${h.device}`} className={cn('space-y-1 pt-1 pl-1 text-xs', dataText)}>
      {h.members?.length ? <li className="text-fg-subtle">{h.port}: {h.members.join(', ')}</li> : null}
      {h.evidence.map((e, i) => (
        <li key={i} className="min-w-0">
          <div className="truncate text-fg-subtle" title={e.command}>{e.command}{e.status !== 'ok' && <span className="text-warn"> · {e.status}{e.reason ? `: ${e.reason}` : ''}</span>}</div>
          {e.line && <div className="selectable truncate text-fg-muted" title={e.line}>{e.line}</div>}
        </li>
      ))}
    </ul>
  )
}

// ------------------------------------------------------------------ notes

/**
 * Text not stored yet, per session, and the stored notes it started from. It outlives the box, so a
 * tab switch or a failed save loses nothing.
 */
const unsaved = new Map<string, { text: string; from: string }>()
const storedNotes = (id: string) => useUi.getState().sessions.find((x) => x.id === id)?.notes

/** Mounted per session (`key`): what is typed for one is never saved for another. */
function Notes({ sessionId, name, saved, notes }: { sessionId: string; name: string; saved: boolean; notes: string }) {
  const [text, setText] = useState(() => unsaved.get(sessionId)?.text ?? notes)
  const [state, setState] = useState<'saved' | 'editing' | 'saving' | 'failed' | 'conflict'>(() => (unsaved.has(sessionId) ? 'editing' : 'saved'))
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The session dialog or another window changed them: follow, unless this one is being edited.
  useEffect(() => {
    if (state === 'saved') setText(notes)
  }, [notes, state])
  const save = () => {
    clearTimeout(timer.current)
    const draft = unsaved.get(sessionId)
    const stored = storedNotes(sessionId)
    if (!draft || stored === undefined) return
    // Newer notes were saved elsewhere since this was typed: neither text is dropped without asking.
    if (stored !== draft.from && stored !== draft.text) return setState('conflict')
    const v = draft.text
    setState('saving')
    saveNotes(sessionId, v, stored).then(
      (ok) => {
        const now = unsaved.get(sessionId)
        if (!ok) return now ? setState('conflict') : undefined
        // More was typed while this was being saved: that is still to be saved.
        if (now && now.text !== v) return void (now.from = storedNotes(sessionId) ?? v)
        unsaved.delete(sessionId)
        setState('saved')
      },
      (e: unknown) => {
        if (unsaved.get(sessionId)?.text === v) setState('failed')
        notifyError(`Could not save the notes for ${name}`, e)
      }
    )
  }
  useEffect(() => {
    save() // left over from a save that failed
    window.addEventListener('pagehide', save)
    return () => {
      window.removeEventListener('pagehide', save)
      // Another tab, another view or the panel closed: save now. A removed session has nothing to save to.
      save()
      if (storedNotes(sessionId) === undefined) unsaved.delete(sessionId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const settle = (mine: boolean) => {
    const draft = unsaved.get(sessionId)
    if (mine && draft) {
      draft.from = notes
      return save()
    }
    unsaved.delete(sessionId)
    setState('saved')
  }
  if (!saved) return <p className="text-fg-muted">Save this session to keep notes for it.</p>
  return (
    <div className="flex h-full flex-col gap-2">
      <label htmlFor="device-notes" className="text-xs text-fg-muted">Notes for this session: circuit IDs, quirks, who to call. Kept on this computer with the session; never sent to Aira.</label>
      <textarea
        id="device-notes"
        value={text}
        readOnly={state === 'conflict'}
        maxLength={4000}
        spellCheck
        className="min-h-40 w-full flex-1 resize-none rounded-md border border-line-strong bg-raised px-2.5 py-1.5 text-sm text-fg focus:border-accent/60 focus:outline-none"
        onChange={(e) => {
          const v = e.target.value
          setText(v)
          unsaved.set(sessionId, { text: v, from: unsaved.get(sessionId)?.from ?? notes })
          setState('editing')
          clearTimeout(timer.current)
          timer.current = setTimeout(save, 600)
        }}
        onBlur={() => {
          if (state === 'editing' || state === 'failed') save()
        }}
      />
      {state === 'conflict' && (
        <div role="alert" className="space-y-2 text-xs text-warn">
          <p>Not saved: these notes were changed elsewhere since. They now say:</p>
          <p data-testid="newer-notes" className="selectable max-h-32 overflow-y-auto whitespace-pre-wrap rounded-md border border-line px-2.5 py-1.5 text-sm text-fg [overflow-wrap:anywhere]">{notes || 'Nothing: they were cleared.'}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => settle(true)}>Save this text</Button>
            <Button size="sm" onClick={() => settle(false)}>Use the newer notes</Button>
          </div>
        </div>
      )}
      <div role="status" className="text-2xs text-fg-subtle">{state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving…' : state === 'editing' ? 'Editing' : 'Not saved'} · {text.length}/4000</div>
    </div>
  )
}
