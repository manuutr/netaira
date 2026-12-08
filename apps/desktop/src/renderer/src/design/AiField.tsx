import { cn } from './cn'

/** Line widths of the forming paragraph: long, long, a little shorter, a last short line. */
const LINES = ['100%', '94%', '82%', '46%']

/**
 * Where an answer is forming: a few halftone lines in the AI hues, shaped like the paragraph about
 * to arrive, with light passing along them (styles/ai-glass.css, "Field"). Decorative: the status
 * line next to it is the run status.
 */
export function AiField({ className, testId, lines = LINES }: { className?: string; testId?: string; lines?: string[] }): React.JSX.Element {
  return (
    <span aria-hidden data-ai-field="" data-testid={testId} className={cn('ai-field', className)}>
      {lines.map((w, i) => (
        <i key={i} className="ai-field-line" style={{ '--w': w, '--i': i } as React.CSSProperties} />
      ))}
    </span>
  )
}
