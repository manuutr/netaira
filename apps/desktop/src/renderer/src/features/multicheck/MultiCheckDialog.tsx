import { ArrowLeft, Check, CircleSlash, Loader2, RotateCcw, Square, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { errorText } from '../../lib/errors'
import { askConfirm } from '../../lib/confirm'
import { addressNote, partitionFindings, type CheckId, type MultiCheckDevice, type MultiCheckState } from '@shared/device-reads'
import { Badge, Button, Checkbox, cn, dataText, Dialog, PlatformChip, uiNum } from '../../design'
import { writeClipboard } from '../../lib/clipboard'
import { notifyError } from '../../lib/connect'
import { multiCheckTicket } from '../../lib/device-ticket'
import { toast } from '../../lib/notify'
import { PLATFORM_SHORT, platformLabel } from '../../lib/platforms'
import { sentence } from '../../lib/sentence'
import { fmtTime } from '../../lib/time'
import { CheckResult, OUTCOME } from '../device/DevicePanel'
import { toggleCheck, useDevice } from '../device/store'
import { TargetPicker } from '../multi/MultiDialog'
import { useUi } from '../../store'
import { subscribeMultiCheck, useMultiCheck } from './store'
import { orSay } from '../../lib/report'
import { DeviceName } from '../sessions/DeviceName'
import { Place } from '../sessions/Place'
import { placeOf } from '../../lib/places'

const time = (at: number) => fmtTime(at, true)
const total = (p: { tabs: string[]; sessions: string[]; folders: string[]; tags: string[] }) => p.tabs.length + p.sessions.length + p.folders.length + p.tags.length
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Pick the devices and the checks. Devices that can't be read in the background are listed with the reason. */
function Pick(): React.JSX.Element {
  const picked = useMultiCheck((s) => s.picked)
  const pick = useMultiCheck((s) => s.pick)
  const skip = useDevice((s) => s.skip)
  const [refused, setRefused] = useState('')
  useEffect(() => {
    let live = true
    setRefused('')
    if (!total(picked)) return void useMultiCheck.setState({ pick: null })
    window.netaira.multiCheck.resolve(picked).then(
      (r) => live && useMultiCheck.setState({ pick: r }),
      (e) => {
        if (!live) return
        useMultiCheck.setState({ pick: null })
        setRefused(errorText(e))
      }
    )
    return () => void (live = false)
  }, [picked])
  const devices = pick?.devices ?? []
  const readable = devices.filter((d) => !d.excluded).length
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(200px,260px)_minmax(0,1fr)] gap-5">
      <TargetPicker picked={picked} onPick={(next) => useMultiCheck.setState({ picked: next })} />
      <div className="flex min-h-0 min-w-0 flex-col gap-3">
        <fieldset className="shrink-0">
          <legend className="text-xs font-medium text-fg-muted">Checks</legend>
          {pick?.checks.length ? (
            <div role="group" aria-label="Checks" className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1.5">
              {pick.checks.map((c) => (
                <Checkbox key={c.id} label={c.label} checked={!skip.includes(c.id)} onChange={(e) => toggleCheck(c.id, e.target.checked)} />
              ))}
            </div>
          ) : (
            <p className="mt-1.5 text-xs text-fg-subtle">Pick devices to see their checks.</p>
          )}
        </fieldset>
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="sticky top-0 flex h-7 items-center justify-between gap-3 border-b border-line bg-overlay px-2.5 text-2xs text-fg-subtle">
            <span className="shrink-0" data-testid="multicheck-count">{devices.length ? plural(readable, 'device') : refused ? '' : 'No devices picked'}</span>
            <span className="min-w-0 truncate">Read over background connections with stored credentials</span>
          </div>
          {refused && <p role="alert" className="px-2.5 py-2 text-xs text-warn-ink">{sentence(refused)}</p>}
          <ul aria-label="Picked devices">
            {devices.map((d) => (
              <li key={d.sessionId} data-device={d.name} className="flex h-7 items-center gap-2 px-2.5 text-xs">
                <DeviceName className={cn('min-w-0 flex-1', d.excluded ? 'text-fg-subtle' : 'text-fg')} name={d.name} />
                <Place sessionId={d.sessionId} />
                <PlatformChip>{PLATFORM_SHORT[d.platform as keyof typeof PLATFORM_SHORT] ?? d.platform}</PlatformChip>
                {d.excluded && <span className="max-w-[60%] truncate text-2xs text-warn-ink" title={sentence(d.excluded)}>Left out: {d.excluded}</span>}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

/** "sw1 (FRA1 / Access)" in a ticket, when another session is called sw1 too. */
function withPlace(d: MultiCheckDevice): string {
  const { sessions, folders } = useUi.getState()
  const place = placeOf(d.sessionId, sessions, folders)
  return place ? `${d.name} (${place})` : d.name
}

function StatusIcon({ d }: { d: MultiCheckDevice }): React.JSX.Element {
  if (d.status === 'connecting' || d.status === 'reading') return <Loader2 aria-hidden className="size-3.5 animate-spin text-accent" />
  if (d.status === 'failed') return <X aria-hidden className="size-3.5 text-danger" />
  if (d.status === 'stopped') return <CircleSlash aria-hidden className="size-3.5 text-fg-subtle" />
  if (d.status === 'done') return <Check aria-hidden className="size-3.5 text-ok" />
  return <span aria-hidden className="size-1.5 rounded-full bg-fg-subtle" />
}

/** What a device is doing, or what its last read gave, in a few words. */
function statusText(d: MultiCheckDevice): string {
  if (d.status === 'queued') return 'Waiting'
  if (d.status === 'connecting') return 'Connecting…'
  if (d.status === 'reading') return d.phase === 'compare' ? 'Comparing…' : 'Reading…'
  if (d.status === 'failed' || d.status === 'stopped') return sentence(d.reason ?? d.status)
  if (d.status === 'done' && d.phase === 'before' && d.before) {
    const off = d.before.checks.filter((c) => c.status !== 'ok')
    return off.length ? `${plural(d.before.checks.length, 'check')} read · ${off.map((c) => `${c.label} ${c.status}`).join(', ')}` : `${plural(d.before.checks.length, 'check')} read`
  }
  if (d.status === 'done' && d.report) {
    const bad = d.report.checks.filter((c) => c.outcome === 'unreadable')
    if (bad.length) return `Could not compare ${bad.map((c) => c.label).join(', ')}`
  }
  return ''
}

function DeviceRow({ d }: { d: MultiCheckDevice }): React.JSX.Element {
  return (
    <li data-device={d.name} data-status={d.status} className="flex min-h-7 items-center gap-2 px-2.5 py-1 text-xs">
      <span className="flex w-3.5 shrink-0 justify-center"><StatusIcon d={d} /></span>
      <DeviceName className="w-40 shrink-0 text-fg" name={d.name} title={d.name} />
      <Place sessionId={d.sessionId} />
      <PlatformChip>{PLATFORM_SHORT[d.platform as keyof typeof PLATFORM_SHORT] ?? d.platform}</PlatformChip>
      <span className={cn('min-w-0 flex-1 break-words', d.status === 'failed' ? 'text-danger' : d.status === 'done' && d.retry ? 'text-warn-ink' : 'text-fg-muted')}>{statusText(d)}</span>
    </li>
  )
}

function Section({ title, count, children, action, testId }: { title: string; count?: number; children: React.ReactNode; action?: React.ReactNode; testId?: string }): React.JSX.Element {
  return (
    <section aria-label={title} data-testid={testId} className="space-y-1">
      <div className="flex h-7 items-center gap-2 border-b border-line px-2.5">
        <h3 className="text-xs font-medium text-fg-muted">{title}</h3>
        {count !== undefined && <span className={cn('text-2xs text-fg-subtle', uiNum)}>{count}</span>}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {children}
    </section>
  )
}

/** One device's findings: the short list, then each check (the changed ones open). */
function DeviceFindings({ d }: { d: MultiCheckDevice }): React.JSX.Element {
  const r = d.report!
  return (
    <article aria-label={`Findings on ${d.name}`} data-device={d.name} className="space-y-2 rounded-md border border-line px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <DeviceName className="min-w-0 flex-1 text-sm font-medium text-fg" name={d.name} />
        <Place sessionId={d.sessionId} />
        <span className={cn(dataText, 'text-2xs text-fg-subtle')} title="The hostname the prompt showed">{r.after.device}</span>
        <PlatformChip>{PLATFORM_SHORT[d.platform as keyof typeof PLATFORM_SHORT] ?? d.platform}</PlatformChip>
      </div>
      {addressNote(r) && <p data-address-note className="break-words text-xs text-warn-ink">{addressNote(r)}</p>}
      <ul aria-label="Findings" className="space-y-0.5">
        {r.headline.map((h, i) => <li key={i} className="break-words text-sm text-fg">{h}</li>)}
      </ul>
      <div className="space-y-1">
        {r.checks.map((c) => <CheckResult key={c.id} c={c} />)}
      </div>
    </article>
  )
}

/** A device with no change: one row, each check's status after it. */
function SameRow({ d }: { d: MultiCheckDevice }): React.JSX.Element {
  return (
    <li data-device={d.name} className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1 text-xs">
      <DeviceName className="w-40 shrink-0 text-fg" name={d.name} title={d.name} />
      <Place sessionId={d.sessionId} />
      {d.report!.checks.map((c) => (
        <span key={c.id} className="inline-flex items-center gap-1 text-fg-muted">
          {c.label} <Badge tone={OUTCOME[c.outcome].tone}>{OUTCOME[c.outcome].text}</Badge>
        </span>
      ))}
      {addressNote(d.report!) && <p data-address-note className="w-full break-words text-warn-ink">{addressNote(d.report!)}</p>}
    </li>
  )
}

function Progress({ st }: { st: MultiCheckState }): React.JSX.Element {
  const read = st.devices.filter((d) => !d.excluded)
  const done = read.filter((d) => d.status === 'done' || d.status === 'failed' || d.status === 'stopped').length
  const busy = read.filter((d) => d.status === 'queued' || d.status === 'connecting' || d.status === 'reading').length
  let text: string
  if (st.running === 'before') text = `Taking before snapshots · ${done} of ${read.length} read`
  else if (st.running === 'compare') text = `Comparing · ${done} of ${read.length} read`
  else if (st.running === 'retry') text = `Retrying · ${plural(busy, 'device')} left`
  else if (st.comparedAt) text = `Compared at ${time(st.comparedAt)} with the before snapshots${st.beforeAt ? ` of ${time(st.beforeAt)}` : ''}.`
  else text = `Before snapshots taken${st.beforeAt ? ` at ${time(st.beforeAt)}` : ''}. Make your change, then compare all.`
  return <p role="status" data-testid="multicheck-status" className={cn('shrink-0 text-xs text-fg-muted', uiNum)}>{text}</p>
}

function CheckView(): React.JSX.Element {
  const st = useMultiCheck((s) => s.state)!
  const read = st.devices.filter((d) => !d.excluded)
  const compared = st.comparedAt !== undefined && st.running !== 'compare'
  const retry = read.filter((d) => d.retry)
  const notCompared = compared ? read.filter((d) => !d.retry && (d.status === 'failed' || d.status === 'stopped')) : []
  // A device with a check that could not be compared stays in Findings, even while it is in Retry these.
  const { findings: changed, same } = compared ? partitionFindings(st.devices) : { findings: [], same: [] }
  const left = st.devices.filter((d) => d.excluded)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <Progress st={st} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
        {retry.length > 0 && st.running !== 'compare' && (
          <Section title="Retry these" count={retry.length} testId="multicheck-retry">
            <ul>{retry.map((d) => <DeviceRow key={d.sessionId} d={d} />)}</ul>
          </Section>
        )}
        {!compared ? (
          <Section title="Devices" count={read.length}>
            <ul aria-label="Devices">{read.filter((d) => !d.retry || st.running === 'compare').map((d) => <DeviceRow key={d.sessionId} d={d} />)}</ul>
          </Section>
        ) : (
          <>
            {notCompared.length > 0 && (
              <Section title="Not compared" count={notCompared.length}>
                <ul>{notCompared.map((d) => <DeviceRow key={d.sessionId} d={d} />)}</ul>
              </Section>
            )}
            <Section title="Findings" count={changed.length} testId="multicheck-findings">
              {changed.length ? (
                <div className="space-y-2 pt-1">{changed.map((d) => <DeviceFindings key={d.sessionId} d={d} />)}</div>
              ) : (
                <p className="px-2.5 py-1.5 text-sm text-ok">No change in the checks on the compared devices.</p>
              )}
            </Section>
            {same.length > 0 && (
              <Section title="No change" count={same.length} testId="multicheck-same">
                <ul>{same.map((d) => <SameRow key={d.sessionId} d={d} />)}</ul>
              </Section>
            )}
          </>
        )}
        {left.length > 0 && (
          <Section title="Left out" count={left.length}>
            <ul>
              {left.map((d) => (
                <li key={d.sessionId} data-device={d.name} className="flex min-h-7 items-center gap-2 px-2.5 py-1 text-xs">
                  <DeviceName className="w-40 shrink-0 text-fg-muted" name={d.name} title={d.name} />
                  <Place sessionId={d.sessionId} />
                  <span className="min-w-0 flex-1 break-words text-fg-subtle">{sentence(d.excluded!)}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </div>
  )
}

/** Check these devices…: the device panel's Check across up to 32 devices, for a change made by hand. */
export function MultiCheckDialog(): React.JSX.Element {
  const { open, step, picked, pick, state } = useMultiCheck()
  const skip = useDevice((s) => s.skip)
  const [busy, setBusy] = useState(false)
  useEffect(() => subscribeMultiCheck(), [])
  const close = () => useMultiCheck.getState().close()
  const checks: CheckId[] = (pick?.checks ?? []).map((c) => c.id).filter((id) => !skip.includes(id))
  const readable = (pick?.devices ?? []).filter((d) => !d.excluded).length
  const call = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      notifyError(what, e)
    } finally {
      setBusy(false)
    }
  }
  // What the devices looked like before a change cannot be read again: losing it asks first.
  const mayLose = async (title: string, verb: string) =>
    !state || (await askConfirm(title, 'After a change, the devices cannot be read as they were before it.', verb, { keepFocus: true }))
  const takeBefore = async () => {
    if (!(await mayLose('Replace the before snapshots?', 'Replace'))) return
    await call('Could not take the before snapshots', async () => {
      const st = await window.netaira.multiCheck.before({ targets: picked, checks })
      useMultiCheck.setState({ state: st, step: 'check' })
    })
  }
  const discard = async () => {
    if (!(await mayLose('Discard the before snapshots?', 'Discard'))) return
    await call('Could not discard', async () => {
      await window.netaira.multiCheck.discard()
      useMultiCheck.setState({ state: null, step: 'pick' })
    })
  }
  const copy = () => {
    if (!state) return
    void writeClipboard(multiCheckTicket({ ...state, devices: state.devices.map((d) => ({ ...d, name: withPlace(d) })) }, platformLabel)).then(
      () => toast('Copied for ticket', { description: 'check across devices' }),
      (e: unknown) => notifyError('Could not copy', e)
    )
  }
  const running = !!state?.running
  const retryCount = state?.devices.filter((d) => d.retry).length ?? 0
  const canCompare = !!state?.devices.some((d) => d.before)
  const pickWhy = busy ? undefined : !readable ? 'Pick at least one device that can be read' : !checks.length ? 'Tick at least one check' : undefined
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title="Check these devices"
      description={step === 'pick' ? 'Before and after snapshots on every picked device, for a change you make by hand. Read-only, kept in memory until you discard them or quit.' : undefined}
      className="w-[min(1080px,96vw)]"
      footer={
        step === 'pick' ? (
          <>
            {state && (
              <Button variant="ghost" className="mr-auto" onClick={() => useMultiCheck.setState({ step: 'check' })}>
                <ArrowLeft /> Back to the check
              </Button>
            )}
            <Button variant="secondary" onClick={close}>Cancel</Button>
            <Button variant="primary" disabled={busy || running || !readable || !checks.length} disabledReason={running ? 'The current check is still reading' : (pickWhy ?? '')} onClick={() => void takeBefore()}>
              Take before
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" disabled={running || busy} onClick={() => useMultiCheck.setState({ step: 'pick' })}>
              <ArrowLeft /> New check
            </Button>
            <Button variant="ghost" className="mr-auto" disabled={running || busy} onClick={() => void discard()}>
              Discard
            </Button>
            {running ? (
              <Button variant="danger" onClick={() => void orSay('Could not stop the check', window.netaira.multiCheck.cancel())}>
                <Square /> Stop
              </Button>
            ) : (
              <>
                {state?.comparedAt !== undefined && <Button onClick={copy}>Copy for ticket</Button>}
                {retryCount > 0 && (
                  <Button disabled={busy} onClick={() => void call('Could not retry', () => window.netaira.multiCheck.retry())}>
                    <RotateCcw /> Retry these
                  </Button>
                )}
                <Button variant="primary" disabled={busy || !canCompare} disabledReason={canCompare ? '' : 'No device has a before snapshot'} onClick={() => void call('Could not compare', () => window.netaira.multiCheck.compare())}>
                  Compare all
                </Button>
              </>
            )}
          </>
        )
      }
    >
      <div className="flex h-[min(560px,calc(70vh-2rem))] min-h-0 flex-col" data-testid="multicheck-dialog" data-step={step}>
        {step === 'pick' || !state ? <Pick /> : <CheckView />}
      </div>
    </Dialog>
  )
}
