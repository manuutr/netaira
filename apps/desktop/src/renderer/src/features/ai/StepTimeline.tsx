import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { cn } from '../../design'
import { StepIcon, StepRow } from './StepRow'
import { keepsOpen, timelineSummary, type Step } from './timeline'

export { groupSteps, keepsOpen, timelineSummary, type ThreadItem } from './timeline'

/**
 * The live step timeline (owner item 6): the device commands of a run as a short vertical list on
 * one rail, each new step rising in. While its run is live the list stays open, and the step that
 * is running now is the timeline's last row (the live status line under it), not a second row
 * here. Once the run is over, the steps that ran fine fold into one line ("Read 3 commands on
 * core-sw1 · 2.4s"), opened with a click; blocked, refused and failed steps always stay as rows.
 */
export function StepTimeline({ steps, live, device }: { steps: Step[]; live: boolean; device?: string }): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const shown = live ? steps.filter((s) => s.status !== 'running') : steps
  const fine = shown.filter((s) => !keepsOpen(s))
  const problems = shown.filter(keepsOpen)
  const folded = !live && !open && fine.length > 0
  const summary = timelineSummary(shown, device)
  if (!shown.length) return null
  return (
    <div data-testid="step-timeline" data-live={live || undefined} className="step-timeline">
      {!live && fine.length > 0 && (
        <button
          type="button"
          data-testid="step-summary"
          aria-expanded={!folded}
          onClick={() => setOpen(!open)}
          className="-mx-1.5 flex h-7 w-[calc(100%+0.75rem)] min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-xs text-fg-muted transition-colors duration-[var(--dur-fast)] hover:bg-hover active:bg-active"
        >
          <StepIcon state="done" />
          <span className="min-w-0 flex-1 truncate">{summary}</span>
          <ChevronRight aria-hidden className={cn('size-3.5 shrink-0 text-fg-subtle transition-transform duration-[var(--dur-chevron)]', !folded && 'rotate-90')} />
        </button>
      )}
      {(live ? shown : folded ? problems : shown).map((s) => (
        <div key={s.id} className={cn('animate-evidence-in', !live && fine.length > 0 && !keepsOpen(s) && 'pl-3')}>
          <StepRow s={s} device={s.target ?? device} attrs={{ 'data-step': s.status }} />
        </div>
      ))}
    </div>
  )
}
