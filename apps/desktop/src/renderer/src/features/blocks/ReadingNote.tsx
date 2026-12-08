import { useEffect, useReducer } from 'react'
import type { ProbeFinding } from '@netaira/parsers/probe'
import { cn } from '../../design'
import { useFollowGrid } from '../inline/chip'
import type { Block } from '../../lib/blocks'
import { cell, TOOLBAR_H } from './BlockLayer'
import type { BlockController } from './controller'
import { placeNote, rowBelowToolbar } from './reading-place'
import { useBlocks } from './store'

/** Dot colour per ladder rung (literal classes, so Tailwind sees them). The words carry the meaning. */
const DOT: Record<ProbeFinding['tone'], string> = { ok: 'bg-ok', warn: 'bg-warn', danger: 'bg-danger', neutral: 'bg-neutral' }

/** The latest block still in the buffer. */
function latest(ctl: BlockController): Block | undefined {
  for (let i = ctl.blocks.length - 1; i >= 0; i--) if (!ctl.blocks[i]!.start.isDisposed) return ctl.blocks[i]
  return undefined
}

/**
 * Traceroute and ping reading (engineer-daily-gaps E3): a quiet note on the right of the block's
 * first output rows, one line per finding, right-aligned with the block toolbar. It shows for the
 * hovered or picked block, else for the latest block, so a trace that just finished is read
 * without a hover. One node per terminal; it never covers output text (reading-place.ts) and
 * takes no input. Ask Aira stays on the toolbar, as for any block.
 */
export function ReadingNote({ ctl, activeId }: { ctl: BlockController; activeId: number | null }): React.JSX.Element | null {
  const tabId = ctl.tabId
  const readings = useBlocks((s) => s.readings[tabId])
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => ctl.onChange(redraw), [ctl])

  const active = activeId !== null && readings?.[activeId] ? ctl.byId(activeId) : undefined
  const last = latest(ctl)
  const block = active ?? (last && readings?.[last.id] ? last : undefined)
  const reading = block ? readings?.[block.id] : undefined
  useFollowGrid(ctl.term, !!reading)
  if (!block || !reading || block.end.isDisposed) return null

  const c = cell(ctl.term)
  const screen = ctl.term.element?.querySelector<HTMLElement>('.xterm-screen')
  const host = ctl.term.element?.parentElement
  if (!c || !screen || !host) return null
  const buffer = ctl.term.buffer.active
  const ox = screen.getBoundingClientRect().left - host.getBoundingClientRect().left
  const oy = screen.getBoundingClientRect().top - host.getBoundingClientRect().top
  const cmdRows = Math.max(1, Math.ceil((block.prompt + block.command).length / Math.max(1, ctl.term.cols)))
  const firstOutput = block.start.line + cmdRows
  // The block's own toolbar shows while it is hovered or picked: start below it.
  const from = block.id === activeId ? Math.max(firstOutput, rowBelowToolbar(block.start.line, cmdRows, buffer.viewportY, c.h, TOOLBAR_H + 2)) : firstOutput
  const at = placeNote(
    { left: ox, top: host.offsetTop + oy, cellW: c.w, cellH: c.h, width: host.clientWidth, viewportY: buffer.viewportY, rows: ctl.term.rows },
    from,
    block.end.line - 1,
    reading.findings.length,
    (y) => buffer.getLine(y)?.translateToString(true).length ?? 0
  )
  if (!at) return null
  const label = reading.kind === 'ping' ? 'Ping reading' : 'Traceroute reading'
  return (
    <div
      role="note"
      aria-label={`${label}: ${block.command}`}
      data-testid="block-reading"
      data-block-id={block.id}
      // The UI's own surface (as the toolbar), so the text keeps its contrast over any terminal theme.
      className="absolute z-[5] flex flex-col rounded-md bg-overlay px-2 text-xs text-fg-muted ring-1 ring-line animate-fade-in"
      style={{ top: at.top, right: at.right, maxWidth: at.maxWidth }}
    >
      {reading.findings.map((f, i) => (
        <p
          key={i}
          data-kind={f.kind}
          data-tone={f.tone}
          title={f.text}
          className="flex max-w-full items-center gap-1.5"
          style={{ height: c.h, lineHeight: `${c.h}px` }}
        >
          <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', DOT[f.tone])} />
          <span className="truncate">{f.text}</span>
        </p>
      ))}
    </div>
  )
}
