import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Shell } from '../../../packages/simulator/src/shell.ts'
import { makeDevice } from '../../../packages/simulator/src/devices/index.ts'
import { ManualClock, setClock } from '../../../packages/simulator/src/core/runtime.ts'
import { applyScenario } from '../../../packages/simulator/src/scenarios/index.ts'
import type { SimPlatform } from '../../../packages/simulator/src/state.ts'
import { errorWords, fmtBps, fmtPps, interfaceRates, parseCounters, ratesHint, ratesText, shortIfName, sortRates, type CounterSample } from '@shared/interface-rates'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures/interface-rates', name), 'utf8')
/** Replace one counter in a read: the first `old` after the line that starts the interface's block. */
const bump = (text: string, iface: string, old: string, next: string) => {
  const at = text.search(new RegExp(`^(?:Physical interface: )?${iface.replace(/[/.]/g, '\\$&')}\\b`, 'm'))
  expect(at).toBeGreaterThanOrEqual(0)
  const i = text.indexOf(old, at)
  expect(i).toBeGreaterThan(at)
  return text.slice(0, i) + next + text.slice(i + old.length)
}
const sample = (text: string, at: number): CounterSample => ({ at, ...parseCounters(text)! })
const row = (rows: { name: string }[], name: string) => rows.find((r) => r.name === name)!

describe('parseCounters', () => {
  it('IOS-XE show interfaces: bytes, packets, errors, CRC, queue drops and the device 5-minute rate', () => {
    const r = parseCounters(fixture('iosxe.txt'))!
    expect(r.deviceWindow).toBe('5 minute')
    expect(r.interfaces.map((i) => i.name)).toEqual(['GigabitEthernet1/0/1', 'GigabitEthernet1/0/2', 'GigabitEthernet1/0/5', 'Vlan10'])
    expect(r.interfaces[0]).toEqual({
      name: 'GigabitEthernet1/0/1',
      inBytes: 97734102931842,
      outBytes: 41093318877120,
      inPkts: 88204118352,
      outPkts: 51120988341,
      inErrors: 3,
      crc: 3,
      outErrors: 0,
      inDrops: 14,
      outDrops: 203,
      deviceInBps: 121734000,
      deviceOutBps: 48211000
    })
    expect(r.interfaces[2]).toMatchObject({ inErrors: 812, crc: 790 })
  })

  it('one port (show interfaces Gi1/0/5) parses the same way', () => {
    const one = fixture('iosxe.txt').split('\n').slice(61, 91).join('\n')
    expect(one.startsWith('GigabitEthernet1/0/5 is up')).toBe(true)
    expect(parseCounters(one)!.interfaces).toEqual([expect.objectContaining({ name: 'GigabitEthernet1/0/5', inBytes: 119240155, outPkts: 1903112 })])
  })

  it('NX-OS show interface: RX/TX sections, the 30-second rate first, discards; mgmt0 with bytes on the next line', () => {
    const r = parseCounters(fixture('nxos.txt'))!
    expect(r.deviceWindow).toBe('30 seconds')
    expect(r.interfaces.map((i) => i.name)).toEqual(['Ethernet1/1', 'Ethernet1/2', 'mgmt0'])
    expect(r.interfaces[0]).toEqual({
      name: 'Ethernet1/1',
      inPkts: 912004360393,
      inBytes: 1001233098887124,
      outPkts: 401226212208,
      outBytes: 401002338120998,
      crc: 0,
      inErrors: 0,
      outErrors: 0,
      inDrops: 12,
      outDrops: 0,
      deviceInBps: 702114560,
      deviceOutBps: 301446720
    })
    expect(r.interfaces[2]).toMatchObject({ inPkts: 2203381, inBytes: 231120938, outPkts: 1182234, outBytes: 140223881 })
  })

  it('EOS show interfaces: rates in Gbps/Mbps/kbps, input and output discards', () => {
    const r = parseCounters(fixture('eos.txt'))!
    expect(r.deviceWindow).toBe('5 minutes')
    expect(r.interfaces.map((i) => i.name)).toEqual(['Ethernet1', 'Ethernet2', 'Management1'])
    expect(r.interfaces[0]).toMatchObject({ inBytes: 531220098871231, outBytes: 360112443988120, inDrops: 203, outDrops: 0, deviceInBps: 1_230_000_000, deviceOutBps: 845_000_000 })
    expect(r.interfaces[2]).toMatchObject({ deviceInBps: 2310, deviceOutBps: 1100 })
  })

  it('IOS-XR show interfaces: total input/output drops; a loopback without counters is left out', () => {
    const r = parseCounters(fixture('iosxr.txt'))!
    expect(r.interfaces.map((i) => i.name)).toEqual(['TenGigE0/0/0/0', 'Bundle-Ether1'])
    expect(r.interfaces[0]).toMatchObject({ inBytes: 3341002238112093, inDrops: 1182, outDrops: 0, inErrors: 41, crc: 41, outErrors: 0 })
  })

  it('Junos show interfaces extensive: physical traffic statistics only (not IPv6 transit, not the logical unit)', () => {
    const r = parseCounters(fixture('junos-extensive.txt'))!
    expect(r.deviceWindow).toBeUndefined()
    expect(r.interfaces.map((i) => i.name)).toEqual(['ge-0/0/0', 'ge-0/0/1'])
    expect(r.interfaces[0]).toEqual({
      name: 'ge-0/0/0',
      inBytes: 882003119221,
      outBytes: 410221003881,
      inPkts: 901223120,
      outPkts: 512201338,
      deviceInBps: 41223112,
      deviceOutBps: 18822010,
      inErrors: 12,
      inDrops: 3,
      outErrors: 0,
      outDrops: 0,
      crc: 12
    })
  })

  it('a hostile single long line is skipped quickly', () => {
    const t = performance.now()
    expect(parseCounters('Gi1 is up' + ' 1'.repeat(500_000) + 'x')).toBeNull()
    expect(parseCounters('1 '.repeat(500_000) + 'packets input')).toBeNull()
    expect(performance.now() - t).toBeLessThan(500)
    // Long lines around a real block do not stop it parsing.
    expect(parseCounters('x'.repeat(10_000) + '\n' + fixture('eos.txt'))!.interfaces).toHaveLength(3)
  })

  it('filtered or non-counter output does not parse', () => {
    const filtered = fixture('iosxe.txt').split('\n').filter((l) => /rate|errors/.test(l)).join('\n')
    expect(parseCounters(filtered)).toBeNull()
    expect(parseCounters('Port      Name               Status       Vlan       Duplex  Speed Type\nGi1/0/1   uplink             connected    routed       a-full a-1000 10/100/1000BaseTX')).toBeNull()
    expect(parseCounters('')).toBeNull()
  })
})

describe('ratesHint', () => {
  it('asks for the unfiltered command when a pipe removed the counters', () => {
    expect(ratesHint('show interfaces Gi1/0/1 | include rate|errors', 'GigabitEthernet1/0/1 is up')).toMatch(/unfiltered/)
    expect(ratesHint('sh int | i errors', '')).toMatch(/unfiltered/)
  })
  it('asks Junos for extensive when the plain command has no byte counters, and not when it already is', () => {
    const plain = 'Physical interface: ge-0/0/0, Enabled, Physical link is Up\n  Input rate     : 0 bps (0 pps)'
    expect(ratesHint('show interfaces ge-0/0/0', plain)).toMatch(/extensive/)
    expect(ratesHint('show interfaces | no-more', plain)).toMatch(/extensive/)
    expect(ratesHint('show interfaces extensive', plain)).toBeUndefined()
    expect(ratesHint('show interfaces ge-0/0/0 detail | no-more', plain)).toBeUndefined()
  })
  it('says nothing for commands that are not counters', () => {
    expect(ratesHint('show interfaces status', '')).toBeUndefined()
    expect(ratesHint('show interfaces description | include up', '')).toBeUndefined()
    expect(ratesHint('show ip interface brief', '')).toBeUndefined()
    expect(ratesHint('show interfaces', 'garbled')).toBeUndefined()
  })
})

describe('interfaceRates', () => {
  const a = fixture('iosxe.txt')
  // 10.2 s later: Gi1/0/1 moved 127.5 MB in and 51 MB out, 12000/6000 packets; Gi1/0/5 took 4 input errors (all CRC).
  let b = bump(a, 'GigabitEthernet1/0/1', '97734102931842 bytes', '97734230431842 bytes')
  b = bump(b, 'GigabitEthernet1/0/1', '88204118352 packets input', '88204130352 packets input')
  b = bump(b, 'GigabitEthernet1/0/1', '41093318877120 bytes', '41093369877120 bytes')
  b = bump(b, 'GigabitEthernet1/0/1', '51120988341 packets output', '51120994341 packets output')
  b = bump(b, 'GigabitEthernet1/0/5', '119240155 bytes', '119250355 bytes')
  b = bump(b, 'GigabitEthernet1/0/5', '812 input errors, 790 CRC', '816 input errors, 794 CRC')

  it('the first read waits for a second', () => {
    const v = interfaceRates(undefined, sample(a, 1000))
    expect(v.state).toBe('waiting')
    expect(v.rows.every((r) => r.state === 'new' && r.inBps === undefined)).toBe(true)
  })

  it('bps and pps from the counter differences over the measured interval, error deltas, the device rate kept apart', () => {
    const v = interfaceRates(sample(a, 1000), sample(b, 11_200))
    expect(v).toMatchObject({ state: 'ok', intervalSec: 10.2, deviceWindow: '5 minute' })
    const g1 = row(v.rows, 'GigabitEthernet1/0/1') as ReturnType<typeof interfaceRates>['rows'][number]
    expect(g1.state).toBe('ok')
    expect(g1.inBps).toBeCloseTo((127_500_000 * 8) / 10.2)
    expect(g1.outBps).toBeCloseTo((51_000_000 * 8) / 10.2)
    expect(g1.inPps).toBeCloseTo(12000 / 10.2)
    expect(g1.outPps).toBeCloseTo(6000 / 10.2)
    expect(g1).toMatchObject({ inErrors: 0, crc: 0, outErrors: 0, drops: 0, deviceInBps: 121734000 })
    const g5 = row(v.rows, 'GigabitEthernet1/0/5') as typeof g1
    expect(g5).toMatchObject({ state: 'ok', inErrors: 4, crc: 4, outErrors: 0 })
    expect(errorWords(g5)).toBe('4 input errors, 4 CRC')
    expect(errorWords(g1)).toBe('')
    // Sorted by total bps: Gi1/0/1, then Gi1/0/5 (moved bytes), then the idle ones in output order.
    expect(sortRates(v.rows).map((r) => r.name)).toEqual(['GigabitEthernet1/0/1', 'GigabitEthernet1/0/5', 'GigabitEthernet1/0/2', 'Vlan10'])
    expect(sortRates(v.rows, 'errors')[0]!.name).toBe('GigabitEthernet1/0/5')
    // For a ticket or Aira: busiest first, errors in words.
    const text = ratesText(v).split('\n')
    expect(text[0]).toBe('Rates over 10.2 s between the last two reads (from counters, not the device average):')
    expect(text[1]).toMatch(/^GigabitEthernet1\/0\/1 +in 100 Mbps \(1176 pps\) +out 40.0 Mbps \(588 pps\)$/)
    expect(text[2]).toMatch(/^GigabitEthernet1\/0\/5 .*errors: 4 input errors, 4 CRC$/)
    expect(ratesText(interfaceRates(undefined, sample(a, 0)))).toBe('')
  })

  it('a counter that went down (cleared, wrapped) is a gap for that read, never negative or a spike', () => {
    const cleared = bump(b, 'GigabitEthernet1/0/5', '1022381 packets input, 119250355 bytes', '210 packets input, 24300 bytes')
    const v = interfaceRates(sample(b, 0), sample(cleared, 5000))
    const g5 = row(v.rows, 'GigabitEthernet1/0/5') as ReturnType<typeof interfaceRates>['rows'][number]
    expect(g5.state).toBe('cleared')
    expect(g5.inBps).toBeUndefined()
    // An error counter going down alone is a clear too.
    const errs = interfaceRates(sample(b, 0), sample(bump(b, 'GigabitEthernet1/0/5', '816 input errors', '0 input errors'), 5000))
    expect(row(errs.rows, 'GigabitEthernet1/0/5')).toMatchObject({ state: 'cleared' })
    // The read after the clear has rates again.
    const after = interfaceRates(sample(cleared, 5000), sample(bump(cleared, 'GigabitEthernet1/0/5', '24300 bytes', '30550 bytes'), 10_000))
    expect(row(after.rows, 'GigabitEthernet1/0/5')).toMatchObject({ state: 'ok', inBps: 10_000 })
    // Rows with a gap sort after rows with rates.
    expect(sortRates(v.rows).at(-1)!.name).not.toBe('GigabitEthernet1/0/1')
    expect(sortRates(v.rows).findIndex((r) => r.state === 'cleared')).toBeGreaterThan(sortRates(v.rows).findIndex((r) => r.name === 'Vlan10'))
  })

  it('an interface that was not in the read before is new; no interval means waiting', () => {
    const prev = sample(a, 0)
    prev.interfaces = prev.interfaces.filter((i) => i.name !== 'Vlan10')
    expect(row(interfaceRates(prev, sample(a, 5000)).rows, 'Vlan10')).toMatchObject({ state: 'new' })
    expect(interfaceRates(sample(a, 5000), sample(a, 5000)).state).toBe('waiting')
  })

  it('every platform fixture gives rates between two reads', () => {
    const cases: [string, string, string, string][] = [
      ['nxos.txt', 'Ethernet1/1', '912004360393 input packets  1001233098887124 bytes', '912004370393 input packets  1001233101387124 bytes'],
      ['eos.txt', 'Ethernet1', '612003118230 packets input, 531220098871231 bytes', '612003128230 packets input, 531220101371231 bytes'],
      ['iosxr.txt', 'TenGigE0/0/0/0', '3398812220013 packets input, 3341002238112093 bytes', '3398812230013 packets input, 3341002240612093 bytes'],
      ['junos-extensive.txt', 'ge-0/0/0', '882003119221', '882005619221']
    ]
    for (const [file, iface, from, to] of cases) {
      let t = fixture(file)
      let n = bump(t, iface, from, to)
      if (file.startsWith('junos')) n = bump(n, iface, '901223120', '901233120')
      const r = row(interfaceRates(sample(t, 0), sample(n, 5000)).rows, iface) as ReturnType<typeof interfaceRates>['rows'][number]
      expect(r, file).toMatchObject({ state: 'ok', inBps: 4_000_000, inPps: 2000, outBps: 0 })
      t = n
    }
  })
})

describe('formatting', () => {
  it('bps and pps with three significant figures', () => {
    expect([0, 950, 12_400, 1_254_000, 9_870_000_000].map(fmtBps)).toEqual(['0 bps', '950 bps', '12.4 kbps', '1.25 Mbps', '9.87 Gbps'])
    expect([0, 3.46, 120.4, 12_345].map(fmtPps)).toEqual(['0 pps', '3.5 pps', '120 pps', '12.3k pps'])
  })
  it('interface names as engineers type them', () => {
    expect(['GigabitEthernet1/0/1', 'TenGigE0/0/0/0', 'Ethernet1/1', 'Ethernet1', 'Bundle-Ether1', 'Port-channel10', 'Management1', 'mgmt0', 'ge-0/0/0', 'Vlan10', 'HundredGigE0/0/0/1'].map(shortIfName)).toEqual(['Gi1/0/1', 'Te0/0/0/0', 'Eth1/1', 'Eth1', 'BE1', 'Po10', 'Ma1', 'mgmt0', 'ge-0/0/0', 'Vlan10', 'Hu0/0/0/1'])
  })
  it('error words name each counter', () => {
    expect(errorWords({ name: 'x', state: 'ok', inErrors: 1, outErrors: 2, drops: 1 })).toBe('1 input error, 2 output errors, 1 drop')
  })
})

describe('the simulator lab', () => {
  const T0 = Date.UTC(2026, 11, 8, 9, 0, 0)
  const rig = (platform: SimPlatform, scenario?: string) => {
    const d = makeDevice(platform, T0)
    const clock = new ManualClock(T0)
    setClock(d, clock)
    if (scenario) applyScenario(d, scenario)
    let out = ''
    const sh = new Shell(d, { write: (s) => (out += s), close: () => {} }, 100000, { user: 'netops', from: '10.0.0.50' })
    sh.start()
    return {
      clock,
      async run(cmd: string): Promise<string> {
        out = ''
        sh.input(cmd + '\r')
        await sh.idle()
        await new Promise((r) => setTimeout(r, 2))
        return out.replace(/\r\n/g, '\n').replace(/\r/g, '')
      }
    }
  }

  it.each([['ios', 'show interfaces'], ['nxos', 'show interface'], ['eos', 'show interfaces'], ['iosxr', 'show interfaces']] as const)('%s %s: counters advance between reads and give rates', async (platform, cmd) => {
    const r = rig(platform)
    const a = sample(await r.run(cmd), T0)
    r.clock.advance(10_000)
    const b = sample(await r.run(cmd), T0 + 10_000)
    const v = interfaceRates(a, b)
    expect(v.state).toBe('ok')
    expect(v.rows.some((x) => x.state === 'ok' && x.inBps! > 0 && x.outPps! > 0)).toBe(true)
    expect(v.rows.every((x) => x.state === 'ok')).toBe(true)
  })

  it('a port with CRC errors accrues input errors between reads', async () => {
    const r = rig('ios', 'crc-errors')
    const a = sample(await r.run('show interfaces'), T0)
    r.clock.advance(60_000)
    const b = sample(await r.run('show interfaces'), T0 + 60_000)
    const bad = sortRates(interfaceRates(a, b).rows, 'errors')[0]!
    expect(bad.inErrors).toBeGreaterThan(0)
    expect(errorWords(bad)).toMatch(/input errors, \d+ CRC/)
  })
})
