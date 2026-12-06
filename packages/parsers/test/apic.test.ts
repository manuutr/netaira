/**
 * Netaira's own APIC parsers (src/native.ts): moquery block output and show endpoints. Fixtures in
 * test/apic/ are synthetic (lab names in the layout docs/research/cli-cisco-apic.md describes).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findTemplate, listTemplates, parseMoquery, parseOutput, parseShowEndpoints, ParseTimeoutError } from '../src'

const fixture = (f: string) => readFileSync(join(__dirname, 'apic', f), 'utf8')

describe('moquery', () => {
  it('parses one row per object, with the class and every attribute', () => {
    const r = parseOutput('apic', "moquery -c fvCEp -f 'fv.CEp.mac==\"00:50:56:A1:20:01\"'", fixture('moquery_fvCEp.txt'))!
    expect(r.template).toBe('netaira_cisco_apic_moquery')
    expect(r.ntcPlatform).toBe('cisco_apic')
    expect(r.keys).toEqual(['dn'])
    expect(r.rows).toHaveLength(1)
    const row = Object.fromEntries(r.headers.map((h, i) => [h, r.rows[0]![i]]))
    expect(row).toMatchObject({
      class: 'fvCEp',
      dn: 'uni/tn-Acme/ap-shop/epg-db/cep-00:50:56:A1:20:01',
      mac: '00:50:56:A1:20:01',
      ip: '10.1.20.21',
      encap: 'vlan-120',
      fabricPathDn: 'topology/pod-1/paths-102/pathep-[eth1/7]',
      modTs: '2026-11-20T09:14:02.118+00:00',
      annotation: ''
    })
  })

  it('takes the union of attributes over objects of several classes', () => {
    const text = ['Total Objects shown: 2', '', '# fv.Tenant', 'name : a', 'dn   : uni/tn-a', '', '# fv.Ap', 'name : b', 'prio : unspecified', 'dn   : uni/tn-a/ap-b', ''].join('\n')
    const r = parseMoquery(text)!
    expect(r.headers).toEqual(['class', 'name', 'dn', 'prio'])
    expect(r.rows).toEqual([
      ['fvTenant', 'a', 'uni/tn-a', ''],
      ['fvAp', 'b', 'uni/tn-a/ap-b', 'unspecified']
    ])
  })

  it('returns null for no objects, errors and other output formats', () => {
    expect(parseMoquery('No Mos found\n')).toBeNull()
    expect(parseMoquery('usage: Command line cousin to visore …\nmoquery: error: unrecognized arguments: -z\n')).toBeNull()
    expect(findTemplate('apic', 'moquery -c fvTenant -o json')).toBeNull()
    expect(findTemplate('apic', 'moquery -c fvTenant -o table')).toBeNull()
    expect(findTemplate('apic', 'moquery -c fvTenant -o block')).toBe('netaira_cisco_apic_moquery')
    expect(findTemplate('apic', 'moquery -c fvTenant | grep name')).toBeNull()
    // Only on APIC.
    expect(findTemplate('nxos', 'moquery -c fvTenant')).toBeNull()
  })
})

describe('show endpoints', () => {
  it('parses every table, with the tenant, application and EPG above it and multi-line rows', () => {
    const r = parseOutput('apic', 'show endpoints', fixture('show_endpoints.txt'))!
    expect(r.template).toBe('netaira_cisco_apic_show_endpoints')
    expect(r.headers).toEqual(['TENANT', 'APPLICATION', 'EPG', 'MAC', 'IP', 'SOURCE', 'NODE', 'INTERFACE', 'ENCAP'])
    expect(r.rows).toEqual([
      ['Acme', 'shop', 'web', '00:50:56:A1:10:01', '10.1.10.11', 'learned', '101', 'eth1/3', 'vlan-110'],
      ['Acme', 'shop', 'web', '00:50:56:A1:10:02', ['10.1.10.12', '10.1.10.13'], 'learned', '101 102', 'vpc-esx1', 'vlan-110'],
      ['Acme', 'shop', 'db', '00:50:56:A1:20:01', '10.1.20.21', 'learned', '102', 'eth1/7', 'vlan-120'],
      ['Lab', 'tools', 'jump', '00:50:56:A3:00:05', '10.3.0.5', 'learned', '101', 'eth1/12', 'vlan-300']
    ])
    expect(findTemplate('apic', 'show endpoints ip 10.1.10.12')).toBe('netaira_cisco_apic_show_endpoints')
  })

  it('stops at a line that is not a row, and finds nothing in other output', () => {
    expect(parseShowEndpoints('Error: Invalid command\n')).toBeNull()
    const text = fixture('show_endpoints.txt').replace('Total Dynamic Endpoints: 4', 'apic1# show version')
    expect(parseShowEndpoints(text)!.rows).toHaveLength(4)
  })
})

describe('native parsers in the shared API', () => {
  it('are listed for APIC with an example command', () => {
    expect(listTemplates('apic').map((t) => [t.template, t.command])).toEqual([
      ['netaira_cisco_apic_moquery', 'moquery -c fvTenant'],
      ['netaira_cisco_apic_show_endpoints', 'show endpoints']
    ])
  })

  it('honour the time budget', () => {
    const big = Array.from({ length: 20_000 }, (_, i) => `# fv.Tenant\nname : t${i}\n`).join('\n')
    expect(() => parseMoquery(big, { budgetMs: 0 })).toThrow(ParseTimeoutError)
  })
})
