import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { DOCUMENT_EXTENSIONS, type DocumentInfo } from '@shared/documents'
import { writePrivateFile } from '../private-file'
import { chunkText, extractText, SearchIndex, type Chunk, type Hit } from './search-index'

/**
 * The engineer's document library: the files they added, their extracted passages, and the BM25
 * index over them. Everything stays in the app's data folder (`documents/`): `library.json` lists
 * the documents, `<id>.json` holds one document's passages. Files are written owner-only (0600) and
 * not encrypted: they are copies of files the engineer chose, which sit unencrypted beside them
 * already. The index is rebuilt in memory on load and on every change.
 */

export const MAX_DOCUMENTS = 100
export const MAX_FILE_BYTES = 5 * 1024 * 1024
const LIST = 'library.json'

export interface DocumentHit extends Hit {
  name: string
}

export class DocumentLibrary {
  private docs: DocumentInfo[] = []
  private chunks = new Map<string, Chunk[]>()
  private index = new SearchIndex()
  private loaded: Promise<void> | null = null

  constructor(private readonly dir: string) {}

  /** Reads the library from disk once (later calls wait for the same read). A damaged file is an empty library. */
  load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const raw = JSON.parse(await readFile(join(this.dir, LIST), 'utf8')) as unknown
        const list = Array.isArray(raw) ? (raw as DocumentInfo[]).filter((d) => d && typeof d.id === 'string' && /^[\w-]{1,64}$/.test(d.id) && typeof d.name === 'string') : []
        for (const d of list) {
          try {
            const c = JSON.parse(await readFile(join(this.dir, `${d.id}.json`), 'utf8')) as { chunks?: Chunk[] }
            if (Array.isArray(c.chunks)) {
              this.chunks.set(d.id, c.chunks)
              this.docs.push(d)
            }
          } catch {
            // Its passages are gone: drop it from the list rather than offer an empty document.
          }
        }
      } catch {
        this.docs = []
      }
      this.rebuild()
    })()
    return this.loaded
  }

  list(): DocumentInfo[] {
    return this.docs.map((d) => ({ ...d }))
  }

  get(id: string): DocumentInfo | undefined {
    return this.docs.find((d) => d.id === id)
  }

  /** Passages indexed (0: nothing to search, the tool is not offered). */
  get size(): number {
    return this.index.size
  }

  search(query: string, k: number): DocumentHit[] {
    return this.index.search(query, k).map((h) => ({ ...h, name: this.get(h.docId)?.name ?? '' }))
  }

  /**
   * Add files (paths from the native picker in main, never from the renderer). A file already in
   * the library is read again in place. Returns what was added and, per file, why one was not.
   */
  async add(paths: readonly string[], now = Date.now()): Promise<{ added: DocumentInfo[]; skipped: { name: string; reason: string }[] }> {
    await this.load()
    const added: DocumentInfo[] = []
    const skipped: { name: string; reason: string }[] = []
    for (const path of paths) {
      const name = basename(path)
      const prev = this.docs.find((d) => d.path === path)
      if (!prev && this.docs.length >= MAX_DOCUMENTS) {
        skipped.push({ name, reason: `the library holds at most ${MAX_DOCUMENTS} documents` })
        continue
      }
      try {
        const r = await this.read(path)
        const info: DocumentInfo = { id: prev?.id ?? randomUUID(), name, path, bytes: r.bytes, passages: r.chunks.length, indexedAt: now }
        await this.put(info, r.chunks)
        added.push({ ...info })
      } catch (e) {
        skipped.push({ name, reason: (e as Error).message })
      }
    }
    if (added.length) await this.save()
    return { added, skipped }
  }

  /** Read a document's file again. On failure the previous passages stay, and the error is shown. */
  async reindex(id: string, now = Date.now()): Promise<DocumentInfo> {
    await this.load()
    const d = this.get(id)
    if (!d) throw new Error('That document is no longer in the library')
    try {
      const r = await this.read(d.path)
      const info: DocumentInfo = { id: d.id, name: d.name, path: d.path, bytes: r.bytes, passages: r.chunks.length, indexedAt: now }
      await this.put(info, r.chunks)
    } catch (e) {
      this.docs = this.docs.map((x) => (x.id === id ? { ...x, error: (e as Error).message } : x))
    }
    await this.save()
    return { ...this.get(id)! }
  }

  async remove(id: string): Promise<void> {
    await this.load()
    if (!this.get(id)) return
    this.docs = this.docs.filter((d) => d.id !== id)
    this.chunks.delete(id)
    this.rebuild()
    await this.save()
    await rm(join(this.dir, `${id}.json`), { force: true })
  }

  private async read(path: string): Promise<{ bytes: number; chunks: Chunk[] }> {
    const ext = extname(path).slice(1).toLowerCase()
    if (!(DOCUMENT_EXTENSIONS as readonly string[]).includes(ext)) throw new Error(`.${ext || '?'} files are not supported; use Markdown, text or HTML`)
    const s = await stat(path).catch(() => null)
    if (!s?.isFile()) throw new Error('the file could not be read')
    if (s.size > MAX_FILE_BYTES) throw new Error(`the file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`)
    const raw = await readFile(path, 'utf8')
    if (raw.includes('\u0000')) throw new Error('not a text file')
    const chunks = chunkText(extractText(path, raw))
    if (!chunks.length) throw new Error('the file has no text')
    return { bytes: s.size, chunks }
  }

  private async put(info: DocumentInfo, chunks: Chunk[]): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await writePrivateFile(join(this.dir, `${info.id}.json`), JSON.stringify({ chunks }))
    this.chunks.set(info.id, chunks)
    const i = this.docs.findIndex((d) => d.id === info.id)
    if (i >= 0) this.docs[i] = info
    else this.docs.push(info)
    this.rebuild()
  }

  private async save(): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await writePrivateFile(join(this.dir, LIST), JSON.stringify(this.docs))
  }

  private rebuild(): void {
    this.index = new SearchIndex(this.docs.flatMap((d) => (this.chunks.get(d.id) ?? []).map((chunk) => ({ docId: d.id, name: d.name, chunk }))))
  }
}
