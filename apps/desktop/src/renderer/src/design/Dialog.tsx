import { Dialog as D } from 'radix-ui'
import { X } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { cn } from './cn'
import { useEarlyEscape } from './early-escape'
import { useToastObstacle } from '../lib/toast-avoid'

/** The first field a dialog should open on: an explicit [autofocus]/[data-autofocus], else the first form control. */
const FIRST_FIELD = '[autofocus], [data-autofocus], input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])'

/** Where the keyboard belongs when nothing else holds it: the focused pane's terminal or launcher. */
const workPlace = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-terminal-area] [data-pane-id][data-focused] .xterm-helper-textarea') ??
  document.querySelector<HTMLElement>('[data-terminal-area] [data-pane-id][data-focused] [data-launcher] input') ??
  document.querySelector<HTMLElement>('[data-terminal-area] .xterm-helper-textarea') ??
  document.querySelector<HTMLElement>('[data-launcher] input') ??
  document.querySelector<HTMLElement>('#session-search')

/** A side panel closed with the keyboard in it: it goes back to the work, never to nothing. */
export function leavePanel(panel: HTMLElement | null): void {
  const now = document.activeElement
  if (!now || now === document.body || panel?.contains(now)) workPlace()?.focus({ preventScroll: true })
}

/**
 * In a card waiting for approval. What closes never gives the keyboard back there: typing goes on
 * after Esc, and a space on Approve, or an Enter in the hostname field, would run the change.
 */
export const inApproval = (el: Element): boolean => !!el.closest('[data-proposal]')

// A terminal only while its pane is the focused one: keys must never go to a device out of sight.
const usable = (el: HTMLElement | null): el is HTMLElement =>
  !!el && el.isConnected && !el.closest('[inert]') && !inApproval(el) && (el.classList.contains('xterm-helper-textarea') ? !!el.closest('[data-pane-id][data-focused]') : el.offsetParent !== null)

/**
 * Focus after a dialog closes (Phase 6 keyboard pass): back to the element that had it when the
 * dialog opened, if it is still on screen; else (it was the palette, or a row that went away) the
 * focused pane's terminal or launcher, so the keyboard is never left on <body>.
 */
export function restoreFocus(e: Event, opener: HTMLElement | null): void {
  e.preventDefault()
  // After Radix has unmounted the dialog (and any other dialog it opened from has settled).
  requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected) return
    focusBack(opener)
  })
}

/** Where the keyboard was, or the place of work (the focused terminal). */
export function focusBack(opener: HTMLElement | null): void {
  ;(usable(opener) ? opener : workPlace())?.focus({ preventScroll: true })
}

/** Someone was at work there: typing in a field (not a terminal), or in another dialog. */
const busyThere = (el: HTMLElement | null): boolean =>
  !!el && !el.classList.contains('xterm-helper-textarea') && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName) || !!el.closest('[role=dialog], [role=alertdialog]'))

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  onOpenAutoFocus,
  onCloseAutoFocus,
  uninvited,
  openedFrom,
  onEscapeKeyDown,
  variant = 'default',
  fill = false,
  bodyClassName,
  offset = 'default',
  actions
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  className?: string
  /**
   * Where focus goes when the dialog opens. Default: the first [autofocus] element or form field,
   * else the dialog itself (never the close button, where Enter would close the dialog).
   */
  onOpenAutoFocus?: (e: Event) => void
  /** Where focus goes when it closes. Default (Radix): back to the element focused before it opened. */
  onCloseAutoFocus?: (e: Event) => void
  /**
   * It opens by itself (a sign-in question). The keyboard goes back to a field someone was typing in, or
   * to the dialog beneath; from anything else (the tree row of a "Connect") to the terminal.
   */
  uninvited?: boolean
  /** Where the keyboard was, when the caller knows better: a question that replaces another one keeps the first one's. */
  openedFrom?: HTMLElement | null
  /** Esc inside the dialog: call `e.preventDefault()` to keep it open (e.g. Esc means something closer to focus). */
  onEscapeKeyDown?: (e: KeyboardEvent) => void
  /**
   * 'alert' (P2-5): a one-sentence confirmation. Title, body and buttons in one band, no dividers,
   * no close button (Esc and Cancel close it).
   */
  variant?: 'default' | 'alert'
  /**
   * The body fills the dialog instead of scrolling at 65vh: the dialog is a flex column capped at
   * 88vh (set its height with `className`) and the body is `flex-1 min-h-0`, laid out by the children.
   */
  fill?: boolean
  /** Replaces the body's padding (a dialog with its own layout, e.g. Settings' left nav). */
  bodyClassName?: string
  /**
   * Where the dialog sits: `default` is --overlay-top (12vh), `tall` is --overlay-top-tall (6vh) for
   * dialogs near 88vh high. A `top-[…]` in `className` still wins.
   */
  offset?: 'default' | 'tall'
  /** Buttons at the right of the header, before the close button (a gallery's "From a file"). */
  actions?: ReactNode
}): React.JSX.Element {
  const content = useRef<HTMLDivElement>(null)
  // Toasts move aside while the dialog is open, so they never cover its actions (lib/toast-avoid).
  const contentRef = useToastObstacle(content)
  // Where the keyboard was when the dialog opened. Read at that moment (below): Radix does not call
  // onOpenAutoFocus when a field with autoFocus has the focus already.
  const opener = useRef<HTMLElement | null>(null)
  const defaultAutoFocus = (e: Event) => {
    e.preventDefault()
    const el = content.current
    const target = el?.querySelector<HTMLElement>(FIRST_FIELD) ?? el
    target?.focus()
  }
  // The caller may send it somewhere (and preventDefault); otherwise it goes back.
  const closeAutoFocus = (e: Event) => {
    onCloseAutoFocus?.(e)
    const from = openedFrom === undefined ? opener.current : openedFrom
    if (!e.defaultPrevented) restoreFocus(e, uninvited && !busyThere(from) ? null : from)
  }
  // Escape works from the moment it opens (design/early-escape.ts).
  // A Liquid Glass list opened from the dialog (GlassSelect) lives outside it in the DOM and is not a
  // Radix layer. Its Escape closes only the list: the dialog stays, and since the list ignores a key
  // already handled, its button is pressed again to close it, which also gives it focus back.
  const escape = useEarlyEscape(open, () => onOpenChange(false), (e) => {
    // On a busy machine the list shows before the focus is in it: the key then comes from its button.
    const opener = content.current?.querySelector<HTMLElement>('[data-glass-host][aria-expanded=true]')
    if (e.target instanceof Element && (e.target.closest('[data-glass-popup]') || (opener && opener.contains(e.target)))) {
      e.preventDefault()
      opener?.focus()
      opener?.click()
      return
    }
    onEscapeKeyDown?.(e)
  })
  // Backdrop and panel leave the page one after the other. Opened again in between, only the backdrop
  // would be new, and so lie over the panel: every opening gets a new pair.
  const [was, setWas] = useState(false)
  const [opening, setOpening] = useState(0)
  if (open !== was) {
    setWas(open)
    if (open) {
      // While it still closes, the focus is in the panel about to go: where it was before that still holds.
      if (!content.current) opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
      setOpening(opening + 1)
    }
  }
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal key={opening}>
        {/* On the dialogs' own level: opened over another dialog, it dims that one too (later in the page wins). */}
        <D.Overlay className="fixed inset-0 z-[var(--z-dialog)] hop-fade bg-scrim animate-scrim-in data-[state=closed]:animate-scrim-out" />
        <D.Content
          ref={contentRef}
          onOpenAutoFocus={onOpenAutoFocus ?? defaultAutoFocus}
          onCloseAutoFocus={closeAutoFocus}
          onEscapeKeyDown={escape.onEscapeKeyDown}
          onKeyDown={escape.onKeyDown}
          className={cn(
            // Grows from its centre (scale 0.97); the panel is opaque in 100 ms and its words follow
            // (styles.css .hop-dialog); the edge is the shadow ring.
            'fixed left-1/2 z-[var(--z-dialog)] w-[min(520px,92vw)] -translate-x-1/2 overflow-hidden hop-fade hop-dialog rounded-xl bg-overlay shadow-e4 animate-dialog-in focus:outline-none data-[state=closed]:pointer-events-none data-[state=closed]:animate-dialog-out',
            // Never past the bottom of the window, zoomed in or not: the content scrolls, the buttons stay in view.
            'flex flex-col',
            offset === 'tall' ? 'top-[var(--overlay-top-tall)] max-h-[min(88vh,calc(100vh-var(--overlay-top-tall)-12px))]' : 'top-[var(--overlay-top)] max-h-[calc(100vh-var(--overlay-top)-12px)]',
            className
          )}
        >
          {variant === 'alert' ? (
            <>
              <div className="min-h-0 overflow-auto px-4 pb-1 pt-4">
                <D.Title className="text-base font-semibold">{title}</D.Title>
                <D.Description asChild>
                  <div className="mt-1 text-sm text-fg-muted">{children}</div>
                </D.Description>
              </div>
              <div className="flex shrink-0 items-center justify-end gap-2 px-4 pb-3 pt-3 empty:pt-0">{footer}</div>
            </>
          ) : (
            <>
              <div className="flex shrink-0 items-start gap-3 border-b border-line py-2.5 pl-4 pr-11">
                <div className="min-w-0 flex-1">
                  <D.Title className="text-base font-semibold leading-6">{title}</D.Title>
                  {description ? (
                    <D.Description className="text-xs text-fg-muted">{description}</D.Description>
                  ) : (
                    <D.Description className="sr-only">{title}</D.Description>
                  )}
                </div>
                {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
              </div>
              <div className={cn(fill ? 'flex min-h-0 flex-1 flex-col' : 'max-h-[65vh] min-h-0 overflow-auto', bodyClassName ?? (fill ? 'px-4 py-3' : 'px-4 py-3.5'))}>{children}</div>
              {footer && <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-surface px-4 py-2.5">{footer}</div>}
              {/* Last in tab order (Esc closes too); drawn in the header's corner. */}
              <D.Close
                className="absolute right-3 top-2.5 rounded-md p-1 text-fg-subtle transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg active:bg-active"
                aria-label="Close"
              >
                <X className="size-4" />
              </D.Close>
            </>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}
