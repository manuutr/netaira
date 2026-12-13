import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { downloadInstaller, installerAsset, linuxPackage, nsisCacheDir, parseSums } from '../src/main/update/manual'

describe('installerAsset: the release file this install came from', () => {
  const v = '1.3.1'
  it('names the files release.yml publishes', () => {
    expect(installerAsset({ platform: 'win32', arch: 'x64', linuxPackage: null }, v)).toEqual({ file: 'Netaira-1.3.1-win-x64.exe', action: 'install' })
    expect(installerAsset({ platform: 'darwin', arch: 'arm64', linuxPackage: null }, v)).toEqual({ file: 'Netaira-1.3.1-mac-arm64.dmg', action: 'install' })
    expect(installerAsset({ platform: 'darwin', arch: 'x64', linuxPackage: null }, v)).toEqual({ file: 'Netaira-1.3.1-mac-x64.dmg', action: 'install' })
    expect(installerAsset({ platform: 'linux', arch: 'x64', linuxPackage: 'appimage' }, v)).toEqual({ file: 'Netaira-1.3.1-linux-x86_64.AppImage', action: 'show' })
    expect(installerAsset({ platform: 'linux', arch: 'x64', linuxPackage: 'deb' }, v)).toEqual({ file: 'Netaira-1.3.1-linux-amd64.deb', action: 'show' })
    expect(installerAsset({ platform: 'linux', arch: 'x64', linuxPackage: 'rpm' }, v)).toEqual({ file: 'Netaira-1.3.1-linux-x86_64.rpm', action: 'show' })
  })
  it('arm64: Windows on Arm and Linux on Arm get their own files', () => {
    expect(installerAsset({ platform: 'win32', arch: 'arm64', linuxPackage: null }, v)).toEqual({ file: 'Netaira-1.3.1-win-arm64.exe', action: 'install' })
    expect(installerAsset({ platform: 'linux', arch: 'arm64', linuxPackage: 'appimage' }, v)).toEqual({ file: 'Netaira-1.3.1-linux-arm64.AppImage', action: 'show' })
    expect(installerAsset({ platform: 'linux', arch: 'arm64', linuxPackage: 'deb' }, v)).toEqual({ file: 'Netaira-1.3.1-linux-arm64.deb', action: 'show' })
    expect(installerAsset({ platform: 'linux', arch: 'arm64', linuxPackage: 'rpm' }, v)).toEqual({ file: 'Netaira-1.3.1-linux-aarch64.rpm', action: 'show' })
    expect(installerAsset({ platform: 'linux', arch: 'arm64', linuxPackage: null }, v)).toBeNull()
  })
  it('nothing where no build exists, the packaging is unknown, or the version is not a version', () => {
    expect(installerAsset({ platform: 'win32', arch: 'ia32', linuxPackage: null }, v)).toBeNull()
    expect(installerAsset({ platform: 'linux', arch: 'arm', linuxPackage: 'deb' }, v)).toBeNull()
    expect(installerAsset({ platform: 'darwin', arch: 'ppc64', linuxPackage: null }, v)).toBeNull()
    expect(installerAsset({ platform: 'freebsd', arch: 'x64', linuxPackage: null }, v)).toBeNull()
    expect(installerAsset({ platform: 'linux', arch: 'x64', linuxPackage: null }, v)).toBeNull()
    expect(installerAsset({ platform: 'win32', arch: 'x64', linuxPackage: null }, '../../x')).toBeNull()
  })
  it('an AppImage first, then resources/package-type', () => {
    expect(linuxPackage({ APPIMAGE: '/a/H.AppImage' }, () => 'deb')).toBe('appimage')
    expect(linuxPackage({}, () => 'deb\n')).toBe('deb')
    expect(linuxPackage({}, () => 'rpm')).toBe('rpm')
    expect(linuxPackage({}, () => 'pacman')).toBeNull()
    expect(linuxPackage({}, () => null)).toBeNull()
  })
})

it('reads the packaged NSIS cache directory, including a quoted scoped app name, without accepting paths', () => {
  expect(nsisCacheDir("provider: github\nupdaterCacheDirName: '@netairadesktop-updater'\r\n")).toBe('@netairadesktop-updater')
  expect(nsisCacheDir('updaterCacheDirName: netaira-updater')).toBe('netaira-updater')
  expect(nsisCacheDir('updaterCacheDirName: ../other-updater')).toBeUndefined()
  expect(nsisCacheDir('updaterCacheDirName: C:\\other-updater')).toBeUndefined()
})

describe('parseSums', () => {
  it('reads sha256sum lines, binary marker included', () => {
    const a = 'a'.repeat(64)
    const m = parseSums(`${a}  Netaira-1.3.0-win-x64.exe\r\n${'B'.repeat(64)} *x.dmg\nnot a line\n`)
    expect(m.get('Netaira-1.3.0-win-x64.exe')).toBe(a)
    expect(m.get('x.dmg')).toBe('b'.repeat(64))
    expect(m.size).toBe(2)
  })
})

describe('downloadInstaller', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
  const payload = Buffer.from('MZ the installer bytes '.repeat(1000))
  const sha = createHash('sha256').update(payload).digest('hex')
  const file = 'Netaira-1.3.1-win-x64.exe'
  const base = 'https://github.com/o/r/releases'

  function fake(o: { sums?: string; body?: Buffer; redirectTo?: string; status?: number } = {}) {
    const urls: string[] = []
    const fetch = async (url: string) => {
      urls.push(url)
      if (url.endsWith('/SHA256SUMS.txt')) return new Response(o.sums ?? `${sha}  ${file}\n`, { status: o.status ?? 200 })
      const r = new Response(new Uint8Array(o.body ?? payload), { headers: { 'content-length': String((o.body ?? payload).length) } })
      if (o.redirectTo) Object.defineProperty(r, 'url', { value: o.redirectTo })
      return r
    }
    const dir = mkdtempSync(join(tmpdir(), 'netaira-upd-'))
    dirs.push(dir)
    return { fetch, dir, urls }
  }

  it('downloads from the tag, checks SHA256SUMS.txt, reports progress, drops older installers', async () => {
    const f = fake()
    writeFileSync(join(f.dir, 'Netaira-1.3.0-win-x64.exe'), 'old')
    const seen: number[] = []
    const path = await downloadInstaller({ fetch: f.fetch, dir: f.dir }, { base: `${base}/`, version: '1.3.1', file, onProgress: (p) => seen.push(p) })
    expect(f.urls).toEqual([`${base}/download/v1.3.1/SHA256SUMS.txt`, `${base}/download/v1.3.1/${file}`])
    expect(readFileSync(path)).toEqual(payload)
    expect(readdirSync(f.dir)).toEqual([file])
    expect(seen.at(-1)).toBe(100)
  })

  for (const scenario of ['reuse', 'ignore range', 'wrong range', 'corrupt cache', 'missing map', 'oversize block', 'bad checksum'] as const) {
    it('Windows differential update with ' + scenario, async () => {
      const f = fake()
      const oldDir = mkdtempSync(join(tmpdir(), 'netaira-cache-'))
      dirs.push(oldDir)
      const previous = { path: join(oldDir, 'installer.exe'), version: '1.3.0' }
      const first = Buffer.alloc(100_000, 65)
      const last = Buffer.alloc(100_000, 66)
      const changed = Buffer.from('new')
      const installer = Buffer.concat([first, changed, last])
      const cached = Buffer.concat([scenario === 'corrupt cache' ? last : first, Buffer.from('old'), last])
      writeFileSync(previous.path, cached)
      const hash = createHash('sha256').update(installer).digest('hex')
      const requests: string[] = []
      const fetch = async (url: string, range?: string) => {
        if (url.endsWith('SHA256SUMS.txt')) return new Response(`${scenario === 'bad checksum' ? sha : hash}  ${file}`)
        if (url.endsWith('.blockmap')) {
          if (scenario === 'missing map') return new Response(null, { status: 404 })
          const old = url.endsWith('/v1.3.0/Netaira-1.3.0-win-x64.exe.blockmap')
          const sizes = [scenario === 'oversize block' ? 1e12 : first.length, 3, last.length]
          const map = { version: '2', files: [{ offset: 0, sizes, checksums: ['a', old ? 'b' : 'c', 'd'] }] }
          return new Response(new Uint8Array(gzipSync(JSON.stringify(map))))
        }
        requests.push(range ?? 'full')
        if (!range || scenario === 'ignore range') return new Response(new Uint8Array(installer))
        const span = scenario === 'wrong range' ? '0-2' : '100000-100002'
        return new Response(new Uint8Array(changed), { status: 206, headers: { 'Content-Range': `bytes ${span}/${installer.length}` } })
      }
      const result = downloadInstaller({ fetch, dir: f.dir, previous }, { base, version: '1.3.1', file })
      if (scenario === 'bad checksum') {
        await expect(result).rejects.toThrow(/checksum/)
        expect(readdirSync(f.dir)).toEqual([])
      } else {
        expect(readFileSync(await result).equals(installer)).toBe(true)
        expect(readdirSync(f.dir)).toEqual([file])
      }
      expect(readFileSync(previous.path).equals(cached)).toBe(true)
      const range = 'bytes=100000-100002'
      expect(requests).toEqual(scenario === 'reuse' ? [range] :
        scenario === 'missing map' || scenario === 'oversize block' ? ['full'] : [range, 'full'])
    })
  }

  it('a stalled download ends with an error and leaves nothing behind', async () => {
    const f = fake()
    const stalled = async (url: string) => {
      if (url.endsWith('/SHA256SUMS.txt')) return f.fetch(url)
      // One chunk, then nothing more.
      const body = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array(payload.subarray(0, 100))) })
      return new Response(body, { headers: { 'content-length': String(payload.length) } })
    }
    await expect(downloadInstaller({ fetch: stalled, dir: f.dir, idleMs: 50 }, { base, version: '1.3.1', file })).rejects.toThrow(/stalled/)
    expect(readdirSync(f.dir)).toEqual([])
  })

  it('a mismatch deletes the download', async () => {
    const f = fake({ body: Buffer.from('something else') })
    await expect(downloadInstaller({ fetch: f.fetch, dir: f.dir }, { base, version: '1.3.1', file })).rejects.toThrow(/does not match the release checksum/)
    expect(readdirSync(f.dir)).toEqual([])
  })

  it('a file missing from the checksums is never downloaded', async () => {
    const f = fake({ sums: `${sha}  other.exe\n` })
    await expect(downloadInstaller({ fetch: f.fetch, dir: f.dir }, { base, version: '1.3.1', file })).rejects.toThrow(/not listed/)
    expect(f.urls).toHaveLength(1)
  })

  it('https only (loopback aside), and not redirected off it', async () => {
    const f = fake()
    await expect(downloadInstaller({ fetch: f.fetch, dir: f.dir }, { base: 'http://example.com/r', version: '1.3.1', file })).rejects.toThrow(/not https/)
    expect(f.urls).toEqual([])
    const r = fake({ redirectTo: 'http://evil.example/x.exe' })
    await expect(downloadInstaller({ fetch: r.fetch, dir: r.dir }, { base, version: '1.3.1', file })).rejects.toThrow(/redirected/)
    expect(existsSync(join(r.dir, file))).toBe(false)
    const status = fake({ status: 404 })
    await expect(downloadInstaller({ fetch: status.fetch, dir: status.dir }, { base, version: '1.3.1', file })).rejects.toThrow(/answered 404/)
  })
})
