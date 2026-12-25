/**
 * Toast discipline: every toast in the renderer goes through here (test/ux.test.ts forbids
 * importing the toast queue anywhere else but here and the GlassToaster in main.tsx).
 *
 * - Dedupe: the same message (kind + title + description) reuses one toast id, so a repeat
 *   refreshes the toast already on screen instead of stacking a copy (the queue updates by id).
 * - Cap: at most MAX_VISIBLE toasts are on screen (the GlassToaster in main.tsx); older ones queue.
 * - Time to read it (`readingTime`): 4 s for a few words, longer for more, 8 s at least for an error or
 *   anything with a button. An error with a button stays until dismissed.
 *
 * What does not get a toast: things the UI already shows where the user is looking (a dialog that
 * closes on Save, a row that changes, a status dot, a tab glyph). Use the surface, not a toast.
 *
 * The queue is the Liquid Glass kit's (components/liquid-glass/glass-toast). Callers keep the call
 * shapes they had: `action` / `cancel` take `onClick`, `onAutoClose` runs when the timer ends it and
 * `onDismiss` when anything else closes it but its action.
 */
import type { ReactNode } from 'react'
import { toast as queue } from '../components/liquid-glass/glass-toast'

export const MAX_VISIBLE = 3

type Kind = 'default' | 'success' | 'error' | 'info' | 'warning' | 'loading'
type Title = string | ReactNode

export interface ToastOptions {
  id?: string
  description?: ReactNode
  /** ms; Infinity keeps it until dismissed. Default: `readingTime` (a loading toast: until dismissed). */
  duration?: number
  action?: { label: ReactNode; onClick: () => unknown }
  cancel?: { label: ReactNode; onClick?: () => unknown }
  /** The timer ended it. */
  onAutoClose?: () => void
  /** Closed by the user (corner, swipe, Escape, cancel) or `toast.dismiss`; not by its action. */
  onDismiss?: () => void
}

const text = (x: unknown): string => (typeof x === 'string' ? x : typeof x === 'number' ? String(x) : '')

/** The id a message gets: the same kind, title and description always map to the same id. */
export function toastId(kind: Kind, title: unknown, description?: unknown): string | undefined {
  const t = text(title)
  // A non-text title (a React node) can't be compared: no dedupe for it.
  if (!t) return undefined
  return `hop:${kind}:${t}\u0000${text(description)}`
}

/**
 * How long a message stays, ms: about 15 characters a second after a moment to notice it, 4 to 15 s.
 * The clock stops while the pointer or the keyboard is on it (the kit's own rule).
 */
export function readingTime(kind: Kind, title: unknown, description?: unknown, action = false): number {
  if (kind === 'loading' || (kind === 'error' && action)) return Infinity
  const least = kind === 'error' || action ? 8000 : 4000
  return Math.min(15_000, Math.max(least, 2000 + (text(title).length + text(description).length) * 65))
}

const show =
  (kind: Kind) =>
  (title: Title, opts: ToastOptions = {}): string => {
    // A loading toast stays until it is updated or dismissed (the queue's own default for it).
    const { id = toastId(kind, title, opts.description), action, cancel, onAutoClose, onDismiss, description } = opts
    const duration = opts.duration ?? readingTime(kind, title, description, !!action)
    return queue({
      ...(id ? { id } : {}),
      type: kind,
      title,
      description,
      duration,
      ...(action ? { action: { label: action.label, onAction: () => void action.onClick() } } : {}),
      ...(cancel ? { cancel: { label: cancel.label, onCancel: () => void cancel.onClick?.() } } : {}),
      ...(onAutoClose || onDismiss
        ? { onDismiss: ({ reason }: { reason: string }) => (reason === 'timeout' ? onAutoClose?.() : reason !== 'action' ? onDismiss?.() : undefined) }
        : {})
    } as Parameters<typeof queue>[0])
  }

/** The toast call shapes the app has always used (`toast(…)`, `toast.success(…)`, …), with dedupe. */
export const toast = Object.assign(show('default'), {
  success: show('success'),
  error: show('error'),
  info: show('info'),
  warning: show('warning'),
  loading: show('loading'),
  message: show('default'),
  dismiss: (id?: string | number) => queue.dismiss(id === undefined ? undefined : String(id))
})
