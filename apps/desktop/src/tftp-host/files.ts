/**
 * The TFTP server's file access (docs/design/TFTP.md § 6). Used by the tftp-host process (serving
 * and receiving) and by main (the folder preview, the link probe, part-file cleanup).
 *
 * - A name is served only if it equals, byte for byte, an entry of a listing of the folder
 *   (review B3): no OS name lookup ever sees a name the device chose, so NTFS 8.3 aliases, case
 *   folding and normalisation can't reach another file.
 * - Identities are compared as bigint `dev`/`ino` (review B4); links, junctions and (on Windows)
 *   hidden, system and reparse-point entries are never listed.
 * - Uploads go to a random hidden part file and are committed with link(), which never replaces.
 */
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { constants, promises as fs, type BigIntStats } from 'node:fs'
import { join } from 'node:path'
import { ERR } from '@netaira/transports/src/tftp/packet.ts'
import { nameRefusal, TFTP_PART_RE } from '@netaira/transports/src/tftp/names.ts'
import type { FileAccess, Opened, ReadHandle, WriteHandle } from '@netaira/transports/src/tftp/engine.ts'

export interface FolderSpec {
  path: string
  /** Decimal strings of the bigint stat values (they cross a message port). */
  dev: string
  ino: string
}

interface Entry {
  dev: bigint
  ino: bigint
  size: bigint
}

/** At most this many directory entries are looked at. */
const MAX_ENTRIES = 5000
const NOFOLLOW = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW

/** Ends PowerShell's answer: ':' can't occur in a Windows file name, so no name can fake it. */
const HIDDEN_END = ':end'

/**
 * The PowerShell script behind windowsHiddenNames. Only .NET calls and language keywords, no
 * cmdlets, and module autoloading off (a cmdlet sneaking back in fails, closed, instead of going
 * slow): looking up a cmdlet makes Windows PowerShell 5.1 search and analyse the modules on its
 * module path, which on a machine with large modules installed (the GitHub Windows runners)
 * outlasts any sane wait. The answer goes to the raw stdout stream as UTF-8 without a BOM (no
 * [Console]::OutputEncoding, which wants a console): each name ends with a NUL and the answer
 * ends with HIDDEN_END, so an answer cut short fails closed.
 */
export const HIDDEN_NAMES_SCRIPT =
  "$PSModuleAutoloadingPreference='None'; $ErrorActionPreference='Stop'; try { " +
  '$m=[IO.FileAttributes]::Hidden -bor [IO.FileAttributes]::System -bor [IO.FileAttributes]::ReparsePoint; ' +
  '$d=[IO.DirectoryInfo]::new($env:NETAIRA_TFTP_DIR); $sb=[Text.StringBuilder]::new(); ' +
  'foreach ($e in $d.EnumerateFileSystemInfos()) { if ($e.Attributes -band $m) { [void]$sb.Append($e.Name).Append([char]0) } }; ' +
  `[void]$sb.Append('${HIDDEN_END}'); $b=[Text.UTF8Encoding]::new($false).GetBytes($sb.ToString()); ` +
  '$o=[Console]::OpenStandardOutput(); $o.Write($b,0,$b.Length); $o.Flush(); exit 0 } catch { exit 1 }'

/**
 * Names Windows marks Hidden, System or ReparsePoint in `dir` (Node exposes no attributes).
 * PowerShell gets the folder in an environment variable, never in the command text. Null when it
 * can't be asked: the caller then serves nothing (fail closed).
 */
export async function windowsHiddenNames(dir: string): Promise<Set<string> | null> {
  return (await queryHiddenNames(dir)).names
}

/** windowsHiddenNames with why it failed and how long it took, for diagnostics and tests. */
export function queryHiddenNames(dir: string): Promise<{ names: Set<string> | null; error?: string; ms: number }> {
  const root = process.env['SystemRoot'] ?? 'C:\\Windows'
  const exe = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const t0 = Date.now()
  return new Promise((resolve) => {
    const child = execFile(
      exe,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', HIDDEN_NAMES_SCRIPT],
      { env: { SystemRoot: root, NETAIRA_TFTP_DIR: dir }, timeout: 15_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'buffer' },
      (err, stdout, stderr) => {
        const ms = Date.now() - t0
        if (err) return resolve({ names: null, error: `${err.message} ${stderr.toString('utf8').slice(0, 500)}`.trim(), ms })
        const names = parseHiddenNames(stdout.toString('utf8'))
        resolve(names ? { names, ms } : { names: null, error: 'unexpected answer', ms })
      }
    )
    // Nothing to read: an open stdin can keep some PowerShell versions waiting for input.
    child.stdin?.end()
  })
}

/**
 * PowerShell's answer: names each ended by a NUL, then HIDDEN_END. Anything else (a BOM, no end
 * marker, an empty name) fails closed rather than mangle or miss a name.
 */
export function parseHiddenNames(text: string): Set<string> | null {
  if (!text.endsWith(HIDDEN_END) || text.charCodeAt(0) === 0xfeff || text.startsWith('ï»¿')) return null
  const body = text.slice(0, -HIDDEN_END.length)
  if (body !== '' && !body.endsWith('\0')) return null
  const names = body.split('\0').slice(0, -1)
  if (names.some((n) => n === '' || n.includes(':'))) return null
  return new Set(names)
}

export interface ListOptions {
  platform?: NodeJS.Platform
  /** Names received in this run: never served back (review B8). */
  exclude?: Set<string>
  hidden?: (dir: string) => Promise<Set<string> | null>
}

export interface Listing {
  entries: Map<string, Entry>
  skipped: number
  /** Windows attributes could not be read, so every name was refused (fail closed). */
  unknownHidden?: boolean
}

/** The servable files of `dir`: regular files with acceptable names, not hidden, not linked. */
export async function listFolder(dir: string, o: ListOptions = {}): Promise<Listing> {
  const platform = o.platform ?? process.platform
  const entries = new Map<string, Entry>()
  let skipped = 0
  const dirents = (await fs.readdir(dir, { withFileTypes: true })).slice(0, MAX_ENTRIES)
  let hidden: Set<string> | null = new Set()
  if (platform === 'win32') hidden = await (o.hidden ?? windowsHiddenNames)(dir)
  for (const d of dirents) {
    if (d.isDirectory()) continue
    const name = d.name
    if (hidden === null || hidden.has(name) || nameRefusal(name) !== null || o.exclude?.has(name)) {
      skipped++
      continue
    }
    let st: BigIntStats
    try {
      st = await fs.lstat(join(dir, name), { bigint: true })
    } catch {
      skipped++
      continue
    }
    // Symlinks and junctions (Node reports a junction as a symbolic link) are never followed.
    if (!st.isFile() || st.isSymbolicLink()) {
      skipped++
      continue
    }
    entries.set(name, { dev: st.dev, ino: st.ino, size: st.size })
  }
  return hidden === null ? { entries, skipped, unknownHidden: true } : { entries, skipped }
}

/** A random part-file name: hidden, and only ever matched by TFTP_PART_RE. */
export function partName(): string {
  return `.netaira-tftp-${randomBytes(16).toString('hex')}.netaira-part`
}

/** Remove TFTP part files left by a crash. Only names matching the exact pattern (never SFTP's). */
export async function cleanupParts(dir: string): Promise<number> {
  let n = 0
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!TFTP_PART_RE.test(name)) continue
    try {
      const st = await fs.lstat(join(dir, name))
      if (!st.isFile()) continue
      await fs.unlink(join(dir, name))
      n++
    } catch {
      // Gone already.
    }
  }
  return n
}

/**
 * Can this folder commit an upload without ever replacing a file (review B5)? Create a random
 * part file, link it to a second random name, and check a second link onto that name fails with
 * EEXIST. FAT, exFAT and many SMB shares fail.
 */
export async function probeLinks(dir: string): Promise<boolean> {
  const a = join(dir, partName())
  const b = join(dir, partName())
  try {
    const fh = await fs.open(a, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | NOFOLLOW, 0o600)
    await fh.close()
    await fs.link(a, b)
    try {
      await fs.link(a, b)
      return false
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EEXIST'
    }
  } catch {
    return false
  } finally {
    await fs.unlink(a).catch(() => {})
    await fs.unlink(b).catch(() => {})
  }
}

export interface FolderFilesOptions {
  receive: boolean
  /** Monotonic milliseconds (the listing refreshes at most once a second). */
  now(): number
  platform?: NodeJS.Platform
  hidden?: (dir: string) => Promise<Set<string> | null>
  /** Free bytes on the folder's volume. */
  freeBytes?: (dir: string) => Promise<number>
  /** Bytes a single upload may reach, and the free space that must remain. */
  fileCap: number
  freeFloor: number
  /** The folder is not the one main checked any more: stop the run. */
  onReplaced?: () => void
}

class FolderReplaced extends Error {}

export class FolderFiles implements FileAccess {
  /** Names received in this run (review B8: never served back). */
  readonly received = new Set<string>()
  private listing = new Map<string, Entry>()
  private listedAt = -Infinity
  private readonly dev: bigint
  private readonly ino: bigint
  /** Every path this object opened, for tests: always join(folder, a listed or created name). */
  readonly touched: string[] = []

  constructor(
    private readonly folder: FolderSpec,
    private readonly o: FolderFilesOptions
  ) {
    this.dev = BigInt(folder.dev)
    this.ino = BigInt(folder.ino)
  }

  async refresh(force = false): Promise<void> {
    if (!force && this.o.now() - this.listedAt < 1000) return
    this.listedAt = this.o.now()
    const l = await listFolder(this.folder.path, { platform: this.o.platform, exclude: this.received, hidden: this.o.hidden })
    this.listing = l.entries
  }

  private async checkFolder(): Promise<void> {
    const st = await fs.lstat(this.folder.path, { bigint: true }).catch(() => null)
    if (!st || !st.isDirectory() || st.isSymbolicLink() || st.dev !== this.dev || st.ino !== this.ino) {
      this.o.onReplaced?.()
      throw new FolderReplaced('the folder was replaced')
    }
  }

  async openRead(name: string): Promise<Opened<ReadHandle>> {
    if (nameRefusal(name) !== null) return { ok: false, code: ERR.NOT_FOUND, why: 'invalid name' }
    if (this.received.has(name)) return { ok: false, code: ERR.NOT_FOUND, why: 'received in this run' }
    if (!this.listing.has(name)) await this.refresh()
    const entry = this.listing.get(name)
    if (!entry) return { ok: false, code: ERR.NOT_FOUND, why: 'not found' }
    try {
      await this.checkFolder()
    } catch {
      return { ok: false, code: ERR.ACCESS, why: 'the folder was replaced' }
    }
    const path = join(this.folder.path, name)
    this.touched.push(path)
    let fh: fs.FileHandle
    try {
      fh = await fs.open(path, constants.O_RDONLY | NOFOLLOW)
    } catch {
      return { ok: false, code: ERR.NOT_FOUND, why: 'not found' }
    }
    const st = await fh.stat({ bigint: true }).catch(() => null)
    // The file opened is the file listed: regular, one link, same volume, same identity.
    if (!st || !st.isFile() || st.nlink !== 1n || st.dev !== this.dev || st.dev !== entry.dev || st.ino !== entry.ino) {
      await fh.close().catch(() => {})
      return { ok: false, code: ERR.ACCESS, why: 'the file changed or is linked' }
    }
    const size = Number(st.size)
    return {
      ok: true,
      handle: {
        size,
        read: async (position, length) => {
          if (length === 0) return new Uint8Array(0)
          const buf = Buffer.alloc(length)
          let got = 0
          while (got < length) {
            const { bytesRead } = await fh.read(buf, got, length - got, position + got)
            if (bytesRead === 0) break
            got += bytesRead
          }
          return buf.subarray(0, got)
        },
        close: () => fh.close().catch(() => {})
      }
    }
  }

  async createWrite(name: string): Promise<Opened<WriteHandle>> {
    if (!this.o.receive) return { ok: false, code: ERR.ACCESS, why: 'receiving is off' }
    if (nameRefusal(name) !== null) return { ok: false, code: ERR.ACCESS, why: 'invalid name' }
    await this.refresh(true)
    const lower = name.toLowerCase()
    if ([...this.listing.keys(), ...this.received].some((n) => n.toLowerCase() === lower)) return { ok: false, code: ERR.EXISTS, why: 'exists' }
    try {
      await this.checkFolder()
    } catch {
      return { ok: false, code: ERR.ACCESS, why: 'the folder was replaced' }
    }
    const final = join(this.folder.path, name)
    const exists = await fs.lstat(final).then(
      () => true,
      (e: NodeJS.ErrnoException) => e.code !== 'ENOENT'
    )
    if (exists) return { ok: false, code: ERR.EXISTS, why: 'exists' }
    if (this.o.freeBytes) {
      const free = await this.o.freeBytes(this.folder.path).catch(() => 0)
      if (free - this.o.fileCap < this.o.freeFloor) return { ok: false, code: ERR.DISK_FULL, why: 'not enough free disk space' }
    }
    const part = join(this.folder.path, partName())
    this.touched.push(part)
    let fh: fs.FileHandle
    try {
      fh = await fs.open(part, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | NOFOLLOW, 0o600)
    } catch {
      return { ok: false, code: ERR.ACCESS, why: 'could not create the file' }
    }
    let open = true
    const close = async () => {
      if (!open) return
      open = false
      await fh.close().catch(() => {})
    }
    return {
      ok: true,
      handle: {
        write: async (chunk) => {
          let at = 0
          while (at < chunk.length) at += (await fh.write(chunk, at, chunk.length - at)).bytesWritten
        },
        commit: async () => {
          await fh.sync()
          await close()
          this.touched.push(final)
          try {
            await fs.link(part, final)
          } finally {
            await fs.unlink(part).catch(() => {})
          }
          this.received.add(name)
          this.listing.delete(name)
        },
        abort: async () => {
          await close()
          await fs.unlink(part).catch(() => {})
        }
      }
    }
  }
}

/** Free bytes on `dir`'s volume. */
export async function freeBytes(dir: string): Promise<number> {
  const s = await fs.statfs(dir, { bigint: true })
  return Number(s.bavail * s.bsize)
}
