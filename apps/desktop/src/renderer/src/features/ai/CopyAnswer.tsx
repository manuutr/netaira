import { Check, Copy } from 'lucide-react'
import { Button } from '../../design'
import { writeClipboard } from '../../lib/clipboard'
import { notifyError } from '../../lib/connect'
import { useCopied } from '../../lib/copied'

/** Copy the original Markdown, preserving line breaks and fenced commands. */
export function CopyAnswer({ text }: { text: string }) {
  const [copied, mark] = useCopied()
  return (
    <Button variant="ghost" size="sm" className="-ml-2" onClick={() => {
      void writeClipboard(text).then(mark).catch((err) => notifyError('Could not copy the answer', err))
    }}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copied ? 'Copied' : 'Copy answer'}</span>
    </Button>
  )
}
