import { useEffect, useRef, useState } from 'react'
import { Switch as GlassSwitch } from '../components/liquid-glass/controls/Switch'
import { glassTokens } from '../components/liquid-glass/controls/glass/tokens'
import { cn } from './cn'
import { useGlassControls } from './glass'
import { useAccentHex, useNameInside } from './glass-controls'
import { Tooltip } from './Tooltip'

type ToggleProps = {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  hint?: string
  disabled?: boolean
  /** Show the label next to a compact switch; the whole thing is one button. */
  inline?: boolean
  className?: string
}

/** How long the glass switch may show a state its caller has not taken before it is put back. */
const SETTLE_MS = 1000

// The kit's light track hides its white knob (1.7:1): the plain switch's off color instead (.switch-off in styles.css, 3:1).
glassTokens.light.track = '#868c95'

/**
 * The one on/off control (round 2): a switch, optionally with its label beside it.
 * Settings rows pass `label` for the accessible name only; toolbars pass `inline` to show it.
 * Where glass can draw (design/glass.ts), the settings-row switch is the Liquid Glass kit's;
 * the dense inline toolbar switch stays ours.
 */
export function Toggle(props: ToggleProps): React.JSX.Element {
  const glass = useGlassControls()
  return glass && !props.inline ? <GlassToggle {...props} /> : <FlatToggle {...props} />
}

/**
 * The kit's Switch at its smallest (22 px), with no visible label: its button gets `aria-label`,
 * as ours has (specs and axe select on it). The kit keeps its own state while the knob travels; when the caller does not take
 * the new state (a refused confirm, a failed save) it is remounted on the caller's value.
 */
function GlassToggle({ checked, onChange, label, hint, disabled, className }: ToggleProps): React.JSX.Element {
  const accent = useAccentHex()
  const [epoch, setEpoch] = useState(0)
  const latest = useRef(checked)
  latest.current = checked
  const timer = useRef<number | undefined>(undefined)
  const box = useRef<HTMLSpanElement>(null)
  useNameInside(box, '[role=switch]', label)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const change = (v: boolean) => {
    onChange(v)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => latest.current !== v && setEpoch((n) => n + 1), SETTLE_MS)
  }
  const sw = (
    // The kit's canvas reaches well past the track (room for the lens and its shadow): clipped 10 px
    // out, so a switch at the edge of a scrolling panel never makes it scroll.
    <span ref={box} data-glass-toggle className={cn('relative inline-flex w-fit shrink-0 self-start overflow-clip [overflow-clip-margin:10px]', className)}>
      <GlassSwitch key={epoch} size="sm" label="" checked={checked} onChange={change} disabled={disabled} color={accent} />
    </span>
  )
  return hint ? <Tooltip label={hint}>{sw}</Tooltip> : sw
}

function FlatToggle({ checked, onChange, label, hint, disabled, inline, className }: ToggleProps): React.JSX.Element {
  const track = (
    <span
      aria-hidden
      className={cn(
        'relative shrink-0 rounded-full transition-[background-color,box-shadow,filter] duration-[var(--dur-fast)]',
        inline ? 'h-4 w-7' : 'h-5 w-9',
        // Hover: the on track brightens, the off track's edge firms up. Press: the thumb squashes (styles.css).
        // Disabled: a faint track of its state (never opacity on the whole control).
        checked ? 'bg-accent group-enabled/toggle:group-hover/toggle:brightness-110 group-disabled/toggle:bg-accent/30' : 'switch-off bg-line-input ring-1 ring-inset ring-line-input group-disabled/toggle:bg-hover group-disabled/toggle:ring-line'
      )}
    >
      <span
        className={cn(
          'switch-thumb absolute left-0 top-0.5 rounded-full bg-white shadow',
          inline ? 'size-3' : 'size-4',
          checked ? (inline ? 'translate-x-[14px]' : 'translate-x-[18px]') : 'translate-x-0.5'
        )}
      />
    </span>
  )
  const btn = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={inline ? undefined : label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'group/toggle inline-flex shrink-0 items-center gap-2 rounded-md disabled:text-fg-subtle',
        inline && 'h-7 whitespace-nowrap px-1.5 text-xs text-fg-muted transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg',
        className
      )}
    >
      {track}
      {inline && <span>{label}</span>}
    </button>
  )
  return hint ? <Tooltip label={hint}>{btn}</Tooltip> : btn
}
