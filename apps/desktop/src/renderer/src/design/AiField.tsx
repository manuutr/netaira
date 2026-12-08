import { cn } from './cn'

/**
 * AiField: the place an answer is forming. A halftone field of dots in the AI hues, with a soft
 * band of light drifting across it, that fills a reserved, empty answer slot while the model
 * works (styles/ai-glass.css, "Field"). It has no words: the status line under it says what is
 * happening. Unmount it when the first words arrive.
 * Decorative only: hidden from assistive tech, never takes the pointer. Reduced motion: a still
 * field. High contrast: nothing.
 */
export function AiField({ className, testId }: { className?: string; testId?: string }): React.JSX.Element {
  return (
    <span aria-hidden data-ai-field="" data-testid={testId} className={cn('ai-field', className)}>
      <i className="ai-field-hue" />
      <i className="ai-field-shade" />
    </span>
  )
}
