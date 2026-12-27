import { useEffect, useState } from 'react'

/** True while open and a moment after, for the exit fade: what is closed must not keep working. */
export function useLingering(open: boolean, ms = 500): boolean {
  const [kept, setKept] = useState(open)
  useEffect(() => {
    if (open) {
      setKept(true)
      return
    }
    const t = setTimeout(() => setKept(false), ms)
    return () => clearTimeout(t)
  }, [open, ms])
  return open || kept
}
