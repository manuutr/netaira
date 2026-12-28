import { useEffect, useState } from 'react'
import { GlassDateReel } from '../../components/liquid-glass/glass-date-reel'
import { Button, Dialog, Input, Label } from '../../design'
import { reducedMotion } from '../../design/theme'
import { fmtTime } from '../../lib/time'
import { placeOfTab } from '../sessions/Place'
import { useUi } from '../../store'
import { decideBy, rollbackMinutes, useChangeWindow, windowEnd } from './change-window'

/** Rollback time offered when no window is set yet. */
const DEFAULT_ROLLBACK_MIN = '15'

const hhmm = (t: number) => {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** The reel's minute step: windows end on a five-minute mark. */
const STEP = 5
/** A window not set yet is offered as ending an hour from now, on the step (a reel always shows a time). */
const offered = (now: number) => hhmm(Math.ceil((now + 60 * 60_000) / (STEP * 60_000)) * STEP * 60_000)

/**
 * Set a change window… (tab menu, palette, or the strip's "Decide by" chip): when the window ends
 * and how long a rollback takes. A reminder only; Clear removes it.
 */
export function ChangeWindowDialog(): React.JSX.Element {
  const tabId = useChangeWindow((s) => s.editing)
  const current = useChangeWindow((s) => (tabId ? s.byTab[tabId] : undefined))
  const tab = useUi((s) => s.tabs.find((t) => t.tabId === tabId))
  const session = useUi((s) => s.sessions.find((x) => x.id === tab?.sessionId))
  const [end, setEnd] = useState('')
  const [rollback, setRollback] = useState(DEFAULT_ROLLBACK_MIN)

  useEffect(() => {
    if (!tabId) return
    setEnd(current ? hhmm(current.end) : offered(Date.now()))
    setRollback(current ? String(current.rollbackMin) : DEFAULT_ROLLBACK_MIN)
    // Only when the dialog opens for a tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId])

  const place = useUi((s) => placeOfTab(s, tabId ?? undefined))
  const close = () => useChangeWindow.getState().edit(null)
  const endAt = windowEnd(end, Date.now())
  const minutes = rollbackMinutes(rollback)
  const ready = !!tabId && endAt !== null && minutes !== null
  const at = ready ? decideBy({ end: endAt, rollbackMin: minutes }) : null

  const save = () => {
    if (!tabId || endAt === null || minutes === null) return
    useChangeWindow.getState().set(tabId, { end: endAt, rollbackMin: minutes })
    close()
  }
  const clear = () => {
    if (tabId) useChangeWindow.getState().clear(tabId)
    close()
  }

  return (
    <Dialog
      open={!!tabId}
      onOpenChange={(o) => !o && close()}
      title={`Change window${tab ? ` on ${session?.name ?? tab.title}${place ? ` (${place})` : ''}` : ''}`}
      description="A reminder in the session's strip of when to decide, so a rollback still fits in the window. Netaira blocks nothing."
      footer={
        <>
          {current && (
            <Button variant="secondary" className="mr-auto" onClick={clear}>
              Clear
            </Button>
          )}
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!ready} onClick={save}>
            Set
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <Label id="window-end-label">Window ends</Label>
            <GlassDateReel
              aria-labelledby="window-end-label"
              mode="time"
              hourCycle={24}
              minuteStep={STEP}
              intro={!reducedMotion()}
              required
              value={end || null}
              onValueChange={(v) => setEnd(v ?? '')}
            />
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="window-rollback">Rollback takes (minutes)</Label>
              <Input id="window-rollback" inputMode="numeric" required value={rollback} aria-invalid={rollback !== '' && minutes === null} onChange={(e) => setRollback(e.target.value)} className="tabular-nums" />
            </div>
            <p data-testid="window-preview" className="text-xs text-fg-muted" aria-live="polite">
              {at !== null && endAt !== null ? (
                <>
                  Decide by <span className="tabular-nums text-fg">{fmtTime(at)}</span>
                  {at <= Date.now() ? ', which has already passed.' : new Date(endAt).getDate() !== new Date().getDate() ? ' (the window ends tomorrow).' : '.'}
                </>
              ) : (
                'Enter when the window ends and how long a rollback takes.'
              )}
            </p>
          </div>
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
