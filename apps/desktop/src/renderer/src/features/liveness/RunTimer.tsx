import { useEffect, useState } from 'react'
import { cn, Kbd, Tooltip } from '../../design'
import { useShortcut } from '../../lib/actions'
import { clock, elapsed } from '../../lib/time'
import { airaActivityText, airaVerb, type AiraActivity } from '../ai/aira-state'
import { isProbeCommand, shortCommand } from '../../lib/engineer-text'
import { DONE_HOLD_MS, TIMER_AFTER_MS, useLive } from './store'

/** `--dur-fast` in ms, so the JS removal matches the CSS fade (and still happens with motion off). */
function durFast(): number {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-fast'))
  return Number.isFinite(v) ? v : 120
}

/**
 * The connection strip's running-command timer (docs/design/LIVENESS-AI.md §1): `show tech · 0:07`
 * once a command has gone 2 s without a prompt, then `done 0:41` for 4 s, then a fade. `now` is the
 * strip's own 1 s clock. Not a live region: a ticking number would be announced every second.
 */
/** How long a ping or traceroute runs before the strip says how to stop it. */
const BREAK_HINT_MS = 5000

/**
 * `breakHint`: the device stops a ping or traceroute with Ctrl+Shift+6 (IOS, IOS-XE), not Ctrl+C:
 * after 5 s the timer says so, quietly. The key already goes to the device as 0x1E.
 */
export function RunTimer({ tabId, now, breakHint }: { tabId: string; now: number; breakHint?: boolean }): React.JSX.Element | null {
  const run = useLive((s) => s[tabId]?.run)
  const done = useLive((s) => s[tabId]?.done)
  const [phase, setPhase] = useState<'hold' | 'fade' | 'gone'>('gone')
  useEffect(() => {
    // Only a run that was on screen (2 s or more) says it is done.
    if (!done || done.ms < TIMER_AFTER_MS || Date.now() - done.finishedAt > DONE_HOLD_MS) return setPhase('gone')
    setPhase('hold')
    const fade = setTimeout(() => setPhase('fade'), DONE_HOLD_MS)
    const gone = setTimeout(() => setPhase('gone'), DONE_HOLD_MS + durFast())
    return () => {
      clearTimeout(fade)
      clearTimeout(gone)
    }
  }, [done])

  if (run) {
    const ms = now - run.startedAt
    if (ms < TIMER_AFTER_MS) return null
    const hint = breakHint && ms >= BREAK_HINT_MS && isProbeCommand(run.command)
    return (
      <Tooltip label={'Running ' + run.command} side="bottom">
        <span data-run-timer="running" className="inline-flex min-w-0 items-center gap-1 tabular-nums text-fg-muted">
          {/* With the hint, the command is cut at a word (A28): never half an address. */}
          {/* With the hint the strip is tight: the verb alone, never a token cut short ("ping 10."). The
              full command is on the prompt line just above. */}
          {hint ? <span className="shrink-0 font-mono">{shortCommand(run.command, 0)}</span> : <span className="min-w-0 max-w-[24ch] shrink truncate font-mono">{run.command}</span>}
          <span className="shrink-0">· {clock(ms)}</span>
          {hint && <span data-break-hint className="shrink-0 text-fg-subtle">· <Kbd keys="Ctrl+Shift+6" /> to stop</span>}
        </span>
      </Tooltip>
    )
  }
  if (!done || phase === 'gone') return null
  return (
    <Tooltip label={done.command + ' finished in ' + elapsed(done.ms)} side="bottom">
      <span
        data-run-timer="done"
        className={'inline-flex shrink-0 items-center tabular-nums text-fg-subtle' + (phase === 'fade' ? ' run-timer-fade' : '')}
      >
        done {elapsed(done.ms)}
      </span>
    </Tooltip>
  )
}

/**
 * Aira at the wheel (docs/design/LIVENESS-AI.md §6, owner requirement 5): what she is doing on this
 * device, in the one wording every marker uses ("Aira is reading show ip bgp summary", "Aira is
 * waiting for you"). No "Esc to take over": Esc in the terminal goes to the device, it does not stop
 * the run. While she thinks or works, the strip shows the user's Stop Aira key (`ai.stop`, Mod+. by
 * default), which works from the terminal too; not while she waits for you (nothing is running).
 */
export function AgentAtWheel({ activity }: { activity: AiraActivity }): React.JSX.Element {
  const text = airaActivityText(activity)
  const command = activity.phase === 'working' ? activity.command : undefined
  const stop = useShortcut('ai.stop')
  return (
    <>
      <Tooltip label={text} side="bottom">
        {/* Keyed by phase: a new phase cross-fades in (opacity only, so the same under reduced motion). */}
        <span key={activity.phase} data-agent-wheel="" data-aira-on={activity.phase} role="status" className="hop-xfade-in flex min-w-0 flex-1 items-center gap-1">
          <span className={cn('text-accent', command ? 'shrink-0' : 'min-w-0 truncate')}>{command ? airaVerb(activity) : text}</span>
          {command && <span className="min-w-0 truncate font-mono text-fg-muted">{command}</span>}
        </span>
      </Tooltip>
      {/* Outside the live region: the hint is not news. The first thing a narrow strip drops. */}
      {stop && activity.phase !== 'waiting' && (
        <span data-agent-stop-hint="" className="flex shrink-0 items-center gap-1 text-fg-subtle @max-[520px]/strip:hidden">
          <Kbd keys={stop} /> to stop
        </span>
      )}
    </>
  )
}
