import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { classify } from '@netaira/guard'
import { hostPath } from '@shared/device-reads'
import type { Folder, SessionPlatform } from '@shared/types'
import { plantHost } from '../../../packages/simulator/src/index.ts'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import { DeviceReads } from '../src/main/productivity/device-reads'
import { channelMembers, FIND_COMMANDS, findArp, findArpVrfs, findMac, findNeighbors, isChannel, macHex, parseTarget, sviVlan, vrfNames } from '../src/main/productivity/find-host'
import { GuardedRunner } from '../src/main/productivity/runner'
import { simHost, testSettings, type SimHost } from './fleet-helpers'

describe('find host: what to look up', () => {
  it('takes an IPv4 address or a MAC in any common notation', () => {
    expect(parseTarget(' 10.10.30.57 ')).toEqual({ kind: 'ip', ip: '10.10.30.57' })
    expect(parseTarget('2001:DB8:30:0:0::57')).toEqual({ kind: 'ip6', ip: '2001:db8:30::57' })
    for (const m of ['aabb.cc00.0230', 'AA:BB:CC:00:02:30', 'aa-bb-cc-00-02-30', 'aabb-cc00-0230', 'aabbcc000230']) expect(parseTarget(m)).toEqual({ kind: 'mac', mac: 'aabb.cc00.0230' })
  })

  it('refuses anything else with a reason (commands are built from the parsed value only)', () => {
    for (const bad of ['10.10.30', '10.10.30.256', '010.1.1.1', 'aabb.cc00.023', 'show run', '10.1.1.1; reload', 'aa:bb:cc:00:02', 'aabb.cc00:0230']) expect(() => parseTarget(bad), bad).toThrow(/IPv4 address|MAC address/)
    expect(() => parseTarget('fe80::1')).toThrow(/link-local/)
    expect(() => parseTarget('FE80::21c:73ff:fe01:5fe1')).toThrow(/link-local/)
    expect(() => parseTarget('ff02::1')).toThrow(/multicast/)
    for (const bad of ['::', '::1']) expect(() => parseTarget(bad), bad).toThrow(/not a host/)
    expect(() => parseTarget('::ffff:10.1.1.1')).toThrow(/IPv4 form/)
    for (const bad of ['2001:db8::1; reload', '2001:db8:::1', '2001:db8::g', '1:2:3:4:5:6:7:8:9']) expect(() => parseTarget(bad), bad).toThrow(/IPv6 address/)
    expect(() => parseTarget('ffff.ffff.ffff')).toThrow(/not a host/)
    expect(() => parseTarget('0100.5e00.0001')).toThrow(/multicast/)
    expect(() => parseTarget('255.255.255.255')).toThrow(/not a host/)
  })

  it('every command is read-only on its platform', () => {
    for (const [p, c] of Object.entries(FIND_COMMANDS)) {
      const all = [c.arp('10.10.30.57'), c.nd('2001:db8:30::57'), c.mac('aabbcc000230'), ...(c.lag ? [c.lag] : []), ...(c.arpAll ? [c.arpAll] : []), ...(c.vrfs ? [c.vrfs.list, c.vrfs.arp('10.10.30.57', 'blue'), c.vrfs.arp('10.10.30.57', 'Mgmt-vrf')] : [])]
      for (const cmd of all) expect(classify(cmd, p as never).kind, `${p}: ${cmd}`).toBe('read')
    }
  })
})

describe('find host: reading the tables', () => {
  it('finds the ARP entry on IOS, NX-OS, EOS and AOS-CX, never in the echoed command', () => {
    const ios = 'core-sw1#show ip arp 10.10.30.57\nProtocol  Address          Age (min)  Hardware Addr   Type   Interface\nInternet  10.10.30.57             1   aabb.cc00.0230  ARPA   Vlan30\ncore-sw1#'
    expect(findArp(ios, 'show ip arp 10.10.30.57', '10.10.30.57')).toEqual({ mac: 'aabb.cc00.0230', iface: 'Vlan30', line: 'Internet 10.10.30.57 1 aabb.cc00.0230 ARPA Vlan30' })
    const nx = 'Address         Age       MAC Address     Interface\n10.0.2.0        00:12:44  00de.fb65.0101  Ethernet1/49'
    expect(findArp(nx, 'show ip arp 10.0.2.0', '10.0.2.0')).toMatchObject({ mac: '00de.fb65.0101', iface: 'Ethernet1/49' })
    const eos = 'Address         Age (sec)  Hardware Addr   Interface\n10.100.0.21       0:00:41  5254.0012.3456  Vlan100, Ethernet10'
    expect(findArp(eos, 'show ip arp 10.100.0.21', '10.100.0.21')).toMatchObject({ mac: '5254.0012.3456', iface: 'Vlan100' })
    const cx = 'IPv4 Address     MAC                Port      Physical Port VRF      State\n10.10.10.57      aa:bb:cc:00:01:10  vlan10    1/1/1         default  reachable\n10.10.10.5       aa:bb:cc:00:01:11  vlan10    1/1/2         default  reachable'
    expect(findArp(cx, 'show arp', '10.10.10.5')).toMatchObject({ mac: 'aabb.cc00.0111', iface: 'vlan10' })
    expect(findArp(ios, 'show ip arp 10.10.30.57', '10.10.30.5')).toBeNull()
    expect(findArp('Internet  10.10.30.58             0   Incomplete      ARPA', 'show ip arp 10.10.30.58', '10.10.30.58')).toMatchObject({ incomplete: true })
    expect(['Vlan30', 'vlan10', 'Vl30', 'Gi1/0/1', 'Vlan5000'].map(sviVlan)).toEqual(['30', '10', '30', undefined, undefined])
  })

  it('finds the MAC table entry, its VLAN first, and knows the device\'s own entries', () => {
    const ios = 'Vlan    Mac Address       Type        Ports\n----    -----------       --------    -----\n  10    aabb.cc00.0230    DYNAMIC     Gi1/0/5\n  30    aabb.cc00.0230    DYNAMIC     Gi1/0/48\nTotal Mac Addresses for this criterion: 2'
    const cmd = 'show mac address-table address aabb.cc00.0230'
    expect(findMac('iosxe', ios, cmd, 'aabbcc000230', '30')).toEqual({ vlan: '30', port: 'Gi1/0/48', own: false, line: '30 aabb.cc00.0230 DYNAMIC Gi1/0/48' })
    expect(findMac('iosxe', ios, cmd, 'aabbcc000230')?.port).toBe('Gi1/0/5')
    const eos = '  30    aabb.cc00.0230    DYNAMIC     Et45       1       17 days, 14:22:31 ago'
    expect(findMac('eos', eos, cmd, 'aabbcc000230')).toMatchObject({ vlan: '30', port: 'Et45' })
    const nx = '*    30         aabb.cc00.0230   dynamic    0        F      F    Eth1/5\nG    100      00de.fb20.0001     static   -        F      F    sup-eth1(R)'
    expect(findMac('nxos', nx, cmd, 'aabbcc000230')).toMatchObject({ vlan: '30', port: 'Eth1/5', own: false })
    expect(findMac('nxos', nx, cmd, '00defb200001')).toMatchObject({ own: true })
    const cx = 'MAC Address          VLAN     Type                      Port\naa:bb:cc:00:01:10    10       dynamic                   1/1/1'
    expect(findMac('aoscx', cx, 'show mac-address-table', 'aabbcc000110')).toMatchObject({ vlan: '10', port: '1/1/1' })
    expect(findMac('iosxe', '   1    00a3.d14f.0180    STATIC      Vl1', cmd, '00a3d14f0180')).toMatchObject({ own: true })
    expect(findMac('iosxe', ios, cmd, 'aabbcc000231')).toBeNull()
    expect(macHex('AABB.CC00.0230')).toBe('aabbcc000230')
  })

  it('resolves a port-channel to its members (IOS, NX-OS, EOS), wrapped lines included', () => {
    const ios = ['Group  Port-channel  Protocol    Ports', '------+-------------+-----------+-----------------------------------------------', '1      Po1(SU)         LACP        Gi1/0/47(P) Gi1/0/48(P)', '2      Po2(SU)         LACP        Te1/1/1(P)  Te1/1/2(P)  Te1/1/3(P)', '                                   Te1/1/4(P)'].join('\n')
    expect(channelMembers(ios, 'Po2').members).toEqual(['Te1/1/1', 'Te1/1/2', 'Te1/1/3', 'Te1/1/4'])
    expect(channelMembers(ios, 'Port-channel1').members).toEqual(['Gi1/0/47', 'Gi1/0/48'])
    const nx = '10    Po10(SU)    Eth      LACP      Eth1/47(P)   Eth1/48(P)'
    expect(channelMembers(nx, 'Po10').members).toEqual(['Eth1/47', 'Eth1/48'])
    const eos = '   Po10(U)       LACP(a)      Et45(PG+) Et46(PG+)'
    expect(channelMembers(eos, 'Po10').members).toEqual(['Et45', 'Et46'])
    expect(channelMembers(nx, 'Po11').members).toEqual([])
    expect(['Po10', 'Port-channel1', 'lag1', 'ae0', 'Gi1/0/1', 'Eth1/5'].map(isChannel)).toEqual([true, true, true, true, false, false])
  })

  it('resolves an AOS-CX LAG to its members (AOS-CX 10.15 CLI Guide for 6000/6100, show lacp aggregates and show interface)', () => {
    // Verbatim from the guide's "show lacp aggregates" example.
    const lacp = ['switch# show lacp aggregates', 'Aggregate-name        : lag1', 'Aggregated-interfaces : 1/1/27 1/1/28 1/1/29', 'Heartbeat rate        : slow', 'Hash                  : l3-src-dst', 'Aggregate mode        : active', 'Aggregate-name        : lag2', 'Aggregated-interfaces : 1/1/48', 'Heartbeat rate        : slow', 'Hash                  : l2-src-dst', 'Aggregate mode        : passive'].join('\n')
    expect(channelMembers(lacp, 'lag1')).toEqual({ members: ['1/1/27', '1/1/28', '1/1/29'], line: 'Aggregated-interfaces : 1/1/27 1/1/28 1/1/29' })
    expect(channelMembers(lacp, 'lag2').members).toEqual(['1/1/48'])
    expect(channelMembers(lacp, 'lag3').members).toEqual([])
    // The guide's "show interface lag100" example (same label, block opened by "Aggregate lag100 is up").
    const intf = ['switch# show interface lag100', 'Aggregate lag100 is up', ' Admin state is up', ' Description :', ' MAC Address                 : 48:0f:cf:af:43:9c', ' Aggregated-interfaces       : 1/1/2', ' Aggregation-key             : 100'].join('\n')
    expect(channelMembers(intf, 'lag100').members).toEqual(['1/1/2'])
    // A LAG with no members prints the label with nothing after it.
    expect(channelMembers('Aggregate lag1 is up\n   Aggregated-interfaces       :', 'lag1').members).toEqual([])
  })

  it('lists the VRFs to read, from show vrf as each vendor documents it', () => {
    // Cisco IOS MPLS Command Reference, "show vrf" example (wrapped Interfaces lines start further right).
    const ios = ['Router# show vrf ', '  Name                             Default RD          Protocols   Interfaces', '  N1                               100:0               ipv4,ipv6   ', '  V1                               1:1                 ipv4        Lo1', '  V2                               2:2                 ipv4,ipv6   Et0/1.1', '                                                                     Et0/1.2', '                                                                     Et0/1.3', '  V3                               3:3                 ipv4        Lo3', '                                                                     Et0/1.4'].join('\n')
    expect(vrfNames(ios)).toEqual(['N1', 'V1', 'V2', 'V3'])
    // Cisco Nexus 5000 NX-OS Unicast Routing Command Reference, "show vrf" example.
    const nx = ['switch# show vrf', 'VRF-Name                           VRF-ID State   Reason', 'default                                 1 Up      --', 'management                              2 Up      --', 'switch#'].join('\n')
    expect(vrfNames(nx)).toEqual(['management'])
    // EOS User Manual, "eos ipv4" (Wayback snapshot 2026-05-25 of arista.com/en/um-eos/eos-ipv4): the
    // command reference and the VRF configuration section print it with different column widths.
    const eosDoc = ['purple.switch> show vrf purple', 'Vrf      RD          Protocols  State       Interfaces', '-------- ----------- ---------- ----------- --------------', 'purple   64496:237   ipv4       no routing  Vlan42, Vlan43', 'switch>'].join('\n')
    expect(vrfNames(eosDoc)).toEqual(['purple'])
    const eosNarrow = ['switch# show vrf purple', 'Vrf     RD         Protocols  State       Interfaces', '------- ---------- ---------- ----------- ------------', 'purple  64496:237  ipv4       no routing  Vlan42, Vlan43'].join('\n')
    expect(vrfNames(eosNarrow)).toEqual(['purple'])
    // EOS: the simulator's layout (header and rows indented alike), kept alongside the documented one.
    const eos = ['   VRF           Protocols       State         Interfaces', '------------- --------------- ---------------- ---------------', '   default       IPv4            routing       Lo0, Vl30', '   blue          IPv4            no routing    Vl40'].join('\n')
    expect(vrfNames(eos)).toEqual(['blue'])
    // Names that could not be a plain VRF name never reach a command.
    expect(vrfNames('VRF-Name   VRF-ID\nblue;reload   3\nx$(id)   4\nall   5\nred   6')).toEqual(['red'])
    expect(vrfNames('% Invalid input detected')).toEqual([])
  })

  it('reads an ARP entry in a VRF (NX-OS and AOS-CX documented output)', () => {
    // Cisco Nexus 3500 NX-API CLI reference, "IP ARP Commands": show ip arp vrf test.
    const nx = ['Switch# show ip arp vrf test', '', 'Flags: * - Adjacencies learnt on non-active FHRP router', '       + - Adjacencies synced via CFSoE', '       # - Adjacencies Throttled for Glean', '       D - Static Adjacencies attached to down interface', '', 'IP ARP Table for context test', 'Total number of entries: 2', 'Address         Age       MAC Address     Interface', '7.57.253.6      00:18:04  f44e.0584.7ffc  Ethernet1/45', '7.57.253.10     00:18:01  f44e.0584.7ffc  Ethernet1/46'].join('\n')
    expect(findArp(nx, 'show ip arp 7.57.253.10 vrf test', '7.57.253.10')).toMatchObject({ mac: 'f44e.0584.7ffc', iface: 'Ethernet1/46' })
    // AOS-CX 10.15 CLI Guide (6000/6100): show arp all-vrfs, the VRF in the last column.
    const cx = ['switch# show arp all-vrfs', 'ARP IPv4 Entries:', '-------------------------------------------------------', 'IPv4 Address    MAC                Port    Physical Port  State      VRF', '192.168.120.10  00:50:56:bd:10:be  1/1/32  1/1/32         reachable  red', '10.20.30.40     00:50:56:bd:6a:c5  1/1/29  1/1/29         reachable  test', '-------------------------------------------------------', 'Total Number Of ARP Entries Listed: 2.', '-------------------------------------------------------'].join('\n')
    expect(findArpVrfs(cx, 'show arp all-vrfs', '10.20.30.40')).toEqual([{ mac: '0050.56bd.6ac5', iface: '1/1/29', vrf: 'test', line: '10.20.30.40 00:50:56:bd:6a:c5 1/1/29 1/1/29 reachable test' }])
    expect(findArpVrfs(cx, 'show arp all-vrfs', '10.20.30.41')).toEqual([])
    // Plain show arp has no VRF column: nothing is attributed to a VRF from it.
    expect(findArpVrfs('IPv4 Address     MAC                Port         Physical Port\n192.168.1.3          00:50:56:96:7b:ac  vlan10        1/1/1            reachable', 'show arp', '192.168.1.3')).toEqual([])
  })

  it('reads the IPv6 neighbor table as each vendor documents it', () => {
    // Cisco IOS IPv6 Command Reference, "show ipv6 neighbors" with an address.
    const ios = ['Device# show ipv6 neighbors 2000:0:0:4::2', 'IPv6 Address                              Age Link-layer Addr State Interface', '2000:0:0:4::2                               0 0003.a0d6.141e  REACH Ethernet2'].join('\n')
    expect(findNeighbors(ios, 'show ipv6 neighbors 2000:0:0:4::2', '2000:0:0:4::2')).toEqual([{ mac: '0003.a0d6.141e', iface: 'Ethernet2', line: '2000:0:0:4::2 0 0003.a0d6.141e REACH Ethernet2' }])
    // Compared in canonical form: the device may print another case or compression.
    expect(findNeighbors(ios, 'show ipv6 neighbors', '2000::4:0:0:0:2')).toEqual([])
    expect(findNeighbors(ios.replace('2000:0:0:4::2  ', '2000:0:0:4:0:0:0:2'), 'show ipv6 neighbors', '2000:0:0:4::2')[0]).toMatchObject({ mac: '0003.a0d6.141e' })
    // Cisco Nexus 9000 NX-API CLI reference, "IPv6 Commands": a long address wraps onto its own line.
    const nx = ['Switch# show ipv6 neighbor vrf vni-51000', '', 'Flags: # - Adjacencies Throttled for Glean', '       G - Adjacencies of vPC peer with G/W bit', '       R - Adjacencies learnt remotely', '       CP - Added via L2RIB, Control plane Adjacencies', '       PS - Added via L2RIB, Peer Sync', '       RO - Re-Originated Peer Sync Entry', '', 'IPv6 Adjacency Table for VRF vni-51000', 'Total number of entries: 2', 'Address         Age       MAC Address     Pref Source     Interface', '41::10          00:03:22  e8ed.f324.6cc2  50   icmpv6     Vlan410', 'fe80::eaed:f3ff:fe24:6cc2', '                00:03:27  e8ed.f324.6cc2  50   icmpv6     Vlan410'].join('\n')
    expect(findNeighbors(nx, 'show ipv6 neighbor', '41::10')).toEqual([{ mac: 'e8ed.f324.6cc2', iface: 'Vlan410', line: '41::10 00:03:22 e8ed.f324.6cc2 50 icmpv6 Vlan410' }])
    expect(findNeighbors(nx, 'show ipv6 neighbor', 'fe80::eaed:f3ff:fe24:6cc2')).toMatchObject([{ mac: 'e8ed.f324.6cc2', iface: 'Vlan410' }])
    // EOS manual, "eos ipv6": one address on two interfaces, same MAC.
    const eos = ['switch> show ipv6 neighbors fe80::21c:73ff:fe01:5fe1', 'IPv6 Address                              Age Hardware Addr    State Interface', 'fe80::21c:73ff:fe01:5fe1                    0 001c.d147.8214   REACH Et12', 'fe80::21c:73ff:fe01:5fe1                    0 001c.d147.8214   REACH Po999'].join('\n')
    expect(findNeighbors(eos, 'show ipv6 neighbors fe80::21c:73ff:fe01:5fe1', 'fe80::21c:73ff:fe01:5fe1').map((h) => [h.mac, h.iface])).toEqual([['001c.d147.8214', 'Et12'], ['001c.d147.8214', 'Po999']])
    // AOS-CX 10.15 CLI Guide (6000/6100), "show ipv6 neighbors".
    const cx = ['switch# show ipv6 neighbors', 'IPv6 Entries:', '-------------------------------------------------------', 'IPv6 Address                 MAC                Port      Physical Port  State', 'fe80::a21d:48ff:fe8f:2700    a0:1d:48:8f:27:00  vlan2300  1/1/31         reachable', 'fe80::f603:43ff:fe80:a600    f4:03:43:80:a6:00  vlan2300  1/1/30         reachable', '-------------------------------------------------------', 'Total Number Of IPv6 Neighbors Entries Listed: 2.', '-------------------------------------------------------'].join('\n')
    expect(findNeighbors(cx, 'show ipv6 neighbors', 'fe80::f603:43ff:fe80:a600')).toEqual([{ mac: 'f403.4380.a600', iface: 'vlan2300', line: 'fe80::f603:43ff:fe80:a600 f4:03:43:80:a6:00 vlan2300 1/1/30 reachable' }])
    expect(findNeighbors('2001:db8::9                                 0 -               INCMP Vlan30', 'show ipv6 neighbors', '2001:db8::9')).toMatchObject([{ incomplete: true }])
  })

  it('writes the path the way an engineer would for a ticket', () => {
    const hop = (device: string, port: string, vlan?: string, members?: string[]) => ({ sessionId: device, device, platform: 'iosxe', port, ...(vlan ? { vlan } : {}), ...(members ? { members } : {}), evidence: [] })
    expect(hostPath({ hops: [hop('core-sw1', 'Gi1/0/48', '30'), hop('dist-2', 'Te1/1/1', '30'), hop('acc-3F', 'Gi1/0/17', '30')] })).toBe('core-sw1 Gi1/0/48 → dist-2 Te1/1/1 → acc-3F Gi1/0/17 (VLAN 30)')
    expect(hostPath({ hops: [hop('leaf1', 'Po10', '200', ['Eth1/47', 'Eth1/48'])] })).toBe('leaf1 Po10 (Eth1/47, Eth1/48) (VLAN 200)')
  })
})

describe('find host on simulated switches: core-sw1 (IOS-XE) → dist-eos1 (EOS) → leaf1 (NX-OS)', () => {
  let host: SimHost
  const keys = new Set<string>()
  const folders: Folder[] = [{ id: 'lab', parentId: null, name: 'Lab' } as Folder]
  beforeAll(async () => {
    host = await simHost([
      { name: 'core-sw1', platform: 'iosxe' },
      { name: 'dist-eos1', platform: 'eos' },
      { name: 'leaf1', platform: 'nxos' }
    ])
    const [core, dist, leaf] = host.sims.map((s) => s.device)
    plantHost({ ip: '10.10.30.57', mac: 'aabb.cc00.0230', vlan: 30, name: 'desk 3F-21' }, [
      { device: core!, port: 'GigabitEthernet1/0/48' },
      { device: dist!, uplink: 'Ethernet48', port: 'Ethernet45' },
      { device: leaf!, uplink: 'Ethernet1/47', port: 'Ethernet1/5' }
    ])
  })
  afterAll(async () => {
    await host.stop()
  })

  const setup = async (o: { keys?: string[]; folder?: Record<string, string | null>; prompt?: string[] } = {}) => {
    keys.clear()
    for (const s of host.sessions) {
      s.folderId = o.folder && s.name in o.folder ? o.folder[s.name]! : 'lab'
      if (!o.keys || o.keys.includes(s.name)) keys.add(`${s.host}:${s.port}`)
    }
    const audit = new AuditLog(openDb(':memory:'))
    const repo = {
      listSessions: () => host.sessions,
      listFolders: () => folders,
      getCredential: (id: string) => ({ kind: (o.prompt ?? []).some((n) => `cred-${n}` === id) ? ('prompt' as const) : ('password' as const) }),
      hostKeys: (h: string, p: number) => (keys.has(`${h}:${p}`) ? ['SHA256:x'] : [])
    }
    const reads = new DeviceReads({ runner: new GuardedRunner({ term: host, settings: testSettings(), audit }), repo, host })
    const start = async (name: string) => (await host.openBackground(`sess-${name}`)).tabId
    return { audit, reads, start }
  }

  it('follows saved switches by itself to the access port; every read is audited as find-host', async () => {
    const { audit, reads, start } = await setup()
    const tabId = await start('core-sw1')
    host.opened.length = 0
    host.closed.length = 0
    const v = await reads.findHost(tabId, '10.10.30.57', true)
    expect(v).toMatchObject({ state: 'found', query: '10.10.30.57', mac: 'aabb.cc00.0230' })
    expect(hostPath(v)).toBe('core-sw1 Gi1/0/48 → dist-eos1 Et45 → leaf1 Eth1/5 (VLAN 30)')
    expect(v.reason).toBe('Access port: leaf1 Eth1/5 (VLAN 30) has no CDP or LLDP neighbor.')
    expect(v.hops.map((h) => h.neighbor?.session?.name ?? null)).toEqual(['dist-eos1', 'leaf1', null])
    expect(v.hops[0]!.evidence.map((e) => [e.command, e.status])).toEqual([
      ['show ip arp 10.10.30.57', 'ok'],
      ['show mac address-table address aabb.cc00.0230', 'ok'],
      ['show cdp neighbors detail', 'ok'],
      ['show lldp neighbors detail', 'ok']
    ])
    expect(v.hops[0]!.evidence[0]!.line).toMatch(/^Internet 10\.10\.30\.57 .* aabb\.cc00\.0230 ARPA Vlan30$/)
    expect(v.hops[2]!.evidence.map((e) => e.command)).toEqual(['show mac address-table address aabb.cc00.0230', 'show cdp neighbors detail', 'show lldp neighbors detail'])
    // One background connection per device, each closed.
    expect(host.opened).toEqual(['core-sw1', 'dist-eos1', 'leaf1'])
    expect(host.closed.sort()).toEqual(['core-sw1', 'dist-eos1', 'leaf1'])
    const rows = audit.list()
    // core-sw1: ARP, MAC, CDP, LLDP; dist-eos1 (no CDP on EOS): MAC, LLDP; leaf1: MAC, CDP, LLDP.
    expect(rows.length).toBe(9)
    expect(rows.every((r) => r.source === 'find-host' && r.kind === 'read' && r.decision === 'executed')).toBe(true)
    expect(new Set(rows.map((r) => r.sessionName))).toEqual(new Set(['core-sw1', 'dist-eos1', 'leaf1']))
  }, 30_000)

  it('without Follow, offers each saved switch and goes on when asked', async () => {
    const { reads, start } = await setup()
    const tabId = await start('core-sw1')
    let v = await reads.findHost(tabId, 'aa-bb-cc-00-02-30', false)
    expect(v).toMatchObject({ state: 'next', next: { name: 'dist-eos1', by: 'name', auto: true }, reason: 'core-sw1 Gi1/0/48 (VLAN 30) leads to dist-eos1.' })
    expect(v.hops[0]!.evidence.map((e) => e.command)[0]).toBe('show mac address-table address aabb.cc00.0230')
    v = await reads.followHost(tabId, false)
    expect(v).toMatchObject({ state: 'next', next: { name: 'leaf1' } })
    v = await reads.followHost(tabId, false)
    expect(v.state).toBe('found')
    expect(hostPath(v)).toBe('core-sw1 Gi1/0/48 → dist-eos1 Et45 → leaf1 Eth1/5 (VLAN 30)')
    await expect(reads.followHost(tabId, false)).rejects.toThrow(/no switch to follow/)
  }, 30_000)

  it('never connects without a stored host key, a stored credential, or (by itself) outside the folder', async () => {
    let { reads, start } = await setup({ keys: ['core-sw1', 'dist-eos1'] })
    let v = await reads.findHost(await start('core-sw1'), '10.10.30.57', true)
    expect(v.state).toBe('stopped')
    expect(v.reason).toBe('dist-eos1 Et45 (VLAN 30) leads to leaf1, which has no stored host key. Connect to it once, then find the host again.')
    expect(v.hops.map((h) => h.device)).toEqual(['core-sw1', 'dist-eos1'])
    ;({ reads, start } = await setup({ prompt: [] }))
    host.sessions.find((s) => s.name === 'leaf1')!.credentialId = 'cred-leaf1'
    try {
      ;({ reads, start } = await setup({ prompt: ['leaf1'] }))
      v = await reads.findHost(await start('core-sw1'), '10.10.30.57', true)
      expect(v.reason).toMatch(/^dist-eos1 Et45 \(VLAN 30\) leads to leaf1, which Netaira can't read in the background: needs sign-in/)
    } finally {
      host.sessions.find((s) => s.name === 'leaf1')!.credentialId = 'cred-1'
    }
    // Past the first switch, never outside the starting session's folder and tags.
    ;({ reads, start } = await setup({ folder: { leaf1: 'elsewhere' } }))
    v = await reads.findHost(await start('core-sw1'), '10.10.30.57', true)
    expect(v).toMatchObject({ state: 'stopped', reason: "dist-eos1 Et45 (VLAN 30) leads to leaf1, outside core-sw1's folder and tags. Past the first switch, Find host stays inside them: connect to dist-eos1 and find the host from there." })
    // The first switch may be outside them, but only a click follows it; past it the rules apply as usual.
    ;({ reads, start } = await setup({ folder: { 'dist-eos1': 'elsewhere' } }))
    const tabId = await start('core-sw1')
    v = await reads.findHost(tabId, '10.10.30.57', true)
    expect(v).toMatchObject({ state: 'next', next: { name: 'dist-eos1', auto: false } })
    expect(v.reason).toMatch(/outside core-sw1's folder and tags, so it is not followed by itself\.$/)
    v = await reads.followHost(tabId, true)
    expect(v.state).toBe('found')
    expect(hostPath(v)).toBe('core-sw1 Gi1/0/48 → dist-eos1 Et45 → leaf1 Eth1/5 (VLAN 30)')
  }, 60_000)

  it('reads nothing on a saved switch whose prompt is not the neighbour the previous hop reported', async () => {
    const { audit, reads, start } = await setup()
    const leaf = host.sims[2]!.device
    // The saved address of leaf1 now reaches another switch; dist-eos1's LLDP still says leaf1 is on Et48.
    leaf.hostname = 'leaf9'
    try {
      const v = await reads.findHost(await start('core-sw1'), '10.10.30.57', true)
      expect(v.state).toBe('stopped')
      expect(v.reason).toBe('dist-eos1 Et45 (VLAN 30) leads to leaf1, but saved session leaf1 reached "leaf9". Netaira did not read it: check the session\'s address, or connect to leaf1 and find the host from there.')
      expect(v.hops.map((h) => h.device)).toEqual(['core-sw1', 'dist-eos1'])
      expect(audit.list().filter((r) => r.sessionName === 'leaf1')).toEqual([])
      // The same name with a domain or in another case is the same device.
      leaf.hostname = 'LEAF1.lab.example'
      expect((await reads.findHost(await start('core-sw1'), '10.10.30.57', true)).state).toBe('found')
    } finally {
      leaf.hostname = 'leaf1'
    }
  }, 60_000)

  it('calls a port an access port only on whole neighbor tables, and names a table it could not read', async () => {
    const { reads, start } = await setup()
    const tabId = await start('core-sw1')
    const core = host.sims[0]!.device
    // aabb.cc00.0110 (desk 3F-14) is learned on Gi1/0/5, which has no neighbor.
    expect(await reads.findHost(tabId, '10.10.10.57', true)).toMatchObject({ state: 'found', reason: 'Access port: core-sw1 Gi1/0/5 (VLAN 10) has no CDP or LLDP neighbor.' })
    core.services['cdp'] = false
    try {
      const v = await reads.findHost(tabId, '10.10.10.57', true)
      expect(v).toMatchObject({ state: 'found', reason: 'Access port: core-sw1 Gi1/0/5 (VLAN 10) has no LLDP neighbor (CDP is not enabled).' })
    } finally {
      core.services['cdp'] = true
    }
    // A neighbor table larger than Netaira keeps: the port's entry may be in the part it dropped.
    const lldp = core.lldp
    core.lldp = [...lldp, ...Array.from({ length: 60 }, (_, i) => ({ ...lldp[0]!, cdp: false, device: `far-sw${i}`, port: `Gi1/0/${i}`, sysDescr: 'Cisco IOS Software, a long system description to fill the table '.repeat(20) }))]
    try {
      const v = await reads.findHost(tabId, '10.10.10.57', true)
      expect(v.state).toBe('stopped')
      expect(v.reason).toBe("The MAC is learned on core-sw1 Gi1/0/5 (VLAN 10), but show lldp neighbors detail was larger than Netaira keeps, so Netaira can't tell whether it is an access port.")
    } finally {
      core.lldp = lldp
    }
  }, 60_000)

  it('resolves a port-channel to its members and finds the neighbour on them', async () => {
    const { reads, start } = await setup()
    const v = await reads.findHost(await start('leaf1'), '0050.56a1.0203', false)
    expect(v.hops[0]).toMatchObject({ port: 'Po10', members: ['Eth1/47', 'Eth1/48'], vlan: '200' })
    expect(v.hops[0]!.evidence.map((e) => e.command)).toEqual(['show mac address-table address 0050.56a1.0203', 'show port-channel summary', 'show cdp neighbors detail', 'show lldp neighbors detail'])
    expect(v).toMatchObject({ state: 'next', next: { name: 'dist-eos1' } })
  }, 30_000)

  it('says plainly when the address is not there, or the port leads to an unsaved device', async () => {
    const { reads, start } = await setup()
    const tabId = await start('core-sw1')
    expect(await reads.findHost(tabId, '10.10.30.99', true)).toMatchObject({ state: 'stopped', reason: "core-sw1 has no ARP entry for 10.10.30.99 in the default VRF or its 2 other VRFs. Start from the host's gateway, or enter its MAC address." })
    expect(await reads.findHost(tabId, '0000.1111.2222', true)).toMatchObject({ state: 'stopped', reason: '0000.1111.2222 is not in the MAC table of core-sw1.' })
    const ap = await reads.findHost(tabId, '10.10.30.112', true)
    expect(ap).toMatchObject({ state: 'behind', reason: 'core-sw1 Gi1/0/6 (VLAN 30) leads to AP-3F-East, which is not a saved session; Netaira did not connect to it.' })
    expect(ap.hops[0]!.neighbor).toEqual({ name: 'AP-3F-East', port: 'Gi0' })
    await expect(reads.findHost(tabId, 'show run', true)).rejects.toThrow(/IPv4 address/)
  }, 30_000)

  it('AOS-CX: the whole ARP and MAC tables, searched here', async () => {
    const cx = await simHost([{ name: 'acc-cx1', platform: 'aoscx' }])
    try {
      const audit = new AuditLog(openDb(':memory:'))
      const reads = new DeviceReads({ runner: new GuardedRunner({ term: cx, settings: testSettings(), audit }), repo: { listSessions: () => cx.sessions, listFolders: () => folders, getCredential: () => ({ kind: 'password' as const }), hostKeys: () => [] }, host: cx })
      const v = await reads.findHost((await cx.openBackground('sess-acc-cx1')).tabId, '10.10.10.57', true)
      expect(v.hops[0]).toMatchObject({ port: '1/1/1', vlan: '10' })
      expect(v.hops[0]!.evidence.map((e) => e.command)).toEqual(['show arp', 'show mac-address-table', 'show lldp neighbor-info detail'])
      expect(v.state).toBe('found')
      expect(hostPath(v)).toBe('acc-cx1 1/1/1 (VLAN 10)')
      // A MAC learned on a LAG: its members from show lacp aggregates, the neighbour on them.
      const d = cx.sims[0]!.device
      const up = d.interfaces.find((i) => i.name === '1/1/49')!
      d.interfaces.push({ ...structuredClone(up), name: 'lag1', short: 'lag1', mac: '' })
      up.channelGroup = 1
      d.mac.push({ vlan: 10, mac: 'aa:bb:cc:00:01:99', port: 'lag1' })
      const l = await reads.findHost((await cx.openBackground('sess-acc-cx1')).tabId, 'aabb.cc00.0199', true)
      expect(l.hops[0]).toMatchObject({ port: 'lag1', members: ['1/1/49'], vlan: '10' })
      expect(l.hops[0]!.evidence.map((e) => e.command)).toEqual(['show mac-address-table', 'show lacp aggregates', 'show lldp neighbor-info detail'])
      expect(l).toMatchObject({ state: 'behind', reason: 'acc-cx1 lag1 (VLAN 10) leads to core-sw1, which is not a saved session; Netaira did not connect to it.' })
    } finally {
      await cx.stop()
    }
  }, 30_000)

  it('Stop ends the walk and keeps what was read', async () => {
    const { reads, start } = await setup()
    const tabId = await start('core-sw1')
    const p = reads.findHost(tabId, '10.10.30.57', true)
    await new Promise((r) => setTimeout(r, 50))
    reads.cancel(tabId)
    const v = await p
    expect(v).toMatchObject({ state: 'stopped', reason: 'Stopped.' })
  }, 30_000)
})

describe('find host in a VRF, on simulated switches', () => {
  const folders: Folder[] = [{ id: 'lab', parentId: null, name: 'Lab' } as Folder]
  const port: Record<string, string> = { iosxe: 'GigabitEthernet1/0/20', nxos: 'Ethernet1/20', eos: 'Ethernet20', aoscx: '1/1/20' }
  const one = async (platform: SessionPlatform, f: (h: SimHost, reads: DeviceReads, tabId: string, audit: AuditLog) => Promise<void>, failing?: string) => {
    const h = await simHost([{ name: `sw-${platform}`, platform }])
    try {
      const audit = new AuditLog(openDb(':memory:'))
      const runner = new GuardedRunner({ term: h, settings: testSettings(), audit })
      // `failing`: that command's read ends in error, as a device that refuses it would.
      if (failing) {
        const analyze = runner.analyze.bind(runner)
        const run = runner.run.bind(runner)
        const asked = new Map<object, string>()
        runner.analyze = async (id, commands, o) => {
          const r = await analyze(id, commands, o)
          if (r) asked.set(r.analysis, commands[0]!)
          return r
        }
        runner.run = async (id, a, o) => (asked.get(a) === failing ? { status: 'error', output: '% Invalid input detected', reason: 'the device rejected it' } as Awaited<ReturnType<typeof run>> : run(id, a, o))
      }
      const reads = new DeviceReads({ runner, repo: { listSessions: () => h.sessions, listFolders: () => folders, getCredential: () => ({ kind: 'password' as const }), hostKeys: () => [] }, host: h })
      await f(h, reads, (await h.openBackground(`sess-sw-${platform}`)).tabId, audit)
    } finally {
      await h.stop()
    }
  }
  const plant = (h: SimHost, platform: string, ip: string, vrf: string) => {
    const d = h.sims[0]!.device
    const vlan = Number(/(\d+)$/.exec(d.interfaces.find((i) => /^vlan\s*\d+$/i.test(i.name) && i.ip)!.name)![1])
    plantHost({ ip, mac: 'aabb.cc00.0777', vlan, vrf }, [{ device: d, port: port[platform]! }])
    return vlan
  }

  for (const platform of ['iosxe', 'nxos', 'eos', 'aoscx'] as const) {
    it(`${platform}: not in the default VRF, found in the VRF that has it, and the VRF is named`, async () => {
      await one(platform, async (h, reads, tabId, audit) => {
        const vlan = plant(h, platform, '10.77.0.57', 'blue')
        const v = await reads.findHost(tabId, '10.77.0.57', true)
        expect(v, v.reason).toMatchObject({ state: 'found', vrf: 'blue', mac: 'aabb.cc00.0777' })
        expect(v.hops[0]!.vlan).toBe(String(vlan))
        const cmds = v.hops[0]!.evidence.map((e) => e.command)
        const c = FIND_COMMANDS[platform as 'iosxe']!
        expect(cmds[0]).toBe(c.arp('10.77.0.57'))
        if (c.arpAll) expect(cmds[1]).toBe(c.arpAll)
        else expect(cmds.slice(1, 2)).toEqual([c.vrfs!.list])
        expect(cmds).toContain(c.arpAll ?? c.vrfs!.arp('10.77.0.57', 'blue'))
        expect(v.hops[0]!.evidence.find((e) => e.command === (c.arpAll ?? c.vrfs!.arp('10.77.0.57', 'blue')))!.line).toMatch(/10\.77\.0\.57/)
        expect(audit.list().every((r) => r.source === 'find-host' && r.kind === 'read' && r.decision === 'executed')).toBe(true)
        // Nowhere at all: the default VRF and the others are named in the reason.
        const none = await reads.findHost(tabId, '10.77.0.58', true)
        expect(none.state).toBe('stopped')
        expect(none.reason).toMatch(platform === 'aoscx' ? /^sw-aoscx has no ARP entry for 10\.77\.0\.58 in any VRF\./ : new RegExp(`^sw-${platform} has no ARP entry for 10\\.77\\.0\\.58 in the default VRF or its (other VRF|\\d+ other VRFs)\\.`))
      })
    }, 30_000)
  }

  it('a VRF whose ARP table could not be read is named, never counted as having no entry', async () => {
    await one(
      'iosxe',
      async (h, reads, tabId) => {
        plant(h, 'iosxe', '10.77.0.57', 'blue')
        const v = await reads.findHost(tabId, '10.77.0.58', true)
        expect(v.state).toBe('stopped')
        expect(v.reason).toMatch(/^sw-iosxe has no ARP entry for 10\.77\.0\.58 in the default VRF or its (other VRF|\d+ other VRFs)\. Start from the host's gateway, or enter its MAC address\. The ARP table of VRF blue could not be read\.$/)
        expect(v.hops[0]!.evidence.find((e) => e.command === 'show ip arp vrf blue')).toMatchObject({ status: 'error' })
      },
      'show ip arp vrf blue'
    )
  }, 30_000)

  it('the same address in two VRFs: stops and names both, never picks one', async () => {
    await one('iosxe', async (h, reads, tabId) => {
      plant(h, 'iosxe', '10.77.0.57', 'blue')
      const d = h.sims[0]!.device
      const other = d.interfaces.find((i) => /^vlan\s*\d+$/i.test(i.name) && i.ip && !i.vrf)!
      d.vrfs.push({ name: 'red', rd: '', interfaces: [] })
      other.vrf = 'red'
      d.arp.push({ ip: '10.77.0.57', mac: 'aabb.cc00.0888', iface: other.name, age: 1 })
      const v = await reads.findHost(tabId, '10.77.0.57', true)
      expect(v).toMatchObject({ state: 'stopped', reason: '10.77.0.57 is in the ARP tables of several VRFs on sw-iosxe (blue: aabb.cc00.0777, red: aabb.cc00.0888). Enter the MAC address of the host you mean.' })
      expect(v.vrf).toBeUndefined()
    })
  }, 30_000)
})

describe('find host by IPv6 address, on simulated switches', () => {
  const folders: Folder[] = [{ id: 'lab', parentId: null, name: 'Lab' } as Folder]
  const port: Record<string, string> = { iosxe: 'GigabitEthernet1/0/21', nxos: 'Ethernet1/21', eos: 'Ethernet21', aoscx: '1/1/21' }
  for (const platform of ['iosxe', 'nxos', 'eos', 'aoscx'] as const) {
    it(`${platform}: the neighbor table gives the MAC, then the same path as IPv4`, async () => {
      const h = await simHost([{ name: `sw-${platform}`, platform }])
      try {
        const audit = new AuditLog(openDb(':memory:'))
        const reads = new DeviceReads({ runner: new GuardedRunner({ term: h, settings: testSettings(), audit }), repo: { listSessions: () => h.sessions, listFolders: () => folders, getCredential: () => ({ kind: 'password' as const }), hostKeys: () => [] }, host: h })
        const d = h.sims[0]!.device
        // The default VRF's neighbor table is read (the NX-OS lab's SVIs are all in TENANT-A).
        const svi = d.interfaces.find((i) => /^vlan\s*\d+$/i.test(i.name) && i.ip)!
        svi.vrf = undefined
        const vlan = Number(/(\d+)$/.exec(svi.name)![1])
        // A long address: NX-OS prints it on a line of its own.
        plantHost({ ip: '10.66.0.57', ip6: '2001:db8:66:0:a8bb:ccff:fe00:666', mac: 'aabb.cc00.0666', vlan }, [{ device: d, port: port[platform]! }])
        const tabId = (await h.openBackground(`sess-sw-${platform}`)).tabId
        const v = await reads.findHost(tabId, '2001:DB8:66::A8BB:CCFF:FE00:666', true)
        expect(v, v.reason).toMatchObject({ state: 'found', ip: '2001:db8:66:0:a8bb:ccff:fe00:666', mac: 'aabb.cc00.0666' })
        expect(v.hops[0]).toMatchObject({ vlan: String(vlan) })
        expect(v.hops[0]!.evidence[0]!.command).toBe(FIND_COMMANDS[platform]!.nd('2001:db8:66:0:a8bb:ccff:fe00:666'))
        expect(v.hops[0]!.evidence[0]!.line).toMatch(/2001:db8:66:0:a8bb:ccff:fe00:666/)
        expect(audit.list().every((r) => r.source === 'find-host' && r.kind === 'read' && r.decision === 'executed')).toBe(true)
        expect(await reads.findHost(tabId, '2001:db8:66::99', true)).toMatchObject({ state: 'stopped', reason: `sw-${platform} has no IPv6 neighbor entry for 2001:db8:66::99 (default VRF). Start from the host's gateway, or enter its MAC address.` })
      } finally {
        await h.stop()
      }
    }, 30_000)
  }
})
