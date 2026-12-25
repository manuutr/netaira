import { forwardRef, useEffect, useImperativeHandle, useRef, type ChangeEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { Checkbox as GlassBox } from '../components/liquid-glass/controls/Checkbox'
import { cn } from './cn'
import { useGlassControls } from './glass'
import { useAccentHex } from './glass-controls'

/**
 * The one checkbox: a real <input type=checkbox> (forms, labels, keyboard and screen readers work as
 * native) drawn as a 14 px box with a 4 px radius. Checked: the accent fill with a check that draws
 * itself in on the snappy spring; indeterminate: a dash. The focus ring is the 2 px ring token.
 * With `label` (and an optional `description` under it) the whole row is the click target.
 *
 *   <Checkbox checked={agent} onChange={(e) => setAgent(e.target.checked)} label="Use my SSH agent" />
 */
/**
 * The check mark of the design Checkbox on its own, for rows that draw their own box (listbox options,
 * table toggles, the checklist): 14 px, stroke 1.75, the same shape everywhere.
 */
export function CheckMark({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg aria-hidden viewBox="0 0 14 14" className={cn('pointer-events-none size-3.5 shrink-0', className)}>
      <path d="M3.5 7.25 6 9.75l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label?: ReactNode
  description?: ReactNode
  /** The mixed state (some of a group ticked). */
  indeterminate?: boolean
}

/**
 * Where glass can draw (design/glass.ts), a labelled checkbox with only `checked` and `onChange` is
 * the Liquid Glass kit's, under our own <label> (our text, the whole row the target). Anything the kit
 * cannot do keeps ours: the mixed state, a ref, a name or other input attributes, no visible label.
 */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(props, ref) {
  const glass = useGlassControls()
  const { label, description, indeterminate, className, disabled, checked, onChange, ...rest } = props
  if (glass && label && !indeterminate && !ref && Object.keys(rest).length === 0)
    return <GlassCheckbox label={label} description={description} className={className} disabled={disabled} checked={!!checked} onChange={onChange} />
  return <FlatCheckbox ref={ref} {...props} />
})

function GlassCheckbox({
  label,
  description,
  className,
  disabled,
  checked,
  onChange
}: Pick<CheckboxProps, 'label' | 'description' | 'className' | 'disabled' | 'onChange'> & { checked: boolean }): React.JSX.Element {
  const accent = useAccentHex()
  // Callers read `e.target.checked`, as from the input this replaces.
  const change = (v: boolean) => onChange?.({ target: { checked: v }, currentTarget: { checked: v } } as ChangeEvent<HTMLInputElement>)
  return (
    <label className={cn('flex items-start gap-2 text-sm', disabled ? 'text-fg-subtle' : 'cursor-default text-fg', className)}>
      {/* The kit's canvas reaches past the box: clipped 8 px out, so it never widens a scrolling form.
          One line tall, so the box is centred on the label's first line at any text size. */}
      <span className="relative flex h-[1lh] shrink-0 items-center self-start overflow-clip [overflow-clip-margin:8px]">
        <GlassBox size="sm" label="" checked={checked} onChange={change} disabled={disabled} color={accent} />
      </span>
      <span className="min-w-0">
        <span className="block">{label}</span>
        {description && <span className="block text-xs text-fg-muted">{description}</span>}
      </span>
    </label>
  )
}

const FlatCheckbox = forwardRef<HTMLInputElement, CheckboxProps>(function FlatCheckbox({ label, description, indeterminate = false, className, disabled, ...props }, ref) {
  const input = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => input.current!)
  useEffect(() => {
    if (input.current) input.current.indeterminate = indeterminate
  }, [indeterminate])
  const box = (
    <span className="relative flex size-3.5 shrink-0 items-center justify-center">
      <input
        ref={input}
        type="checkbox"
        disabled={disabled}
        className="hop-checkbox peer absolute inset-0 m-0 size-full cursor-[inherit] appearance-none rounded-sm border border-line-input bg-surface transition-colors duration-[var(--dur-fast)] checked:border-accent checked:bg-accent indeterminate:border-accent indeterminate:bg-accent focus-visible:outline-[length:var(--ring-width)] focus-visible:outline-offset-2 disabled:border-line disabled:bg-hover disabled:checked:bg-accent/25 disabled:checked:border-transparent"
        {...props}
      />
      <svg aria-hidden viewBox="0 0 14 14" className="pointer-events-none relative size-3.5 text-accent-fg peer-disabled:text-fg-muted">
        <path className="hop-check-mark" d="M3.5 7.25 6 9.75l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        <path className="hop-check-dash" d="M4 7h6" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
    </span>
  )
  if (!label) return <span className={cn('inline-flex', className)}>{box}</span>
  return (
    <label className={cn('flex items-start gap-2 text-sm', disabled ? 'text-fg-subtle' : 'cursor-default text-fg', className)}>
      <span className="flex h-[1lh] shrink-0 items-center self-start">{box}</span>
      <span className="min-w-0">
        <span className="block">{label}</span>
        {description && <span className="block text-xs text-fg-muted">{description}</span>}
      </span>
    </label>
  )
})
