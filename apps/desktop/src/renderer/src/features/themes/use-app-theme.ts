import { useSyncExternalStore } from 'react'
import { getTheme, type Theme } from '../../design/theme'

function subscribe(update: () => void): () => void {
  window.addEventListener('netaira:theme', update)
  return () => window.removeEventListener('netaira:theme', update)
}

/** The app theme on screen. Anything that draws with `terminalTheme()` calls it, to redraw when the theme changes. */
export const useAppTheme = (): Theme => useSyncExternalStore(subscribe, getTheme)
