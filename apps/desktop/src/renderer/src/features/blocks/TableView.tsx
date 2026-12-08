import { ViewerGrip } from '../../design/ViewerGrip'
import { useMemo, useState } from 'react'
import { cn, DataTable } from '../../design'
import { diffTables } from '../../lib/table'
import { rowRung } from '../../lib/status-ladder'
import { fmtTime } from '../../lib/time'
import type { BlockController } from './controller'
import { useBlocks } from './store'
import { parserSource } from '@netaira/parsers/match'

/**
 * Parsed show output as a table, docked over the lower part of the terminal pane (design/DataTable:
 * sort, filter, columns, CSV/TSV), plus what changed since the previous run of the same command on
 * this session. Keyboard: / filters, Esc clears the filter, then closes back to the terminal.
 */
export function TableView({ ctl }: { ctl: BlockController }): React.JSX.Element | null {
  const tabId = ctl.tabId
  const blockId = useBlocks((s) => s.table[tabId] ?? null)
  const parsed = useBlocks((s) => (blockId == null ? undefined : s.parsed[tabId]?.[blockId]))
  const block = ctl.byId(blockId)
  const [showChanges, setShowChanges] = useState(true)
  const diff = useMemo(() => (parsed?.prev ? diffTables(parsed.prev.result, parsed.result) : undefined), [parsed])

  if (!parsed || !block) return null
  const { result } = parsed
  const close = () => {
    useBlocks.getState().openTable(tabId, null)
    ctl.term.focus()
  }
  const changes = diff?.comparable ? diff.status.filter((s) => s !== 'same').length + diff.removed.length : 0
  const since = parsed.prev ? fmtTime(parsed.prev.at, true) : ''
  // Nothing changed: plain text, nothing to press (round 3); changes get the toggle.
  const extra = diff?.comparable && !changes ? (
    <span data-table-changes="none" className="min-w-0 shrink truncate whitespace-nowrap px-2 text-2xs text-fg-subtle">
      No changes<span className="hidden @[480px]/table:inline"> since {since}</span>
    </span>
  ) : diff?.comparable ? (
    <button
      type="button"
      aria-pressed={showChanges}
      aria-label={changes ? `${changes} change${changes === 1 ? '' : 's'} since ${since}` : `No changes since ${since}`}
      onClick={() => setShowChanges(!showChanges)}
      className={cn(
        'flex h-6 min-w-0 shrink items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-2xs transition-colors duration-[var(--dur-fast)]',
        showChanges ? 'bg-warn-soft text-warn' : 'text-fg-subtle hover:bg-hover hover:text-fg'
      )}
    >
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', changes ? 'bg-warn' : 'bg-ok')} />
      <span className="truncate">
        {changes ? `${changes} change${changes === 1 ? '' : 's'}` : 'No changes'}
        <span className="hidden @[480px]/table:inline"> since {since}</span>
      </span>
    </button>
  ) : undefined

  return (
    <div data-table-drawer className="table-drawer absolute inset-x-0 bottom-0 z-20 flex min-h-0 flex-col border-t border-line-strong bg-surface shadow-overlay animate-evidence-in">
      <ViewerGrip onClose={close} />
      <DataTable
        label={`Table: ${block.command}`}
        testId="block-table"
        headers={result.headers}
        rows={result.rows}
        title={block.command}
        extra={extra}
        diff={showChanges ? diff : undefined}
        source={parserSource(result.template)}
        onClose={close}
        autoFocusFilter
        resetKey={blockId}
        tone={rowRung}
        className="flex-1"
      />
    </div>
  )
}
