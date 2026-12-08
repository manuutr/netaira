/**
 * The change window clock (E6), pure parts: when to decide, and in which colour. The window is a
 * reminder only (features/terminal/change-window.ts keeps it per tab); nothing here blocks anything.
 */
export interface ChangeWindow {
  /** Epoch ms the window ends. */
  end: number
  /** How long a rollback takes, in minutes. */
  rollbackMin: number
}

/** Warn this long before the decide-by time. */
export const WARN_BEFORE_MS = 10 * 60_000

export const decideBy = (w: ChangeWindow): number => w.end - w.rollbackMin * 60_000

export type WindowTone = 'neutral' | 'warn' | 'danger'

export function windowTone(w: ChangeWindow, now: number): WindowTone {
  const at = decideBy(w)
  return now >= at ? 'danger' : now >= at - WARN_BEFORE_MS ? 'warn' : 'neutral'
}

/**
 * "21:30" as the next time the clock reads it: today, or tomorrow when that time has passed (a
 * window that crosses midnight). Null for anything that is not HH:MM.
 */
export function windowEnd(hhmm: string, now: number): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  const d = new Date(now)
  d.setHours(h, min, 0, 0)
  if (d.getTime() <= now) d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** Rollback time in whole minutes, 0 to 24 h; null otherwise. */
export function rollbackMinutes(text: string): number | null {
  if (!/^\d{1,4}$/.test(text.trim())) return null
  const n = Number(text.trim())
  return n <= 24 * 60 ? n : null
}
