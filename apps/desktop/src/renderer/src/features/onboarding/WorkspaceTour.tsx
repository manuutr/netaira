import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react'
import { Dialog as D } from 'radix-ui'
import { useLayoutEffect, useRef, useState } from 'react'
import { restoreFocus } from '../../design/Dialog'
import { useEarlyEscape } from '../../design/early-escape'
import { useUi } from '../../store'
import { Button, cn } from '../../design'
import { endTour, tourStep, tourStops, useTour } from './tour'

type Bounds = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>

function placement(rect: Bounds, width: number, height: number) {
  const gap = 16
  const right = rect.right + gap
  const left = rect.left - width - gap
  const below = rect.bottom + gap
  const above = rect.top - height - gap
  const clamp = (value: number, max: number) => Math.max(gap, Math.min(value, max - gap))
  const x = right + width <= innerWidth - gap ? right : left >= gap ? left : rect.left
  const beside = x === right || x === left
  const y = beside ? rect.top : below + height <= innerHeight - gap ? below : above >= gap ? above : rect.top + gap
  return { left: clamp(x, innerWidth - width), top: clamp(y, innerHeight - height) }
}

/**
 * The spotlight and card. Overlay and Content are the Portal's direct children, so Radix keeps them
 * mounted for their exit animation after the tour ends (`open` false, `step` the last one shown).
 */
function TourCard({ step, open }: { step: number; open: boolean }) {
  const stop = tourStops[step]!
  const card = useRef<HTMLDivElement>(null)
  // Escape from the moment the card opens (design/early-escape.ts).
  const escape = useEarlyEscape(open, endTour)
  // `glide`: false for the first placement (no slide in from the fallback corner), true after it,
  // so the spotlight and card move between steps instead of jumping.
  const [position, setPosition] = useState<{ rect: Bounds; left: number; top: number; glide: boolean } | null>(null)
  const placed = useRef(false)
  useLayoutEffect(() => {
    // Opening a panel moves the target during its slide animation without resizing it.
    // Track its actual bounds only while the tour is on screen; while it animates out it holds still.
    if (!open) {
      placed.current = false
      return
    }
    // Reopened: forget where the last tour ended, so a missed first measure never shows it there.
    if (!placed.current) setPosition(null)
    let frame = 0
    let last: { rect: Bounds; left: number; top: number } | null = null
    const measure = () => {
      const target = document.querySelector<HTMLElement>(stop.selector)
      if (target && card.current) {
        const rect = target.getBoundingClientRect()
        const { left, top } = placement(rect, card.current.offsetWidth, card.current.offsetHeight)
        if (rect.width > 1 && rect.height > 1 && (!last || rect.x !== last.rect.left || rect.y !== last.rect.top ||
          rect.width !== last.rect.width || rect.height !== last.rect.height || left !== last.left || top !== last.top)) {
          last = { rect, left, top }
          setPosition({ ...last, glide: placed.current })
          placed.current = true
        }
      }
      frame = requestAnimationFrame(measure)
    }
    measure()
    return () => cancelAnimationFrame(frame)
  }, [stop, open])

  const last = step === tourStops.length - 1
  return <D.Portal>
    <D.Overlay className="fixed inset-0 z-[var(--z-scrim)] overflow-hidden animate-scrim-in data-[state=closed]:animate-scrim-out" data-tour-spotlight={step}>
      {position && <div aria-hidden className={cn('pointer-events-none absolute left-0 top-0 rounded-md border-2 border-accent shadow-[0_0_0_200vmax_var(--c-scrim)]',
        position.glide && 'transition-[translate,width,height] duration-[var(--dur-base)] ease-[var(--ease-out-quint)]')} style={{
        translate: `${position.rect.left - 2}px ${position.rect.top - 2}px`, width: position.rect.width + 4, height: position.rect.height + 4
      }} />}
    </D.Overlay>
    <D.Content ref={card} aria-label="Workspace tour" onCloseAutoFocus={e => {
      if (useUi.getState().settingsOpen) {
        e.preventDefault()
        requestAnimationFrame(() => document.querySelector<HTMLElement>('[role="dialog"] [data-tour-launch]')?.focus())
      } else restoreFocus(e, useTour.getState().opener)
      if (useTour.getState().step === null) useTour.setState({ opener: null })
    }} onOpenAutoFocus={e => { e.preventDefault(); card.current?.focus() }}
      onEscapeKeyDown={escape.onEscapeKeyDown} onKeyDown={escape.onKeyDown}
      // Positioned with `translate` (not `transform`), so it glides between steps while the
      // dialog keyframes scale it in and out; the edge is the shadow ring.
      className={cn('fixed left-0 top-0 z-[var(--z-dialog)] w-[min(330px,90vw)] rounded-lg bg-overlay p-4 shadow-dialog hop-dialog animate-dialog-in focus:outline-none data-[state=closed]:animate-dialog-out',
        position?.glide && 'transition-[translate] duration-[var(--dur-base)] ease-[var(--ease-out-quint)]')}
      style={{ translate: `${position?.left ?? 16}px ${position?.top ?? 72}px` }}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-1 text-xs font-medium text-fg-muted"><D.Title className="text-xs">Workspace tour</D.Title><span className="ml-1 tabular-nums">{step + 1} of {tourStops.length}</span></div>
        <D.Close asChild><Button variant="ghost" size="icon-sm" aria-label="Skip tour"><X aria-hidden /></Button></D.Close>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h3 className="mt-2 text-base font-semibold">{stop.title}</h3>
        <D.Description className="mt-1 text-sm leading-relaxed text-fg-muted">{stop.text}</D.Description>
      </div>
      <div className="mt-4 flex justify-end gap-1.5">
        {step > 0 && <Button variant="ghost" onClick={() => tourStep(step - 1)}><ArrowLeft />Back</Button>}
        <Button variant="primary" onClick={() => last ? endTour() : tourStep(step + 1)}>{last ? 'Finish' : 'Next'}{last ? <Check /> : <ArrowRight />}</Button>
      </div>
    </D.Content>
  </D.Portal>
}

export function WorkspaceTour() {
  const step = useTour(s => s.step)
  // The last step stays on the card while it animates out after the tour ends.
  const [shown, setShown] = useState(step)
  if (step !== null && step !== shown) setShown(step)
  return <D.Root open={step !== null} onOpenChange={open => { if (!open) endTour() }}>
    {shown !== null && <TourCard step={step ?? shown} open={step !== null} />}
  </D.Root>
}
