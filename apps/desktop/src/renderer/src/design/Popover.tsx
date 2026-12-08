import { Popover as P } from 'radix-ui'
import { createContext, forwardRef, useCallback, useContext, useState, type ComponentPropsWithoutRef, type ElementRef } from 'react'
import { cn } from './cn'
import { useEarlyEscape } from './early-escape'
import { useToastObstacle } from '../lib/toast-avoid'

/** The floating surface shared by menus and popovers: overlay, 8 px radius, the shadow ring as its edge. */
export const popoverContent = 'hop-pop z-[var(--z-popover)] rounded-lg bg-overlay p-3 text-sm text-fg shadow-e3 outline-none'

/** How the content closes its own popover: the same path as Radix's Escape (onOpenChange(false)). */
const CloseContext = createContext<() => void>(() => {})

/**
 * Radix's Popover root, controlled or not as before. It only adds a way for the content to close
 * the popover itself, for an Escape pressed while it opens (design/early-escape.ts).
 */
export function Popover({ open: controlled, defaultOpen, onOpenChange, ...props }: ComponentPropsWithoutRef<typeof P.Root>): React.JSX.Element {
  const [own, setOwn] = useState(defaultOpen ?? false)
  const open = controlled ?? own
  const change = useCallback((next: boolean) => {
    if (controlled === undefined) setOwn(next)
    onOpenChange?.(next)
  }, [controlled, onOpenChange])
  const close = useCallback(() => change(false), [change])
  return (
    <CloseContext.Provider value={close}>
      <P.Root {...props} open={open} onOpenChange={change} />
    </CloseContext.Provider>
  )
}
export const PopoverTrigger = P.Trigger
export const PopoverAnchor = P.Anchor
export const PopoverClose = P.Close

/**
 * Popover content in the menu surface and motion (grows from the trigger side, fades out on close).
 * Portalled; `sideOffset` defaults to 4. `<Popover><PopoverTrigger asChild>…</PopoverTrigger><PopoverContent>…</PopoverContent></Popover>`
 * Escape closes it from the moment it opens, even when a field inside has autoFocus (design/early-escape.ts).
 */
export const PopoverContent = forwardRef<ElementRef<typeof P.Content>, ComponentPropsWithoutRef<typeof P.Content>>(function PopoverContent(
  { className, sideOffset = 4, collisionPadding = 8, onEscapeKeyDown, onKeyDown, ...props },
  ref
) {
  // Toasts move aside while it is open, so they never cover its actions (lib/toast-avoid).
  const surface = useToastObstacle(ref)
  // Mounted means open (Radix mounts the content only then); the early window starts here.
  const escape = useEarlyEscape(true, useContext(CloseContext), onEscapeKeyDown)
  return (
    <P.Portal>
      <P.Content
        ref={surface}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(popoverContent, className)}
        onEscapeKeyDown={escape.onEscapeKeyDown}
        onKeyDown={(e) => {
          onKeyDown?.(e)
          if (!e.defaultPrevented) escape.onKeyDown(e)
        }}
        {...props}
      />
    </P.Portal>
  )
})
