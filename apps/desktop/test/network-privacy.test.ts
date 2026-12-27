import { describe, expect, it } from 'vitest'
import { NetworkPrivacy } from '../src/main/llm/network-privacy'
import { frameOutput } from '../src/main/agent/untrusted'
import { selectionForModel } from '../src/main/agent/agent'

describe('network labels and device evidence', () => {
  it('uses a fresh dictionary for each investigation, preserves frame IDs and expands only saved session names for display', () => {
    const p = new NetworkPrivacy()
    const session = { name: 'East & West', host: 'switch07.private.example', tags: ['Night crew'] }
    const alias = p.addSession(session)
    expect(new NetworkPrivacy().addSession(session)).not.toEqual(alias)
    const text = p.protect(frameOutput(session.name, 'show version', 'switch07# show version\nNight crew'))
    expect(text).not.toMatch(/east|west|switch07|night crew/i)
    expect(text).toMatch(/<device_output id="([a-f0-9]+)" [\s\S]*\n<\/device_output id="\1">/)
    let local = ''
    const stream = p.displayStream((s) => { local += s })
    for (const char of 'Check ' + alias + ' now') stream.write(char)
    stream.flush()
    expect(local).toBe('Check East & West now')
  })

  it('keeps states, route evidence and interface identifiers in raw and parsed tables', () => {
    const p = new NetworkPrivacy()
    const sample = [
      'Interface  Status  Protocol  Description',
      'Gi0/1      up      up        Carrier Alpha circuit 337',
      'Gi0/2      down    down      Customer payroll',
      '', 'INTERFACE\tDESCRIPTION\tLINK_STATUS', 'Gi0/3\tSouth annex\tup',
      '', 'System Name: warehouse-2', 'set interfaces ge-0/0/0 description "Juniper circuit";',
      'set alias "Fortinet circuit"', 'Device ID: pear-42.example.net',
      '', 'Interface Status Protocol Description', 'Gi0/7 up up Reserved clinic link',
      '<hosts><host-name>canary-remote</host-name></hosts>', '<description>East loading dock</description>',
      'Nov 26 12:00:03 clinic-sw rpd[123]: link down',
      '192.0.2.0/24   0011.aabb.ccdd   ge-0/0/0.10'
    ].join('\n')
    const out = p.protect(sample)
    // Without the labels' own random code, which can hold a "337" by chance.
    expect(out.replace(/-\d+-[0-9a-f]{6}\b/g, '')).not.toMatch(/Carrier Alpha|337|payroll|annex|warehouse|Reserved clinic link|canary-remote|loading dock|clinic-sw|Juniper circuit|Fortinet circuit|pear-42|example\.net/)
    expect(out).toMatch(/Gi0\/1\s+up\s+up\s+label-/)
    expect(out).toMatch(/Gi0\/3\tlabel-[\w-]+\tup/)
    expect(out).toContain('192.0.2.0/24   0011.aabb.ccdd   ge-0/0/0.10')
    expect(p.mask('warehouse-2 and pear-42')).not.toMatch(/warehouse|pear/)
  })

  it('masks BGP neighbor descriptions, SNMP locations and static host names while keeping peer addresses', () => {
    const p = new NetworkPrivacy()
    const out = p.protect([
      'router bgp 65001',
      ' neighbor 10.0.0.2 description ACME-PAYROLL-PEER',
      ' neighbor 2001:db8::2 description "Globex transit"',
      'set protocols bgp group ext neighbor 192.0.2.9 description "Initech upstream"',
      'snmp-server location Building 7 cage 12',
      'ip host nyc-core-04 10.9.9.4',
      'snmp {', '    location "Hangar 18";', '}', 'RP/0/RP0/CPU0:xr1#show inventory location 0/RP0/CPU0'
    ].join('\n'))
    expect(out).not.toMatch(/ACME|PAYROLL|Globex|Initech|Building 7|cage 12|nyc-core-04|Hangar/)
    expect(out).toContain('location 0/RP0/CPU0')
    expect(out).toContain('neighbor 10.0.0.2 description label-')
    expect(out).toContain('10.9.9.4')
  })

  it('masks VLAN names in tables and config, but keeps IDs, states, ports and the stock names', () => {
    const p = new NetworkPrivacy()
    const sample = [
      // IOS / NX-OS / EOS `show vlan` (packages/parsers fixtures), a wrapped ports row included.
      'VLAN Name                             Status    Ports',
      '---- -------------------------------- --------- -------------------------------',
      '1    default                          active    Gi0/1',
      '10   Payroll-Floor3                   active    Fa0/1, Fa0/2',
      '                                                Fa0/10, Fa0/11',
      '20   Voice                            active    Fa0/3',
      '30   VLAN0030                         suspended',
      '1002 fddi-default                     act/unsup ',
      '',
      // Junos `show vlans`.
      'Routing instance        VLAN name             Tag          Interfaces',
      'default-switch          Clinic-Cameras        100',
      '                                                           ae0.0*',
      '',
      // Config: Cisco-style `vlan` stanza and the Junos set form.
      'vlan 40',
      ' name Guest_Wifi_Lobby',
      'interface Vlan40',
      ' name not-a-vlan-name',
      'set vlans Research-Lab vlan-id 50'
    ].join('\n')
    const out = p.protect(sample)
    expect(out).not.toMatch(/Payroll-Floor3|Clinic-Cameras|Guest_Wifi_Lobby|Research-Lab/)
    expect(out).toMatch(/^10\s+label-[\w-]+\s+active\s+Fa0\/1, Fa0\/2$/m)
    expect(out).toContain('                                                Fa0/10, Fa0/11')
    expect(out).toMatch(/^1\s+default\s+active\s+Gi0\/1$/m)
    expect(out).toContain('VLAN0030')
    // A one-word role name stays (masking it would rewrite "Voice" everywhere).
    expect(out).toMatch(/^20\s+Voice\s+active/m)
    expect(out).toContain('fddi-default')
    expect(out).toContain('default-switch')
    expect(out).toContain('ae0.0*')
    expect(out).toContain('set vlans label-')
    expect(out).toContain('vlan-id 50')
    // A `name` outside a vlan stanza is not a VLAN name.
    expect(out).toContain('not-a-vlan-name')
  })

  it('masks a VLAN name of several words whole, in tables, quoted set lines and the Junos vlans block', () => {
    const p = new NetworkPrivacy()
    const sample = [
      'VLAN Name                             Status    Ports',
      '---- -------------------------------- --------- -------------------------------',
      '10   Guest WiFi Lobby                 active    Fa0/1',
      '20   Voice                            active    Fa0/3',
      '',
      'Routing instance        VLAN name             Tag          Interfaces',
      'default-switch          Clinic Cameras        100',
      '',
      'set vlans "Front Desk" vlan-id 60',
      'vlans {',
      '    Radiology-PACS {',
      '        vlan-id 70;',
      '        l3-interface irb.70;',
      '    }',
      '    default {',
      '        vlan-id 1;',
      '    }',
      '}',
      'interfaces {',
      '    ge-0/0/1 {',
      '        description uplink;',
      '    }',
      '}'
    ].join('\n')
    const out = p.protect(sample)
    expect(out).not.toMatch(/Guest WiFi|WiFi Lobby|Clinic Cameras|Cameras|Front Desk|Radiology-PACS/)
    expect(out).toMatch(/^10\s+label-[\w-]+\s+active\s+Fa0\/1$/m)
    expect(out).toMatch(/^20\s+Voice\s+active/m)
    expect(out).toContain('vlan-id 70;')
    expect(out).toContain('irb.70')
    // Stock names and non-VLAN blocks stay.
    expect(out).toMatch(/^ {4}default \{$/m)
    expect(out).toContain('ge-0/0/1 {')
  })

  it('a multi-word VLAN name also masks its first word; the next command after a Junos table is not a row', () => {
    const p = new NetworkPrivacy()
    const out = p.protect([
      'user@sw1> show vlans',
      'Routing instance        VLAN name             Tag          Interfaces',
      'default-switch          Clinic Cameras        100          ge-0/0/1.0*',
      'user@sw1> show vlans 100',
      'user@sw1> ping 10.0.0.1 count 5',
      'Clinic is on floor 2'
    ].join('\n'))
    expect(out).not.toMatch(/Clinic|Cameras/)
    expect(out).toMatch(/> show vlans 100$/m)
    expect(out).toMatch(/> ping 10\.0\.0\.1 count 5$/m)
  })

  it('masks the Junos LLDP system name column and the IOS "uptime is" host line', () => {
    const p = new NetworkPrivacy()
    const sample = [
      'Local Interface    Parent Interface    Chassis Id          Port info          System Name',
      'xe-0/1/1           ae7                 00:1c:73:ee:c0:46   Ethernet3/29/1     core01.sjc01',
      'ge-0/0/1           -                   2c:6b:f5:a1:c2:c0   ge-0/0/1           vmx2',
      '',
      'router1 uptime is 2 years, 31 weeks, 6 days, 9 hours, 55 minutes',
      'Uptime for this control processor is 1 week',
      'Kernel uptime is 0 day(s), 4 hour(s)',
      'System uptime is 0 days, 4 hours'
    ].join('\n')
    const out = p.protect(sample + '\nvmx2 and core01 and router1 again')
    expect(out).not.toMatch(/vmx2|core01|sjc01|router1/)
    expect(out).toMatch(/^xe-0\/1\/1\s+ae7\s+00:1c:73:ee:c0:46\s+Ethernet3\/29\/1\s+device-/m)
    expect(out).toMatch(/^device-[\w-]+ uptime is 2 years/m)
    expect(out).toContain('Uptime for this control processor is 1 week')
    expect(out).toContain('Kernel uptime is 0 day(s)')
    expect(out).toContain('System uptime is 0 days')
  })

  it('masks LLDP detail names on AOS-CX and VRP, not the AOS-CX port fields', () => {
    const p = new NetworkPrivacy()
    // ntc-templates samples (aruba_aoscx show_lldp_neighbors-info_detail, huawei_vrp display_lldp_neighbor3).
    const sample = [
      'Port                           : 1/1/1',
      'Neighbor Chassis-Name          : ap-9999-335-fe',
      'Neighbor Port-Desc             : eth0',
      'Port                           : 1/1/52',
      'Neighbor Chassis-Name          : rtr-agg-0620-a',
      'Neighbor Port-ID               : 1/1/1',
      'Neighbor Port-Desc             : 1/1/1',
      'Neighbor System-Name           : SYSNAME_TEXT',
      'GE1/0/25 has 1 neighbor(s):',
      'System name                        :something.example.com'
    ].join('\n')
    const out = p.protect(sample + '\nrtr-agg-0620-a SYSNAME_TEXT ap-9999-335-fe again')
    expect(out).not.toMatch(/rtr-agg|SYSNAME_TEXT|ap-9999|something\.example/)
    // Port-Desc is usually an interface name (eth0, 1/1/1): aliasing it would rewrite the local ports too.
    expect(out).toContain('Port                           : 1/1/1')
    expect(out).toContain('Neighbor Port-Desc             : eth0')
  })

  it('keeps a port description that is only an interface name, so the interface stays readable', () => {
    const p = new NetworkPrivacy()
    const out = p.protect([
      'Device ID: edge-r9',
      'Port Description: GigabitEthernet1/0/1',
      'Port Description: ge-0/0/3',
      'Port description: Ethernet3/29/1',
      'Port Description: MgmtEth0/RP0/CPU0/0',
      'Port Description: Acme payroll uplink',
      'Port Description: Customer 42',
      '',
      'GigabitEthernet1/0/1 is up, line protocol is up'
    ].join('\n'))
    expect(out).toContain('GigabitEthernet1/0/1 is up, line protocol is up')
    expect(out).toContain('Port Description: ge-0/0/3')
    expect(out).toContain('Port description: Ethernet3/29/1')
    expect(out).toContain('MgmtEth0/RP0/CPU0/0')
    expect(out).not.toMatch(/edge-r9|Acme payroll|Customer 42/)
  })

  it('ends a VLAN or Junos LLDP table at the next line that is not a row (a prompt and command)', () => {
    const p = new NetworkPrivacy()
    const out = p.protect([
      'VLAN Name                             Status    Ports',
      '---- -------------------------------- --------- -------------------------------',
      '10   Payroll-Floor3                   active    Fa0/1',
      'core-sw1#show ip route',
      'Routing instance        VLAN name             Tag          Interfaces',
      'default-switch          Clinic-Cameras        100',
      'netops@mx1> show interfaces terse',
      'Local Interface    Parent Interface    Chassis Id          Port info          System Name',
      'ge-0/0/1           -                   2c:6b:f5:a1:c2:c0   ge-0/0/1           vmx2',
      'netops@mx1> show route protocol bgp table inet.0'
    ].join('\n') + '\nshow ip route and show route protocol bgp')
    expect(out).not.toMatch(/Payroll-Floor3|Clinic-Cameras|vmx2|core-sw1|mx1/)
    expect(out).toContain('show ip route and show route protocol bgp')
    expect(out).toContain('show interfaces terse')
  })

  it('still masks circuit IDs and labels that only look a little like a port', () => {
    const p = new NetworkPrivacy()
    const out = p.protect([
      'Port Description: 30012345',
      'Port Description: 4471.acmecorp',
      'Port Description: 123456/ACME',
      'Port Description: PO 88213',
      'Port Description: PO88213',
      'Port Description: eth0.acmecorp',
      'Port Description: 1/1/1'
    ].join('\n'))
    expect(out).not.toMatch(/30012345|acmecorp|123456|88213/)
    expect(out).toContain('Port Description: 1/1/1')
  })

  it('masks a long selected description before taking the tail', () => {
    const text = 'hostname customer-sw\n description ' + 'projectword '.repeat(2400)
    expect(selectionForModel(text, new NetworkPrivacy())).not.toMatch(/customer-sw|projectword/)
  })

  it('masks short, indented and wrapped device IDs in neighbor summaries', () => {
    const p = new NetworkPrivacy()
    const text = [
      'Device ID        Local Intrfce     Holdtme  Capability  Platform  Port ID',
      ' north-wing      Gig 1/0/2         129      R S I       C9300     Gig 1/1/1',
      'very-long-private-neighbor',
      '                 Gig 1/0/3         124      R S I       C9300     Gig 1/1/2',
      'Total cdp entries displayed: 2', '', 'west-pe#show clock'
    ].join('\n')
    const masked = p.protect(text)
    expect(masked).not.toMatch(/north-wing|private-neighbor|west-pe/)
    expect(masked).toContain('Gig 1/0/3         124')
    expect(masked).toContain('Total cdp entries displayed: 2')
  })
})
