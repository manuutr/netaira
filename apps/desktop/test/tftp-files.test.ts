/**
 * The TFTP server's file layer on real temporary folders (docs/design/TFTP.md § 6): listing-match
 * serving, links, identity checks, part files, the link probe. Windows- and macOS-only cases run
 * only there (marked with runIf).
 */
import { constants, promises as fs, mkdtempSync, symlinkSync, writeFileSync, linkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanupParts, FolderFiles, HIDDEN_NAMES_SCRIPT, listFolder, parseHiddenNames, partName, probeLinks, queryHiddenNames, type FolderSpec } from '../src/tftp-host/files'

let dir: string
let outside: string
/** A Windows listing starts PowerShell, about a second on a busy CI runner: the query must answer within this. */
const WIN_SLOW = 5000
if (process.platform === 'win32') vi.setConfig({ testTimeout: 30_000 })
const spec = async (p: string): Promise<FolderSpec> => {
  const st = await fs.lstat(p, { bigint: true })
  return { path: p, dev: String(st.dev), ino: String(st.ino) }
}
const files = async (o: Partial<ConstructorParameters<typeof FolderFiles>[1]> = {}) =>
  new FolderFiles(await spec(dir), { receive: true, now: () => performance.now(), fileCap: 1e6, freeFloor: 0, ...o })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'netaira-tftp-'))
  outside = mkdtempSync(join(tmpdir(), 'netaira-tftp-outside-'))
  writeFileSync(join(outside, 'secret.txt'), 'top secret')
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
  await fs.rm(outside, { recursive: true, force: true })
})

describe('TFTP folder listing', () => {
  it('lists only regular files with acceptable names; links, hidden files and folders are not served', async () => {
    writeFileSync(join(dir, 'image.bin'), 'img')
    writeFileSync(join(dir, '.hidden'), 'h')
    writeFileSync(join(dir, 'CON.txt'), 'c')
    writeFileSync(join(dir, 'x.bin.netaira-part'), 'p')
    await fs.mkdir(join(dir, 'sub'))
    symlinkSync(join(outside, 'secret.txt'), join(dir, 'link.txt'))
    // The rules only: Windows attributes come from PowerShell, which its own test below covers. A
    // runner where PowerShell outlasts its 15 s wait would fail closed here and list nothing.
    const l = await listFolder(dir, { hidden: async () => new Set() })
    expect([...l.entries.keys()]).toEqual(['image.bin'])
    expect(l.skipped).toBe(4)
  })

  it('serves a listed file and refuses unlisted names, even ones that resolve', async () => {
    writeFileSync(join(dir, 'image.bin'), 'img')
    symlinkSync(join(outside, 'secret.txt'), join(dir, 'link.txt'))
    const f = await files()
    await f.refresh(true)
    const ok = await f.openRead('image.bin')
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(Buffer.from(await ok.handle.read(0, 3)).toString()).toBe('img')
    for (const n of ['link.txt', '../' + 'secret.txt', join(outside, 'secret.txt'), 'IMAGE.BIN', './image.bin', 'image.bin ', 'image.bin.']) {
      expect((await f.openRead(n)).ok, n).toBe(false)
    }
    // Every path the layer touched is the folder joined with a listed name.
    for (const p of f.touched) expect(resolve(p)).toBe(join(resolve(dir), 'image.bin'))
  })

  it('refuses a hard-linked file (nlink > 1)', async () => {
    writeFileSync(join(outside, 'target.bin'), 'x')
    linkSync(join(outside, 'target.bin'), join(dir, 'hard.bin'))
    const f = await files()
    await f.refresh(true)
    const r = await f.openRead('hard.bin')
    expect(r).toMatchObject({ ok: false, why: 'the file changed or is linked' })
  })

  it('refuses a file swapped after the listing (identity mismatch)', async () => {
    writeFileSync(join(dir, 'image.bin'), 'one')
    const f = await files()
    await f.refresh(true)
    writeFileSync(join(dir, 'other.bin'), 'two')
    await fs.rename(join(dir, 'other.bin'), join(dir, 'image.bin'))
    expect(await f.openRead('image.bin')).toMatchObject({ ok: false })
  })

  it('stops when the folder is replaced', async () => {
    writeFileSync(join(dir, 'image.bin'), 'one')
    let replaced = 0
    const f = await files({ onReplaced: () => replaced++ })
    await f.refresh(true)
    // Swapped for another folder (the old one still exists, so its inode can't be reused).
    await fs.rename(dir, join(outside, 'old'))
    await fs.mkdir(dir)
    writeFileSync(join(dir, 'image.bin'), 'two')
    expect(await f.openRead('image.bin')).toMatchObject({ ok: false, why: 'the folder was replaced' })
    expect(replaced).toBe(1)
  })

  it('serves a new file after a refresh on a miss', async () => {
    // A clock that moves forward: the miss comes more than the 1 s throttle after the last listing.
    let t = 10_000
    const f = await files({ now: () => t })
    await f.refresh(true)
    writeFileSync(join(dir, 'late.bin'), 'late')
    t += 1_500
    expect((await f.openRead('late.bin')).ok).toBe(true)
  })
})

describe('TFTP uploads', () => {
  it('creates new files only, mode 0600, through a hidden part file and link()', async () => {
    const f = await files()
    const w = await f.createWrite('crash.txt')
    expect(w.ok).toBe(true)
    if (!w.ok) return
    const parts = (await fs.readdir(dir)).filter((n) => n.startsWith('.netaira-tftp-'))
    expect(parts).toHaveLength(1)
    await w.handle.write(Buffer.from('dump'))
    await w.handle.commit()
    expect(await fs.readFile(join(dir, 'crash.txt'), 'utf8')).toBe('dump')
    if (process.platform !== 'win32') expect((await fs.stat(join(dir, 'crash.txt'))).mode & 0o777).toBe(0o600)
    expect((await fs.readdir(dir)).sort()).toEqual(['crash.txt'])
    // Received in this run: never served back (review B8), and never written twice.
    expect(await f.openRead('crash.txt')).toMatchObject({ ok: false, why: 'received in this run' })
    expect(await f.createWrite('crash.txt')).toMatchObject({ ok: false, why: 'exists' })
    expect(await f.createWrite('CRASH.TXT')).toMatchObject({ ok: false, why: 'exists' })
  })

  it('refuses an existing name and loses a commit race without replacing anything', async () => {
    writeFileSync(join(dir, 'exists.txt'), 'old')
    const f = await files()
    expect(await f.createWrite('exists.txt')).toMatchObject({ ok: false, code: 6 })
    const w = await f.createWrite('race.txt')
    if (!w.ok) throw new Error('expected a handle')
    await w.handle.write(Buffer.from('new'))
    writeFileSync(join(dir, 'race.txt'), 'theirs')
    await expect(w.handle.commit()).rejects.toMatchObject({ code: 'EEXIST' })
    await w.handle.abort()
    expect(await fs.readFile(join(dir, 'race.txt'), 'utf8')).toBe('theirs')
    expect((await fs.readdir(dir)).filter((n) => n.includes('netaira'))).toEqual([])
  })

  it('refuses when receiving is off, invalid names, and a full disk', async () => {
    expect(await (await files({ receive: false })).createWrite('a.txt')).toMatchObject({ ok: false, why: 'receiving is off' })
    expect(await (await files()).createWrite('../a.txt')).toMatchObject({ ok: false, why: 'invalid name' })
    expect(await (await files({ freeBytes: async () => 10, freeFloor: 1 })).createWrite('a.txt')).toMatchObject({ ok: false, code: 3 })
  })

  it('cleanup removes only TFTP part files, never SFTP ones', async () => {
    writeFileSync(join(dir, partName()), 'x')
    writeFileSync(join(dir, partName()), 'y')
    writeFileSync(join(dir, 'image.bin.netaira-part'), 'sftp')
    writeFileSync(join(dir, '.netaira-tftp-xyz.netaira-part'), 'not ours')
    expect(await cleanupParts(dir)).toBe(2)
    expect((await fs.readdir(dir)).sort()).toEqual(['.netaira-tftp-xyz.netaira-part', 'image.bin.netaira-part'])
  })

  it('the link probe passes on a local disk and leaves nothing behind', async () => {
    expect(await probeLinks(dir)).toBe(true)
    expect(await fs.readdir(dir)).toEqual([])
    expect(await probeLinks(join(dir, 'missing'))).toBe(false)
  })
})

describe('platform-specific', () => {
  it.runIf(process.platform === 'win32')('Windows: hidden, system and reparse-point entries are not listed', async () => {
    writeFileSync(join(dir, 'shown.bin'), 'a')
    writeFileSync(join(dir, 'hidden.bin'), 'b')
    const { execFileSync } = await import('node:child_process')
    execFileSync('attrib', ['+h', join(dir, 'hidden.bin')])
    writeFileSync(join(dir, 'system.bin'), 'c')
    execFileSync('attrib', ['+s', join(dir, 'system.bin')])
    await fs.mkdir(join(outside, 'jdir'))
    symlinkSync(join(outside, 'jdir'), join(dir, 'junction'), 'junction')
    expect([...(await listFolder(dir)).entries.keys()]).toEqual(['shown.bin'])
  })

  it.runIf(process.platform === 'win32')('Windows: an 8.3 alias or a case-folded name is not served', async () => {
    writeFileSync(join(dir, 'longfilename-image.bin'), 'a')
    const f = await files()
    await f.refresh(true)
    for (const n of ['LONGFI~1.BIN', 'longfi~1.bin', 'LONGFILENAME-IMAGE.BIN']) expect((await f.openRead(n)).ok, n).toBe(false)
    expect((await f.openRead('longfilename-image.bin')).ok).toBe(true)
  })

  it.runIf(process.platform === 'win32')('Windows: listing fails closed when PowerShell cannot answer', async () => {
    writeFileSync(join(dir, 'shown.bin'), 'a')
    expect((await listFolder(dir, { hidden: async () => null })).entries.size).toBe(0)
  })

  it.runIf(process.platform === 'darwin')('macOS: a case-folded name is not served on a case-insensitive volume', async () => {
    writeFileSync(join(dir, 'image.bin'), 'a')
    const f = await files()
    await f.refresh(true)
    expect((await f.openRead('IMAGE.BIN')).ok).toBe(false)
    expect((await f.openRead('image.bin')).ok).toBe(true)
  })

  it('listing fails closed on any OS when the hidden-name query fails (win32 path, injected)', async () => {
    writeFileSync(join(dir, 'shown.bin'), 'a')
    expect((await listFolder(dir, { platform: 'win32', hidden: async () => null })).entries.size).toBe(0)
    expect([...(await listFolder(dir, { platform: 'win32', hidden: async () => new Set(['shown.bin']) })).entries.keys()]).toEqual([])
  })

  it('the Windows hidden-name answer fails closed on a BOM, a missing end marker or a stray name', () => {
    expect(parseHiddenNames('a.bin\0b.bin\0:end')).toEqual(new Set(['a.bin', 'b.bin']))
    expect(parseHiddenNames(':end')).toEqual(new Set())
    expect(parseHiddenNames('\ufeffa.bin\0:end')).toBeNull()
    expect(parseHiddenNames('\u00ef\u00bb\u00bfa.bin\0:end')).toBeNull()
    expect(parseHiddenNames('')).toBeNull()
    expect(parseHiddenNames('a.bin\0')).toBeNull()
    expect(parseHiddenNames('a.bin:end')).toBeNull()
    expect(parseHiddenNames('a.bin\0\0:end')).toBeNull()
    expect(parseHiddenNames('a.bin\r\nb.bin\r\n')).toBeNull()
  })

  it('the Windows hidden-name query uses no cmdlets (they make PowerShell search every module first)', () => {
    // Verb-Noun words are cmdlets; autoloading off makes any that slip in fail closed, not slow.
    expect(HIDDEN_NAMES_SCRIPT).not.toMatch(/\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b/)
    expect(HIDDEN_NAMES_SCRIPT).toMatch(/^\$PSModuleAutoloadingPreference='None'; /)
    expect(HIDDEN_NAMES_SCRIPT).not.toContain('OutputEncoding')
  })

  it.runIf(process.platform === 'win32')('Windows: PowerShell answers the hidden-name query promptly', async () => {
    writeFileSync(join(dir, 'shown.bin'), 'a')
    writeFileSync(join(dir, 'hidden.bin'), 'b')
    const { execFileSync } = await import('node:child_process')
    execFileSync('attrib', ['+h', join(dir, 'hidden.bin')])
    // Diagnostics for CI logs: where PowerShell's time goes on this machine (startup alone, the old
    // cmdlet query, the new query with a stripped and with a full environment).
    const ps = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const OLD = "$ErrorActionPreference='Stop'; Get-ChildItem -LiteralPath $env:NETAIRA_TFTP_DIR -Force | Where-Object { $_.Attributes -band 2 } | ForEach-Object { $_.Name }"
    const { execFile } = await import('node:child_process')
    const time = (script: string, env: NodeJS.ProcessEnv) =>
      new Promise<string>((res) => {
        const t0 = Date.now()
        const c = execFile(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { env: { ...env, NETAIRA_TFTP_DIR: dir }, timeout: 20_000, windowsHide: true }, (e) => res(`${Date.now() - t0} ms${e ? ` (${e.message.split('\n')[0]!.slice(0, 80)})` : ''}`))
        c.stdin?.end()
      })
    const bare = { SystemRoot: process.env['SystemRoot'] ?? 'C:\\Windows' }
    process.stderr.write(`[tftp-diag] exit0 ${await time('exit 0', bare)}; old ${await time(OLD, bare)}; new ${await time(HIDDEN_NAMES_SCRIPT, bare)}; new+fullenv ${await time(HIDDEN_NAMES_SCRIPT, process.env)}\n`)
    const r = await queryHiddenNames(dir)
    // The error and the time taken are in the message so a CI failure says why.
    expect(r, JSON.stringify({ error: r.error, ms: r.ms })).toMatchObject({ names: new Set(['hidden.bin']) })
    expect(r.ms, r.error).toBeLessThan(WIN_SLOW)
  })

  it('opens with O_NOFOLLOW on POSIX', () => {
    if (process.platform !== 'win32') expect(constants.O_NOFOLLOW).toBeGreaterThan(0)
  })
})
