import { open } from 'node:fs/promises'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'

const inflate = promisify(gunzip)
export const MAX_INSTALLER_BYTES = 800 * 1024 * 1024
const GAP = 64 * 1024

/** NSIS emits one file in a gzip-compressed electron-builder v2 block map. No paths or URLs
 * from a map are ever used. The final release SHA-256 is authoritative even for local blocks. */
async function blocks(bytes: Buffer) {
  const data = await inflate(bytes, { maxOutputLength: 8 * 1024 * 1024 })
  const map = JSON.parse(data.toString('utf8'))
  const file = map.files?.[0]
  if (map.version !== '2' || map.files.length !== 1 || file?.offset !== 0 ||
      !Array.isArray(file.sizes) || !Array.isArray(file.checksums) ||
      !file.sizes.length || file.sizes.length > 100_000 || file.sizes.length !== file.checksums.length) {
    throw new Error('Unsupported installer map.')
  }
  let size = 0
  const parts = (file.sizes as unknown[]).map((length, i) => {
    const key = file.checksums[i]
    if (typeof key !== 'string' || !key.length || key.length > 128 ||
        typeof length !== 'number' || !Number.isSafeInteger(length) || length <= 0 || size + length > MAX_INSTALLER_BYTES) {
      throw new Error('Invalid installer block.')
    }
    const start = size
    size += length
    return { key, start, length }
  })
  return { size, parts }
}

type Span = { start: number; end: number; local?: number }

/** Merge adjacent reads. Fetch small gaps between changed ranges to avoid another round trip. */
function plan(old: Awaited<ReturnType<typeof blocks>>, next: typeof old) {
  const source = new Map(old.parts.map((p) => [p.key, p]))
  const spans: Span[] = []
  let lastRemote = -1
  for (const { start, length, key } of next.parts) {
    const found = source.get(key)
    const local = found?.length === length ? found.start : undefined
    const prev = spans.at(-1)
    const remote = spans[lastRemote]
    if (local === undefined && remote && start - remote.end <= GAP) {
      remote.end = start + length
      spans.length = lastRemote + 1
    } else if (local !== undefined && prev?.local !== undefined && prev.local + prev.end - prev.start === local) {
      prev.end += length
    } else {
      if (local === undefined) lastRemote = spans.length
      spans.push({ start, end: start + length, local })
    }
  }
  const requests = spans.filter((s) => s.local === undefined)
  if (requests.length > 32 || spans.length > 4096 || requests.reduce((n, s) => n + s.end - s.start, 0) > next.size * 0.8) {
    throw new Error('Prefer a full download.')
  }
  return spans
}

export interface PreviousInstaller {
  path: string
  version: string
}

/** Rebuild in order, never overwriting the NSIS installer cache. */
export async function* deltaBytes(path: string, maps: () => Promise<[Buffer, Buffer]>,
  range: (start: number, end: number, size: number) => AsyncIterable<Uint8Array>,
  progress: (percent: number) => void) {
  const cached = await open(path, 'r')
  try {
    const info = await cached.stat()
    if (!info.isFile() || !info.size || info.size > MAX_INSTALLER_BYTES) throw new Error('No cached installer.')
    const [a, b] = await maps()
    const old = await blocks(a)
    if (info.size !== old.size) throw new Error('Installer cache changed.')
    const next = await blocks(b)
    for (const { start, end, local } of plan(old, next)) {
      let offset = start
      const chunks = local === undefined ? range(start, end, next.size)
        : cached.createReadStream({ start: local, end: local + end - start - 1, autoClose: false })
      for await (const chunk of chunks) {
        offset += chunk.length
        if (offset > end) throw new Error('Unexpected block length.')
        yield chunk as Uint8Array
        progress(Math.floor(offset * 99 / next.size))
      }
      if (offset !== end) throw new Error('Incomplete installer block.')
    }
  } finally {
    await cached.close()
  }
}
