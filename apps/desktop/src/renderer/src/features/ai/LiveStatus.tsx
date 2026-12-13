import { Aira, AIRA_AVATAR } from './Aira'
import { usePersonas } from './personas'
import { memo, useEffect, useState } from 'react'
import { cn, Halo } from '../../design'
import { fmtElapsed } from './status'

/** Elapsed time since `since`, ticking every 100 ms while `live` (a leaf, so its parent never re-renders per tick). */
export function Elapsed({ since, until, live = true, className }: { since: number; until?: number | null; live?: boolean; className?: string }): React.JSX.Element {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(t)
  }, [live])
  return <span className={cn('tabular-nums', className)}>{fmtElapsed((until ?? (live ? now : Date.now())) - since)}</span>
}

/**
 * The orb of a live run: a small sphere in the AI hues (styles/ai-glass.css) that turns and breathes
 * while the run lasts. Reduced motion keeps it still; high contrast makes it a solid accent dot.
 */
export function LiveDot({ className }: { className?: string }): React.JSX.Element {
  return <span aria-hidden data-ai-orb="" className={cn('ai-orb ai-orb-live size-2 shrink-0', className)} />
}

/**
 * One status line for every AI surface (docs/design/LIVENESS-AI.md, feature 11):
 * `● Reading show ip bgp summary on R1 · 4.2s    Esc to stop`. Only the verb is announced
 * (role="status"); the timer ticks silently.
 */
export const LiveStatus = memo(function LiveStatus({
  verb,
  since,
  hint,
  onStop,
  frozenAt,
  noTime = false,
  link,
  className,
  testId = 'ai-status'
}: {
  /** No timer at all (waiting for the engineer: the time is theirs, not the run's). */
  noTime?: boolean
  verb: string
  since: number
  /** Stop the timer at this time (the run waits for the engineer, not for the model or device). */
  frozenAt?: number
  /** A link after the verb ("Show card"), for a status that points at something in the thread. */
  link?: { label: string; onClick: () => void }
  /** A key hint ("Esc to stop"), shown when the surface binds that key. */
  hint?: string
  /** A Stop button, for surfaces without a key to stop. */
  onStop?: () => void
  className?: string
  testId?: string
}): React.JSX.Element {
  const avatar = usePersonas().active.avatar
  return (
    <div data-testid={testId} className={cn('flex min-h-7 min-w-0 items-center text-xs text-fg-muted', className)}>
      {/* Aira at work: her moving face (round for Aira; another persona keeps its whole picture, uncropped), with the light circling just the avatar. */}
      <div className="flex min-h-8 min-w-0 flex-1 items-center gap-2">
        <span className="relative flex shrink-0 rounded-full p-0.5">
          <Halo mode="run" />
          <Aira state={/^(Thinking|Writing|Waiting)/i.test(verb) ? 'thinking' : 'working'} avatar={avatar} size={24} className={avatar === AIRA_AVATAR ? '[&_.aira-body]:rounded-full' : '[&_.aira-ring]:hidden'} />
        </span>
        {/* The live region stays put (a replaced region is often not announced); the verb inside it
            is keyed, so each phase fades in over the last one instead of a hard swap. */}
        <span role="status" className="min-w-0 truncate" title={verb}>
          <span key={verb} className="animate-fade-in">
            {verb}
          </span>
        </span>
        {link && (
          <button
            type="button"
            onClick={link.onClick}
            className="shrink-0 rounded-sm text-accent underline-offset-2 hover:underline focus-visible:outline-ring"
          >
            {link.label}
          </button>
        )}
        {(!noTime || hint) && (
          <span aria-hidden className="flex shrink-0 grow items-center gap-2 text-fg-subtle">
            {!noTime && (
              <>
                <span>·</span>
                <Elapsed since={since} until={frozenAt} live={frozenAt === undefined} />
              </>
            )}
            {hint && (
              <span className="ml-auto">{hint}</span>
            )}
          </span>
        )}
      </div>
      {onStop && (
        <button
          type="button"
          onClick={onStop}
          className="ml-auto h-6 shrink-0 rounded-md px-1.5 text-2xs font-medium text-fg-muted transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg active:bg-active"
        >
          Stop
        </button>
      )}
    </div>
  )
})

/** The quiet line under a finished answer. */
export function RunSummary({ text }: { text: string }): React.JSX.Element {
  return (
    <div data-testid="ai-run-summary" className="text-xs text-fg-subtle animate-fade-in">
      {text}
    </div>
  )
}
