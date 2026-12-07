/**
 * XMODEM/YMODEM through main's TransferService and the session host's TabModem, with a device
 * engine on the other end of an in-process link (messages hop through setImmediate, like the
 * utilityProcess port).
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { ACK, ByteQueue, CRC_REQUEST, EOT, NAK, frameBlock, receiveFile, sendFile, type ModemIO } from '@netaira/transports'
import type { AuditEntry } from '../src/main/db/audit'
import { TransferService, type FilesHost } from '../src/main/files/service'
import { TabModem } from '../src/session-host/modem'
import type { HostToMain, MainToHost } from '@shared/host-protocol'
import type { TransferEvent, TransferItem } from '@shared/files'
import type { Session } from '@shared/types'
import { FilesSchemas } from '../src/main/ipc/files'

vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: () => null }, dialog: {}, ipcMain: { handle: () => {}, on: () => {} }, nativeImage: {}, shell: {} }))

const root = mkdtempSync(join(tmpdir(), 'netaira-modem-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** The device: its engine reads what the tab writes. */
function device() {
  const fromTab = new ByteQueue()
  let toTab: (d: Uint8Array) => void = () => {}
  const io: ModemIO = { input: fromTab, write: (d) => setImmediate(() => toTab(Uint8Array.from(d))) }
  return { io, fromTab, connect: (fn: (d: Uint8Array) => void) => (toTab = fn) }
}

/** What Ctrl-C in the terminal does: the session host cancels the transfer itself. */
let hostCancel: (xferId: string) => void = () => {}

function setup(opts: { readOnly?: boolean } = {}) {
  const dev = device()
  const session = { id: 's1', name: 'rommon-1', host: '/dev/ttyUSB0', port: 0, protocol: 'serial', platform: 'ios', options: {} } as unknown as Session
  const events: TransferEvent[] = []
  const wc = { isDestroyed: () => false, send: (ch: string, e: TransferEvent) => ch === 'transfer:event' && events.push(e) } as unknown as WebContents
  const listeners = new Set<(m: HostToMain) => void>()
  const toMain = (m: HostToMain) => setImmediate(() => listeners.forEach((fn) => fn(m)))
  const modems = new Map<string, TabModem>()
  const host: FilesHost = {
    owned: (tabId, sender) => (tabId === 'tab1' && (!sender || sender === wc) ? { session, wc } : undefined),
    request: <T,>(build: (id: number) => MainToHost) =>
      new Promise<T>((resolve, reject) => {
        const m = build(1)
        if (m.t !== 'modem') return reject(new Error(`unexpected ${m.t}`))
        const modem = new TabModem(m.spec, { writeRaw: (d) => dev.fromTab.push(Uint8Array.from(d)), setRaw: () => {} }, toMain)
        modems.set(m.spec.xferId, modem)
        dev.connect((d) => modem.feed(d))
        // The reply hops like any other message, after the progress the host posted before it.
        setImmediate(() => modem.run().then((v) => setImmediate(() => resolve(v as T)), (e: unknown) => setImmediate(() => reject(e))))
      }),
    send: (m) =>
      setImmediate(() => {
        const modem = 'xferId' in m ? modems.get(m.xferId) : undefined
        if (m.t === 'xfer-data') modem?.data(m.d)
        else if (m.t === 'xfer-end') modem?.end()
        else if (m.t === 'xfer-cancel') modem?.cancel()
      }),
    onHostMessage: (fn) => (listeners.add(fn), () => listeners.delete(fn))
  }
  hostCancel = (id) => modems.get(id)?.cancel()
  const audit: AuditEntry[] = []
  const dl = mkdtempSync(join(root, 'dl-'))
  const svc = new TransferService({ host, audit: { append: (e) => audit.push(e) }, pickDir: async () => dl, readOnly: () => !!opts.readOnly })
  const finished = (id: string) =>
    new Promise<TransferItem>((resolve) => {
      const check = () => {
        const it = svc.list(wc).find((x) => x.id === id)
        if (it && ['done', 'error', 'cancelled'].includes(it.state)) return resolve(it)
        setTimeout(check, 10)
      }
      check()
    })
  return { dev, svc, wc, audit, dl, events, finished }
}

/** A scripted YMODEM sender that puts any text in block 0 (a real sender sanitizes its own). */
async function hostileYmodem(io: ModemIO, header: string, data: Uint8Array): Promise<void> {
  const until = async (want: number) => {
    for (;;) {
      const b = await io.input.read(3000)
      if (b === null) throw new Error(`no ${want}`)
      if (b === 0x18) throw new Error('cancelled by the receiver')
      if (b === want) return
    }
  }
  const h = new Uint8Array(128)
  h.set(new TextEncoder().encode(header))
  await until(CRC_REQUEST)
  io.write(frameBlock(0, h, true))
  await until(ACK)
  await until(CRC_REQUEST)
  const blk = new Uint8Array(128).fill(0x1a)
  blk.set(data)
  io.write(frameBlock(1, blk, true))
  await until(ACK)
  io.write(Uint8Array.of(EOT))
  await until(NAK)
  io.write(Uint8Array.of(EOT))
  await until(ACK)
  await until(CRC_REQUEST)
  io.write(frameBlock(0, new Uint8Array(128), true))
  await until(ACK)
}

const FILE = Uint8Array.from({ length: 3000 }, (_, i) => [0xff, 0x0d, 0x00, 0x1a, 0x18][i % 7] ?? (i * 31) & 0xff)

describe('XMODEM/YMODEM through the transfer queue', () => {
  it('sends a file with YMODEM: the device gets it whole; the audit names the file and size, never its contents', async () => {
    const { dev, svc, wc, audit, finished } = setup()
    const src = join(root, 'c2900-rommon.bin')
    writeFileSync(src, FILE)
    const got: number[] = []
    const rx = receiveFile(dev.io, { variant: 'ymodem', sink: { write: (d) => void got.push(...d) }, maxBytes: 1 << 20 })
    const item = await svc.modemSend('tab1', wc, src, 'ymodem')
    expect(item).toMatchObject({ protocol: 'ymodem', direction: 'upload', localName: 'c2900-rommon.bin', size: 3000, remotePath: 'YMODEM on rommon-1' })
    const done = await finished(item.id)
    expect(done).toMatchObject({ state: 'done', done: 3000, sha256: sha(FILE) })
    expect(done.blocks).toBeGreaterThan(0)
    expect(done.verify).toBeUndefined()
    expect(await rx).toMatchObject({ name: 'c2900-rommon.bin', size: 3000 })
    expect(Uint8Array.from(got)).toEqual(FILE)
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ source: 'transfer', command: 'ymodem send c2900-rommon.bin', kind: 'upload', decision: 'executed' })
    expect(audit[0]!.reason).toMatch(/3000 bytes, \d+ blocks, 0 retries/)
    // Review 1.5 M6: the row records the bytes actually written to the device (frames: header,
    // three 1 KiB blocks, two EOTs, end of batch), not the file size.
    expect(audit[0]!.bytes).toBe(133 + 3 * 1029 + 2 + 133)
    expect(audit[0]!.reason).toContain(`; ${133 + 3 * 1029 + 2 + 133} bytes written to the device`)
    expect(JSON.stringify(audit)).not.toContain(Buffer.from(FILE.subarray(0, 40)).toString('latin1'))
  })

  it('a send that stops after block 1 audits the bytes really written to the device (review 1.5 M6)', async () => {
    const { dev, svc, wc, audit, finished } = setup()
    const src = join(root, 'stops.bin')
    writeFileSync(src, FILE)
    // A receiver that asks once, on its own, then never answers.
    setTimeout(() => dev.io.write(Uint8Array.of(CRC_REQUEST)), 20)
    const item = await svc.modemSend('tab1', wc, src, 'xmodem')
    const first = await dev.fromTab.read(5000)
    expect(first).toBe(0x01)
    await new Promise((r) => setTimeout(r, 50))
    svc.cancel(wc, item.id)
    const done = await finished(item.id)
    expect(done.state).toBe('cancelled')
    expect(audit).toHaveLength(1)
    expect(audit[0]).toMatchObject({ command: 'xmodem send stops.bin', kind: 'upload', decision: 'cancelled', bytes: 133 })
    expect(audit[0]!.reason).toContain('; 133 bytes written to the device')
  }, 15_000)

  it('refuses (and audits) a send in read-only mode', async () => {
    const { svc, wc, audit } = setup({ readOnly: true })
    const src = join(root, 'x.bin')
    writeFileSync(src, 'x')
    await expect(svc.modemSend('tab1', wc, src, 'xmodem')).rejects.toThrow(/read-only/)
    expect(audit).toMatchObject([{ source: 'transfer', command: 'xmodem send x.bin', decision: 'refused' }])
    expect(svc.list(wc)).toEqual([])
  })

  it('receives with XMODEM into the download folder, padding kept, under a session-and-time name', async () => {
    const { dev, svc, wc, dl, finished } = setup()
    let pos = 0
    const tx = sendFile(dev.io, { variant: 'xmodem-1k', source: { size: 1000, read: async (n) => FILE.subarray(pos, (pos = Math.min(1000, pos + n))) } })
    const item = (await svc.modemReceive('tab1', wc, 'xmodem'))!
    const done = await finished(item.id)
    await tx
    expect(done.state).toBe('done')
    expect(done.localName).toMatch(/^rommon-1-xmodem-\d{8}-\d{6}\.bin$/)
    const out = readFileSync(join(dl, done.localName))
    expect(out.subarray(0, 1000)).toEqual(Buffer.from(FILE.subarray(0, 1000)))
    expect(out.length).toBe(1024)
    expect(readdirSync(dl)).toEqual([done.localName])
  })

  it('a YMODEM name is device input: no path escapes the folder, and an existing file is never replaced', async () => {
    const { dev, svc, wc, dl, finished } = setup()
    writeFileSync(join(dl, 'passwd'), 'mine')
    const tx = hostileYmodem(dev.io, '../../passwd\u00005', Uint8Array.of(1, 2, 3, 4, 5))
    const item = (await svc.modemReceive('tab1', wc, 'ymodem'))!
    const done = await finished(item.id)
    await tx
    expect(done).toMatchObject({ state: 'done', localName: 'passwd (2)', size: 5 })
    expect([...readFileSync(join(dl, 'passwd (2)'))]).toEqual([1, 2, 3, 4, 5])
    expect(readFileSync(join(dl, 'passwd'), 'utf8')).toBe('mine')
    expect(readdirSync(dl).sort()).toEqual(['passwd', 'passwd (2)'])
  })

  it('refuses a YMODEM file announced over the 256 MiB cap before any data', async () => {
    const { dev, svc, wc, dl, finished } = setup()
    const tx = hostileYmodem(dev.io, 'huge.bin\u0000999999999999', Uint8Array.of(1)).catch((e: Error) => e)
    const item = (await svc.modemReceive('tab1', wc, 'ymodem'))!
    const done = await finished(item.id)
    expect(done.state).toBe('error')
    expect(done.error).toMatch(/larger than the 256 MiB limit/)
    expect(await tx).toBeInstanceOf(Error)
    expect(readdirSync(dl)).toEqual([])
  })

  it('cancel sends CAN CAN to the device and leaves no part file behind', async () => {
    const { dev, svc, wc, dl, finished, audit } = setup()
    const item = (await svc.modemReceive('tab1', wc, 'xmodem'))!
    await new Promise((r) => setTimeout(r, 30))
    svc.cancel(wc, item.id)
    const done = await finished(item.id)
    expect(done.state).toBe('cancelled')
    const wire: number[] = []
    for (let b = await dev.fromTab.read(50); b !== null; b = await dev.fromTab.read(50)) wire.push(b)
    expect(wire.slice(-2)).toEqual([0x18, 0x18])
    expect(readdirSync(dl)).toEqual([])
    expect(audit[0]).toMatchObject({ command: expect.stringMatching(/^xmodem receive /), decision: 'cancelled' })
    await expect(svc.retry(wc, item.id)).rejects.toThrow(/Start the transfer on the device again/)
  })

  it('Ctrl-C in the terminal (a cancel inside the session host) ends as cancelled, not failed', async () => {
    const { svc, wc, finished, audit } = setup()
    const item = (await svc.modemReceive('tab1', wc, 'xmodem'))!
    await new Promise((r) => setTimeout(r, 30))
    hostCancel(item.id)
    const done = await finished(item.id)
    expect(done.state).toBe('cancelled')
    expect(audit[0]).toMatchObject({ decision: 'cancelled' })
  })

  it('IPC schemas: protocols are a closed list, no paths from the page', () => {
    expect(FilesSchemas.modemSend.safeParse({ tabId: 't', protocol: 'xmodem-1k' }).success).toBe(true)
    expect(FilesSchemas.modemSend.safeParse({ tabId: 't', protocol: 'zmodem' }).success).toBe(false)
    expect(FilesSchemas.modemSend.safeParse({ tabId: 't', protocol: 'xmodem', path: '/etc/passwd' }).success).toBe(false)
    expect(FilesSchemas.modemReceive.safeParse({ tabId: 't', protocol: 'xmodem-1k' }).success).toBe(false)
  })
})
