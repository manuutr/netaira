import { z } from 'zod'
import type { IpcMainInvokeEvent } from 'electron'
import { DOCUMENTS_POLICY_OFF, type DocumentInfo } from '@shared/documents'
import { handler as h, registerAll, type Handler } from '.'
import type { DocumentLibrary } from '../documents/library'

const id = z.string().min(1).max(64)
const none = { parse: (x: unknown): undefined => z.undefined().parse(x) }

export interface DocumentsIpcDeps {
  library: Pick<DocumentLibrary, 'load' | 'list' | 'add' | 'remove' | 'reindex' | 'get'>
  /** The native file picker, opened in main for the asking window. Paths never come from the renderer. */
  pick: (sender: IpcMainInvokeEvent['sender']) => Promise<string[]>
  /** Show a file in the system file manager. */
  reveal: (path: string) => void
  /** True when a team policy turns documents off (`disableDocuments`). */
  disabled: () => boolean
}

/**
 * Settings › Assistant › Documents. The renderer names documents by id only; files come from the
 * picker in main. Under a policy that turns documents off, nothing can be listed, added or read.
 * Exported for the IPC contract test.
 */
export function documentsHandlers(d: DocumentsIpcDeps): Record<string, Handler> {
  const allowed = () => {
    if (d.disabled()) throw new Error(DOCUMENTS_POLICY_OFF)
  }
  return {
    'documents:list': h(none, async (): Promise<DocumentInfo[]> => {
      if (d.disabled()) return []
      await d.library.load()
      return d.library.list()
    }),
    'documents:add': h(none, async (_a, e) => {
      allowed()
      const paths = await d.pick(e.sender)
      return paths.length ? d.library.add(paths) : { added: [], skipped: [] }
    }),
    'documents:remove': h(id, (docId) => d.library.remove(docId)),
    'documents:reindex': h(id, (docId) => {
      allowed()
      return d.library.reindex(docId)
    }),
    'documents:reveal': h(id, (docId) => {
      allowed()
      const doc = d.library.get(docId)
      if (!doc) throw new Error('That document is no longer in the library')
      d.reveal(doc.path)
    })
  }
}

export function registerDocumentsIpc(d: DocumentsIpcDeps): void {
  registerAll(documentsHandlers(d))
}
