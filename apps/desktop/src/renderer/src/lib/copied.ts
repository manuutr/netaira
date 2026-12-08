import { useEffect, useState } from 'react'

/**
 * "It worked", where the click was: true for `ms` after `mark()`, then false again. A Copy button
 * swaps its icon for a check (`.hop-swap`) while it is true, instead of a toast across the window.
 * Marking again restarts the hold.
 */
export function useCopied(ms = 1200): [boolean, () => void] {
  const [at, setAt] = useState(0)
  useEffect(() => {
    if (!at) return
    const timer = setTimeout(() => setAt(0), ms)
    return () => clearTimeout(timer)
  }, [at, ms])
  return [at > 0, () => setAt(Date.now())]
}
