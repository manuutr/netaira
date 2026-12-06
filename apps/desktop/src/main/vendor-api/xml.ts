/**
 * A small, strict XML reader for PAN-OS API answers, and an escaper for the commands Netaira builds.
 *
 * Why not a library: the ones in the tree come with the build tools, not the app, and the common
 * ones expand DTD entities unless told not to. PAN-OS answers are plain elements, attributes, text
 * and CDATA, so this reader handles exactly that and refuses the rest: any DOCTYPE or ENTITY
 * declaration, an unknown entity, unbalanced tags, more than MAX_DEPTH levels or MAX_NODES elements.
 * Only the five predefined entities and numeric character references are decoded, so nothing in an
 * answer can make it read a file, fetch a URL or grow.
 */

export interface XmlNode {
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  text: string
}

export class XmlError extends Error {}

const MAX_DEPTH = 64
const MAX_NODES = 200_000
const NAME = /^[A-Za-z_][\w.:-]*$/
/** Names that would reach Object.prototype when an answer becomes plain data. */
const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
const okName = (n: string) => NAME.test(n) && !RESERVED.has(n)

const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[A-Za-z]+);|&/g, (m, e: string | undefined) => {
    if (!e) throw new XmlError('A bare "&" in the answer')
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      if (!(cp > 0 && cp <= 0x10ffff)) throw new XmlError(`Bad character reference ${m}`)
      return String.fromCodePoint(cp)
    }
    const v = Object.hasOwn(ENT, e) ? ENT[e] : undefined
    if (v === undefined) throw new XmlError(`Unknown entity ${m}: the answer is refused`)
    return v
  })
}

/** Parse one document. Throws XmlError for anything outside the subset above. */
export function parseXml(src: string): XmlNode {
  if (/<!DOCTYPE|<!ENTITY|<!ELEMENT|<!ATTLIST/i.test(src)) throw new XmlError('The answer declares a DTD or entities: refused')
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  let nodes = 0
  let i = 0
  const n = src.length
  while (i < n) {
    const lt = src.indexOf('<', i)
    const top = stack[stack.length - 1]!
    if (lt < 0) {
      if (src.slice(i).trim()) {
        if (stack.length === 1) throw new XmlError('Text outside the root element')
        top.text += decode(src.slice(i))
      }
      break
    }
    if (lt > i) {
      const t = src.slice(i, lt)
      if (stack.length > 1) top.text += decode(t)
      else if (t.trim()) throw new XmlError('Text outside the root element')
    }
    if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2)
      if (end < 0) throw new XmlError('Unclosed processing instruction')
      i = end + 2
      continue
    }
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4)
      if (end < 0) throw new XmlError('Unclosed comment')
      i = end + 3
      continue
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9)
      if (end < 0) throw new XmlError('Unclosed CDATA')
      if (stack.length === 1) throw new XmlError('CDATA outside the root element')
      top.text += src.slice(lt + 9, end)
      i = end + 3
      continue
    }
    if (src.startsWith('<!', lt)) throw new XmlError('Unsupported markup declaration: refused')
    const gt = findTagEnd(src, lt + 1)
    const raw = src.slice(lt + 1, gt)
    i = gt + 1
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim()
      if (stack.length === 1 || top.name !== name) throw new XmlError(`Unbalanced </${name.slice(0, 40)}>`)
      stack.pop()
      continue
    }
    const selfClosing = raw.endsWith('/')
    const body = selfClosing ? raw.slice(0, -1) : raw
    const m = /^([^\s/>]+)/.exec(body)
    if (!m || !okName(m[1]!)) throw new XmlError('Bad element name')
    const el: XmlNode = { name: m[1]!, attrs: parseAttrs(body.slice(m[1]!.length)), children: [], text: '' }
    if (++nodes > MAX_NODES) throw new XmlError('The answer has too many elements')
    if (stack.length === 1 && root.children.length) throw new XmlError('More than one root element')
    top.children.push(el)
    if (!selfClosing) {
      if (stack.length > MAX_DEPTH) throw new XmlError('The answer is nested too deeply')
      stack.push(el)
    }
  }
  if (stack.length !== 1) throw new XmlError(`Unclosed <${stack[stack.length - 1]!.name}>`)
  const doc = root.children[0]
  if (!doc) throw new XmlError('Empty answer')
  return doc
}

/** The ">" that ends a tag, skipping quoted attribute values. */
function findTagEnd(src: string, from: number): number {
  let q: string | null = null
  for (let j = from; j < src.length; j++) {
    const c = src[j]!
    if (q) {
      if (c === q) q = null
    } else if (c === '"' || c === "'") q = c
    else if (c === '>') return j
    else if (c === '<') throw new XmlError('"<" inside a tag')
  }
  throw new XmlError('Unclosed tag')
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /\s*([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/y
  let rest = s
  for (;;) {
    rest = rest.replace(/^\s+/, '')
    if (!rest) return out
    re.lastIndex = 0
    const m = re.exec(rest)
    if (!m || !okName(m[1]!)) throw new XmlError('Bad attribute')
    out[m[1]!] = decode(m[3] ?? m[4] ?? '')
    rest = rest.slice(m[0].length)
  }
}

/** Text for an element body or an attribute value: every markup character escaped. */
export function xmlEscape(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!)
}

export const child = (n: XmlNode | undefined, name: string): XmlNode | undefined => n?.children.find((c) => c.name === name)
