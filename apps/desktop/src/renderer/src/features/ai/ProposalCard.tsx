import { useArrives } from '../liveness/arrival'
import { Check, ChevronRight, Clock, Copy, Download, Lock, OctagonAlert, RotateCcw, ShieldAlert, X } from 'lucide-react'
import { forwardRef, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { sameHost } from '@shared/cli'
import type { ChangeAction, ChangeUpdate } from '@shared/types'
import { Button, cn, DisruptiveReasons, Halo, RiskLabel, TypedHostname, Tooltip, CheckMark } from '../../design'
import { notifyError } from '../../lib/connect'
import { toast } from '../../lib/notify'
import { writeClipboard } from '../../lib/clipboard'
import { changeRecordFileName, changeRecordMarkdown, phaseText } from '../../lib/change-record'
import { useChangeWindow } from '../terminal/change-window'
import { personasOf } from './personas'
import { useAi, type Entry } from './store'
import { STEP_STATUS_LABEL } from './status'
import { drawIn, expandIn } from './motion'
import { holdStick } from './useStickToBottom'
import { reducedMotion } from '../../design/theme'
import { StanzaDiff } from './StanzaDiff'
import { placeOfTab } from '../sessions/Place'
import { useUi } from '../../store'
import { ReadOnlyConfirm, useReadOnlyToggle } from './read-only-toggle'

/** Why a pending card can't be approved while read-only is on (G4). Main refuses too. */
export const READ_ONLY_REASON = 'Read-only is on.'

/**
 * G4: while read-only is on, a pending card says so in one quiet line, with the one way out: "Allow
 * changes" opens the shared confirm (the status bar's). Under the policy lock there is no way out
 * here, and the line says who decided.
 */
function ReadOnlyNotice(): React.JSX.Element {
  const ro = useReadOnlyToggle()
  return (
    <div data-testid="proposal-read-only" role="status" className="flex w-full items-center gap-1.5 text-2xs text-fg-muted">
      <Lock aria-hidden className="size-3 shrink-0 text-accent" />
      <span>{ro.locked ? 'Read-only is on, set by your team policy.' : READ_ONLY_REASON}</span>
      {!ro.locked && (
        <ReadOnlyConfirm state={ro} side="top" align="start">
          <button type="button" data-testid="proposal-allow-changes" onClick={ro.toggle} className="rounded-sm text-accent underline-offset-2 hover:underline focus-visible:outline-ring">
            Allow changes
          </button>
        </ReadOnlyConfirm>
      )}
    </div>
  )
}

/** G18: a rejected card's one line: "Rejected · label the port". */
export function rejectedSummary(e: { rationale: string; commands: string[] }): string {
  const why = e.rationale.split('\n')[0]!.trim()
  return `Rejected · ${why || e.commands.find((c) => !/^(interface|configure|conf t)\b/i.test(c)) || e.commands[0] || 'change'}`
}

/** The approved mark: a check that draws in once (reduced motion: shown at once). */
function DrawnCheck(): React.JSX.Element {
  const path = useRef<SVGPathElement>(null)
  useLayoutEffect(() => drawIn(path.current), [])
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
      <path ref={path} d="M20 6 9 17l-5-5" pathLength={1} strokeDasharray={1} />
    </svg>
  )
}

/**
 * The approval card (Proposals v2): the exact lines as a diff inside the platform's wrapper, one
 * tick per line, the rollback plan, the verify commands with what the assistant expects, the safety
 * net, and a flag on any line that holds a long run of recent device output (it may have been
 * planted there). Approve is armed only ARM_MS after the card appears, so a stray Enter cannot
 * approve; the gate is in `answer` itself, not just on the button (the hostname field submits on
 * Enter). After the approval the same card follows the change: verify output, the assistant's
 * judgement, the device timer, and Confirm / Roll back (armed the same way).
 */

/** Approve (and Confirm) stay disabled this long after they appear. */
export const ARM_MS = 1500

type ProposalEntry = Extract<Entry, { kind: 'proposal' }>

/** Proposal cards that already took focus once. */
const focusedCards = new Set<string>()

/**
 * A button with a display-only arming countdown (review P2: nothing showed that Approve unlocks by
 * itself): a thin bar along its bottom edge fills over ARM_MS while it is not armed. The gate is
 * still `armed` in the caller (and inside `answer` / `run`); this only shows it.
 */
const ArmedButton = forwardRef<HTMLButtonElement, React.ComponentProps<typeof Button> & { armed: boolean }>(function ArmedButton({ armed, children, className, ...props }, ref) {
  return (
    <Button ref={ref} {...props} className={cn('relative overflow-hidden', className)}>
      {children}
      {!armed && <span data-testid="arm-progress" aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left bg-current/60 animate-arm" style={{ animationDuration: `${ARM_MS}ms` }} />}
    </Button>
  )
})

/**
 * True once `ms` passed since `on` became true (resets when it turns false), or since `what` can be
 * done changed: a second click meant for one button never lands on another that took its place.
 */
function useArmed(on: boolean, what = '', ms = ARM_MS): boolean {
  const [armedFor, setArmedFor] = useState<string | null>(null)
  useEffect(() => {
    setArmedFor(null)
    if (!on) return
    const t = setTimeout(() => setArmedFor(what), ms)
    return () => clearTimeout(t)
  }, [on, what, ms])
  return on && armedFor === what
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])
  return now
}

function Section({ label, children, testId }: { label: string; children: React.ReactNode; testId?: string }): React.JSX.Element {
  return (
    <div data-testid={testId} className="px-3 pt-2">
      <div className="mb-1 text-xs font-medium text-fg-muted">{label}</div>
      {children}
    </div>
  )
}

const copiedOf = (e: ProposalEntry, section: 'commands' | 'rollback' | 'verify', i: number) => e.copied?.find((c) => c.section === section && c.index === i)

function CopiedFlag({ from }: { from: string }): React.JSX.Element {
  return (
    <Tooltip label={`This line contains text that appeared in the output of "${from}". A device can plant text (a description, a banner, a neighbor name) for Aira to relay: check it is what you want.`}>
      <span
        data-testid="copied-flag"
        className="shrink-0"
      >
        <RiskLabel tone="warn">copied from output</RiskLabel>
      </span>
    </Tooltip>
  )
}

/** The short state label in words, never the raw enum (review P2: "rolled-back" was shown as is). */
const PHASE_LABEL: Partial<Record<ChangeUpdate['phase'], string>> = { confirmed: 'confirmed', 'rolled-back': 'rolled back', expired: 'expired', failed: 'not applied', unknown: 'state unknown' }

/**
 * E6: a finished change (no decision left) as Markdown for the change ticket: to the clipboard, or
 * to a file main writes through its own save dialog. Built when clicked, with the session's change
 * window if one is set.
 */
function ChangeRecordActions({ e, tabId }: { e: ProposalEntry; tabId: string }): React.JSX.Element | null {
  const ch = e.change
  if (!ch?.record) return null
  const record = ch.record
  const markdown = () =>
    changeRecordMarkdown({
      facts: record,
      phase: ch.phase,
      ...(ch.message ? { message: ch.message } : {}),
      rationale: e.rationale,
      ...(e.rollback ? { rollback: e.rollback } : {}),
      ...(ch.net ?? e.net ? { net: ch.net ?? e.net } : {}),
      ...(ch.verify ? { verify: ch.verify } : {}),
      ...(ch.judgement ? { judgement: ch.judgement } : {}),
      ...(useChangeWindow.getState().byTab[tabId] ? { window: useChangeWindow.getState().byTab[tabId] } : {}),
      assistant: personasOf(useUi.getState().settings).active.name,
      exportedAt: Date.now()
    })
  const copy = async () => {
    try {
      await writeClipboard(markdown())
      toast.success('Change record copied')
    } catch (x) {
      notifyError('Could not copy the change record', x)
    }
  }
  const save = async () => {
    try {
      if (await window.netaira.app.saveChangeRecord(changeRecordFileName(record.device, Date.now()), markdown())) toast.success('Change record saved')
    } catch (x) {
      notifyError('Could not save the change record', x)
    }
  }
  return (
    <div data-testid="change-record" className="flex flex-wrap items-center justify-end gap-x-1 gap-y-1 border-t border-line px-2 py-1.5">
      <Button size="sm" variant="ghost" onClick={() => void copy()}>
        <Copy /> Copy change record
      </Button>
      <Button size="sm" variant="ghost" onClick={() => void save()}>
        <Download /> Save change record…
      </Button>
    </div>
  )
}

function ChangePanel({ e, card, tabId }: { e: ProposalEntry; card: React.RefObject<HTMLDivElement | null>; tabId: string }): React.JSX.Element | null {
  const act = useAi((s) => s.act)
  const ch = e.change
  const [busy, setBusy] = useState(false)
  const open = !!ch?.actions?.length
  const armed = useArmed(open, ch?.actions?.join())
  const confirmBtn = useRef<HTMLButtonElement>(null)
  const phase = ch?.phase
  // Review P1-2: after Approve the card's buttons are gone and focus fell to the page, so Confirm and
  // Roll back could not be reached by keyboard. Once Confirm is armed, it takes focus, but only when
  // focus is nowhere (the page) or already in this card: never from the terminal or the composer,
  // where a keystroke meant for them would confirm a change. Once per change.
  const focused = useRef(false)
  useEffect(() => {
    if (!open || !armed || focused.current) return
    focused.current = true
    const a = document.activeElement
    if (a && a !== document.body && !card.current?.contains(a)) return
    // State unknown (the device may or may not have the change): no default action, so Enter does
    // nothing by accident; the card holds focus and Tab reaches Roll back and Confirm.
    const target = phase === 'unknown' ? card.current : confirmBtn.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'nearest' })
  }, [open, armed, card, phase])
  // The reason a rollback did not go through pushes the buttons down: the new one must be in sight.
  const actionsRow = useRef<HTMLDivElement>(null)
  const byHand = !!ch?.actions?.includes('by-hand')
  const hadByHand = useRef(byHand)
  useEffect(() => {
    if (byHand && !hadByHand.current) {
      actionsRow.current?.scrollIntoView?.({ block: 'nearest' })
      // The clicked button is off while it arms again, and focus fell to the page: the card keeps it.
      if (document.activeElement === document.body) card.current?.focus({ preventScroll: true })
    }
    hadByHand.current = byHand
  }, [byHand, card])
  const now = useNow(!!ch?.deadline && (ch.phase === 'awaiting' || ch.phase === 'unknown'))
  // How long the device's rollback window was when this card first saw it, for the draining bar.
  const [rollbackSpan, setRollbackSpan] = useState<{ deadline: number; ms: number }>()
  const deadline = ch?.deadline
  useEffect(() => {
    if (deadline && rollbackSpan?.deadline !== deadline) setRollbackSpan({ deadline, ms: Math.max(1000, deadline - Date.now()) })
  }, [deadline, rollbackSpan?.deadline])
  if (!ch) return null
  const left = ch.deadline ? Math.max(0, Math.round((ch.deadline - now) / 1000)) : null
  const share = ch.deadline && rollbackSpan ? Math.max(0, Math.min(1, (ch.deadline - now) / rollbackSpan.ms)) : null
  const run = async (action: ChangeAction) => {
    // Both actions are armed: a single stray click must not roll back either (Phase 5 review L6).
    if (busy || !armed) return
    setBusy(true)
    try {
      await act(e.id, action)
    } catch (x) {
      notifyError(action === 'confirm' ? 'Not confirmed' : action === 'rollback' ? 'Not rolled back' : 'Not recorded', x)
    } finally {
      setBusy(false)
    }
  }
  const tone = ch.phase === 'confirmed' ? 'ok' : ch.phase === 'unknown' ? 'danger' : ch.phase === 'failed' || ch.phase === 'expired' || ch.phase === 'rolled-back' ? 'warn' : 'neutral'
  return (
    <div data-testid="change-panel" data-phase={ch.phase} className="mt-2 border-t border-line">
      <div className="flex items-center gap-2 px-3 py-1.5 text-xs">
        <span className="font-medium text-fg">{phaseText(ch.phase, ch.record)}</span>
        {ch.partial && <RiskLabel tone="warn">partial</RiskLabel>}
        <span className="flex-1" />
        {left !== null && (ch.phase === 'awaiting' || ch.phase === 'unknown') && (
          <Tooltip label="The device rolls the change back by itself unless you confirm it">
            <span data-testid="change-timer" className="flex items-center gap-1 tabular-nums text-fg-muted">
              <Clock className="size-3.5" /> rolls back in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
            </span>
          </Tooltip>
        )}
        {tone !== 'neutral' && PHASE_LABEL[ch.phase] && <RiskLabel tone={tone}>{ch.record?.byHand ? 'not checked' : PHASE_LABEL[ch.phase]}</RiskLabel>}
      </div>
      {/* The rollback window, draining: the time left at a glance, amber in the last 30 seconds. */}
      {share !== null && left !== null && (ch.phase === 'awaiting' || ch.phase === 'unknown') && (
        <div data-testid="change-window" aria-hidden className="mx-3 mb-1.5 h-0.5 overflow-hidden rounded-full bg-line">
          <div
            className={cn('h-full origin-left rounded-full transition-[transform,background-color] duration-1000 ease-linear', left <= 30 ? 'bg-warn' : 'bg-accent')}
            style={{ transform: `scaleX(${share})` }}
          />
        </div>
      )}
      {ch.message && (
        <div data-testid="change-message" role="status" className="px-3 pb-1.5 text-xs text-fg-muted">
          {ch.message}
        </div>
      )}
      {!!ch.verify?.length && (
        <div data-testid="verify-results" className="space-y-1 px-3 pb-2">
          {ch.verify.map((v, i) => (
            <VerifyRow key={i} v={v} />
          ))}
        </div>
      )}
      {ch.judgement && (
        <div data-testid="judgement" data-verified={ch.judgement.verified} className="mx-3 mb-2 flex items-start gap-2 text-xs">
          <RiskLabel tone={ch.judgement.verified ? 'ok' : 'danger'}>{ch.judgement.verified ? 'verified' : 'not verified'}</RiskLabel>
          <span className="selectable text-fg-muted">{ch.judgement.summary}</span>
        </div>
      )}
      {open && (
        <div ref={actionsRow} data-testid="change-actions" className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5 border-t border-line bg-surface px-3 py-2">
          <span data-testid="decision-hint" className="w-full text-2xs text-fg-subtle">
            {ch.judgement || e.authored ? 'You decide; logged with your name.' : 'Waiting for Aira’s judgement. You can decide now.'}
          </span>
          {/* One style per role: Roll back undoes the change (secondary, never red: it restores the saved
              config); Confirm keeps it (primary). A failed verification shows as the red "not verified" label. */}
          {ch.actions?.includes('rollback') && (
            <Button variant="secondary" disabled={busy || !armed} onClick={() => void run('rollback')}>
              <RotateCcw /> Roll back
            </Button>
          )}
          <ArmedButton armed={armed} ref={confirmBtn} variant="primary" disabled={busy || !armed} onClick={() => void run('confirm')}>
            <Check /> Confirm
          </ArmedButton>
          {byHand && (
            // A line of its own: the two above it stay where they were.
            <div className="flex w-full justify-end">
              <Tooltip label="You undid it on the device yourself. Netaira sends nothing and records it">
                <Button variant="ghost" disabled={busy || !armed} onClick={() => void run('by-hand')}>
                  Rolled back by hand
                </Button>
              </Tooltip>
            </div>
          )}
        </div>
      )}
      {!open && <ChangeRecordActions e={e} tabId={tabId} />}
    </div>
  )
}

function VerifyRow({ v }: { v: NonNullable<ChangeUpdate['verify']>[number] }): React.JSX.Element {
  const [open, setOpen] = useState(true)
  return (
    <div className="rounded-md bg-term">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 px-2 py-1 text-left">
        <ChevronRight className={cn('size-3 text-fg-subtle transition-transform duration-[var(--dur-fast)]', open && 'rotate-90')} />
        <code className="min-w-0 flex-1 truncate font-mono text-xs text-fg" title={v.command}>{v.command}</code>
        {v.status !== 'ok' && <RiskLabel tone="warn">{STEP_STATUS_LABEL[v.status]}</RiskLabel>}
      </button>
      {open && (
        <>
          <div className="px-2 text-2xs text-fg-subtle">Expected: {v.expect}</div>
          <pre tabIndex={0} aria-label={`Output of ${v.command}`} className="selectable max-h-48 overflow-auto px-2 py-1 font-mono text-xs leading-[1.45] text-fg-muted">{v.output || '(no output)'}</pre>
        </>
      )}
    </div>
  )
}

export function ProposalCard({ e, tabId, sessionName, platform = 'auto' }: { e: ProposalEntry; tabId: string; sessionName: string; platform?: string }): React.JSX.Element {
  const decide = useAi((s) => s.decide)
  // Two devices can have one name: what is approved says which one it goes to.
  const place = useUi((s) => {
    const p = e.outside ? undefined : placeOfTab(s, tabId)
    return p === sessionName ? undefined : p
  })
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [ticked, setTicked] = useState<boolean[]>(() => e.commands.map(() => true))
  const d = e.disruptive
  const pending = e.state === 'pending'
  // G4: read-only disarms the card. Turning it off arms Approve again only after the usual delay,
  // so a double click on "Allow changes" can't land on Approve.
  // An outside tool call (e.outside) sends nothing to the device: read-only mode does not apply.
  const readOnly = useUi((s) => s.settings?.aiReadOnly ?? true) && !e.outside
  const armed = useArmed(pending && !readOnly)
  const [unfolded, setUnfolded] = useState(false)
  const confirmed = !d || sameHost(typed, d.confirm)
  const perLine = !e.exec && e.commands.length > 1
  const picked = ticked.map((t, i) => (t ? i : -1)).filter((i) => i >= 0)
  // Round 8: lines of the change below the fold. The footer says how many lines are
  // out of view, so nobody approves half a change without knowing it (a disruptive run waits, below).
  const linesRef = useRef<HTMLDivElement>(null)
  const [unseen, setUnseen] = useState(0)
  const [endInView, setEndInView] = useState(false)
  useEffect(() => {
    const list = linesRef.current
    const proposal = list?.closest<HTMLElement>('[data-proposal]')
    // Measured in the conversation's scroller, above the card's sticky footer (Reject / Approve).
    const root = list?.closest<HTMLElement>('[role=log]')
    if (!pending || !list || !proposal || !root) return
    const footer = proposal.querySelector<HTMLElement>('[data-testid="proposal-actions"]')
    // Positions, not an IntersectionObserver: a line jumped from below the view to above it never
    // intersects, so no callback came and the count stayed wrong at the end of the change.
    const count = () => {
      const edge = (footer ?? root).getBoundingClientRect()[footer ? 'top' : 'bottom'] + 1
      let n = 0
      for (const el of list.querySelectorAll('[data-line]')) {
        const r = el.getBoundingClientRect()
        if (r.height && r.bottom > edge) n++
      }
      setUnseen(n)
      const last = [...list.querySelectorAll('[data-line]')].at(-1)?.getBoundingClientRect()
      const view = root.getBoundingClientRect()
      // No room above the buttons to show a whole line (a very short panel): past it is all there is.
      // From sizes, never from where the bar is: an answer below pushes the card off the top, unread.
      const cramped = view.height - (footer?.offsetHeight ?? 0) - 12 < 28
      setEndInView(!last || (last.height > 0 && view.width > 100 && last.bottom <= edge && (cramped || last.bottom > view.top)))
    }
    count()
    root.addEventListener('scroll', count, { passive: true })
    // Also when the footer grows with a notice, the panel is resized or the thread above changes.
    const ro = new ResizeObserver(count)
    for (const el of [root, ...root.children, proposal, footer]) if (el) ro.observe(el)
    return () => {
      root.removeEventListener('scroll', count)
      ro.disconnect()
    }
  }, [e.commands.length, pending])
  // The name to type is always in view, so a disruptive run also waits until its last line has been on
  // screen. Once is enough: scrolling back up to the reasons does not take Run away again.
  // Really on screen: the thread goes to its bottom by itself when the panel opens again, past every line.
  const [readToEnd, setReadToEnd] = useState(false)
  useEffect(() => {
    if (armed && endInView) setReadToEnd(true)
  }, [armed, endInView])
  const unread = !!d && !readToEnd && !endInView
  // A new card takes focus (a disruptive one on its hostname field, below), so keyboard and
  // screen-reader users land on the decision.
  const card = useRef<HTMLDivElement>(null)
  // Only the first time a card is shown, not when the panel or tab is re-opened.
  const [fresh] = useState(() => pending && !focusedCards.has(e.id))
  useEffect(() => {
    focusedCards.add(e.id)
    if (fresh && !d) card.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // A new card opens to its height in the thread (once; a re-opened panel shows it in place).
  useLayoutEffect(() => {
    if (!fresh) return
    // The thread does not follow the bottom while the card opens: the view moves once, to the card.
    const release = holdStick(card.current)
    const a = expandIn(card.current)
    // At 1280 the card used to open with a line and a half of its change visible: bring its top to
    // the top of the thread once it has its height (a jump with reduced motion).
    const top = () => {
      release()
      card.current?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
    }
    if (a) void a.finished.then(top, () => {})
    else top()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Approve or Reject unmounts the button that had focus: keep focus on the card (not the page),
  // so the keyboard stays here for Confirm / Roll back, and past them once the change is decided.
  useEffect(() => {
    if (!pending && document.activeElement === document.body) card.current?.focus({ preventScroll: true })
  }, [pending, e.change?.phase])
  // "Allow changes" goes away with the read-only line it is on. A tick later: its popover hands the
  // focus back first, to a button that is gone. The card, never Approve: a space typed next presses nothing.
  const wasReadOnly = useRef(readOnly)
  useEffect(() => {
    const allowed = wasReadOnly.current && !readOnly
    wasReadOnly.current = readOnly
    if (!allowed) return
    const t = setTimeout(() => {
      if (document.activeElement === document.body) card.current?.focus({ preventScroll: true })
    })
    return () => clearTimeout(t)
  }, [readOnly])
  // P2-16: the device this card would change is not connected: nothing can be applied, so Approve
  // waits, and says why. (An outside tool call sends nothing to the device.)
  const offline = useUi((s) => s.tabs.find((t) => t.tabId === tabId)?.state !== 'connected') && !e.outside
  // The engineer is in configuration mode on this session: Netaira's change starts from exec, so
  // Approve waits until they leave it (like a disconnected session). Main refuses as well.
  const cfgMode = useUi((s) => {
    const t = s.tabs.find((x) => x.tabId === tabId)
    return t?.configMode ? (t.cliMode ?? 'configuration mode') : null
  })
  const inConfig = !!cfgMode && !e.outside && !offline
  /** Why Approve is disabled (F02), in the order the engineer meets it. */
  const approveBlocked = !pending || busy ? null : readOnly ? READ_ONLY_REASON : offline ? `${sessionName} is disconnected. Reconnect to approve.` : inConfig ? `${sessionName} is in ${cfgMode}; leave configuration mode first (Ctrl+Z).` : !armed ? 'Read the change first' : unread ? 'Scroll to the last line first' : !confirmed && d ? `Type ${d.confirm} to run` : !picked.length ? 'Tick at least one line' : null
  const answer = async (approve: boolean) => {
    // The arming delay gates the decision itself: Enter in the hostname field lands here too.
    // Read-only gates it here too (Enter in the hostname field); main refuses as well.
    if (busy || (approve && (readOnly || offline || inConfig || !armed || unread || !confirmed || !picked.length))) return
    setBusy(true)
    try {
      await decide(tabId, e.id, approve, approve && d ? typed : undefined, approve && perLine && picked.length < e.commands.length ? picked : undefined)
    } catch (x) {
      notifyError('Not approved', x)
    } finally {
      setBusy(false)
    }
  }
  /**
   * Ticking a line that enters a sub-mode ticks the lines typed in it; unticking it unticks them.
   * Inside a section the ticks stay a prefix (main refuses a skipped middle line): unticking a line
   * unticks the ones after it, ticking one ticks its section line and the ones before it.
   */
  const toggle = (i: number) =>
    setTicked((cur) => {
      const next = [...cur]
      next[i] = !cur[i]
      const g = e.groups?.find((x) => x.head === i)
      if (g) for (const m of g.members) next[m] = next[i]!
      const parent = e.groups?.find((x) => x.members.includes(i))
      if (parent) {
        const k = parent.members.indexOf(i)
        if (next[i]) {
          next[parent.head] = true
          for (const m of parent.members.slice(0, k)) next[m] = true
        } else for (const m of parent.members.slice(k + 1)) next[m] = false
      }
      return next
    })
  const hintRest = `${perLine && picked.length < e.commands.length ? `${picked.length} of ${e.commands.length} lines ticked. ` : ''}${d ? '' : 'Runs exactly these lines. '}Logged with your name.`
  const disruptiveLine = (c: string) => !!d?.reasons.some((r) => r.startsWith(`"${c}"`))
  const wrapBefore = e.wrapper?.before ?? (e.exec ? [] : ['configure terminal'])
  const wrapAfter = e.wrapper?.after ?? (e.exec ? [] : ['end'])
  const net = e.net
  // A card that needs you rises into place when it arrives (not when the panel reopens).
  const arrives = useArrives('proposal:' + e.id, e.state === 'pending')
  // G18: a rejected card folds to one line; a click opens it as it was.
  if (e.state === 'rejected' && !unfolded)
    return (
      <div ref={card} tabIndex={-1} role="group" aria-label={`Rejected ${e.exec ? 'command' : 'change'} on ${sessionName}${place ? `, ${place}` : ''}`} data-proposal={d ? 'disruptive' : 'config'} data-proposal-id={e.id} data-state={e.state} data-folded="" className="outline-none animate-fade-in">
        <button
          type="button"
          data-testid="proposal-folded"
          aria-expanded={false}
          onClick={() => setUnfolded(true)}
          className="-mx-1.5 flex h-7 w-[calc(100%+0.75rem)] min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-xs text-fg-muted transition-colors duration-[var(--dur-fast)] hover:bg-hover active:bg-active"
        >
          <X aria-hidden className="size-3.5 shrink-0 text-fg-subtle" />
          <span className="min-w-0 flex-1 truncate">{rejectedSummary(e)}</span>
          <ChevronRight aria-hidden className="size-3.5 shrink-0 text-fg-subtle" />
        </button>
      </div>
    )
  return (
    <div
      ref={card}
      tabIndex={-1}
      role="group"
      aria-label={e.outside ? `Outside tool call to ${e.outside.server}` : `Proposed ${e.exec ? 'command' : 'change'} on ${sessionName}${place ? `, ${place}` : ''}`}
      data-proposal={d ? 'disruptive' : 'config'}
      data-proposal-id={e.id}
      data-state={e.state}
      data-armed={armed}
      className={cn(
        // UX audit F07: one 1 px edge in the card's risk colour, no second frame. Focus (the card
        // takes it on arrival) thickens that same edge by a flush 1 px ring, never an offset one.
        // A card: radius lg (8), the card step of the radius scale.
        'relative overflow-clip rounded-lg border bg-raised outline-none focus-visible:ring-1',
        arrives && 'arrive-rise',
        !pending && !e.change ? 'border-line-strong focus-visible:ring-ring' : d ? 'border-danger/60 focus-visible:ring-danger/60' : 'border-warn/60 focus-visible:ring-warn/60'
      )}
    >
      {/* It arrives with one lap of light around its edge, then holds still. */}
      {arrives && <Halo mode="once" />}
      {/* The header carries the risk tint while a decision or the change is open. */}
      <div className={cn('@container flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1 transition-colors duration-[var(--dur-base)]', !pending && !e.change ? 'border-line' : d ? 'border-danger/20 bg-danger-soft' : 'border-warn/20 bg-warn-soft')}>
        {d ? <OctagonAlert className="size-3.5 shrink-0 text-danger" /> : <ShieldAlert className="size-3.5 shrink-0 text-warn" />}
        {/* The whole host, on as many lines as it takes: it is what you approve on. */}
        <span className={cn('flex min-w-[7.5rem] flex-1 items-baseline gap-1 text-xs font-medium', e.state === 'expired' ? 'text-fg-muted' : 'text-fg')}>
          {/* In a narrow panel the host wins over the prefix (the card's aria-label still says it). */}
          <span className="hidden shrink-0 @[18rem]:inline">{e.outside ? 'Outside tool' : e.exec ? 'Command' : e.authored ? 'Your plan' : 'Change'} on</span>
          <span data-testid="proposal-host" className="min-w-0 font-mono [overflow-wrap:anywhere]" title={e.outside ? e.outside.destination : sessionName}>
            {e.outside ? e.outside.server : sessionName}
          </span>
        </span>
        {d ? <RiskLabel tone="danger">Disruptive</RiskLabel> : !e.exec && <RiskLabel tone="warn">Configuration</RiskLabel>}
        {e.state === 'approved' && (
          <span className="inline-flex items-center gap-1 text-ok animate-fade-in">
            <DrawnCheck />
            <RiskLabel tone="ok">approved</RiskLabel>
          </span>
        )}
        {e.state === 'rejected' && (
          <button type="button" aria-expanded onClick={() => setUnfolded(false)} aria-label="Fold the rejected card" className="inline-flex items-center gap-1 rounded-sm animate-fade-in">
            <RiskLabel tone="neutral">rejected</RiskLabel>
            <ChevronRight aria-hidden className="size-3.5 rotate-90 text-fg-subtle" />
          </button>
        )}
        {e.state === 'expired' && <RiskLabel tone="neutral">closed</RiskLabel>}
      </div>
      {/* On its own line: whole, however narrow the panel is. */}
      {place && (
        <div data-testid="proposal-place" className="break-words px-3 pt-2 text-xs text-fg">
          {place}
        </div>
      )}
      {e.state === 'expired' && e.closed && (
        <div data-testid="proposal-closed" role="status" className="flex items-center gap-1.5 border-b border-line px-3 py-1.5 text-xs text-fg-muted">
          <Clock className="size-3.5 shrink-0 text-fg-subtle" /> {e.closed}
        </div>
      )}
      {e.rationale && <div className="px-3 pt-2 text-xs text-fg-muted">{e.rationale}</div>}
      {d && <DisruptiveReasons className="mx-3 mt-2" reasons={d.reasons} />}
      {e.notice && (
        <div data-testid="proposal-notice" className="mx-3 mt-2 text-xs text-warn">
          {e.notice}
        </div>
      )}

      <StanzaDiff e={e} ticked={ticked} platform={platform} />

      <Section label={e.outside ? 'Call' : e.exec ? 'Command' : 'Change'} testId="plan-lines">
        <div ref={linesRef} role="list" aria-label="Proposed lines" className="selectable rounded-md bg-term py-1 font-mono text-xs leading-[1.55]">
          {wrapBefore.map((c, i) => (
            <div key={`b${i}`} className="px-2 text-fg-subtle">
              {'  '}
              {c}
            </div>
          ))}
          {e.commands.map((c, i) => {
            const cp = copiedOf(e, 'commands', i)
            const danger = (e.exec && !e.outside) || disruptiveLine(c)
            return (
              <div key={i} role="listitem" data-line={i} data-ticked={!!ticked[i]} data-copied={cp ? 'true' : undefined} className={cn('flex flex-wrap items-start gap-x-2 px-2', cp && 'bg-warn-soft')}>
                {perLine && pending ? (
                  // A 24 px target (WCAG 2.5.8) around a 14 px box: the native input fills the target, invisible, over the drawn box.
                  <label className="relative flex size-6 shrink-0 cursor-pointer items-center justify-center">
                    <input type="checkbox" aria-label={`Apply line ${i + 1}: ${c}`} checked={!!ticked[i]} onChange={() => toggle(i)} className="peer absolute inset-0 m-0 cursor-pointer appearance-none rounded focus-visible:outline-none" />
                    <span aria-hidden className="pointer-events-none flex size-3.5 items-center justify-center rounded-sm border border-line-input bg-raised text-accent-fg peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--c-ring)]">
                      {ticked[i] && <CheckMark />}
                    </span>
                  </label>
                ) : null}
                {/* An unticked line: struck through in fg-subtle (AA), not faded with opacity (review P2). */}
                {/* Every character in view (P0, 2026-12-06: "+ interface Gigabi" was cut at the edge): a long line wraps
                    with a hanging indent, and the copied-from-output flag takes its own line below, never covering text. */}
                <span data-line-text className={cn('min-w-0 flex-1 whitespace-pre-wrap py-0.5 pl-[2ch] -indent-[2ch] [overflow-wrap:anywhere]', !ticked[i] ? 'text-fg-subtle line-through' : danger ? 'text-danger' : e.outside ? 'text-fg' : 'text-ok')}>
                  {wrapBefore.length || wrapAfter.length ? '+ ' : ''}
                  {c}
                </span>
                {cp && <span className="basis-full pb-1 pl-[2ch]"><CopiedFlag from={cp.from} /></span>}
                {e.unknown?.includes(i) && (
                  <span data-testid="unknown-line" className="basis-full pb-1 pl-[2ch] text-2xs text-warn">
                    Netaira doesn't recognise this command
                  </span>
                )}
              </div>
            )
          })}
          {wrapAfter.map((c, i) => (
            <div key={`a${i}`} className="px-2 text-fg-subtle">
              {'  '}
              {c}
            </div>
          ))}
        </div>
        {/* What a failed line leaves behind, as this platform really behaves (P1, 2026-12-06: IOS
            lines take effect as typed, so "end discards what was typed" was untrue there). */}
        {!e.exec && !!e.wrapper?.abort?.length && (
          <div className="pt-1 text-2xs text-fg-subtle">
            {e.wrapper.candidate ? (
              <>If a line fails: <code className="font-mono text-fg-muted">{e.wrapper.abort.join(' ⏎ ')}</code> discards what was typed.</>
            ) : (
              <>Each line takes effect as it is typed. If one fails, Netaira stops there; the lines before it stay until you roll back.</>
            )}
          </div>
        )}
      </Section>

      {!!e.rollback?.length && (
        // One rollback in view: where a safety net rolls back, these lines are only the undo by hand.
        <Section label={net && net.kind !== 'rollback-lines' ? 'Undo by hand' : 'Rollback plan'} testId="rollback-plan">
          <div className="selectable rounded-md bg-term py-1 font-mono text-xs leading-[1.55]">
            {e.rollback.map((c, i) => {
              const cp = copiedOf(e, 'rollback', i)
              return (
                <div key={i} data-copied={cp ? 'true' : undefined} className={cn('flex flex-wrap items-start gap-x-2 px-2', cp && 'bg-warn-soft')}>
                  <span data-line-text className="min-w-0 flex-1 whitespace-pre-wrap py-0.5 pl-[2ch] -indent-[2ch] text-fg-muted [overflow-wrap:anywhere]">{c}</span>
                  {cp && <span className="basis-full pb-1 pl-[2ch]"><CopiedFlag from={cp.from} /></span>}
                </div>
              )
            })}
          </div>
          {net?.kind === 'rollback-lines' && perLine && picked.length < e.commands.length && <div className="pt-1 text-2xs text-warn">These lines were written for every proposed line; check them before rolling back a partial approval.</div>}
        </Section>
      )}

      {!!e.verify?.length && (
        <Section label="Verify after applying" testId="verify-plan">
          <ul className="space-y-0.5">
            {e.verify.map((v, i) => {
              const cp = copiedOf(e, 'verify', i)
              return (
                <li key={i} data-testid="verify-line" className="min-w-0 text-xs">
                  <div className="flex items-start gap-2">
                    <code className="min-w-0 flex-1 font-mono text-fg [overflow-wrap:anywhere]">{v.command}</code>
                    {cp && <CopiedFlag from={cp.from} />}
                  </div>
                  <div className="pl-2 text-fg-subtle [overflow-wrap:anywhere]">{v.expect}</div>
                </li>
              )
            })}
          </ul>
        </Section>
      )}

      {net && (
        <div data-testid="safety-net" data-net={net.kind} className="flex items-baseline gap-2 px-3 pt-2 text-xs">
          <span className="font-medium text-fg-muted">Safety net</span>
          <RiskLabel tone={net.kind === 'rollback-lines' ? 'warn' : 'ok'}>{net.label}</RiskLabel>
          <span className="min-w-0 flex-1 text-fg-subtle">{net.detail}</span>
        </div>
      )}

      {pending ? (
        // Review P1-5: the hint wrapped one word per line beside the buttons; it has its own line.
        // C04: flush at the bottom with the card's own background; the strip under it (the thread's
        // bottom padding) is covered too, so no line of the change shows below the buttons.
        <div data-testid="proposal-actions" className="sticky bottom-0 z-10 mt-2 flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5 border-t border-line bg-raised px-3 py-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-6 after:bg-raised">
          {readOnly && <ReadOnlyNotice />}
          {/* With the buttons it unlocks: above them, a small window hid it behind this bar and Run disruptive looked dead. */}
          {d && <TypedHostname className="w-full" hostname={d.confirm} value={typed} onChange={setTyped} onSubmit={() => void answer(true)} verb="approve" autoFocus={fresh} />}
          {/* Round 3: in configuration mode, or (round 7) while the session is down, the reason Approve waits is the hint (it is what to do next). */}
          {/* Both hints hold their room unseen (as pseudo text, so it is never read out): one that wrapped where
              the other did not moved this bar over the last line, and the two took turns without end. */}
          <span
            data-testid="decision-hint"
            data-hint-lines={`${e.commands.length} more lines below. Scroll to read them.`}
            data-hint-rest={hintRest}
            className={cn('grid w-full text-2xs *:[grid-area:1/1] before:invisible before:content-[attr(data-hint-lines)] before:[grid-area:1/1] after:invisible after:content-[attr(data-hint-rest)] after:[grid-area:1/1]', (inConfig || offline) && !readOnly ? 'text-warn-ink' : 'text-fg-subtle')}
          >
            {(inConfig || offline) && !readOnly && approveBlocked ? <span>{approveBlocked}</span> : unseen > 0 ? (
                <span data-testid="unseen-lines" className="text-warn-ink">{unseen} more line{unseen === 1 ? '' : 's'} below. Scroll to read {unseen === 1 ? 'it' : 'them'}.</span>
              ) : armed && unread ? <span className="text-warn-ink">Scroll up to read the change.</span> : <span>{hintRest}</span>}
          </span>
          {/* One button per role (VISUAL-DIRECTION.md, "Buttons"): Reject is always secondary (a safe action is never red); approving is primary, and solid red only for a disruptive run. */}
          <Button variant="secondary" disabled={busy} onClick={() => void answer(false)}>
            <X /> Reject
          </Button>
          {/* F02: a disabled Approve says why (tooltip and aria-describedby). disabledReason is always
              passed, so the wrapper never remounts the button when it arms. */}
          <ArmedButton armed={armed || readOnly} variant={d ? 'danger-solid' : 'primary'} disabled={busy || readOnly || offline || inConfig || !confirmed || !armed || unread || !picked.length} disabledReason={approveBlocked ?? ''} onClick={() => void answer(true)}>
            <Check /> {d ? 'Run disruptive' : picked.length < e.commands.length ? `Approve ${picked.length} line${picked.length === 1 ? '' : 's'}` : 'Approve'}
          </ArmedButton>
        </div>
      ) : (
        <ChangePanel e={e} card={card} tabId={tabId} />
      )}
      {!pending && !e.change && <div className="h-2" />}
    </div>
  )
}
