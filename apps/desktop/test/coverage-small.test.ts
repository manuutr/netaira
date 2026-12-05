import { mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { directoryCommand, parseScpDirectory, supportsScpDirectory } from '@shared/scp-directory'
import { chatProgress } from '../src/main/llm/chat-progress'
import { forwardNeedsConfirm, forwardQuestion } from '../src/main/files/forward-confirm'
import { writePrivateFile } from '../src/main/private-file'
import type { ChatProgress } from '@shared/workspace-chat'

/** Small main-process helpers that had no test of their own. */

describe('SCP directory listing (IOS)', () => {
  it('builds `dir` only for IOS-family platforms, a known file system root and plain path parts', () => {
    expect(supportsScpDirectory('iosxe')).toBe(true)
    expect(supportsScpDirectory('nxos')).toBe(false)
    expect(directoryCommand('iosxe', 'bootflash:')).toBe('dir bootflash:')
    expect(directoryCommand('ios', 'flash:/configs/old')).toBe('dir flash:/configs/old')
    for (const [platform, path] of [
      ['nxos', 'bootflash:'],
      ['iosxe', 'disk0:'],
      ['iosxe', 'bootflash:/../x'],
      ['iosxe', 'bootflash:/a b'],
      ['iosxe', 'bootflash:/a;show run'],
      ['iosxe', 'bootflash:/' + 'a'.repeat(1100)]
    ] as const) {
      expect(() => directoryCommand(platform, path), `${platform} ${path.slice(0, 30)}`).toThrow(/cannot be listed/)
    }
  })

  const LISTING = [
    'dir bootflash:',
    'Directory of bootflash:/',
    '',
    '   11  drwx            16384  Nov 3 2025 10:01:02 +00:00  lost+found',
    '   12  -rw-        485908824  Dec 1 2026 08:15:00 +00:00  cat9k_iosxe.17.12.04.SPA.bin',
    '   13  drwx             4096  Jan 9 2026 22:00:00  tracelogs',
    '   14  -rw-             2048  Feb 2 2026 01:02:03 +00:00  .',
    '   15  -rw-             2048  Feb 2 2026 01:02:03 +00:00  ../evil',
    '   16  -rw-             3000  Feb 2 2026 01:02:03 +00:00  backup config.txt',
    '',
    '11353194496 bytes total (8152387584 bytes free)',
    'core-sw1#'
  ].join('\r\n')

  it('lists folders first, then files by name, with sizes; drops names with separators and dot entries', () => {
    expect(parseScpDirectory(LISTING)).toEqual([
      { name: 'lost+found', folder: true, size: 16384 },
      { name: 'tracelogs', folder: true, size: 4096 },
      { name: 'backup config.txt', folder: false, size: 3000 },
      { name: 'cat9k_iosxe.17.12.04.SPA.bin', folder: false, size: 485908824 }
    ])
  })

  it('refuses output that is not a listing, or a listing line it cannot read', () => {
    expect(() => parseScpDirectory('% Invalid input detected')).toThrow(/did not return a directory listing/)
    expect(() => parseScpDirectory('Directory of flash:/\n  3  -rw-  12  yesterday  x.bin')).toThrow(/Unrecognised directory format/)
  })
})

describe('chat progress', () => {
  afterEach(() => vi.useRealTimers())

  it('is silent without a window to send to', () => {
    const p = chatProgress(undefined)
    expect(() => {
      p.onThinking!('x')
      p.onText!('y')
    }).not.toThrow()
    expect(p.onActivity).toBeUndefined()
  })

  it('forwards reasoning, says once that the answer is being written, and never forwards the answer', () => {
    const sent: ChatProgress[] = []
    const p = chatProgress((e) => sent.push(e))
    p.onThinking!('Checking the interface counters.')
    p.onThinking!('')
    p.onText!('   ')
    p.onText!('The link')
    p.onText!(' is down.')
    expect(sent).toEqual([{ kind: 'thinking', text: 'Checking the interface counters.' }, { kind: 'writing' }])
  })

  it('caps forwarded reasoning at 64 KiB per question', () => {
    const sent: ChatProgress[] = []
    const p = chatProgress((e) => sent.push(e))
    p.onThinking!('a'.repeat(60 * 1024))
    p.onThinking!('b'.repeat(10 * 1024))
    p.onThinking!('c')
    const total = sent.reduce((n, e) => n + (e.kind === 'thinking' ? e.text.length : 0), 0)
    expect(total).toBe(64 * 1024)
    expect(sent).toHaveLength(2)
  })

  it('sends a heartbeat at most once a second', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    const sent: ChatProgress[] = []
    const p = chatProgress((e) => sent.push(e))
    // Sent at 10.000 s and 11.000 s only; every call between is under a second since the last one.
    for (const t of [10_000, 10_000, 10_500, 10_999, 11_000, 11_400, 11_999]) {
      vi.setSystemTime(t)
      p.onActivity!()
    }
    expect(sent).toEqual([{ kind: 'activity' }, { kind: 'activity' }])
  })
})

describe('port forward confirmation (review M2)', () => {
  const dev = { name: 'core-sw1', host: '10.0.0.1' }

  it('asks for every remote forward and for any local or SOCKS forward not bound to loopback', () => {
    expect(forwardNeedsConfirm({ kind: 'R', bindHost: '127.0.0.1', bindPort: 8080, destHost: 'localhost', destPort: 80 })).toBe(true)
    expect(forwardNeedsConfirm({ kind: 'L', bindHost: '127.0.0.1', bindPort: 8080, destHost: '10.0.0.5', destPort: 80 })).toBe(false)
    expect(forwardNeedsConfirm({ kind: 'D', bindHost: '::1', bindPort: 1080 })).toBe(false)
    expect(forwardNeedsConfirm({ kind: 'L', bindHost: '0.0.0.0', bindPort: 8080, destHost: '10.0.0.5', destPort: 80 })).toBe(true)
    expect(forwardNeedsConfirm({ kind: 'D', bindHost: '', bindPort: 1080 })).toBe(true)
  })

  it('says who can reach what, with IPv6 bracketed and an empty bind named as every interface', () => {
    expect(forwardQuestion({ kind: 'R', bindHost: '', bindPort: 9000, destHost: 'fd00::5', destPort: 443 }, dev)).toEqual({
      message: 'Open a remote forward on core-sw1?',
      detail: 'The device (10.0.0.1) listens on (every interface):9000, and every connection to it is made to [fd00::5]:443 from this computer. Anyone who can reach that port on the device can reach [fd00::5]:443 through you.'
    })
    expect(forwardQuestion({ kind: 'D', bindHost: '0.0.0.0', bindPort: 1080 }, dev).detail).toMatch(/^This computer listens on 0\.0\.0\.0:1080, which is not loopback, as a SOCKS proxy through core-sw1 \(10\.0\.0\.1\)/)
    expect(forwardQuestion({ kind: 'L', bindHost: '0.0.0.0', bindPort: 8080, destHost: '10.0.0.5', destPort: 80 }, dev)).toMatchObject({ message: 'Open port 8080 on this computer to the network?' })
  })

  it('cleans the device name and host before they reach the dialog', () => {
    const q = forwardQuestion({ kind: 'R', bindHost: '0.0.0.0', bindPort: 1, destHost: 'a', destPort: 2 }, { name: 'sw‮1\nfake', host: 'h​ost' })
    expect(q.message).toBe('Open a remote forward on sw1 fake?')
    expect(q.detail).toContain('(host)')
  })
})

describe('private file', () => {
  const posix = process.platform !== 'win32'
  const dir = () => mkdtempSync(join(tmpdir(), 'netaira-private-'))

  it('writes strings, buffers and async chunks, leaving no temporary file behind', async () => {
    const d = dir()
    await writePrivateFile(join(d, 'a.txt'), 'hello')
    await writePrivateFile(join(d, 'b.bin'), Buffer.from([1, 2, 3]))
    await writePrivateFile(join(d, 'c.log'), (async function* () { yield 'one\n'; yield 'two\n' })())
    expect(readFileSync(join(d, 'a.txt'), 'utf8')).toBe('hello')
    expect([...readFileSync(join(d, 'b.bin'))]).toEqual([1, 2, 3])
    expect(readFileSync(join(d, 'c.log'), 'utf8')).toBe('one\ntwo\n')
    expect(readdirSync(d).sort()).toEqual(['a.txt', 'b.bin', 'c.log'])
  })

  it.runIf(posix)('is 0600 even when it replaces a world-readable file', async () => {
    const p = join(dir(), 'export.json')
    writeFileSync(p, 'old')
    chmodSync(p, 0o644)
    await writePrivateFile(p, 'secret')
    expect(statSync(p).mode & 0o777).toBe(0o600)
    expect(readFileSync(p, 'utf8')).toBe('secret')
  })

  it.runIf(posix)('replaces a symlink at the target instead of writing through it', async () => {
    const d = dir()
    const outside = join(dir(), 'victim.txt')
    writeFileSync(outside, 'untouched')
    symlinkSync(outside, join(d, 'export.json'))
    await writePrivateFile(join(d, 'export.json'), 'secret')
    expect(readFileSync(outside, 'utf8')).toBe('untouched')
    expect(readFileSync(join(d, 'export.json'), 'utf8')).toBe('secret')
  })

  it('removes the temporary file when writing fails', async () => {
    const d = dir()
    const failing = (async function* () { yield 'part'; throw new Error('disk full') })()
    await expect(writePrivateFile(join(d, 'x.log'), failing)).rejects.toThrow('disk full')
    expect(readdirSync(d)).toEqual([])
  })
})
