import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Transport } from '@netaira/transports'
import type { OpenSpec, PortToHost, PortToRenderer } from '@shared/host-protocol'
import { sign, verify, newKey } from '@shared/verdict'
import { closeKind, HostTab, type TabPort } from '../src/session-host/tab'

class FakeTransport extends EventEmitter implements Transport {
  readonly kind = 'ssh' as const
  paused = false
  written: string[] = []
  size = { cols: 0, rows: 0 }
  fail: Error | null = null
  async connect() {
    if (this.fail) throw this.fail
  }
  write(d: Buffer | string) {
    this.written.push(String(d))
  }
  resize(s: { cols: number; rows: number }) {
    this.size = s
  }
  pause() {
    this.paused = true
  }
  resume() {
    this.paused = false
  }
  end() {
    this.emit('close')
  }
}

class FakePort implements TabPort {
  sent: PortToRenderer[] = []
  private fn: ((e: { data: PortToHost }) => void) | null = null
  closed = false
  postMessage(m: PortToRenderer) {
    this.sent.push(m)
  }
  on(_e: 'message', fn: (e: { data: PortToHost }) => void) {
    this.fn = fn
  }
  start() {}
  close() {
    this.closed = true
  }
  fromRenderer(m: PortToHost) {
    this.fn?.({ data: m })
  }
  text() {
    return this.sent.map((m) => (m.t === 'd' ? m.d : '')).join('')
  }
}

const spec = (): OpenSpec => ({
  tabId: 't1',
  session: { id: 's1', name: 'core-sw1', host: 'h', port: 22, platform: 'iosxe', protocol: 'ssh', username: 'admin', logToFile: false } as OpenSpec['session'],
  cols: 80,
  rows: 24,
  auth: { username: 'admin', password: 'pw' },
  settings: { keepAliveSec: 0, autoReconnect: false, log: { dir: '/tmp', template: '%S.log', timestamps: false, rotateDaily: false } }
})

async function open() {
  const t = new FakeTransport()
  const states: string[] = []
  const tab = new HostTab(spec(), { state: (i) => states.push(i.state), makeTransport: () => t })
  await tab.connect()
  const port = new FakePort()
  tab.attach(port)
  return { t, tab, port, states }
}
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))

describe('HostTab', () => {
  it('relays output to the port in batches and keystrokes to the device', async () => {
    const { t, port, states } = await open()
    t.emit('data', Buffer.from('core-sw1#'))
    t.emit('data', Buffer.from(' '))
    await tick()
    expect(port.text()).toBe('core-sw1# ')
    expect(port.sent.filter((m) => m.t === 'd')).toHaveLength(1)
    expect(port.sent.some((m) => m.t === 'vitals' && m.sample.connectedAt)).toBe(true)
    port.fromRenderer({ t: 'w', d: 'show ver\r' })
    expect(t.written).toEqual(['show ver\r'])
    expect(states).toEqual(['connecting', 'connected'])
  })

  it('queues output until a port attaches', async () => {
    const t = new FakeTransport()
    const tab = new HostTab(spec(), { state: () => {}, makeTransport: () => t })
    await tab.connect()
    t.emit('data', Buffer.from('banner\r\n'))
    await tick()
    const port = new FakePort()
    tab.attach(port)
    expect(port.text()).toBe('banner\r\n')
  })

  it('pauses the device above the high watermark and resumes after acks', async () => {
    const { t, port } = await open()
    const chunk = 'x'.repeat(200 * 1024)
    for (let i = 0; i < 6; i++) {
      t.emit('data', Buffer.from(chunk))
      await tick()
    }
    expect(t.paused).toBe(true)
    port.fromRenderer({ t: 'a', n: 200 * 1024 })
    expect(t.paused).toBe(true) // 1000K still unacked, above the low watermark
    port.fromRenderer({ t: 'a', n: 500 * 1024 })
    expect(t.paused).toBe(false)
  })

  it('pauses within the batch, not after it: a resumed channel hands over megabytes at once', async () => {
    const { t } = await open()
    const chunk = Buffer.from('x'.repeat(64 * 1024))
    let taken = 0
    while (!t.paused && taken < 100) {
      t.emit('data', chunk) // all in one turn of the event loop, before any flush
      taken++
    }
    expect(taken).toBe(17) // 1024K is the high watermark
  })

  it('a window that reloads resumes a device the old one had paused', async () => {
    const { t, tab } = await open()
    for (let i = 0; i < 6; i++) {
      t.emit('data', Buffer.from('x'.repeat(200 * 1024)))
      await tick()
    }
    expect(t.paused).toBe(true)
    // The old window's acknowledgements will never come.
    tab.attach(new FakePort())
    expect(t.paused).toBe(false)
  })

  it('validates renderer messages', async () => {
    const { t, tab, port } = await open()
    port.fromRenderer({ t: 'r', cols: 5, rows: 24 })
    port.fromRenderer({ t: 'r', cols: 132.5, rows: 24 })
    port.fromRenderer({ t: 'w', d: 42 as unknown as string })
    port.fromRenderer(undefined as unknown as PortToHost)
    expect(t.size).toEqual({ cols: 0, rows: 0 })
    expect(t.written).toEqual([])
    port.fromRenderer({ t: 'r', cols: 132, rows: 40 })
    expect(t.size).toEqual({ cols: 132, rows: 40 })
    expect(tab.spec.cols).toBe(132)
  })

  it('blocks user input while the agent holds the lock, except Ctrl-C', async () => {
    const { t, tab, port } = await open()
    const onInterrupt = vi.fn()
    tab.lock = { owner: 'agent', onInterrupt }
    port.fromRenderer({ t: 'w', d: 'conf t\r' })
    expect(t.written).toEqual([])
    port.fromRenderer({ t: 'w', d: '\x03' })
    expect(onInterrupt).toHaveBeenCalledOnce()
  })

  it('does not retry permanent failures and wipes secrets on dispose', async () => {
    const t = new FakeTransport()
    const { TransportError } = await import('@netaira/transports')
    t.fail = new TransportError('auth', 'Authentication failed')
    const states: string[] = []
    const tab = new HostTab(spec(), { state: (i) => states.push(i.state), makeTransport: () => t })
    await expect(tab.connect()).rejects.toThrow('Authentication failed')
    expect(states.at(-1)).toBe('down')
    tab.dispose()
    expect(tab.spec.auth.password).toBeUndefined()
  })
})

describe('HostTab: a password read from 1Password lives for one attempt', () => {
  const opSpec = (): OpenSpec => {
    const s = spec()
    s.auth = { username: 'admin', password: 'from-op-1', transient: true }
    s.jump = [{ host: 'jump', port: 22, username: 'ops', label: 'bastion', auth: { username: 'ops', password: 'jump-op-1', transient: true } }]
    return s
  }

  it('forgets it after the attempt and asks main again before a reconnect', async () => {
    const used: (string | undefined)[] = []
    let n = 1
    const refreshAuth = vi.fn(async (s: OpenSpec) => {
      n++
      s.auth = { username: 'admin', password: `from-op-${n}`, transient: true }
      s.jump![0]!.auth = { username: 'ops', password: `jump-op-${n}`, transient: true }
      return null
    })
    const tab = new HostTab(opSpec(), {
      state: () => {},
      makeTransport: (s, password) => {
        used.push(password, s.jump?.[0]?.auth.password)
        return new FakeTransport()
      },
      refreshAuth
    })
    await tab.connect()
    // The first attempt used what main read when it opened the tab; nothing was asked.
    expect(refreshAuth).not.toHaveBeenCalled()
    expect(tab.spec.auth.password).toBeUndefined()
    expect(tab.spec.jump![0]!.auth.password).toBeUndefined()
    await tab.reconnect()
    expect(refreshAuth).toHaveBeenCalledTimes(1)
    expect(used).toEqual(['from-op-1', 'jump-op-1', 'from-op-2', 'jump-op-2'])
    expect(tab.spec.auth.password).toBeUndefined()
    // A password the user typed wins: 1Password is not asked.
    await tab.reconnect('typed')
    expect(refreshAuth).toHaveBeenCalledTimes(1)
    expect(used.at(-2)).toBe('typed')
    tab.dispose()
  })

  it('a failed read leaves the tab down with the reason', async () => {
    const states: string[] = []
    const tab = new HostTab(opSpec(), { state: (i) => states.push(i.state), makeTransport: () => new FakeTransport(), refreshAuth: async () => 'Core admin: 1Password CLI is not signed in.' })
    await tab.connect()
    await expect(tab.reconnect()).rejects.toThrow(/not signed in/)
    expect(states.at(-1)).toBe('down')
    expect(tab.info().detail).toMatch(/not signed in/)
    tab.dispose()
  })

  it('a stored (vault) password is kept for reconnects as before', async () => {
    const refreshAuth = vi.fn(async () => null)
    const tab = new HostTab(spec(), { state: () => {}, makeTransport: () => new FakeTransport(), refreshAuth })
    await tab.connect()
    expect(tab.spec.auth.password).toBe('pw')
    await tab.reconnect()
    expect(refreshAuth).not.toHaveBeenCalled()
    tab.dispose()
  })
})

describe('HostTab lifecycle (review fixes)', () => {
  it('a superseded connect neither clears the new transport nor reports failure', async () => {
    let release!: () => void
    const slow = new FakeTransport()
    slow.connect = () => new Promise<void>((_, rej) => (release = () => rej(new Error('late failure'))))
    const fresh = new FakeTransport()
    const ts = [slow, fresh]
    const states: string[] = []
    const tab = new HostTab(spec(), { state: (i) => states.push(i.state), makeTransport: () => ts.shift()! })
    const first = tab.connect()
    await tick(1)
    await tab.reconnect()
    release()
    await first
    expect(tab.info().state).toBe('connected')
    const port = new FakePort()
    tab.attach(port)
    port.fromRenderer({ t: 'w', d: 'x' })
    expect(fresh.written).toEqual(['x'])
  })

  it('Ctrl-C cancels a connection attempt in progress', async () => {
    const t = new FakeTransport()
    t.connect = () => new Promise<void>(() => {})
    const ended = vi.spyOn(t, 'end')
    const tab = new HostTab(spec(), { state: () => {}, makeTransport: () => t })
    void tab.connect()
    await tick(1)
    const port = new FakePort()
    tab.attach(port)
    port.fromRenderer({ t: 'w', d: '\x03' })
    expect(ended).toHaveBeenCalled()
    expect(tab.info().state).toBe('down')
  })

  it('refuses BREAK and modem signals while the agent holds the lock', async () => {
    const { t, tab, port } = await open()
    const brk = vi.fn()
    ;(t as unknown as { sendBreak: () => Promise<void> }).sendBreak = brk
    tab.lock = { owner: 'agent', onInterrupt: () => {} }
    port.fromRenderer({ t: 'b' } as PortToHost)
    expect(brk).not.toHaveBeenCalled()
  })

  it('serial lines: reports DTR/RTS after a change, keeps the old state when the port refuses, and BREAK while it is sent', async () => {
    const { t, port } = await open()
    // A serial transport: lines as the port has them.
    const lines = { dtr: true, rts: true, brk: false }
    let refuse = false
    Object.assign(t, {
      lines,
      setSignals: async (s: { dtr?: boolean; rts?: boolean }) => {
        if (refuse) throw new Error('Error: Inappropriate ioctl for device')
        if (s.dtr !== undefined) lines.dtr = s.dtr
        if (s.rts !== undefined) lines.rts = s.rts
      },
      sendBreak: async () => {}
    })
    const sigs = () => port.sent.filter((m) => m.t === 'sig')
    port.fromRenderer({ t: 'sig', dtr: false })
    await tick(1)
    expect(sigs().at(-1)).toEqual({ t: 'sig', dtr: false, rts: true, brk: false })
    refuse = true
    port.fromRenderer({ t: 'sig', rts: false })
    await tick(1)
    expect(sigs().at(-1)).toEqual({ t: 'sig', dtr: false, rts: true, brk: false, error: 'The port refused the change: Inappropriate ioctl for device' })
    port.fromRenderer({ t: 'b' })
    await tick(1)
    expect(sigs().slice(-2).map((m) => (m as { brk: boolean }).brk)).toEqual([true, false])
  })

  it('a bad log folder does not block the session', async () => {
    const t = new FakeTransport()
    const s = spec()
    s.session.logToFile = true
    // A regular file where the log folder should be: mkdir fails (ENOTDIR).
    const base = mkdtempSync(join(tmpdir(), 'hoplog-'))
    writeFileSync(join(base, 'file'), '')
    s.settings.log.dir = join(base, 'file', 'logs')
    const tab = new HostTab(s, { state: () => {}, makeTransport: () => t })
    await tab.connect()
    expect(tab.info().state).toBe('connected')
  })

  it('no output after dispose', async () => {
    const { t, tab, port } = await open()
    tab.dispose()
    t.emit('data', Buffer.from('late'))
    await tick()
    expect(port.text()).not.toContain('late')
  })

  it('classifies close reasons', () => {
    expect(closeKind('logout: session ended by the device', 60_000)).toEqual({ text: 'session ended by the device', deliberate: true })
    expect(closeKind('remote-closed: Connection closed by remote host', 2_000).deliberate).toBe(true)
    expect(closeKind('remote-closed: Connection closed by remote host', 60_000).deliberate).toBe(false)
    expect(closeKind('keepalive timeout', 1_000).deliberate).toBe(false)
    expect(closeKind(undefined, 0).deliberate).toBe(true)
  })
})

describe('verdict tokens', () => {
  const key = newKey()
  it('verify a token bound to one tab and command', () => {
    const tok = sign(key, { tabId: 't1', command: 'show version', kind: 'read', platform: 'iosxe' })
    expect(verify(key, tok, 't1', 'show version')?.kind).toBe('read')
    expect(verify(key, tok, 't2', 'show version')).toBeNull()
    expect(verify(key, tok, 't1', 'reload')).toBeNull()
    expect(verify(newKey(), tok, 't1', 'show version')).toBeNull()
  })
  it('reject tampered and expired tokens', () => {
    const tok = sign(key, { tabId: 't1', command: 'show run', kind: 'read', platform: 'iosxe' }, 0)
    expect(verify(key, tok, 't1', 'show run', 1)).not.toBeNull()
    expect(verify(key, tok, 't1', 'show run', 61_000)).toBeNull()
    const [body, sig] = tok.split('.')
    const forged = JSON.parse(Buffer.from(body!, 'base64url').toString())
    forged.kind = 'config'
    expect(verify(key, Buffer.from(JSON.stringify(forged)).toString('base64url') + '.' + sig, 't1', 'show run', 1)).toBeNull()
    expect(verify(key, 'garbage', 't1', 'show run')).toBeNull()
  })
  it('bind the platform, the disruptive acknowledgement and the probe candidates', () => {
    const forge = (tok: string, patch: Record<string, unknown>) => {
      const [body, sig] = tok.split('.')
      const v = { ...JSON.parse(Buffer.from(body!, 'base64url').toString()), ...patch }
      return Buffer.from(JSON.stringify(v)).toString('base64url') + '.' + sig
    }
    const dis = sign(key, { tabId: 't1', command: 'clear ip bgp *', kind: 'disruptive', platform: 'iosxe', ack: 'core-sw1' })
    expect(verify(key, dis, 't1', 'clear ip bgp *')).toMatchObject({ kind: 'disruptive', ack: 'core-sw1', platform: 'iosxe' })
    expect(verify(key, forge(dis, { ack: 'edge-r1' }), 't1', 'clear ip bgp *')).toBeNull()
    expect(verify(key, forge(dis, { platform: 'eos' }), 't1', 'clear ip bgp *')).toBeNull()
    const cfg = sign(key, { tabId: 't1', command: 'clear ip bgp *', kind: 'config', platform: 'iosxe' })
    expect(verify(key, forge(cfg, { kind: 'disruptive', ack: 'core-sw1' }), 't1', 'clear ip bgp *')).toBeNull()
    const probe = sign(key, { tabId: 't1', command: 'show version', kind: 'read', platform: 'auto', probe: ['ios', 'iosxe'] })
    expect(verify(key, probe, 't1', 'show version')?.probe).toEqual(['ios', 'iosxe'])
    expect(verify(key, forge(probe, { probe: ['ios', 'iosxe', 'junos'] }), 't1', 'show version')).toBeNull()
  })

  it('writes a status notice above the prompt and draws the prompt again', async () => {
    const { t, tab, port } = await open()
    t.emit('data', Buffer.from('Last login: today\r\n'))
    t.emit('data', Buffer.from('leaf1#'))
    ;(tab as unknown as { notice: (s: string) => void }).notice('forward L 127.0.0.1:1 → h:2: listening')
    await tick()
    // The device just sent that line: wait until it is quiet.
    expect(port.text()).toBe('Last login: today\r\nleaf1#')
    await tick(600)
    expect(port.text()).toBe('Last login: today\r\nleaf1#\r\x1b[2K\x1b[90m[netaira] forward L 127.0.0.1:1 → h:2: listening\x1b[0m\r\nleaf1#')
  })

  it('never splits a line the device is still sending', async () => {
    const { t, tab, port } = await open()
    t.emit('data', Buffer.from('Building configuration'))
    ;(tab as unknown as { notice: (s: string) => void }).notice('forward D 127.0.0.1:1080 (SOCKS5): listening')
    await tick(100)
    t.emit('data', Buffer.from('...\r\n[OK]\r\nleaf1#'))
    await tick(600)
    expect(port.text()).toBe('Building configuration...\r\n[OK]\r\nleaf1#\r\x1b[2K\x1b[90m[netaira] forward D 127.0.0.1:1080 (SOCKS5): listening\x1b[0m\r\nleaf1#')
  })

  it('writes a notice on its own lines when the cursor is at a line start, and holds it while the agent types', async () => {
    const { t, tab, port } = await open()
    t.emit('data', Buffer.from('banner\r\n'))
    const notice = (tab as unknown as { notice: (s: string) => void }).notice.bind(tab)
    notice('one')
    await tick()
    expect(port.text()).toBe('banner\r\n\r\n\x1b[90m[netaira] one\x1b[0m\r\n')
    tab.lock = { owner: 'agent' } as unknown as HostTab['lock']
    notice('two')
    await tick(250)
    expect(port.text()).not.toContain('two')
    tab.lock = null
    await tick(250)
    expect(port.text()).toContain('[netaira] two')
  })
})

describe('saved forwards on connect (review M4, M10)', () => {
  const withForwards = (background?: boolean): OpenSpec => {
    const s = spec()
    const forwards = [
      { id: 'lo', kind: 'L' as const, bindHost: '127.0.0.1', bindPort: 0, destHost: '10.0.0.1', destPort: 80 },
      { id: 'name', kind: 'D' as const, bindHost: 'localhost', bindPort: 0 },
      { id: 'v6', kind: 'D' as const, bindHost: '::1', bindPort: 0 },
      { id: 'off', kind: 'D' as const, bindHost: '127.0.0.1', bindPort: 0, autoStart: false },
      ...['0', '0.0', '0x0', '::0', '0:0:0:0:0:0:0:0', '0.0.0.0', '::', '*', '', '192.168.1.20'].map((h, i) => ({ id: `w${i}`, kind: 'R' as const, bindHost: h, bindPort: 8000 + i, destHost: '127.0.0.1', destPort: 22 }))
    ]
    return { ...s, ...(background ? { background } : {}), session: { ...s.session, options: { ssh: { forwards } } } as OpenSpec['session'] }
  }
  it('only loopback-bound saved forwards start by themselves', () => {
    const tab = new HostTab(withForwards(), { state: () => {}, makeTransport: () => new FakeTransport() })
    expect(tab.savedForwards().map((f) => f.id)).toEqual(['lo', 'name', 'v6'])
    tab.dispose()
  })
  it('a background connection gets no forwards at all', () => {
    const tab = new HostTab(withForwards(true), { state: () => {}, makeTransport: () => new FakeTransport() })
    expect(tab.savedForwards()).toEqual([])
    expect(tab.forwards).toBeNull()
    tab.dispose()
  })
})

describe('paced paste in the session host', () => {
  const pasteMsgs = (port: FakePort) => port.sent.filter((m) => m.t === 'paste')

  it('off (the default): a paste is written exactly as typing it would be', async () => {
    const { t, port } = await open()
    port.fromRenderer({ t: 'p', d: 'show clock\rshow version\r' })
    expect(t.written).toEqual(['show clock\rshow version\r'])
    expect(pasteMsgs(port).filter((m) => !m.done)).toEqual([])
  })

  it('on: lines go one by one, with progress; single lines and keystrokes are never delayed', async () => {
    const { t, tab, port } = await open()
    tab.setPace({ lineMs: 40, charMs: 0, waitPrompt: false })
    port.fromRenderer({ t: 'p', d: 'show clock' })
    expect(t.written).toEqual(['show clock'])
    t.written = []
    port.fromRenderer({ t: 'p', d: 'one\rtwo\rthree\r' })
    expect(t.written).toEqual(['one\r'])
    expect(tab.pasting()).toBe(true)
    // Typed meanwhile: held until the paste ends, not mixed into its lines.
    port.fromRenderer({ t: 'w', d: 'x' })
    expect(t.written).toEqual(['one\r'])
    await tick(150)
    expect(t.written).toEqual(['one\r', 'two\r', 'three\r', 'x'])
    expect(pasteMsgs(port).slice(1)).toEqual([
      { t: 'paste', sent: 0, total: 3 },
      { t: 'paste', sent: 1, total: 3 },
      { t: 'paste', sent: 2, total: 3 },
      { t: 'paste', sent: 3, total: 3 },
      { t: 'paste', sent: 3, total: 3, done: true }
    ])
    expect(tab.pasting()).toBe(false)
  })

  it('Esc (cancel) stops after the current line; Ctrl-C stops at once and still reaches the device', async () => {
    const { t, tab, port } = await open()
    tab.setPace({ lineMs: 30, charMs: 0, waitPrompt: false })
    port.fromRenderer({ t: 'p', d: 'a\rb\rc\r' })
    port.fromRenderer({ t: 'pc' })
    await tick(100)
    expect(t.written).toEqual(['a\r'])
    expect(pasteMsgs(port).at(-1)).toEqual({ t: 'paste', sent: 1, total: 3, done: true, cancelled: true })
    await tick(200)
    expect(port.text()).toContain('Paste stopped: 1 of 3 lines sent.')

    t.written = []
    port.fromRenderer({ t: 'p', d: 'd\re\rf\r' })
    port.fromRenderer({ t: 'w', d: 'zz' })
    port.fromRenderer({ t: 'w', d: '\x03' })
    await tick(100)
    // The held "zz" is dropped with the rest: Ctrl-C clears the line anyway.
    expect(t.written).toEqual(['d\r', '\x03'])
  })

  it('waits for the prompt between lines when asked', async () => {
    const { t, tab, port } = await open()
    tab.setPace({ lineMs: 0, charMs: 0, waitPrompt: true })
    t.emit('data', Buffer.from('core-sw1#'))
    port.fromRenderer({ t: 'p', d: 'conf t\rinterface Gi1/0/1\r' })
    expect(t.written).toEqual(['conf t\r'])
    t.emit('data', Buffer.from('conf t\r\nEnter configuration commands, one per line.\r\n'))
    expect(t.written).toHaveLength(1)
    t.emit('data', Buffer.from('core-sw1(config)#'))
    expect(t.written).toEqual(['conf t\r', 'interface Gi1/0/1\r'])
  })

  it('stops when the connection drops, and the executor does not type during a paste', async () => {
    const { t, tab, port } = await open()
    tab.setPace({ lineMs: 30, charMs: 0, waitPrompt: false })
    port.fromRenderer({ t: 'p', d: 'a\rb\r' })
    const { execute } = await import('../src/session-host/executor')
    const r = await execute(tab, 'iosxe', 'show clock', { timeoutMs: 1000, capBytes: 1000 })
    expect(r.status).toBe('error')
    expect(r.error).toMatch(/paste is still being sent/)
    t.emit('close', 'connection reset')
    await tick(80)
    expect(t.written).toEqual(['a\r'])
    expect(pasteMsgs(port).at(-1)).toMatchObject({ done: true, cancelled: true })
  })

  it('a reloaded window gets the running paste back', async () => {
    const { tab, port } = await open()
    tab.setPace({ lineMs: 1000, charMs: 0, waitPrompt: false })
    port.fromRenderer({ t: 'p', d: 'a\rb\r' })
    expect(pasteMsgs(port).length).toBeGreaterThan(0)
    const next = new FakePort()
    tab.attach(next)
    expect(next.sent.filter((m) => m.t === 'paste')).toEqual([{ t: 'paste', sent: 1, total: 2 }])
    tab.dispose()
    // With none running, a new window is told so (a strip left from a restarted host clears).
    const quiet = await open()
    expect(quiet.port.sent.filter((m) => m.t === 'paste')).toEqual([{ t: 'paste', sent: 0, total: 0, done: true }])
  })

  it('a huge paste of blank lines is classified in linear time', async () => {
    const { t, tab, port } = await open()
    tab.setPace({ lineMs: 10, charMs: 0, waitPrompt: false })
    const blank = 'x' + '\r '.repeat(400_000)
    const at = performance.now()
    port.fromRenderer({ t: 'p', d: blank })
    expect(performance.now() - at).toBeLessThan(500)
    expect(t.written).toEqual([blank])
  })
})

// Review F21: one countdown (the strip's, from retryAt), and one terminal line per outage.
describe('HostTab reconnect: one retryAt, one line', () => {
  it('the terminal says "Connection lost" once; the detail carries no countdown; vitals carry retryAt and retryWait', async () => {
    vi.useFakeTimers()
    try {
      const first = new FakeTransport()
      const failing = () => Object.assign(new FakeTransport(), { fail: new Error('connect ECONNREFUSED') })
      const ts = [first, failing(), failing(), failing()]
      const infos: { state: string; detail?: string }[] = []
      const tab = new HostTab({ ...spec(), settings: { ...spec().settings, autoReconnect: true } }, { state: (i) => infos.push(i), makeTransport: () => ts.shift() ?? failing() })
      await tab.connect()
      const port = new FakePort()
      tab.attach(port)
      first.emit('close', 'Connection reset')
      const vitals = () => port.sent.filter((m) => m.t === 'vitals').at(-1) as Extract<PortToRenderer, { t: 'vitals' }>
      await vi.advanceTimersByTimeAsync(300)
      expect(vitals().sample).toMatchObject({ retryWait: 2000, retryAt: expect.any(Number) })
      await vi.advanceTimersByTimeAsync(2_100)
      await vi.advanceTimersByTimeAsync(4_100)
      const reconnecting = infos.filter((i) => i.state === 'reconnecting' && i.detail)
      expect(reconnecting.length).toBeGreaterThanOrEqual(2)
      for (const i of reconnecting) expect(i.detail).not.toMatch(/retry in/)
      expect(port.text().match(/Reconnecting/g)).toHaveLength(1)
      // G7: exactly one line for the outage; the failed attempts are not printed one by one.
      expect(port.text()).toContain('Connection lost. Reconnecting…')
      expect(port.text()).not.toMatch(/Connection failed/)
      tab.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('G7: one line when the link is lost, one summary when it is back, routine sign-in lines not repeated', async () => {
    vi.useFakeTimers()
    try {
      const first = new FakeTransport()
      const failing = () => Object.assign(new FakeTransport(), { fail: new Error('connect ECONNREFUSED') })
      const back = new FakeTransport()
      const ts: FakeTransport[] = [first, failing(), failing(), back]
      const tab = new HostTab({ ...spec(), settings: { ...spec().settings, autoReconnect: true } }, {
        state: () => {},
        makeTransport: (_s, _p, notice) => {
          const t = ts.shift() ?? failing()
          // The transport reports its sign-in on every attempt.
          if (!t.fail) notice('authenticated with password')
          return t
        }
      })
      await tab.connect()
      const port = new FakePort()
      tab.attach(port)
      await vi.advanceTimersByTimeAsync(50)
      const before = port.text()
      expect(before).toContain('authenticated with password')
      first.emit('close', 'Connection reset')
      await vi.advanceTimersByTimeAsync(2_100 + 4_100 + 8_100)
      const during = port.text().slice(before.length)
      expect(during.match(/\[netaira\]/g)).toHaveLength(2)
      expect(during).toContain('Connection lost. Reconnecting…')
      expect(during).toMatch(/Reconnected after 14s/)
      expect(during).not.toMatch(/Connection failed|authenticated with/)
      expect(tab.state).toBe('connected')
      tab.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('G7: after the last attempt the tab is down with gaveUp in its vitals, and Enter starts over', async () => {
    vi.useFakeTimers()
    try {
      const first = new FakeTransport()
      const failing = () => Object.assign(new FakeTransport(), { fail: new Error('connect ECONNREFUSED') })
      const tab = new HostTab({ ...spec(), settings: { ...spec().settings, autoReconnect: true } }, { state: () => {}, makeTransport: () => (first.listenerCount('close') ? failing() : first) })
      await tab.connect()
      const port = new FakePort()
      tab.attach(port)
      first.emit('close', 'Connection reset')
      await vi.advanceTimersByTimeAsync(400_000)
      expect(tab.state).toBe('down')
      const vitals = port.sent.filter((m) => m.t === 'vitals').at(-1) as Extract<PortToRenderer, { t: 'vitals' }>
      expect(vitals.sample.gaveUp).toMatchObject({ attempts: 10, since: expect.any(Number) })
      const text = port.text()
      expect(text.match(/\[netaira\]/g)).toHaveLength(2)
      expect(text).toContain('Could not reconnect after 10 attempts. Press Enter to try again.')
      tab.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})
