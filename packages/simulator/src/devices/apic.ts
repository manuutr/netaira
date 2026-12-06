/**
 * apic1: a three-node APIC cluster (APIC-SERVER-M3) running 6.0(2h), with two leaves, a spine,
 * two tenants and a handful of learned endpoints. The fabric lives in `d.vendor.apic` as plain
 * data; the personality renders `show`, `moquery` and `acidiag` output from it. Values are
 * synthetic lab values; layouts follow docs/research/cli-cisco-apic.md [unverified on a real APIC].
 */
import { snapshot, type Device } from '../state.ts'

const DAY = 86400_000

export interface ApicNode {
  id: number
  pod: number
  name: string
  role: 'controller' | 'leaf' | 'spine'
  serial: string
  model: string
  version: string
  address: string
}

export interface ApicEpg {
  name: string
  bd: string
  encap: string
}

export interface ApicTenant {
  name: string
  descr: string
  vrfs: string[]
  bds: string[]
  apps: { name: string; epgs: ApicEpg[] }[]
}

export interface ApicEndpoint {
  mac: string
  ips: string[]
  tenant: string
  app: string
  epg: string
  encap: string
  /** Leaf node IDs (two for a vPC). */
  nodes: number[]
  /** `eth1/3`, or a vPC policy-group name. */
  iface: string
  vpc?: boolean
}

export interface ApicVendor {
  nodes: ApicNode[]
  tenants: ApicTenant[]
  endpoints: ApicEndpoint[]
}

export function makeApicDevice(t = Date.now()): Device {
  const ago = (ms: number): number => t - ms
  const vendor: ApicVendor = {
    nodes: [
      { id: 1, pod: 1, name: 'apic1', role: 'controller', serial: 'WZP23140AAA', model: 'APIC-SERVER-M3', version: '6.0(2h)', address: '10.0.0.1' },
      { id: 2, pod: 1, name: 'apic2', role: 'controller', serial: 'WZP23140AAB', model: 'APIC-SERVER-M3', version: '6.0(2h)', address: '10.0.0.2' },
      { id: 3, pod: 1, name: 'apic3', role: 'controller', serial: 'WZP23140AAC', model: 'APIC-SERVER-M3', version: '6.0(2h)', address: '10.0.0.3' },
      { id: 101, pod: 1, name: 'leaf101', role: 'leaf', serial: 'FDO21120AAA', model: 'N9K-C93180YC-FX', version: 'n9000-16.0(2h)', address: '10.0.72.64' },
      { id: 102, pod: 1, name: 'leaf102', role: 'leaf', serial: 'FDO21120AAB', model: 'N9K-C93180YC-FX', version: 'n9000-16.0(2h)', address: '10.0.72.65' },
      { id: 201, pod: 1, name: 'spine201', role: 'spine', serial: 'FDO21130AAA', model: 'N9K-C9332C', version: 'n9000-16.0(2h)', address: '10.0.72.66' }
    ],
    tenants: [
      { name: 'common', descr: '', vrfs: ['default'], bds: ['default'], apps: [] },
      { name: 'infra', descr: '', vrfs: ['overlay-1'], bds: ['default'], apps: [] },
      { name: 'mgmt', descr: '', vrfs: ['oob', 'inb'], bds: ['inb'], apps: [] },
      {
        name: 'Acme',
        descr: 'Acme production',
        vrfs: ['prod'],
        bds: ['web-bd', 'db-bd'],
        apps: [{ name: 'shop', epgs: [{ name: 'web', bd: 'web-bd', encap: 'vlan-110' }, { name: 'db', bd: 'db-bd', encap: 'vlan-120' }] }]
      },
      { name: 'Lab', descr: '', vrfs: ['lab'], bds: ['lab-bd'], apps: [{ name: 'tools', epgs: [{ name: 'jump', bd: 'lab-bd', encap: 'vlan-300' }] }] }
    ],
    endpoints: [
      { mac: '00:50:56:A1:10:01', ips: ['10.1.10.11'], tenant: 'Acme', app: 'shop', epg: 'web', encap: 'vlan-110', nodes: [101], iface: 'eth1/3' },
      { mac: '00:50:56:A1:10:02', ips: ['10.1.10.12', '10.1.10.13'], tenant: 'Acme', app: 'shop', epg: 'web', encap: 'vlan-110', nodes: [101, 102], iface: 'vpc-esx1', vpc: true },
      { mac: '00:50:56:A1:20:01', ips: ['10.1.20.21'], tenant: 'Acme', app: 'shop', epg: 'db', encap: 'vlan-120', nodes: [102], iface: 'eth1/7' },
      { mac: '00:50:56:A3:00:05', ips: ['10.3.0.5'], tenant: 'Lab', app: 'tools', epg: 'jump', encap: 'vlan-300', nodes: [101], iface: 'eth1/12' }
    ]
  }
  const d: Device = {
    platform: 'apic',
    hostname: 'apic1',
    model: 'APIC-SERVER-M3',
    serial: 'WZP23140AAA',
    version: '6.0(2h)',
    bootedAt: ago(41 * DAY + 3 * 3600_000 + 12 * 60_000),
    localAs: 0,
    routerId: '10.0.0.1',
    user: 'admin',
    interfaces: [],
    vlans: [],
    vrfs: [],
    bgp: [],
    mac: [],
    lldp: [],
    arp: [],
    staticRoutes: [],
    acls: [],
    routeMaps: [],
    prefixLists: [],
    services: { ssh: true, https: true },
    cpu: { load: [4, 5, 5], processes: [{ pid: 1, name: 'svc_ifc_policymgr', pct: 2 }, { pid: 2, name: 'svc_ifc_eventmgr', pct: 1 }] },
    extraConfig: [],
    log: [],
    vendor: { apic: vendor },
    sshIdent: 'OpenSSH_8.0',
    scenarios: []
  }
  d.startup = snapshot(d)
  return d
}
