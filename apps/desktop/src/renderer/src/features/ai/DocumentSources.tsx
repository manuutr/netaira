import type { DocumentSource } from '@shared/documents'
import { FileText } from 'lucide-react'
import { useState } from 'react'
import { Button, cn } from '../../design'
import { notifyError } from '../../lib/connect'
import { sourceLabel } from './sources'

/**
 * The document passages under an answer: one quiet chip per passage (its citation id, file,
 * innermost section and lines; the full path is its tooltip). A click shows the passage as it was
 * indexed, with Show in folder.
 */
export function DocumentSources({ sources, cited }: { sources: DocumentSource[]; cited: boolean }): React.JSX.Element | null {
  const [open, setOpen] = useState<string | null>(null)
  if (!sources.length) return null
  const shown = sources.find((s) => s.cite === open)
  return (
    <div data-testid="document-sources" className="space-y-1.5 animate-evidence-in">
      <div className="text-2xs font-medium text-fg-subtle">{cited ? 'Sources' : 'Found in your documents'}</div>
      <ul className="flex flex-wrap gap-1.5">
        {sources.map((s) => (
          <li key={s.cite}>
            <button
              type="button"
              data-source={s.cite}
              aria-expanded={open === s.cite}
              onClick={() => setOpen(open === s.cite ? null : s.cite)}
              title={sourceLabel(s)}
              className={cn(
                'flex h-6 max-w-72 items-center gap-1.5 rounded-md border border-line px-2 text-2xs text-fg-muted transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg active:bg-active',
                open === s.cite && 'bg-hover text-fg'
              )}
            >
              <span className="tabular-nums text-fg-subtle">{s.cite}</span>
              <FileText aria-hidden className="size-3 shrink-0" />
              <span className="min-w-0 truncate">
                {s.name}
                {s.heading && <span className="text-fg-subtle"> › {s.heading.split(' › ').at(-1)}</span>}
              </span>
              <span className="shrink-0 tabular-nums text-fg-subtle">
                L{s.lines[0]}–{s.lines[1]}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {shown && (
        <section aria-label={`Passage ${shown.cite}`} className="space-y-1 animate-fade-in">
          <pre tabIndex={0} className="selectable max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-term px-2.5 py-2 font-sans text-xs leading-relaxed text-fg-muted">
            {shown.text}
          </pre>
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" onClick={() => void window.netaira.documents.reveal(shown.docId).catch((e: unknown) => notifyError('Could not show the file', e))}>
              Show in folder
            </Button>
          </div>
        </section>
      )}
    </div>
  )
}
