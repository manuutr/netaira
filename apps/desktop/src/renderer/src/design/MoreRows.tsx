import { MAX_ROWS } from '../lib/session-rank'

/** Under a group that found more than it draws. */
export function MoreRows({ found }: { found: number }): React.JSX.Element | null {
  if (found <= MAX_ROWS) return null
  return <p className="px-2 py-1.5 text-xs text-fg-subtle">First {MAX_ROWS} of {found.toLocaleString('en-US')}. Type more to narrow the list.</p>
}
