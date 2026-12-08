import { describe, expect, it } from 'vitest'
import { Shell } from '../src/shell.ts'
import { makeDevice } from '../src/devices/index.ts'
import { ManualClock, setClock } from '../src/core/runtime.ts'
import { plantHost } from '../src/topology.ts'
import type { Device } from '../src/state.ts'

const T0 = Date.UTC(2026, 11, 8, 9, 0, 0)

async function cli(d: Device, cmd: string): Promise<string> {
  setClock(d, new ManualClock(T0))
  let out = ''
  const sh = new Shell(d, { write: (s) => (out += s), close: () => {} }, 100000, { user: 'admin', from: '10.0.0.50' })
  sh.start()
  await sh.idle()
  out = ''
  sh.input(cmd + '\r')
  await sh.idle()
  await new Promise((r) => setTimeout(r, 2))
  return out.replace(/\r\n/g, '\n')
}

/** core-sw1 (IOS) Gi1/0/48 → dist-eos1 (EOS) Et45 → leaf1 (NX-OS) Eth1/5, the Find host e2e chain. */
function chain() {
  const core = makeDevice('ios', T0)
  const dist = makeDevice('eos', T0)
  const leaf = makeDevice('nxos', T0)
  plantHost({ ip: '10.10.30.57', mac: 'aabb.cc00.0230', vlan: 30, name: 'desk 3F-21' }, [
    { device: core, port: 'GigabitEthernet1/0/48' },
    { device: dist, uplink: 'Ethernet48', port: 'Ethernet45' },
    { device: leaf, uplink: 'Ethernet1/47', port: 'Ethernet1/5' }
  ])
  return { core, dist, leaf }
}

describe('plantHost: one end host behind three switches', () => {
  it('the first switch answers ARP for the address alone; the others learn the MAC on the next port', async () => {
    const { core, dist, leaf } = chain()
    const arp = await cli(core, 'show ip arp 10.10.30.57')
    expect(arp).toMatch(/Internet\s+10\.10\.30\.57\s+1\s+aabb\.cc00\.0230\s+ARPA\s+Vlan30/)
    expect(arp).not.toContain('10.10.10.57')
    expect(await cli(core, 'show ip arp 10.10.30.99')).not.toContain('Internet')
    expect(await cli(core, 'show mac address-table address aabb.cc00.0230')).toMatch(/\s30\s+aabb\.cc00\.0230\s+DYNAMIC\s+Gi1\/0\/48/)
    expect(await cli(dist, 'show mac address-table address aabb.cc00.0230')).toMatch(/\s30\s+aabb\.cc00\.0230\s+DYNAMIC\s+Et45\s/)
    expect(await cli(leaf, 'show mac address-table address aabb.cc00.0230')).toMatch(/\*\s+30\s+aabb\.cc00\.0230\s+dynamic.*Eth1\/5/)
  })

  it('CDP/LLDP agree at both ends of each link, and the access port has no neighbour', async () => {
    const { core, dist, leaf } = chain()
    expect(await cli(core, 'show lldp neighbors detail')).toMatch(/Local Intf: Gi1\/0\/48\nChassis id: .*\nPort id: Ethernet48\n[\s\S]*?System Name: dist-eos1/)
    const d = await cli(dist, 'show lldp neighbors detail')
    expect(d).toMatch(/Interface Ethernet45 detected 1 LLDP neighbors[\s\S]*?"Ethernet1\/47"[\s\S]*?System Name: "leaf1"/)
    expect(d).toMatch(/Interface Ethernet48 detected 1 LLDP neighbors[\s\S]*?System Name: "core-sw1"/)
    const l = await cli(leaf, 'show lldp neighbors detail')
    expect(l).toMatch(/Local Port id: Eth1\/47[\s\S]*?System Name: dist-eos1/)
    expect(l).not.toMatch(/Local Port id: Eth1\/5\b/)
  })

  it('NX-OS and EOS filter show ip arp by address too', async () => {
    const leaf = makeDevice('nxos', T0)
    const nx = await cli(leaf, 'show ip arp 10.0.2.0')
    expect(nx).toContain('Total number of entries: 1')
    expect(nx).toMatch(/10\.0\.2\.0\s+\S+\s+00de\.fb65\.0101\s+Ethernet1\/49/)
    const eos = await cli(makeDevice('eos', T0), 'show ip arp 10.100.0.21')
    expect(eos).toMatch(/10\.100\.0\.21\s+.*5254\.0012\.3456\s+Vlan100, Ethernet10/)
    expect(eos).not.toContain('10.100.0.22')
  })
})
