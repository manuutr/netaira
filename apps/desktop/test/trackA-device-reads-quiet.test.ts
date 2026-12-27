import { EventEmitter } from 'node:events'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Transport } from '@netaira/transports'
import type { OpenSpec, PortToHost, PortToRenderer } from '@shared/host-protocol'
import type { Session } from '@shared/types'
import { HostTab, type TabPort } from '../src/session-host/tab'
import { execute } from '../src/session-host/executor'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import { parseSafe } from '../src/main/parse/safe'
import { registerParser } from '../src/main/productivity/parsers'
import { GuardedRunner } from '../src/main/productivity/runner'
import { DeviceReads, readsInBackground } from '../src/main/productivity/device-reads'
import type { AgentTab, ExecOpts, TabControl } from '../src/main/host/client'
import { simHost, testSettings, type SimHost } from './fleet-helpers'

/**
 * G12: device-panel reads (CDP/LLDP neighbours, change-check snapshots) never scroll the user's
 * live terminal. A session that signs in on its own reads on a background connection; any other
 * reads on its tab with the output folded, and the terminal gets one line for the whole batch.
 */

describe('which sessions read in the background (the backup rules)', () => {
  const s = (over: Partial<Session>) => ({ protocol: 'ssh', ephemeral: false, credentialId: 'c1', options: {}, ...over }) as Session
  it('SSH with a stored credential or the agent; never telnet, serial, quick connect or a typed password', () => {
    expect(readsInBackground(s({}))).toBe(true)
    expect(readsInBackground(s({ credentialId: null, options: { ssh: { useAgent: true } } }))).toBe(true)
    expect(readsInBackground(s({ credentialId: null }))).toBe(false)
    expect(readsInBackground(s({ protocol: 'telnet' }))).toBe(false)
    expect(readsInBackground(s({ protocol: 'serial' }))).toBe(false)
    expect(readsInBackground(s({ ephemeral: true }))).toBe(false)
  })
})

describe('device-panel reads on a simulated switch', () => {
  let host: SimHost
  beforeAll(async () => {
    registerParser((p, c, t, o) => parseSafe(p, c, t, o?.budgetMs, o?.budget))
    host = await simHost([{ name: 'core-sw1', platform: 'iosxe' }, { name: 'dist-eos1', platform: 'eos' }])
  })
  afterAll(async () => {
    registerParser(null)
    await host.stop()
  })

  /** The simulated host with every exec and note recorded per tab, and the session's credential set as asked. */
  let moved = ''
  const setup = async (credential: boolean, promptOf?: (tabId: string, real: Awaited<ReturnType<TabControl['prompt']>>) => Awaited<ReturnType<TabControl['prompt']>>) => {
    const s = host.sessions.find((x) => x.name === 'core-sw1')!
    s.credentialId = credential ? 'cred-1' : null
    const { tabId } = await host.openBackground(s.id)
    const execs: { tabId: string; command: string; fold?: string }[] = []
    const notes: { tabId: string; text: string }[] = []
    const term: TabControl = {
      get: (id) => { const t = host.get(id); return t && id === moved ? { ...t, moved: true } : t },
      exec: (tab: AgentTab, command, kind, o: ExecOpts) => {
        execs.push({ tabId: tab.tabId, command, ...(o.fold ? { fold: o.fold } : {}) })
        return host.exec(tab, command, kind, o)
      },
      mode: (tab) => host.mode(tab),
      prompt: async (tab) => {
        const real = await host.prompt(tab)
        return promptOf ? promptOf(tab.tabId, real) : real
      },
      note: (tab, text) => notes.push({ tabId: tab.tabId, text })
    }
    const opened: string[] = []
    const closed: string[] = []
    const bgHost = {
      openBackground: async (id: string, signal?: AbortSignal) => {
        const t = await host.openBackground(id, signal)
        opened.push(t.tabId)
        return t
      },
      close: (id: string) => {
        closed.push(id)
        host.close(id)
      }
    }
    const audit = new AuditLog(openDb(':memory:'))
    const reads = new DeviceReads({ runner: new GuardedRunner({ term, settings: testSettings(), audit }), repo: { listSessions: () => host.sessions }, host: bgHost })
    return { tabId, reads, execs, notes, opened, closed, audit }
  }

  it('a session that signs in on its own: every command on a background connection, nothing on the tab, closed after', async () => {
    const { tabId, reads, execs, notes, opened, closed, audit } = await setup(true)
    const v = await reads.neighbors(tabId)
    expect(v.links.length).toBeGreaterThan(0)
    expect(opened).toHaveLength(1)
    expect(execs.length).toBeGreaterThan(0)
    expect(execs.every((e) => e.tabId === opened[0])).toBe(true)
    expect(execs.some((e) => e.tabId === tabId)).toBe(false)
    expect(notes).toEqual([])
    expect(closed).toEqual(opened)
    // Still guarded and on record, saying where it ran.
    expect(audit.list().every((r) => r.source === 'neighbors' && r.kind === 'read' && r.decision === 'executed' && /background connection/.test(r.reason))).toBe(true)
    host.close(tabId)
  })

  it('a tab on the address from before an edit: read on the tab, though the session could sign in by itself and the hostname matches', async () => {
    const { tabId, reads, execs, opened } = await setup(true)
    moved = tabId
    try {
      expect((await reads.neighbors(tabId)).links.length).toBeGreaterThan(0)
      expect(opened).toEqual([])
      expect(execs.length).toBeGreaterThan(0)
      expect(execs.every((e) => e.tabId === tabId && e.fold === 'read')).toBe(true)
    } finally {
      moved = ''
      host.close(tabId)
    }
  })

  it('a session that needs a typed sign-in: reads on the tab, folded, and one line for the batch', async () => {
    const { tabId, reads, execs, notes, opened } = await setup(false)
    await reads.before(tabId, ['interfaces', 'ospf'])
    expect(opened).toEqual([])
    expect(execs.map((e) => [e.tabId, e.fold])).toEqual([[tabId, 'read'], [tabId, 'read']])
    expect(notes).toEqual([{ tabId, text: 'Device panel read 2 show commands here; output in the panel' }])
    host.close(tabId)
  })

  it('a background connection that lands on another device or privilege is closed; the tab is used, folded', async () => {
    let bg = ''
    const { tabId, reads, execs, opened, closed } = await setup(true, (id, real) => (id === bg ? { ...real, mode: 'user', prompt: 'core-sw1>' } : real))
    const orig = reads as unknown as { d: { host: { openBackground: (id: string, s?: AbortSignal) => Promise<{ tabId: string }> } } }
    const open = orig.d.host.openBackground
    orig.d.host.openBackground = async (id, s) => {
      const t = await open(id, s)
      bg = t.tabId
      return t
    }
    await reads.neighbors(tabId)
    expect(opened).toHaveLength(1)
    expect(closed).toEqual(opened)
    expect(execs.every((e) => e.tabId === tabId && e.fold === 'read')).toBe(true)
    host.close(tabId)
  })

  it('Stop while the background connection opens: nothing is sent anywhere', async () => {
    const { tabId, reads, execs } = await setup(true)
    const p = reads.neighbors(tabId)
    reads.cancel(tabId)
    await expect(p).rejects.toThrow('Stopped')
    expect(execs).toEqual([])
    host.close(tabId)
  })
})

/** A device that echoes and answers any show command with a few lines and the prompt. */
class Device extends EventEmitter implements Transport {
  readonly kind = 'ssh' as const
  private line = ''
  async connect() {}
  write(d: Buffer | string) {
    for (const ch of String(d)) {
      if (ch === '\r') {
        const cmd = this.line.trim()
        this.line = ''
        const body = cmd ? 'Device ID: dist-eos1\r\nInterface: Gi1/0/48\r\nPort ID: Ethernet48\r\n' : ''
        setTimeout(() => this.emit('data', Buffer.from(`\r\n${body}core-sw1#`)), 5)
      } else if (ch < ' ') this.line = ''
      else {
        this.line += ch
        this.emit('data', Buffer.from(ch))
      }
    }
  }
  resize() {}
  pause() {}
  resume() {}
  end() {
    this.emit('close')
  }
}

class Port implements TabPort {
  sent: PortToRenderer[] = []
  postMessage(m: PortToRenderer) {
    this.sent.push(m)
  }
  on(_e: 'message', _fn: (e: { data: PortToHost }) => void) {}
  start() {}
  close() {}
  text() {
    return this.sent.map((m) => (m.t === 'd' ? m.d : '')).join('')
  }
}

describe('a folded read on the user tab (session host)', () => {
  it('writes nothing to the terminal; the batch note is one line above the prompt', async () => {
    const dev = new Device()
    const spec: OpenSpec = {
      tabId: 't1',
      session: { id: 's1', name: 'core-sw1', host: 'h', port: 22, platform: 'iosxe', protocol: 'ssh', username: 'admin', logToFile: false } as OpenSpec['session'],
      cols: 120,
      rows: 24,
      auth: { username: 'admin', password: 'pw' },
      settings: { keepAliveSec: 0, autoReconnect: false, log: { dir: '/tmp', template: '%S.log', timestamps: false, rotateDaily: false } }
    }
    const tab = new HostTab(spec, { state: () => {}, makeTransport: () => dev })
    await tab.connect()
    const port = new Port()
    tab.attach(port)
    dev.emit('data', Buffer.from('\r\ncore-sw1#'))
    await new Promise((r) => setTimeout(r, 120))
    const before = port.text().length
    const opts = { timeoutMs: 5_000, capBytes: 1 << 20 }
    for (const c of ['show cdp neighbors detail', 'show lldp neighbors detail']) {
      const r = await tab.folded(c, () => execute(tab, 'iosxe', c, opts), 'read')
      expect(r.output).toContain('dist-eos1')
    }
    await new Promise((r) => setTimeout(r, 60))
    expect(port.text().slice(before)).toBe('')
    tab.note('Device panel read 2 show commands here; output in the panel')
    await new Promise((r) => setTimeout(r, 400))
    const shown = port.text().slice(before)
    expect(shown.match(/\[netaira\]/g)).toHaveLength(1)
    expect(shown).not.toMatch(/dist-eos1|show cdp/)
    expect(shown.endsWith('core-sw1#')).toBe(true)
    tab.dispose()
  })
})
