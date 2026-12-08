import { ArrowDown } from 'lucide-react'
import { Presence } from '../../design'

/**
 * "Jump to latest": while the reader is scrolled up and something new arrived below
 * (useStickToBottom's `behind`). The last child of the log, held at its bottom edge (sticky, no
 * height of its own), so it never moves the lines being read. Rises in on the smooth spring, fades
 * out in 120 ms; gone once the reader is back at the bottom. A keyboard press goes on to the
 * question field, since the button itself leaves.
 */
export function JumpToLatest({ show, onJump }: { show: boolean; onJump: () => void }): React.JSX.Element {
  return (
    <Presence show={show} className="pointer-events-none sticky bottom-2 z-10 flex h-0 items-end justify-center">
      <button
        type="button"
        data-testid="jump-to-latest"
        onClick={(e) => {
          const keyboard = e.detail === 0
          const field = e.currentTarget.closest('[role=log]')?.parentElement?.querySelector<HTMLTextAreaElement>('textarea')
          onJump()
          if (keyboard) field?.focus({ preventScroll: true })
        }}
        className="hop-press pointer-events-auto inline-flex shrink-0 h-7 items-center gap-1 rounded-full bg-overlay px-2.5 text-xs text-fg-muted shadow-overlay transition-colors duration-[var(--dur-fast)] hover:text-fg"
      >
        <ArrowDown aria-hidden className="size-3.5" />
        Jump to latest
      </button>
    </Presence>
  )
}
