/**
 * Local documents, the pure part: text extraction, chunking and a lexical (BM25) index. No
 * Electron, no file system, no network. Lexical on purpose: an embedding model in the cloud would
 * be a second path for the engineer's documents to leave the machine (docs/ROADMAP.md, G7).
 */

export interface Chunk {
  /** Heading path, outermost first. */
  heading: string[]
  /** 1-based, inclusive, in the extracted text. */
  start: number
  end: number
  text: string
}

/** Passages aim for this size, and never pass the hard limit (a longer line is split). */
export const CHUNK_TARGET = 1200
export const CHUNK_MAX = 1500

// ------------------------------------------------------------------ extraction

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" }

/**
 * HTML as plain text with Markdown headings, so the chunker sees its sections. Scripts, styles and
 * comments go; block elements become line breaks; tags are dropped; common entities decoded. Not a
 * renderer: good enough for exported wiki pages and vendor guides saved as HTML.
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_m, n: string, inner: string) => `\n\n${'#'.repeat(Number(n))} ${inner.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()}\n\n`)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/?(p|div|section|article|pre|table|tr|ul|ol|dl|dt|dd|blockquote|header|footer|main|nav|aside|figure|h[1-6])\b[^>]*>/gi, '\n\n')
    .replace(/<\/t[dh]\s*>/gi, '\t')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
      const l = e.toLowerCase()
      if (l.startsWith('#x')) return safeChar(parseInt(l.slice(2), 16)) ?? m
      if (l.startsWith('#')) return ENTITIES[l] ?? safeChar(parseInt(l.slice(1), 10)) ?? m
      return ENTITIES[l] ?? m
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const safeChar = (cp: number): string | undefined => (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : undefined)

/** The text of a file by its extension: line endings normalised to `\n`, a BOM dropped. */
export function extractText(name: string, raw: string): string {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  return /\.html?$/i.test(name) ? htmlToText(text) : text
}

// ------------------------------------------------------------------ chunking

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/
const FENCE = /^\s*(```|~~~)/

/**
 * Passages by heading, then by paragraph: a heading always starts a new passage and every passage
 * keeps its heading path; paragraphs are packed up to about `CHUNK_TARGET` characters; a paragraph
 * longer than `CHUNK_MAX` is split at line breaks, a line longer than that at the limit. Headings
 * inside a fenced code block are code, not headings.
 */
export function chunkText(text: string): Chunk[] {
  const lines = text.split('\n')
  const out: Chunk[] = []
  const path: string[] = []
  let fenced = false
  // The passage being built, and the paragraph being read.
  let cur: { start: number; end: number; parts: string[]; size: number } | null = null
  let para: { start: number; end: number; lines: string[] } | null = null

  const flush = () => {
    if (cur && cur.parts.join('').trim()) out.push({ heading: [...path], start: cur.start, end: cur.end, text: cur.parts.join('\n\n').trim() })
    cur = null
  }
  const add = (start: number, end: number, text: string) => {
    const size = text.length
    if (cur && cur.size + size + 2 > CHUNK_MAX) flush()
    if (!cur) cur = { start, end, parts: [], size: 0 }
    cur.parts.push(text)
    cur.end = end
    cur.size += size + 2
    if (cur.size >= CHUNK_TARGET) flush()
  }
  const endParagraph = () => {
    if (!para) return
    const p = para
    para = null
    const body = p.lines.join('\n')
    if (body.length <= CHUNK_MAX) return add(p.start, p.end, body)
    // A long paragraph: by lines, and a long line in pieces.
    let piece: string[] = []
    let from = p.start
    let size = 0
    p.lines.forEach((line, i) => {
      const n = p.start + i
      if (line.length > CHUNK_MAX) {
        if (piece.length) add(from, n - 1, piece.join('\n'))
        piece = []
        size = 0
        for (let at = 0; at < line.length; at += CHUNK_MAX) add(n, n, line.slice(at, at + CHUNK_MAX))
        from = n + 1
        return
      }
      if (size + line.length + 1 > CHUNK_MAX && piece.length) {
        add(from, n - 1, piece.join('\n'))
        piece = []
        size = 0
        from = n
      }
      piece.push(line)
      size += line.length + 1
    })
    if (piece.length) add(from, p.end, piece.join('\n'))
  }

  lines.forEach((line, i) => {
    const n = i + 1
    if (FENCE.test(line)) fenced = !fenced
    const h = !fenced ? HEADING.exec(line) : null
    if (h) {
      endParagraph()
      flush()
      const level = h[1]!.length
      path.length = Math.min(path.length, level - 1)
      while (path.length < level - 1) path.push('')
      path.push(h[2]!.replace(/[*_`]/g, '').trim())
      // The heading line belongs to its first passage (its words are searchable through the path too).
      para = { start: n, end: n, lines: [line] }
      return
    }
    if (!line.trim() && !fenced) return endParagraph()
    if (para) {
      para.lines.push(line)
      para.end = n
    } else para = { start: n, end: n, lines: [line] }
  })
  endParagraph()
  flush()
  return out.map((c) => ({ ...c, heading: c.heading.filter(Boolean) }))
}

// ------------------------------------------------------------------ BM25

const STOP = new Set(
  'a an and are as at be by can do does for from has have how i if in is it its of on or our should that the their then there these this to was we what when where which who why will with you your'.split(' ')
)

/**
 * Lower-case words and numbers, plurals folded. Compound network tokens ("gi1/0/1", "10.0.0.1", "ip-sla") are kept
 * whole as well as split, so an exact interface or address scores above its parts.
 */
export function tokenize(text: string): string[] {
  const out: string[] = []
  for (const m of text.toLowerCase().normalize('NFKC').matchAll(/[\p{L}\p{N}]+(?:[./:_-][\p{L}\p{N}]+)*/gu)) {
    const whole = m[0]
    const parts = whole.split(/[./:_-]/)
    if (parts.length > 1) out.push(whole)
    for (const p of parts) if (p && !STOP.has(p)) out.push(fold(p))
  }
  return out
}

/** A light plural fold ("uplinks" → "uplink", "policies" → "policy"), so a question and a heading meet. */
function fold(w: string): string {
  if (w.length <= 3 || /\d/.test(w) || w.endsWith('ss') || w.endsWith('us') || w.endsWith('is')) return w
  if (w.endsWith('ies') && w.length > 4) return w.slice(0, -3) + 'y'
  return w.endsWith('s') ? w.slice(0, -1) : w
}

export interface Indexed {
  docId: string
  chunk: Chunk
}

export interface Hit extends Indexed {
  score: number
}

const K1 = 1.2
const B = 0.75
/** A heading's and the file name's words count this many times (they say what a passage is about). */
const TITLE_WEIGHT = 2

/** BM25 over every passage of every document. Rebuilt in memory when the library changes. */
export class SearchIndex {
  private docs: { item: Indexed; tf: Map<string, number>; len: number }[] = []
  private df = new Map<string, number>()
  private avg = 0

  constructor(items: readonly (Indexed & { name: string })[] = []) {
    for (const it of items) {
      const tokens = tokenize(it.chunk.text)
      const title = tokenize(`${it.name.replace(/\.[^.]+$/, '')} ${it.chunk.heading.join(' ')}`)
      for (let i = 0; i < TITLE_WEIGHT; i++) tokens.push(...title)
      const tf = new Map<string, number>()
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1)
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1)
      this.docs.push({ item: { docId: it.docId, chunk: it.chunk }, tf, len: tokens.length })
    }
    this.avg = this.docs.reduce((s, d) => s + d.len, 0) / (this.docs.length || 1)
  }

  get size(): number {
    return this.docs.length
  }

  /** The best `k` passages for `query`, best first; passages that match no query word are left out. */
  search(query: string, k: number): Hit[] {
    const terms = [...new Set(tokenize(query))]
    if (!terms.length || !this.docs.length) return []
    const N = this.docs.length
    const idf = new Map(terms.map((t) => {
      const n = this.df.get(t) ?? 0
      return [t, Math.log(1 + (N - n + 0.5) / (n + 0.5))]
    }))
    const hits: Hit[] = []
    for (const d of this.docs) {
      let score = 0
      for (const t of terms) {
        const f = d.tf.get(t)
        if (!f) continue
        score += idf.get(t)! * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / (this.avg || 1))))
      }
      if (score > 0) hits.push({ ...d.item, score })
    }
    // Ties: the earlier passage of the earlier document (a stable order for the same question).
    return hits.sort((a, b) => b.score - a.score || a.chunk.start - b.chunk.start).slice(0, k)
  }
}
