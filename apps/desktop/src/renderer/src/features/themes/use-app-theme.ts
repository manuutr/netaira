import { useSyncExternalStore } from 'react'
import type { Theme } from '../../design/theme'

function subscribe(update: () => void): () => void {
  window.addEventListener('netaira:theme', update)
  return () => window.removeEventListener('netaira:theme', update)
}

// What is painted, not the stored choice: that one changes before the page's classes do.
const painted = (): Theme => (document.documentElement.dataset.theme as Theme | undefined) ?? 'dark'

/** The app theme on screen. Anything that draws with `terminalTheme()` calls it, to redraw when the theme changes. */
export const useAppTheme = (): Theme => useSyncExternalStore(subscribe, painted)
