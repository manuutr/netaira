import { useCallback, useRef, useState } from 'react'
import { Button, Popover, PopoverAnchor, PopoverContent } from '../../design'
import { notifyError } from '../../lib/connect'
import { toast } from '../../lib/notify'
import { READ_ONLY_OFF, READ_ONLY_ON } from '../../lib/read-only'
import { useUi } from '../../store'
import { useLocks, useTrust } from '../trust/store'

/**
 * The read-only mode's one flow (UX audit F01), used by the status bar, the one read-only control (G10); the assistant panel shows the state as Aira's lock.
 * Tightening (back to read-only) is one click and a toast. Loosening asks first, in a popover
 * anchored to the control that was clicked. `aiReadOnly` itself is unchanged: main still enforces
 * it, and a policy lock (`locks.readOnly`) still wins over every click.
 */
export const READ_ONLY_COPY = {
  label: 'Aira can propose changes',
  title: 'Let Aira propose changes?',
  body: 'Every change still waits for your approval and is logged with your name.',
  allow: 'Allow changes',
  keep: 'Keep read-only',
  tightened: 'Aira is read-only. She can read and explain, not change.'
} as const

const TIGHTENED_TOAST = 'read-only-tightened'

/**
 * The state words the status bar shows (never cut). ENGINEER-NATIVE P1-1: read-only names its scope
 * (Aira and everything else Netaira sends for you, see the tooltip), so a green "Read-only" can't be
 * read as the device session's own mode while the prompt says (config)#.
 */
export const readOnlyStateText = (readOnly: boolean): string => (readOnly ? 'Aira read-only' : 'Changes allowed')

export interface ReadOnlyToggle {
  /** The saved mode (read-only until settings load). */
  readOnly: boolean
  /** Turned on by the team policy: no click changes it. */
  locked: boolean
  /** The "Let the assistant propose changes?" popover is open on this control. */
  confirming: boolean
  /** What a click does: tighten at once, or open the confirm. A no-op under the policy lock. */
  toggle: () => void
  /** The confirm's primary action: changes allowed (re-checks the lock). */
  allow: () => Promise<void>
  /** Close the confirm and stay read-only. */
  keep: () => void
  /** The tooltip for the control: the state and what it covers. */
  hint: string
}

async function save(readOnly: boolean): Promise<void> {
  const ui = useUi.getState()
  ui.setSettings(await window.netaira.settings.update({ aiReadOnly: readOnly }))
}

/**
 * Read-only mode as a switch with the shared confirm. One per control: render the control inside
 * `<ReadOnlyConfirm state={…}>` so the confirm anchors to it.
 *
 * ```tsx
 * const ro = useReadOnlyToggle()
 * <ReadOnlyConfirm state={ro}><button role="switch" aria-checked={!ro.readOnly} onClick={ro.toggle}>…</button></ReadOnlyConfirm>
 * ```
 */
export function useReadOnlyToggle(): ReadOnlyToggle {
  const readOnly = useUi((s) => s.settings?.aiReadOnly ?? true)
  const loaded = useUi((s) => !!s.settings)
  const locked = useLocks().readOnly
  const [confirming, setConfirming] = useState(false)
  const toggle = useCallback(() => {
    if (!loaded || locked) return
    if (readOnly) {
      // G10: the "read-only" toast never sits over its own confirm.
      toast.dismiss(TIGHTENED_TOAST)
      return setConfirming((c) => !c)
    }
    setConfirming(false)
    // Explicit values only (never `!current`): a double click can't flip it back.
    void save(true).then(() => toast(READ_ONLY_COPY.tightened, { id: TIGHTENED_TOAST }), (e) => notifyError('Read-only mode did not change', e))
  }, [loaded, locked, readOnly])
  const allow = useCallback(async () => {
    setConfirming(false)
    // The policy may have turned it on while the popover was open.
    if (useTrust.getState().policy.locks.readOnly) return
    await save(false).catch((e) => notifyError('Read-only mode did not change', e))
  }, [])
  const keep = useCallback(() => setConfirming(false), [])
  const hint = locked ? `${READ_ONLY_ON} Managed by policy: your administrator turned it on.` : readOnly ? READ_ONLY_ON : READ_ONLY_OFF
  return { readOnly, locked, confirming, toggle, allow, keep, hint }
}

/**
 * The anchored confirm around a read-only control (the child is the anchor, not a trigger: a click
 * that tightens must not open it). Focus starts on "Keep read-only".
 */
export function ReadOnlyConfirm({
  state,
  children,
  side = 'bottom',
  align = 'end'
}: {
  state: ReadOnlyToggle
  children: React.ReactNode
  side?: 'top' | 'bottom'
  align?: 'start' | 'center' | 'end'
}): React.JSX.Element {
  const anchor = useRef<HTMLSpanElement>(null)
  const keepBtn = useRef<HTMLButtonElement>(null)
  return (
    <Popover open={state.confirming} onOpenChange={(o) => !o && state.keep()}>
      <PopoverAnchor asChild>
        <span ref={anchor} className="inline-flex min-w-0 shrink-0">
          {children}
        </span>
      </PopoverAnchor>
      <PopoverContent
        side={side}
        align={align}
        role="alertdialog"
        aria-labelledby="read-only-confirm-title"
        aria-describedby="read-only-confirm-body"
        data-testid="read-only-confirm"
        className="w-72 space-y-1.5"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          keepBtn.current?.focus()
        }}
        // Back to the control: the anchor is no Radix trigger, so the focus fell to the page.
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (document.activeElement === document.body) anchor.current?.querySelector('button')?.focus()
        }}
        // A click on the control itself toggles it closed (not dismiss, then reopen).
        onInteractOutside={(e) => anchor.current?.contains(e.target as Node) && e.preventDefault()}
      >
        {/* A popover title: sm semibold (dialogs take base; tokens.css, "Type"). */}
        <h2 id="read-only-confirm-title" className="text-sm font-semibold text-fg">
          {READ_ONLY_COPY.title}
        </h2>
        <p id="read-only-confirm-body" className="text-xs leading-relaxed text-fg-muted">
          {READ_ONLY_COPY.body}
        </p>
        <div className="flex justify-end gap-1.5 pt-1.5">
          <Button ref={keepBtn} size="sm" onClick={state.keep}>
            {READ_ONLY_COPY.keep}
          </Button>
          <Button size="sm" variant="primary" onClick={() => void state.allow()}>
            {READ_ONLY_COPY.allow}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
