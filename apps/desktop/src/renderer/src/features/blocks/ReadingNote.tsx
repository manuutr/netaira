import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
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

let measureCtx: CanvasRenderingContext2D | null | undefined
/** A finding's width in the note's face (text-xs, the UI font): an estimate, checked after layout. */
function textWidth(text: string): number {
  if (measureCtx === undefined) {
    measureCtx = document.createElement('canvas').getContext('2d')
    const root = getComputedStyle(document.documentElement)
    const size = 0.75 * (parseFloat(root.fontSize) || 16)
    if (measureCtx) measureCtx.font = `${size}px ${root.getPropertyValue('--font-ui').trim() || getComputedStyle(document.body).fontFamily}`
  }
  return measureCtx ? measureCtx.measureText(text).width : text.length * 6.5
}

/**
 * Traceroute and ping reading (engineer-daily-gaps E3): a quiet note on the right of the block's
 * first output rows, one sentence per finding, right-aligned with the block toolbar. It shows for
 * the hovered or picked block, else for the latest block, so a trace that just finished is read
 * without a hover. One node per terminal. It never covers output text (reading-place.ts): a long
 * sentence wraps, and the note moves down to rows with room. The pointer passes through it to
 * the terminal, so hover and selection work as without it. Ask Aira stays on the toolbar.
 */
export function ReadingNote({ ctl, activeId }: { ctl: BlockController; activeId: number | null }): React.JSX.Element | null {
  const tabId = ctl.tabId
  const readings = useBlocks((s) => s.readings[tabId])
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => ctl.onChange(redraw), [ctl])
  const ref = useRef<HTMLDivElement>(null)
  /** Rows the rendered note needed beyond the estimate, for one block. */
  const [extra, setExtra] = useState<{ id: number; rows: number }>({ id: -1, rows: 0 })

  const active = activeId !== null && readings?.[activeId] ? ctl.byId(activeId) : undefined
  const last = latest(ctl)
  const block = active ?? (last && readings?.[last.id] ? last : undefined)
  const reading = block ? readings?.[block.id] : undefined
  useFollowGrid(ctl.term, !!reading)

  const c = block && reading && !block.end.isDisposed ? cell(ctl.term) : null
  const screen = ctl.term.element?.querySelector<HTMLElement>('.xterm-screen')
  const host = ctl.term.element?.parentElement
  let at: ReturnType<typeof placeNote> = null
  if (block && reading && c && screen && host) {
    const buffer = ctl.term.buffer.active
    const ox = screen.getBoundingClientRect().left - host.getBoundingClientRect().left
    const oy = screen.getBoundingClientRect().top - host.getBoundingClientRect().top
    const cmdRows = Math.max(1, Math.ceil((block.prompt + block.command).length / Math.max(1, ctl.term.cols)))
    const firstOutput = block.start.line + cmdRows
    // The block's own toolbar shows while it is hovered or picked: start below it.
    const from = block.id === activeId ? Math.max(firstOutput, rowBelowToolbar(block.start.line, cmdRows, buffer.viewportY, c.h, TOOLBAR_H + 2)) : firstOutput
    at = placeNote(
      { left: ox, top: host.offsetTop + oy, cellW: c.w, cellH: c.h, width: host.clientWidth, viewportY: buffer.viewportY, rows: ctl.term.rows },
      from,
      block.end.line - 1,
      reading.findings.map((f) => textWidth(f.text)),
      (y) => buffer.getLine(y)?.translateToString(true).length ?? 0,
      extra.id === block.id ? extra.rows : 0
    )
  }

  // The estimate was short (a word break, a fallback font): reserve the rows the note really takes.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !at || !c || !block) return
    const over = Math.ceil((el.offsetHeight - 1) / c.h) - at.rows
    if (over > 0) setExtra((e) => ({ id: block.id, rows: Math.min(8, (e.id === block.id ? e.rows : 0) + over) }))
  })

  if (!block || !reading || !at || !c) return null
  const label = reading.kind === 'ping' ? 'Ping reading' : 'Traceroute reading'
  return (
    <div
      ref={ref}
      role="note"
      aria-label={`${label}: ${block.command}`}
      data-testid="block-reading"
      data-block-id={block.id}
      // A hint over the terminal: the overlay surface with its one edge (e3), as the toolbar.
      className="pointer-events-none absolute z-[5] flex flex-col rounded-md bg-overlay px-2 text-xs text-fg-muted shadow-e3 animate-fade-in"
      style={{ top: at.top, right: at.right, maxWidth: at.width }}
    >
      {reading.findings.map((f, i) => (
        <p key={i} data-kind={f.kind} data-tone={f.tone} className="flex items-start gap-1.5" style={{ lineHeight: `${c.h}px` }}>
          <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', DOT[f.tone])} style={{ marginTop: (c.h - 6) / 2 }} />
          <span>{f.text}</span>
        </p>
      ))}
    </div>
  )
}
