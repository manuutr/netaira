// First: the Liquid Glass kit may only take WebGL2 on a hardware GPU (design/glass-gpu.ts).
import './design/glass-gpu'
import { StrictMode, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { GlassToast, GlassToastAction, GlassToastClose, GlassToastDescription, GlassToastTitle, GlassToaster } from './components/liquid-glass/glass-toast'
import { TooltipProvider } from './design'
import { App } from './App'
import { ErrorBoundary } from './ErrorBoundary'
import { applyMotion, applyTheme, getThemePref } from './design/theme'
import { MAX_VISIBLE } from './lib/notify'
import { installFlushHandler } from './lib/save-queue'
import { startCitedRows } from './features/ai/cited-rows'
import { installExitFrom } from './design/exit-from'
import './styles.css'

applyMotion(localStorage.getItem('hopline.reduceMotion') === 'true')
applyTheme(getThemePref(), false)
// Answer main's "save scrollback now" at once, even with no terminal open (window close, quit).
installFlushHandler()
// Aira's answers point at their evidence: the terminal rows they name get a quiet tint.
startCitedRows()
// Overlays closed mid-entrance leave from where they are drawn.
installExitFrom()

/**
 * The app's toasts: the Liquid Glass toaster, bottom right, clear of the status bar and the AI
 * composer (16 px from the edge, 84 px up). Each toast says its type in the app's colours and, when
 * it times out, shows its clock along its foot (paused while the pointer or focus is on the stack).
 *
 * A toast's action (Undo, Reopen) stays clickable over an open dialog: a modal dialog turns off
 * pointer events outside itself and closes on a press outside, so the toasts opt back in and keep
 * that press to themselves. The region is rendered into #toast-region for that (and lib/toast-avoid
 * watches only this subtree to keep toasts off open popovers and dialogs). `aria-live="off"` keeps it
 * out of what a modal dialog hides from screen readers (Radix spares live regions): an Undo stays
 * reachable. It is no live region itself; the toaster announces each toast.
 */
const watchMotion = (cb: () => void): (() => void) => {
  const o = new MutationObserver(cb)
  o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reduce-motion'] })
  return () => o.disconnect()
}
const reduceMotion = (): boolean => document.documentElement.hasAttribute('data-reduce-motion')

function AppToaster(): React.JSX.Element {
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  // Settings → Reduce motion keeps the page still as a toast arrives (the kit itself follows only the OS setting).
  const still = useSyncExternalStore(watchMotion, reduceMotion)
  return (
    <div id="toast-region" ref={setHost} aria-live="off" className="contents" style={{ pointerEvents: 'auto' }} onPointerDown={(e) => e.stopPropagation()}>
      {host && (
        <GlassToaster container={host} side="bottom" align="end" offset={16} maxVisible={MAX_VISIBLE} gather={!still} className="mb-[68px]">
          {(t) => {
            const timed = Number.isFinite(t.duration) && t.type !== 'loading'
            return (
              <GlassToast className="text-sm data-[type=success]:[&>div>svg]:text-ok data-[type=error]:[&>div>svg]:text-danger data-[type=warning]:[&>div>svg]:text-warn data-[type=info]:[&>div>svg]:text-accent">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
                  <GlassToastTitle className="font-medium" />
                  <GlassToastDescription className="text-xs" />
                </div>
                {t.cancel && <GlassToastClose action={t.cancel.onCancel}>{t.cancel.label}</GlassToastClose>}
                <GlassToastAction />
                {timed && <span key={t.version} aria-hidden className="toast-clock" style={{ '--toast-time': `${t.duration}ms` } as React.CSSProperties} />}
              </GlassToast>
            )
          }}
        </GlassToaster>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
      <AppToaster />
    </TooltipProvider>
  </StrictMode>
)
