/**
 * Why a connection failed, for a place that already names the session: "Connection refused", not
 * "core-sw1 (10.0.0.1:22): connection refused". Only this session's own name and address go: when a
 * jump host is the one that failed, its name stays, because it is the news.
 * A quick connect puts who it signs in as before the address ("admin@10.0.0.1:22: …"): that goes too.
 */
export function failureReason(detail: string | undefined, at: { name?: string; host?: string; port?: number | null }): string {
  let why = (detail ?? '').trim()
  const { name, host } = at
  const port = at.port ? String(at.port) : '\\d+'
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const own = [name && host && `${esc(name)} \\(${esc(host)}:${port}\\)`, name && `${esc(name)}(?::${port})?`, host && `(?:[^\\s@]+@)?\\[?${esc(host)}\\]?(?::${port})?`].filter(Boolean)
  if (own.length) why = why.replace(new RegExp(`^(?:${own.join('|')}): `), '')
  // "jump1 (10.0.0.9:22): …" starts with a name: it keeps its own case.
  return /^[a-z][a-z-]*(?: |$)(?!\(|via )/.test(why) ? why[0]!.toUpperCase() + why.slice(1) : why
}

/** The connect steps ended in a live session (session-host/tab.ts), so what followed is a lost connection, not a failed one. */
export const wasConnected = (steps: readonly string[]): boolean => /^(Authenticated as |Port open$|Connected$)/.test(steps.at(-1) ?? '')
