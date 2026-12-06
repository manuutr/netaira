import { useEffect, useRef, useState } from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from './cn'

/**
 * A small coloured label (risk class, state): coloured text in a 1 px outline of the same hue, no
 * fill and no pill. Colour is never the only signal: the word itself says what it is.
 */
const badge = cva('inline-flex h-4 shrink-0 items-center gap-1 whitespace-nowrap rounded-sm border px-1 text-2xs font-medium leading-none', {
  variants: {
    tone: {
      neutral: 'border-line-strong text-fg-muted',
      accent: 'border-accent/40 text-accent',
      ok: 'border-ok/40 text-ok',
      warn: 'border-warn/45 text-warn-ink',
      danger: 'border-danger/50 text-danger'
    }
  },
  defaultVariants: { tone: 'neutral' }
})

export function Badge({
  className,
  tone,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>): React.JSX.Element {
  return <span className={cn(badge({ tone }), className)} {...props} />
}

/** The risk class of a command or change ("Disruptive", "config"): the same small label. */
export const RiskLabel = Badge

export type ConnState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'down'

const dotTone: Record<ConnState, string> = {
  idle: 'border border-fg-subtle',
  connecting: 'text-warn',
  // Still: a connected dot never loops (it rings once on connect, below).
  connected: 'connection-alive bg-ok',
  reconnecting: 'text-warn',
  down: 'connection-drop bg-danger'
}

/**
 * Connecting and reconnecting: a 10 px ring, a 90° arc turning on a faint track every 900 ms (it read
 * as a "C" when it was a bordered 8 px circle). Reduced motion: a still half-filled dot.
 */
function RingSpinner({ state, className }: { state: ConnState; className?: string }): React.JSX.Element {
  return (
    <svg role="img" aria-label={state} aria-busy="true" viewBox="0 0 10 10" className={cn('status-spinner -m-0.5 size-2.5', dotTone[state], className)}>
      <circle className="spinner-track" cx="5" cy="5" r="4.25" fill="none" stroke="var(--c-line-strong)" strokeWidth="1.5" />
      {/* a quarter of the circumference (2π·4.25 ≈ 26.7) */}
      <circle className="spinner-arc" cx="5" cy="5" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="6.68 26.7" />
      <path className="spinner-half" d="M5 1.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" />
      <circle className="spinner-half" cx="5" cy="5" r="3.5" fill="none" stroke="currentColor" strokeWidth="1" />
    </svg>
  )
}

/**
 * The connection dot. Connected is a still dot; connecting → connected rings once (an expanding
 * 1 px ring that fades, ~550 ms); reconnected after a drop rings the same way in the ok colour.
 * Only a change rings, never a mount. Connecting and reconnecting show the ring spinner.
 */
export function StatusDot({ state, className }: { state: ConnState; className?: string }): React.JSX.Element {
  const previous = useRef(state)
  const [burst, setBurst] = useState<{ n: number; kind: 'connect' | 'reconnect' } | null>(null)
  useEffect(() => {
    const was = previous.current
    previous.current = state
    if (state === 'connected' && (was === 'connecting' || was === 'reconnecting')) {
      setBurst((b) => ({ n: (b?.n ?? 0) + 1, kind: was === 'reconnecting' ? 'reconnect' : 'connect' }))
    }
  }, [state])
  if (state === 'connecting' || state === 'reconnecting') return <RingSpinner state={state} className={className} />
  return (
    <span
      key={burst?.n}
      role="img"
      aria-label={state}
      data-burst={state === 'connected' ? burst?.kind : undefined}
      className={cn('relative inline-block size-1.5 shrink-0 rounded-full', dotTone[state], className)}
    />
  )
}
