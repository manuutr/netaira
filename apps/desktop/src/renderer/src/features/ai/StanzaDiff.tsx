import { ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { cn } from '../../design'
import { DiffView } from '../backups/DiffView'
import type { Entry } from './store'
import { stanzaDiffs } from './stanza-diff'

type ProposalEntry = Extract<Entry, { kind: 'proposal' }>

/** Monaco's line height in DiffView (12.5 px type on 19 px lines). */
const LINE = 19

/**
 * G3: the change against the running config, before the lines you tick. One inline diff per
 * interface stanza, collapsed to that stanza: what the device has now (read by main, guarded and
 * redacted) and what it should look like after the ticked lines (a prediction, labelled so). The
 * diff opens with the card and can be folded; Monaco is mounted only while it is open.
 * When main could not read the config, the card says so in one line and the plain lines below stay.
 */
export function StanzaDiff({ e, ticked, platform }: { e: ProposalEntry; ticked: readonly boolean[]; platform: string }): React.JSX.Element | null {
  // Open while the card waits for a decision; a decided card keeps it folded (one Monaco less).
  const [open, setOpen] = useState(e.state === 'pending')
  const current = e.current
  const diffs = useMemo(() => (current && 'stanzas' in current ? stanzaDiffs(current.stanzas, e.commands, e.groups, ticked) : []), [current, e.commands, e.groups, ticked])
  if (!current || e.exec) return null
  if ('error' in current)
    return (
      <div data-testid="stanza-unreadable" className="px-3 pt-2 text-xs text-fg-muted">
        Couldn't read the current config. The lines below are the whole change.
      </div>
    )
  if (!diffs.length) return null
  return (
    <div data-testid="stanza-diff" className="px-3 pt-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mb-1 flex items-start gap-1 text-left text-xs font-medium text-fg-muted transition-colors duration-[var(--dur-fast)] hover:text-fg">
        <ChevronRight aria-hidden className={cn('mt-px size-3.5 shrink-0 transition-transform duration-[var(--dur-chevron)]', open && 'rotate-90')} />
        {/* One line of text, so a narrow card wraps it as one. */}
        <span>
          Before and after <span className="font-normal text-fg-subtle">· running config, after predicted</span>
        </span>
      </button>
      {open &&
        diffs.map((d) => {
          const added = d.after.filter((l) => !d.before.includes(l)).length
          return <StanzaView key={d.head} head={d.head} changed={d.changed} before={d.before} after={d.after} rows={Math.max(3, d.before.length + added)} platform={platform} />
        })}
    </div>
  )
}

/**
 * One stanza's diff. Long lines wrap (P0, 2026-12-06: "ip address 10.0.0.1 255.255.255.25" was cut
 * at the card's edge), so the view grows to Monaco's content height, up to 480 px, from a first
 * guess of one row per line.
 */
function StanzaView({ head, changed, before, after, rows, platform }: { head: string; changed: number; before: string[]; after: string[]; rows: number; platform: string }): React.JSX.Element {
  const [content, setContent] = useState(0)
  const height = Math.min(480, (content || rows * LINE) + 8)
  return (
    <div data-testid="stanza-diff-view" data-changed={changed} className="mb-1.5 overflow-hidden rounded-md border border-line bg-term" style={{ height }}>
      <DiffView original={{ text: before.join('\n'), platform }} modified={{ text: after.join('\n'), platform }} sideBySide={false} collapseUnchanged wrap onHeight={setContent} onChanges={() => {}} labels={[`${head}, running config`, `${head}, after the change (predicted)`]} />
    </div>
  )
}
