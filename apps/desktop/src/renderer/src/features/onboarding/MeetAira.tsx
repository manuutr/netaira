import { useEffect } from 'react'
import { Button } from '../../design'
import { GlassCard } from '../../components/liquid-glass'
import { useUi } from '../../store'
import { runAction } from '../../lib/actions'
import { Aira } from '../ai/Aira'
import { Pips } from './Checklist'
import { useOnboarding } from './store'

/** Aira in one line: who she is and the one rule that matters. */
export const AIRA_INTRO = 'Aira reads your sessions with you and proposes changes. Nothing runs without your OK.'

/** Step 3's content: her avatar, one line, Ask Aira or Done. In a narrow sidebar the line wraps around her and the buttons go below. */
export function AiraIntro({ onDone, size = 48 }: { onDone: () => void; size?: number }): React.JSX.Element {
  return (
    <div data-meet-aira className="@container/intro">
      <div className="flow-root @min-[220px]/intro:flex @min-[220px]/intro:items-start @min-[220px]/intro:gap-3">
      {/* Idle: she blinks and waits. Decorative here; the line beside her names her. */}
      <div data-intro-face className="float-left mr-2 shrink-0 @min-[220px]/intro:mr-0"><Aira state="idle" size={size} /></div>
      <div className="space-y-2 @min-[220px]/intro:min-w-0 @min-[220px]/intro:flex-1">
        <p data-intro-line className="text-xs leading-relaxed text-fg-muted">{AIRA_INTRO}</p>
        <div className="clear-both flex flex-wrap items-center gap-2 @min-[220px]/intro:clear-none">
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              onDone()
              // Opens her panel with the composer focused; nothing is asked until you type.
              runAction('ai.focus')
            }}
          >
            Ask Aira
          </Button>
          <Button size="sm" variant="ghost" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
      </div>
    </div>
  )
}

/**
 * Step 3 when the first connection closed the launcher's steps: a small card at the foot of the
 * session sidebar, above Getting started (where onboarding already lives). It covers nothing,
 * is never focused on its own, so typing keeps going to the device, and leaves once Aira's panel
 * opens (she is on screen then).
 */
export function MeetAiraCard(): React.JSX.Element | null {
  const open = useOnboarding((s) => s.meetAira)
  const aiOpen = useUi((s) => s.aiOpen)
  const close = () => useOnboarding.getState().setMeetAira(false)
  useEffect(() => {
    if (open && aiOpen) close()
  }, [open, aiOpen])
  if (!open || aiOpen) return null
  // Her colours under clear glass (Liquid Glass: Hold): the card is AI presence, so it may wear them.
  return (
    <section
      aria-label="Meet Aira"
      data-meet-aira-card
      // In a short window (or zoomed in) her picture gives its lines back to the session list; in a very
      // short one (200 % zoom) the text does too: the card covered every session.
      className="relative m-2 mb-0 shrink-0 animate-evidence-in overflow-hidden rounded-xl bg-[image:var(--ai-gradient-linear)] p-1 [@media(max-height:640px)]:[&_[data-intro-face]]:hidden [@media(max-height:520px)]:[&_[data-intro-line]]:hidden"
    >
      <GlassCard tint={0.8} blur={8} className="rounded-lg p-2.5">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="text-sm font-medium text-fg">Meet Aira</h2>
          <Pips done={2} total={3} className="ml-auto" />
          <span className="sr-only">Step 3 of 3</span>
        </div>
        <AiraIntro onDone={close} size={40} />
      </GlassCard>
    </section>
  )
}
