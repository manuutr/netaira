import { startTour } from './tour'
import { Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Session } from '@shared/types'
import { Button, cn, Tooltip } from '../../design'
import { GlassButton } from '../../components/liquid-glass'

/** The step's one call to action, in the accent's glass (Liquid Glass: Press). */
const cta = 'bg-accent text-accent-fg'
import { notifyError, openSession } from '../../lib/connect'
import { useUi } from '../../store'
import { useOnboarding } from './store'
import { PrivacyStep } from '../privacy/PrivacyScreen'
import { AiraIntro } from './MeetAira'

type Step = 0 | 1 | 2

/** The three first-run steps (G8): where data goes, a first connection, then Aira. */
export const STEPS: { id: 'privacy' | 'connect' | 'aira'; title: string }[] = [
  { id: 'privacy', title: 'What leaves this machine' },
  { id: 'connect', title: 'Connect to a device' },
  { id: 'aira', title: 'Meet Aira' }
]
/** The bundled lab's first device: the step offers it by name (F13). */
const LAB_DEVICE = 'core-sw1'

/** Start the bundled lab and open its first device. */
export async function openLab(): Promise<void> {
  try {
    if (!window.netaira.lab) return
    const info = await window.netaira.lab.start()
    const { sessions, folders } = await window.netaira.sessions.list()
    useUi.getState().set({ sessions, folders })
    const first = sessions.find((s) => s.id === info.sessionIds[0])
    if (first) openSession(first)
  } catch (e) {
    notifyError('Could not start the simulator lab', e)
  }
}

/**
 * Whether the privacy step is waiting on this window's launcher: the Launcher then draws the steps
 * first, above the session list, so the consent and its Continue button are on screen at
 * 1100×700 (review P1), not below the fold.
 */
export function usePrivacyFirst(): boolean {
  const { state, loaded } = useOnboarding()
  const pending = useUi((s) => !!s.settings && !s.settings.privacyReviewed)
  return loaded && !state.stepsDone && pending
}

/**
 * The first-run steps, under the launcher when no tab is open: what leaves this machine, connect to
 * a device, meet Aira. The privacy step can't be skipped silently (Skip setup brings it back as its
 * own dialog). Non-modal: the launcher's search keeps focus and the tree stays usable. A first
 * connection made any way closes the launcher; Aira's step then follows beside the terminal
 * (MeetAiraCard).
 */
export function FirstRun({ lead = false }: { lead?: boolean } = {}): React.JSX.Element | null {
  const { state, loaded, finishSteps, skipSetup } = useOnboarding()
  const sessions = useUi((s) => s.sessions)
  // Sessions arrive with the first settings load: before that, an empty list is not a baseline.
  const ready = useUi((s) => s.settings !== null)
  const reviewed = useUi((s) => s.settings?.privacyReviewed ?? true)
  const [step, setStep] = useState<Step>(reviewed ? 1 : 0)
  // Tells the launcher's header when Meet Aira is on screen, so it shows one "Ask Aira", not two.
  const onAiraStep = loaded && !state.stepsDone && step === 2
  useEffect(() => {
    useOnboarding.setState({ airaStep: onAiraStep })
    return () => useOnboarding.setState({ airaStep: false })
  }, [onAiraStep])
  const [busy, setBusy] = useState(false)
  // Sessions that existed when the steps started: anything new was imported or added from here.
  const baseline = useRef<Set<string> | null>(null)
  const [added, setAdded] = useState<Session[]>([])
  // The connect step names the lab device when the lab is there: the one it opens, not a generic "lab".
  const [labName, setLabName] = useState(LAB_DEVICE)
  useEffect(() => {
    if (!__NETAIRA_DEV_LAB__ || !window.netaira.lab) return
    void window.netaira.lab.info().then((info) => {
      const first = useUi.getState().sessions.find((s) => s.id === info.sessionIds[0])
      if (first) setLabName(first.name)
    }).catch(() => {})
  }, [])
  // Settings arrive after the first render: an unanswered privacy step leads once they do.
  useEffect(() => {
    if (ready && !useUi.getState().settings?.privacyReviewed) setStep(0)
  }, [ready])
  // Answering the privacy step moves on to the connection.
  useEffect(() => {
    if (reviewed && step === 0) setStep(1)
  }, [reviewed, step])
  // Frame: leading the launcher (privacy pending) has a rule below; under the list, a rule above.
  const frame = lead ? 'mb-6 border-b border-line pb-4' : 'mt-8 border-t border-line pt-4'

  useEffect(() => {
    if (!ready) return
    baseline.current ??= new Set(sessions.map((s) => s.id))
    const fresh = sessions.filter((s) => !baseline.current!.has(s.id))
    if (!fresh.length) return
    setAdded((a) => [...a, ...fresh.filter((f) => !a.some((x) => x.id === f.id))])
    for (const f of fresh) baseline.current!.add(f.id)
    // An import or a new host is a device to connect to: back on the connect step, it is offered first.
    setStep((s) => (s === 0 ? s : 1))
  }, [sessions, ready])

  if (!loaded || state.stepsDone) return null

  const target = added.find((s) => s.protocol !== 'serial') ?? added[0] ?? (!__NETAIRA_DEV_LAB__ ? sessions[0] : undefined)
  const lab = __NETAIRA_DEV_LAB__ && (
    <Tooltip label="Starts the simulator lab on this machine">
      {target ? (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => (setBusy(true), void openLab().finally(() => setBusy(false)))}>
          {busy ? 'Starting the lab…' : `Connect to ${labName}`}
        </Button>
      ) : (
        <GlassButton size="sm" material="tinted" className={cta} disabled={busy} onClick={() => (setBusy(true), void openLab().finally(() => setBusy(false)))}>
          {busy ? 'Starting the lab…' : `Connect to ${labName}`}
        </GlassButton>
      )}
    </Tooltip>
  )
  const body = (i: Step) => {
    if (i === 0) return <PrivacyStep submitLabel="Continue" />
    if (i === 2) return <AiraIntro onDone={finishSteps} size={56} />
    return (
      <div className="space-y-2">
        {/* One fact, one place: adding or importing hosts is the launcher's (its Connection actions,
            above it, or below when the steps lead), so the step offers only a device to connect to now. */}
        <p className="text-xs text-fg-muted">{__NETAIRA_DEV_LAB__ ? `Try the lab, or add a host ${lead ? 'below' : 'above'}.` : `Add a host or import sessions ${lead ? 'below' : 'above'}.`}</p>
        <div className="flex flex-wrap items-center gap-2">
          {target && (
            <GlassButton size="sm" material="tinted" className={cta} onClick={() => openSession(target)}>
              {`Connect to ${target.name}`}
            </GlassButton>
          )}
          {lab}
          <Button size="sm" variant="ghost" onClick={() => setStep(2)}>
            Skip
          </Button>
        </div>
      </div>
    )
  }

  const num = (i: number, isDone: boolean, current: boolean) => (
    <span className={cn('mt-px flex size-4 items-center justify-center rounded-full text-2xs tabular-nums', isDone ? 'bg-accent-soft text-accent' : current ? 'bg-active text-fg' : 'text-fg-subtle')}>
      {isDone ? <Check className="size-3" /> : i + 1}
    </span>
  )

  return (
    <section aria-label="Get started" data-first-run className={frame}>
      <div className="mb-2 flex items-center">
        <h2 className="text-xs font-medium text-fg-muted">Get started</h2>
        {/* One progress mark: the numbered steps below already show where you are (no pips too). */}
        <span className="ml-2 text-2xs text-fg-subtle">Step {step + 1} of {STEPS.length}</span>
        {reviewed && <Button size="sm" variant="ghost" className="ml-auto mr-2" onClick={startTour}>Take a tour</Button>}
        <button type="button" className={cn(!reviewed && 'ml-auto', 'text-2xs text-fg-subtle hover:text-fg')} onClick={skipSetup}>
          Skip setup
        </button>
      </div>
      <ol className="flex flex-col">
        {STEPS.map((s, i) => {
          const current = i === step
          // Only privacy can be finished here: a skipped step is not ticked, and connecting closes the launcher.
          const isDone = i === 0 && reviewed
          // The privacy step is answered once, here or in its dialog; until then nothing else opens.
          const locked = !reviewed && i > 0
          return (
            <li key={s.id} data-step={s.id} aria-current={current ? 'step' : undefined} className={cn('grid grid-cols-[20px_minmax(0,1fr)] gap-x-2 py-1.5', !current && 'text-fg-subtle')}>
              {num(i, isDone && !current, current)}
              <div className="min-w-0">
                {i === 0 || locked ? (
                  <p className={cn('text-sm', current && 'font-medium text-fg')}>{s.title}</p>
                ) : (
                  <button type="button" className={cn('text-left text-sm', current ? 'font-medium text-fg' : 'hover:text-fg')} onClick={() => setStep(i as Step)} aria-expanded={current} aria-label={`Step ${i + 1}: ${s.title}`}>
                    {s.title}
                  </button>
                )}
                {current && (
                  // Cross-fade into the step that opens.
                  <div key={i} className="mt-1 animate-fade-in">
                    {body(i as Step)}
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
