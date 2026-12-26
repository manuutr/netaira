import { useEffect, useState } from 'react'
import type { DocumentInfo } from '@shared/documents'
import { Button } from '../../design'
import { notifyError } from '../../lib/connect'
import { fmtBytes } from '../ai/status'
import { Managed } from '../trust/Managed'
import { useLocks } from '../trust/store'
import { Row } from './parts'
import { useReadList } from './read-list'

/**
 * Settings › Assistant › Documents: runbooks, standards and vendor guides Aira may search. Files are
 * chosen in main's picker and indexed on this machine; the renderer only ever names them by id.
 */
export function DocumentsSection(): React.JSX.Element {
  const off = useLocks().documentsDisabled
  const { list, reload, problem } = useReadList('documents', () => window.netaira.documents.list())
  const [busy, setBusy] = useState<string | null>(null)
  const [skipped, setSkipped] = useState<{ name: string; reason: string }[]>([])
  useEffect(() => void reload(), [off])

  const run = async (key: string, title: string, f: () => Promise<unknown>) => {
    setBusy(key)
    try {
      await f()
    } catch (e) {
      notifyError(title, e)
    } finally {
      setBusy(null)
      void reload()
    }
  }

  const add = () =>
    run('add', 'Could not add the documents', async () => {
      setSkipped([])
      const r = await window.netaira.documents.add()
      setSkipped(r.skipped)
    })

  return (
    <Row k="documents" label="Documents" hint="Aira searches them on this machine and cites them in answers. Only the passages found are sent to your model provider, masked like device output.">
      {off ? (
        <Managed what="Documents" />
      ) : (
        <div className="space-y-2">
          {problem}
          {list?.map((d) => (
            <div key={d.id} data-document={d.name} className="flex items-center justify-between gap-3 rounded-md border border-line px-2.5 py-1.5 text-sm">
              <div className="min-w-0">
                <div className="truncate text-fg" title={d.path}>
                  {d.name}
                </div>
                <div className={d.error ? 'truncate text-xs text-warn' : 'truncate text-xs text-fg-muted'}>
                  {d.error ? `Could not read it again: ${d.error}` : `${d.passages.toLocaleString('en-US')} passages · ${fmtBytes(d.bytes)}`}
                </div>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void run(d.id, 'Could not re-index the document', () => window.netaira.documents.reindex(d.id))}>
                  {busy === d.id ? 'Indexing…' : 'Re-index'}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void run(`rm-${d.id}`, 'Could not remove the document', () => window.netaira.documents.remove(d.id))}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
          {skipped.length > 0 && (
            <ul role="status" className="space-y-0.5 text-xs text-warn">
              {skipped.map((s) => (
                <li key={s.name}>
                  Not added: {s.name} ({s.reason})
                </li>
              ))}
            </ul>
          )}
          <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void add()}>
            {busy === 'add' ? 'Indexing…' : 'Add documents…'}
          </Button>
        </div>
      )}
    </Row>
  )
}
