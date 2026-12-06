/**
 * Local documents (Settings › Assistant › Documents): runbooks, standards and vendor guides the
 * engineer adds, indexed on this machine (main/documents). Aira searches them with
 * `search_documents`; only the passages it finds are sent to the model provider.
 */

/** File types Netaira can read. PDF is not supported yet (docs/BACKLOG.md). */
export const DOCUMENT_EXTENSIONS = ['md', 'markdown', 'txt', 'text', 'html', 'htm'] as const

export interface DocumentInfo {
  id: string
  /** The file's name, as shown and cited. */
  name: string
  /** Where it was read from (for Show in folder). */
  path: string
  bytes: number
  /** Indexed passages. */
  passages: number
  indexedAt: number
  /** Set when the last re-index could not read the file; the previous index is kept. */
  error?: string
}

/**
 * One passage Aira received from `search_documents`, as the answer's source list shows it. Built in
 * main from the search result, never from the model's text, so a source the model invents never
 * renders.
 */
export interface DocumentSource {
  /** The id the model was given to cite ("D3"), unique within the conversation. */
  cite: string
  docId: string
  name: string
  /** Heading path, outermost first ("Uplinks › LACP"); empty before the first heading. */
  heading: string
  /** First and last line (1-based) of the passage in the indexed text. */
  lines: [number, number]
  /** The passage with secrets redacted but names not masked: shown to the user only. */
  text: string
}

/** Shown when a team policy turns documents off (`disableDocuments`). */
export const DOCUMENTS_POLICY_OFF = 'Your team policy turns off documents.'
