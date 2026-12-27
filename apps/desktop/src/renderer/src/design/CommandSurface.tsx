import { Dialog as D } from 'radix-ui'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { quietClosingKeys } from './closing-keys'
import { focusBack, restoreFocus } from './Dialog'
import { useEarlyEscape } from './early-escape'
import { reducedMotion } from './theme'
import { cn } from './cn'
import { Kbd } from './Kbd'

/**
 * What the keyboard goes back to: places that are typed in. Never a button or a row: typing goes on
 * at once after Esc, and a space or Enter there presses it (Approve would send the change).
 */
const TYPED_IN = 'textarea, [contenteditable=true], input:not([type=checkbox], [type=radio], [type=button], [type=submit], [type=range])'

/**
 * The one shell for keyboard-first overlays: command palette, session switcher, quick connect and
 * find in all tabs. Same width, the same top offset as dialogs (--overlay-top), a 40 px input row with a 14 px leading icon,
 * dense 28 px rows, sentence-case section labels and a 28 px hint footer.
 */
export function CommandSurface({
  open,
  onOpenChange,
  title,
  description,
  children,
  onCloseAutoFocus,
  className,
  ...rest
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Accessible name (visually hidden: the input says what the surface is for). */
  title: string
  description: string
  children: ReactNode
  onCloseAutoFocus?: (e: Event) => void
  className?: string
  'aria-describedby'?: string
}): React.JSX.Element {
  // Dismissed (Esc, a click outside), the keyboard goes back to the field or terminal it was in; after
  // Enter it goes to the work. Read while rendering: the field takes the focus before any effect.
  const opener = useRef<HTMLElement | null>(null)
  const content = useRef<HTMLDivElement | null>(null)
  const dismissed = useRef(false)
  const [was, setWas] = useState(false)
  if (open !== was) {
    setWas(open)
    // Opened again during the fade: where it was before that still holds.
    if (open && !content.current) opener.current = document.activeElement instanceof HTMLElement && document.activeElement.matches(TYPED_IN) ? document.activeElement : null
  }
  const change = (o: boolean) => {
    dismissed.current = !o
    onOpenChange(o)
  }
  const opened = useRef(false)
  useEffect(() => {
    if (open) {
      opened.current = true
      dismissed.current = false
      // Opened again during the fade: it never left, so nothing else moves the keyboard back into it.
      const el = content.current
      if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('input, textarea')?.focus()
      return
    }
    if (!opened.current) return
    opened.current = false
    quietClosingKeys(dismissed.current ? opener.current : null)
    // After Esc at once, not after the fade, which took the first letters typed.
    if (dismissed.current && content.current?.contains(document.activeElement)) focusBack(opener.current)
  }, [open])
  // The palette goes without a fade after a command.
  useEffect(() => () => {
    if (opened.current) quietClosingKeys()
  }, [])
  const escape = useEarlyEscape(open, () => change(false))
  return (
    <D.Root open={open} onOpenChange={change}>
      <D.Portal>
        {/* No blur: it muddies rows over busy terminal output. 120 ms, with the palette. */}
        <D.Overlay data-command-backdrop="" className="fixed inset-0 z-[var(--z-scrim)] hop-fade bg-scrim animate-fade-in data-[state=closed]:animate-palette-out" />
        <D.Content
          ref={content}
          data-command-surface=""
          onCloseAutoFocus={(e) => (dismissed.current || !onCloseAutoFocus ? restoreFocus(e, dismissed.current ? opener.current : null) : onCloseAutoFocus(e))}
          // Escape from the moment it opens (design/early-escape.ts; the palette flake in #147).
          onEscapeKeyDown={escape.onEscapeKeyDown}
          onKeyDown={escape.onKeyDown}
          aria-describedby={rest['aria-describedby']}
          className={cn(
            'fixed left-1/2 top-[var(--overlay-top)] z-[var(--z-dialog)] flex max-h-[72vh] w-[min(620px,92vw)] -translate-x-1/2 flex-col overflow-hidden hop-fade rounded-xl bg-overlay shadow-e4',
            // Opened by keyboard dozens of times a day: 120 ms fade + scale 0.98, the same fade out.
            'animate-palette-in data-[state=closed]:pointer-events-none data-[state=closed]:animate-palette-out focus:outline-none',
            className
          )}
        >
          <D.Title className="sr-only">{title}</D.Title>
          {!rest['aria-describedby'] && <D.Description className="sr-only">{description}</D.Description>}
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}

/**
 * The 48 px input row, Spotlight-style: a 16 px icon, then the query in a larger face. Focus is
 * marked quietly: the row's hairline steps up to the strong line (no accent underline).
 */
export function CommandInputRow({ icon, children, className }: { icon: ReactNode; children: ReactNode; className?: string }): React.JSX.Element {
  return (
    <div className={cn('flex h-12 shrink-0 items-center gap-3 border-b border-line px-4 transition-colors duration-[var(--dur-fast)] focus-within:border-fg-subtle/60 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-fg-subtle', className)}>
      {icon}
      {children}
    </div>
  )
}

/** Classes for the input inside CommandInputRow. */
export const commandInput = 'h-full w-full min-w-0 bg-transparent text-[15px] tracking-[-0.01em] text-fg placeholder:text-fg-subtle focus:outline-none'

/** cmdk group with an in-list section label. */
export const commandGroup =
  'px-1 py-0.5 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-0.5 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-fg-subtle'

/** A 28 px row; selected (bg-active) via cmdk's data-selected or aria-selected. */
/** A row in a command list. A key chip on the highlighted row reads in fg: muted text on the active fill is under 4.5:1. */
export const commandRow =
  'flex h-7 cursor-default items-center gap-2.5 rounded-md px-2 text-sm text-fg-muted data-[selected=true]:bg-active data-[selected=true]:text-fg data-[selected=true]:[&_kbd]:text-fg aria-selected:bg-active aria-selected:text-fg aria-selected:[&_kbd]:text-fg [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-fg-subtle'

/** The 28 px footer: key + label pairs. */
export function CommandFooter({ hints }: { hints: [keys: string, label: string][] }): React.JSX.Element {
  return (
    <div className="flex h-7 shrink-0 items-center gap-4 border-t border-line px-3.5 text-2xs text-fg-subtle">
      {hints.map(([keys, label]) => (
        <span key={keys} className="flex items-center gap-1.5">
          <Kbd keys={keys} /> {label}
        </span>
      ))}
    </div>
  )
}

/**
 * The palette's exit when a command runs. The surface itself unmounts at once, so its focus trap
 * and Escape layer never sit on top of what the command opens (a dialog keeps Escape). What fades
 * is a still copy: inert, hidden from assistive tech, no ids, no pointer, gone after 120 ms.
 */
export function fadeOutCopy(surface: Element | null): void {
  if (!(surface instanceof HTMLElement) || !surface.isConnected) return
  const box = surface.getBoundingClientRect()
  if (!box.width || !box.height) return
  // Still arriving: fade from what is drawn, not from full.
  const drawn = getComputedStyle(surface).opacity
  const copy = surface.cloneNode(true) as HTMLElement
  copy.inert = true
  copy.setAttribute('aria-hidden', 'true')
  // Not a dialog any more: shortcuts check for an open modal (lib/keys modalOpen), and this is none.
  for (const a of ['data-command-surface', 'role', 'aria-modal', 'aria-labelledby', 'aria-describedby', 'data-state', 'tabindex']) copy.removeAttribute(a)
  for (const el of [copy, ...copy.querySelectorAll('[id]')]) el.removeAttribute('id')
  // Typed text is a property, not an attribute: carry it over so the copy reads as the palette.
  const inputs = surface.querySelectorAll('input')
  copy.querySelectorAll('input').forEach((input, i) => { input.value = inputs[i]?.value ?? '' })
  Object.assign(copy.style, {
    position: 'fixed', left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px',
    margin: '0', translate: 'none', transform: 'none', animation: 'none', pointerEvents: 'none'
  })
  copy.dataset['commandExit'] = ''
  document.body.append(copy)
  // Reduce motion: a fade only.
  const still = reducedMotion()
  const exit = copy.animate([{ opacity: drawn, transform: 'none' }, { opacity: 0, transform: still ? 'none' : 'scale(0.98)' }], {
    duration: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-exit')) || 120,
    easing: 'cubic-bezier(0.4, 0, 1, 1)'
  })
  const done = () => copy.remove()
  exit.onfinish = done
  exit.oncancel = done
}
