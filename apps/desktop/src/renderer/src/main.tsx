import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
      {/* Themed in one place: sonner's own description and icon colours ignore the app theme. The surface,
          ring, radius, padding and motion durations live in styles.css (Sonner's injected sheet needs the
          higher specificity). The offset clears the status bar and the AI composer. */}
      {/* A toast's action (Undo, Reopen) stays clickable over an open dialog: a modal dialog turns off
          pointer events outside itself and closes on a press outside, so the toasts opt back in and keep
          that press to themselves. */}
      {/* #toast-region: lib/toast-avoid watches only this subtree to keep toasts off open popovers and dialogs. */}
      <div id="toast-region" className="contents" style={{ pointerEvents: 'auto' }} onPointerDown={(e) => e.stopPropagation()}>
        <Toaster
          position="bottom-right"
          swipeDirections={['right', 'left', 'bottom']}
          // Toast discipline (lib/notify.ts): three at most; older ones wait their turn.
          visibleToasts={MAX_VISIBLE}
          offset={{ bottom: 84, right: 16 }}
          toastOptions={{
            classNames: {
              toast: '!font-sans !text-sm',
              title: '!font-medium',
              description: '!text-fg-muted !text-xs',
              actionButton: '!bg-accent !text-accent-fg',
              cancelButton: '!bg-active !text-fg',
              success: '[&_[data-icon]]:!text-ok',
              error: '[&_[data-icon]]:!text-danger',
              warning: '[&_[data-icon]]:!text-warn',
              info: '[&_[data-icon]]:!text-accent'
            }
          }}
        />
      </div>
    </TooltipProvider>
  </StrictMode>
)
