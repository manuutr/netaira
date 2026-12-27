import { PLATFORM_IDS, type PlatformId } from '@netaira/cli-model'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { liveValues, makeDevice, startSim, type RunningSim, type SimPlatform } from '../../../packages/simulator/src/index.ts'
import { HARVESTED, LiveHarvest, liveSourcesFor, parseLive, safeValue, screenMode, suggest, DeviceHelp, helpPoint, parseHelp } from '../src/renderer/src/lib/autocomplete'
import { execute } from '../src/session-host/executor'
import { fakeTab } from './helpers'

describe('suggest', () => {
  it('ghosts the unique completion of the word being typed, by platform and mode', () => {
    expect(suggest('iosxe', 'exec', 'sh').ghost).toBe('ow')
    expect(suggest('iosxe', 'exec', 'show ip int').ghost).toBe('erface')
    expect(suggest('junos', 'exec', 'show inter').ghost).toBe('faces')
    expect(suggest('iosxe', 'config', 'interf').ghost).toBe('ace')
    // Ambiguous: no ghost, but the candidates with their help.
    const s = suggest('iosxe', 'exec', 'show i')
    expect(s.ghost).toBe('')
    expect(s.candidates.length).toBeGreaterThan(1)
    expect(s.candidates.every((c) => typeof c.help === 'string')).toBe(true)
    // After a space: what comes next (arguments, keywords), no ghost.
    expect(suggest('iosxe', 'config', 'vlan ').candidates.some((c) => c.kind === 'param')).toBe(true)
    expect(suggest('iosxe', 'exec', '').candidates).toEqual([])
  })

  it('completes learned values (interfaces) with the platform abbreviations', () => {
    const live = { interfaces: ['GigabitEthernet1/0/1', 'GigabitEthernet1/0/2', 'Vlan10'] }
    expect(suggest('iosxe', 'exec', 'show interfaces Vl', live).ghost).toBe('an10')
    expect(suggest('iosxe', 'exec', 'show interfaces Gi', live).candidates.filter((c) => c.kind === 'value').map((c) => c.text)).toEqual(['GigabitEthernet1/0/1', 'GigabitEthernet1/0/2'])
  })

  it('is fast enough to run on every keystroke, on every platform (budget: 16 ms per key, end to end)', () => {
    const lines = ['s', 'sh', 'show ', 'show ip ', 'show ip int', 'show interfaces ', 'conf', 'show running-config | i', 'display ver', 'get sys']
    for (const p of PLATFORM_IDS) suggest(p, 'exec', 'show') // warm the compiled trees
    const times: number[] = []
    for (const p of PLATFORM_IDS)
      for (const l of lines) {
        const t = performance.now()
        suggest(p, 'exec', l)
        times.push(performance.now() - t)
      }
    times.sort((a, b) => a - b)
    const p95 = times[Math.floor(times.length * 0.95)]!
    expect(p95, `p95 ${p95.toFixed(2)} ms`).toBeLessThan(4)
  })
})

describe('live values: passive harvest', () => {
  it('only the platform listing commands are harvested, in any abbreviation, never piped', () => {
    expect(liveSourcesFor('iosxe', 'exec', 'sh ip int br')).toEqual(['interfaces'])
    expect(liveSourcesFor('iosxe', 'exec', 'show vlan brief')).toEqual(['vlans'])
    expect(liveSourcesFor('iosxe', 'exec', 'show ip interface brief | i up')).toEqual([])
    expect(liveSourcesFor('iosxe', 'exec', 'show version')).toEqual([])
    expect(liveSourcesFor('eos', 'exec', 'show interfaces status')).toEqual(['interfaces'])
  })

  it('a listing is still harvested when the tracked line lost a key but the screen shows it', () => {
    const h = new LiveHarvest(() => 'iosxe')
    h.ran('how ip interface brief', 'exec', 'show ip interface brief')
    h.output('\r\nInterface              IP-Address      OK? Method Status                Protocol\r\nGigabitEthernet1/0/1   10.0.0.5        YES NVRAM  up                    up\r\nVlan1                  unassigned      YES NVRAM  up                    up\r\ncore-sw1#')
    expect(h.values.interfaces).toEqual(['GigabitEthernet1/0/1', 'Vlan1'])
    // Neither names a listing: nothing is captured.
    h.ran('how clock', 'exec', 'show clock')
    h.output('\r\n12:00:00 UTC\r\ncore-sw1#')
    expect(h.values.interfaces).toEqual(['GigabitEthernet1/0/1', 'Vlan1'])
  })

  it('hostile device output never yields a value that would type anything but a name', () => {
    const evil = [
      'Gi1/0/1;reload           unassigned      YES unset  up                    up',
      'Gi1/0/2 \x1b]0;pwn\x07       unassigned      YES unset  up                    up',
      'Gi1/0/3\rreload',
      'Gi1/0/4|include x',
      'Gi1/0/5‮reload',
      'GigabitEthernet1/0/6     10.0.0.1        YES manual up                    up',
      'reload',
      '"Gi1/0/7"'
    ].join('\r\n')
    // Terminal escapes are stripped before parsing; a CR splits a line. What is left is a plain name.
    expect(parseLive('iosxe', 'interfaces', evil)).toEqual(['Gi1/0/2', 'Gi1/0/3', 'GigabitEthernet1/0/6'])
    for (const v of ['a b', 'x;y', 'x|y', 'x\ty', 'x\u0007', '', 'x'.repeat(80), '1;']) for (const s of HARVESTED) expect(safeValue(s, v), `${s} ${JSON.stringify(v)}`).toBe(false)
    expect([safeValue('vlans', '4095'), safeValue('vlans', '0'), safeValue('vlans', '4094')]).toEqual([false, false, true])
    expect(parseLive('iosxe', 'vlans', '10   users   active\r\n4095 bad\r\n20;reload x\r\n')).toEqual(['10'])
    expect(parseLive('iosxe', 'bgp-neighbors', '10.0.0.2  4 65002\r\n10.0.0.999 4 1\r\n')).toEqual(['10.0.0.2'])
  })
})

describe('harvest from the simulator output matches what the device has', () => {
  const sims: Partial<Record<SimPlatform, RunningSim>> = {}
  beforeAll(async () => {
    for (const p of ['ios', 'eos'] as const) sims[p] = await startSim({ device: makeDevice(p), port: 0 })
  })
  afterAll(async () => {
    for (const s of Object.values(sims)) await s!.close()
  })

  it.each([
    ['ios', 'iosxe'],
    ['eos', 'eos']
  ] as [SimPlatform, PlatformId][])('%s', async (simP, p) => {
    const sim = sims[simP]!
    const truth = liveValues(sim.device)
    const { raw, client } = await fakeTab(sim.port, 200, { platform: p })
    const h = new LiveHarvest(() => p)
    const listing = async (line: string) => {
      h.ran(line, 'exec')
      const r = await execute(raw as never, p, line, { timeoutMs: 5000, capBytes: 512 * 1024 })
      // The harvester sees the device's raw output up to the next prompt.
      h.output(`${line}\r\n${r.output}\r\n${raw.tail.split(/\r?\n/).at(-1)}`)
      return r
    }
    const names = new Set(truth.interfaces.flatMap((i) => [i.name, i.short]))
    for (const src of HARVESTED) {
      const cmd = (await import('@netaira/cli-model')).PROFILES[p].live[src]?.command
      if (cmd) await listing(cmd)
    }
    expect(h.values.interfaces?.length).toBeGreaterThan(3)
    for (const v of h.values.interfaces ?? []) expect(names.has(v), v).toBe(true)
    // IOS also lists its reserved VLANs (1002-1005); every configured one is learned.
    for (const v of truth.vlans) expect(h.values.vlans ?? []).toContain(String(v.id))
    if (truth.bgpNeighbors.length && h.values['bgp-neighbors']) for (const v of h.values['bgp-neighbors']) expect(truth.bgpNeighbors.map((n) => n.ip)).toContain(v)
    for (const v of h.values.vrfs ?? []) expect(truth.vrfs, v).toContain(v)
    client.end()
  })
})

describe('screenMode', () => {
  it('reads the mode from the prompt (Junos [edit] above it)', () => {
    expect(screenMode('iosxe', 'x\r\ncore-sw1(config-if)#')?.mode).toBe('config-if')
    expect(screenMode('junos', '\r\n[edit]\r\nadmin@mx1# ')?.mode).toBe('config')
    expect(screenMode('iosxe', ' --More-- ')).toBeNull()
  })
})

describe('the device’s own ? answer wins (ENGINEER-NATIVE P1-3)', () => {
  const listing = 'core-sw1#show ip ?\r\n  access-lists  List IP access lists\r\n  arp           IP ARP table\r\n  bgp           BGP information\r\n  interface     IP interface status and configuration\r\n  route         IP routing table\r\n  WORD          Placeholder\r\n  <cr>\r\n\r\ncore-sw1#show ip '
  const learned = () => {
    const h = new DeviceHelp(() => 'iosxe')
    h.asked('show ip ', 'exec')
    h.output(listing)
    return h
  }

  it('reads keywords and their help, never placeholders', () => {
    const words = parseHelp(listing.slice(listing.indexOf('\n') + 1, listing.lastIndexOf('core-sw1#')))
    expect([...words.keys()]).toEqual(['access-lists', 'arp', 'bgp', 'interface', 'route'])
    expect(words.get('arp')).toBe('IP ARP table')
    expect([...parseHelp('interfaces  inventory  ip\r\n').keys()]).toEqual(['interfaces', 'inventory', 'ip'])
    expect([...parseHelp('  ;reload  x\r\n  a|b  y\r\n').keys()]).toEqual([])
  })

  it('knows the point in the line a ? asked about', () => {
    expect(helpPoint('show ip ')).toEqual({ context: 'show ip', partial: '' })
    expect(helpPoint('show ip in')).toEqual({ context: 'show ip', partial: 'in' })
  })

  it('is not cut short by the late answer to a Tab pressed before the ?', () => {
    for (const late of ['\r\ncore-sw1#show ip ', '\x07\r\ncore-sw1#show ip ']) {
      const h = new DeviceHelp(() => 'iosxe')
      h.asked('show ip ', 'exec')
      h.output(late)
      expect(h.lookup('exec', 'show ip ')).toBeUndefined()
      h.output(listing)
      expect(suggest('iosxe', 'exec', 'show ip ', {}, h).source).toBe('device')
    }
  })

  /** After Tab: the line is unknown when `?` is pressed, its last space echoed late. */
  const afterTab = (out: string, step = out.length) => {
    const h = new DeviceHelp(() => 'iosxe')
    h.asked(null, 'exec')
    for (let i = 0; i < out.length; i += step) h.output(out.slice(i, i + step))
    return h
  }
  const late = ' \x07' + listing.slice(listing.indexOf('?'))

  it('after Tab, files the words under the settled line, however the output is cut', () => {
    for (const step of [1, 7, 1000]) {
      const h = afterTab(late, step)
      expect(h.lookup('exec', 'show ip ')).toBeUndefined()
      h.settle('show ip ', { mode: 'exec', pending: 'show ip ' })
      expect(suggest('iosxe', 'exec', 'show ip ', {}, h).source).toBe('device')
      expect(h.lookup('exec', 'show ip')).toBeUndefined()
    }
  })

  it('waits for the whole redrawn line, never files the words at another point', () => {
    const h = afterTab(late)
    for (const pending of ['', 'show i', 'show ip']) h.settle('show ip ', { mode: 'exec', pending })
    expect(h.waiting).toBe(true)
    expect(h.lookup('exec', 'show i')).toBeUndefined()
    // Keys typed since are on the line already.
    h.settle('show ip ', { mode: 'exec', pending: 'show ip ar' })
    expect(h.lookup('exec', 'show ip ')?.partial).toBe('')
    expect(h.waiting).toBe(false)
  })

  it('takes the mode of the redrawn prompt', () => {
    const h = new DeviceHelp(() => 'iosxe')
    h.asked(null, 'config')
    h.output('?\r\n  clear  Reset functions\r\n  show   Show running system information\r\n\r\ncore-sw1#')
    h.settle('', { mode: 'exec', pending: '' })
    expect(h.lookup('exec', '')?.words.has('clear')).toBe(true)
    expect(h.lookup('config', '')).toBeUndefined()
    // The same when the line is known (empty after Ctrl+Z).
    const known = new DeviceHelp(() => 'iosxe')
    known.asked('', 'config')
    known.output('?\r\n  clear  Reset functions\r\n\r\ncore-sw1#')
    expect(known.lookup('config', '')).toBeUndefined()
    expect(known.lookup('exec', '')?.words.has('clear')).toBe(true)
  })

  it('never takes a log line or the output of a command for the help', () => {
    const log = '\r\n*Mar  1 00:01:00: x\r\nConfigured from console by admin\r\ncore-sw1#'
    // A redraw and the echoed ? together, then an error: the wait ends there.
    let h = afterTab('\r\ncore-sw1#show xx ?\r\n% Unrecognized command\r\ncore-sw1#show xx ', 21)
    h.output(log)
    h.settle('', { mode: 'exec', pending: '' })
    expect(h.lookup('exec', '')).toBeUndefined()
    // No echo and no answer: what comes later is not help either.
    h = afterTab('\r\ncore-sw1#show xx ')
    h.output(log)
    h.settle('', { mode: 'exec', pending: '' })
    expect(h.lookup('exec', '')).toBeUndefined()
    // The line given up or sent.
    for (const key of ['\r', '\x03', '\x15']) {
      h = afterTab('\r\ncore-sw1#show ip ')
      h.sent(key)
      h.output('?' + log)
      h.settle('', { mode: 'exec', pending: '' })
      expect(h.lookup('exec', '')).toBeUndefined()
    }
  })

  it('keeps a long listing paged with Enter', () => {
    const h = new DeviceHelp(() => 'iosxe')
    h.asked('show ip ', 'exec')
    h.output('?\r\n  arp  IP ARP table\r\n --More-- ')
    h.sent('\r')
    h.output('\b\b\b\b\b\b\b\b\b\b          \b\b\b\b\b\b\b\b\b\b  bgp  BGP information\r\n\r\ncore-sw1#show ip ')
    expect(h.lookup('exec', 'show ip ')?.words.has('arp')).toBe(true)
  })

  it('keeps only keywords the device listed, and says so', () => {
    const model = suggest('iosxe', 'exec', 'show ip ')
    expect(model.source).toBe('model')
    const s = suggest('iosxe', 'exec', 'show ip ', {}, learned())
    expect(s.source).toBe('device')
    const keywords = s.candidates.filter((c) => c.kind === 'keyword').map((c) => c.text)
    expect(keywords.every((k) => ['access-lists', 'arp', 'bgp', 'interface', 'route'].includes(k))).toBe(true)
    expect(keywords).toContain('arp')
    // A ghost the device would not complete to is dropped; a single device word becomes the ghost.
    expect(suggest('iosxe', 'exec', 'show ip ro', {}, learned()).ghost).toBe('ute')
    expect(suggest('iosxe', 'exec', 'show ip ospf ', {}, learned()).source).toBe('model')
    expect(suggest('iosxe', 'config', 'show ip ', {}, learned()).source).toBe('model')
  })
})
