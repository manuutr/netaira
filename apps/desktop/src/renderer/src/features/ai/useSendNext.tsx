import { useEffect, useRef, useState } from 'react'

/**
 * Enter while Aira is still working: the question goes on its own once she is done. It stays
 * in the box until then, so nothing is hidden: typing again or Esc takes it back. A run that was
 * stopped or failed sends nothing (the next question may no longer make sense), nor does leaving the
 * conversation: the draft is simply still there.
 */
export function useSendNext({ running, draft, mark, send }: {
  running: boolean
  draft: string
  /** What identifies the last run that ended well: a new value when the run ends means this one did, undefined or the same that it failed or was stopped. */
  mark: () => unknown
  send: () => void
}): { queued: boolean; queue: () => void; unqueue: () => void } {
  const [waiting, setWaiting] = useState<{ draft: string; mark: unknown } | null>(null)
  const latest = useRef({ mark, send })
  latest.current = { mark, send }
  const queued = !!waiting && waiting.draft === draft
  useEffect(() => {
    if (!waiting || (running && queued)) return
    setWaiting(null)
    const now = latest.current.mark()
    if (queued && now !== undefined && now !== waiting.mark) latest.current.send()
  }, [running, waiting, queued])
  return { queued, queue: () => setWaiting({ draft, mark: latest.current.mark() }), unqueue: () => setWaiting(null) }
}

/** The line under the box while a question waits. */
export function SendNextNote({ queued }: { queued: boolean }): React.JSX.Element | null {
  if (!queued) return null
  return <p role="status" data-testid="send-next" className="mt-1 px-1.5 text-xs text-fg-muted">Sends when this finishes. Esc to hold it.</p>
}
