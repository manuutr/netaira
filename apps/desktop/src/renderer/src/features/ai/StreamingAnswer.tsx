import { useEffect, useRef, useState } from 'react'
import { Markdown } from './Markdown'
import { streamingText } from './markdown-parse'

/**
 * A reply while it streams, drawn as the finished answer is (Markdown.tsx), so the end of the run
 * moves no line. Repaints in short batches; the blocks above the one being written keep their DOM
 * (keys by position), so earlier text stays still and selectable. A half-typed marker at the tail
 * waits for its closer (streamingText). No quote links or Send to terminal until it is complete.
 */
export function StreamingAnswer({ text }: { text: string }) {
  const [shown, setShown] = useState(text)
  const lastPaint = useRef(0)
  useEffect(() => {
    const paint = () => {
      lastPaint.current = performance.now()
      setShown(text)
    }
    const remaining = 32 - (performance.now() - lastPaint.current)
    if (remaining <= 0) { paint(); return }
    const timer = setTimeout(paint, remaining)
    return () => clearTimeout(timer)
  }, [text])
  return <Markdown text={streamingText(shown)} />
}
