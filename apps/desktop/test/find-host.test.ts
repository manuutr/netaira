import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { classify } from '@netaira/guard'
import { hostPath } from '@shared/device-reads'
import type { Folder } from '@shared/types'
import { plantHost } from '../../../packages/simulator/src/index.ts'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import { DeviceReads } from '../src/main/productivity/device-reads'
import { channelMembers, FIND_COMMANDS, findArp, findMac, isChannel, macHex, parseTarget, sviVlan } from '../src/main/productivity/find-host'
import { GuardedRunner } from '../src/main/productivity/runner'
import { simHost, testSettings, type SimHost } from './fleet-helpers'

describe('find host: what to look up', () => {
  it('takes an IPv4 address or a MAC in any common notation', () => {
    expect(parseTarget(' 10.10.30.57 ')).toEqual({ kind: 'ip', ip: '10.10.30.57' })
    for (const m of ['aabb.cc00.0230', 'AA:BB:CC:00:02:30', 'aa-bb-cc-00-02-30', 'aabb-cc00-0230', 'aabbcc000230']) expect(parseTarget(m)).toEqual({ kind: 'mac', mac: 'aabb.cc00.0230' })
  })

  it('refuses anything else with a reason (commands are built from the parsed value only)', () => {
    for (const bad of ['10.10.30', '10.10.30.256', '010.1.1.1', 'aabb.cc00.023', 'show run', '10.1.1.1; reload', 'aa:bb:cc:00:02', 'aabb.cc00:0230']) expect(() => parseTarget(bad), bad).toThrow(/IPv4 address|MAC address/)
    expect(() => parseTarget('fe80::1')).toThrow(/IPv6 is not supported/)
    expect(() => parseTarget('ffff.ffff.ffff')).toThrow(/not a host/)
    expect(() => parseTarget('0100.5e00.0001')).toThrow(/multicast/)
    expect(() => parseTarget('255.255.255.255')).toThrow(/not a host/)
  })

  it('every command is read-only on its platform', () => {
    for (const [p, c] of Object.entries(FIND_COMMANDS)) for (const cmd of [c.arp('10.10.30.57'), c.mac('aabbcc000230'), ...(c.lag ? [c.lag] : [])]) expect(classify(cmd, p as never).kind, `${p}: ${cmd}`).toBe('read')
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
    expect(await reads.findHost(tabId, '10.10.30.99', true)).toMatchObject({ state: 'stopped', reason: "core-sw1 has no ARP entry for 10.10.30.99. Start from the host's gateway, or enter its MAC address." })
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
