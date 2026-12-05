import { describe, expect, it } from 'vitest'
import { collectDevice, prepareDevice, type Prepared } from '../src/main/packets/device'
import type { GuardedRunner } from '../src/main/productivity/runner'

/** Capturing packets on an IOS XE device (src/main/packets/device.ts): the plan, the run and the cleanup. */

type RunResult = { status: string; output: string; reason?: string }

function fakeRunner(o: {
  platform?: string
  protocol?: string
  mode?: string
  hostname?: string
  readOnly?: boolean
  reply?: (command: string) => RunResult | Promise<RunResult>
} = {}) {
  const ran: string[] = []
  const session = { id: 's1', platform: o.platform ?? 'iosxe', protocol: o.protocol ?? 'ssh' }
  const tabs = new Map([['t1', { session }]])
  const runner = {
    term: { get: (id: string) => tabs.get(id), prompt: async () => ({ hostname: o.hostname ?? 'core-sw1', mode: o.mode ?? 'exec' }) },
    readOnlyMode: () => !!o.readOnly,
    policyRules: () => undefined,
    run: async (_tab: string, a: { commands?: string[]; lines?: string[] } & Record<string, unknown>) => {
      const command = ((a.commands ?? a.lines ?? []) as string[]).join('\n') || String((a as { command?: string }).command ?? '')
      ran.push(command)
      return (await o.reply?.(command)) ?? { status: 'ok', output: '' }
    }
  }
  return { runner: runner as unknown as GuardedRunner, ran, tabs, session }
}

const OPTS = { tabId: 't1', device: 'GigabitEthernet1/0/1', seconds: 5, direction: 'both' as const }

describe('planning a device capture', () => {
  it('needs an IOS XE session over SSH at the privileged EXEC prompt', async () => {
    await expect(prepareDevice(fakeRunner({ platform: 'nxos' }).runner, OPTS)).rejects.toThrow(/IOS XE session over SSH/)
    await expect(prepareDevice(fakeRunner({ protocol: 'telnet' }).runner, OPTS)).rejects.toThrow(/IOS XE session over SSH/)
    await expect(prepareDevice(fakeRunner({ mode: 'user' }).runner, OPTS)).rejects.toThrow(/privileged EXEC/)
    await expect(prepareDevice(fakeRunner({ hostname: '' }).runner, OPTS)).rejects.toThrow(/privileged EXEC/)
  })

  it('names a fresh capture point and file, and lists every command it will run, removal last', async () => {
    const p = await prepareDevice(fakeRunner().runner, OPTS)
    const name = /^monitor capture (H[0-9a-f]{7}) /.exec(p.commands[0]!)![1]!
    expect(p.commands).toEqual([
      `monitor capture ${name} interface GigabitEthernet1/0/1 both`,
      `monitor capture ${name} match any`,
      `monitor capture ${name} limit duration 5 packets 1000`,
      `monitor capture ${name} file location flash:${name}.pcap`,
      `monitor capture ${name} start`,
      `monitor capture ${name} stop`,
      `no monitor capture ${name}`
    ])
    expect(p).toMatchObject({ tabId: 't1', sessionId: 's1', hostname: 'core-sw1', remotePath: `flash:${name}.pcap`, seconds: 5 })
    expect(p.expires - Date.now()).toBeGreaterThan(4 * 60_000)
    expect(p.expires - Date.now()).toBeLessThanOrEqual(5 * 60_000)
    // Two plans never share a capture point.
    expect((await prepareDevice(fakeRunner().runner, OPTS)).remotePath).not.toBe(p.remotePath)
  })

  it('filters on one host as source or destination, IPv4 or IPv6', async () => {
    const r = fakeRunner().runner
    const match = async (side: 'source' | 'destination', address: string) => (await prepareDevice(r, { ...OPTS, match: { side, address } })).commands[1]!.replace(/H[0-9a-f]{7}/, 'H')
    expect(await match('source', '10.0.0.9')).toBe('monitor capture H match ipv4 host 10.0.0.9 any')
    expect(await match('destination', '10.0.0.9')).toBe('monitor capture H match ipv4 any host 10.0.0.9')
    expect(await match('source', '2001:db8::9')).toBe('monitor capture H match ipv6 host 2001:db8::9 any')
  })

  it('is refused in read-only mode, like any disruptive command', async () => {
    await expect(prepareDevice(fakeRunner({ readOnly: true }).runner, OPTS)).rejects.toThrow()
  })
})

describe('running a device capture', () => {
  const plan = async (f: ReturnType<typeof fakeRunner>, seconds = 0): Promise<Prepared> => prepareDevice(f.runner, { ...OPTS, seconds })
  const controls = () => ({ cancel: new AbortController(), finish: new AbortController(), stages: [] as string[] })

  it('on natural expiry: configures, starts, waits, then removes the capture point (the device already stopped it)', async () => {
    const f = fakeRunner()
    const p = await plan(f)
    const c = controls()
    await collectDevice(f.runner, p, 'ack', c.cancel.signal, c.finish.signal, () => true, (s) => c.stages.push(s))
    expect(f.ran).toEqual([...p.commands.slice(0, 5), p.commands[6]])
    expect(c.stages.at(-1)).toBe('Releasing the device capture point…')
    expect(c.stages).toContain('Capturing on core-sw1 for up to 0 s…')
  })

  it('on Finish: stops the capture, then removes it', async () => {
    const f = fakeRunner({ reply: (cmd) => (cmd.endsWith(' start') ? (setTimeout(() => c.finish.abort(), 10), { status: 'ok', output: '' }) : { status: 'ok', output: '' }) })
    const p = await plan(f, 60)
    const c = controls()
    await collectDevice(f.runner, p, 'ack', c.cancel.signal, c.finish.signal, () => true, () => {})
    expect(f.ran).toEqual(p.commands)
  })

  it('on Cancel: stops and removes it, and reports the file left on the device', async () => {
    const f = fakeRunner({ reply: (cmd) => (cmd.endsWith(' start') ? (setTimeout(() => c.cancel.abort(), 10), { status: 'ok', output: '' }) : { status: 'ok', output: '' }) })
    const p = await plan(f, 60)
    const c = controls()
    await expect(collectDevice(f.runner, p, 'ack', c.cancel.signal, c.finish.signal, () => true, () => {})).rejects.toThrow(`Device capture file: ${p.remotePath}`)
    expect(f.ran).toEqual(p.commands)
  })

  it('a device error before start removes the capture point without trying to stop it', async () => {
    const f = fakeRunner({ reply: (cmd) => ({ status: 'ok', output: cmd.includes(' match ') ? '% Error: invalid match' : '' }) })
    const p = await plan(f)
    const c = controls()
    await expect(collectDevice(f.runner, p, 'ack', c.cancel.signal, c.finish.signal, () => true, () => {})).rejects.toThrow(/invalid match[\s\S]*Device capture file/)
    expect(f.ran).toEqual([p.commands[0], p.commands[1], p.commands[6]])
  })

  it('nothing configured, nothing to clean up: the error has no file path', async () => {
    const f = fakeRunner({ reply: () => ({ status: 'error', output: '', reason: 'connection lost' }) })
    const p = await plan(f)
    const c = controls()
    const e = await collectDevice(f.runner, p, 'ack', c.cancel.signal, c.finish.signal, () => true, () => {}).catch((x: Error) => x)
    expect((e as Error).message).toBe('connection lost')
    expect(f.ran).toEqual([p.commands[0]])
  })

  it('accepts "capture not active" from stop (the packet limit was reached first)', async () => {
    const f = fakeRunner({
      reply: (cmd) => {
        if (cmd.endsWith(' start')) setTimeout(() => c.finish.abort(), 10)
        // The device answers stop with an error status when the capture already ended.
        return cmd.endsWith(' stop') ? { status: 'error', output: '% Capture point H is not active', reason: 'device error' } : { status: 'ok', output: '' }
      }
    })
    const p = await plan(f, 60)
    const c = controls()
    await collectDevice(f.runner, p, 'ack', c.cancel.signal, c.finish.signal, () => true, () => {})
    expect(f.ran).toEqual(p.commands)
  })

  it('stops when the tab now holds another session or the window no longer owns it', async () => {
    const f = fakeRunner()
    const p = await plan(f)
    const c = controls()
    f.tabs.set('t1', { session: { ...f.session, id: 's2' } })
    await expect(collectDevice(f.runner, p, 'ack', c.cancel.signal, c.finish.signal, () => true, () => {})).rejects.toThrow(/capture session changed/)
    expect(f.ran).toEqual([])
    const g = fakeRunner()
    const q = await plan(g)
    await expect(collectDevice(g.runner, q, 'ack', c.cancel.signal, c.finish.signal, () => false, () => {})).rejects.toThrow(/capture session changed/)
    expect(g.ran).toEqual([])
  })
})
