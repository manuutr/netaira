/**
 * APIC CLI output and the private-name dictionary: tenant, application, EPG, bridge-domain and
 * vPC names inside DNs and in `show endpoints` tables must not reach a model, in the raw device
 * frame or in the parsed rows that go with it, while stock ACI names, MACs, IPs, VLAN encaps and
 * interface IDs stay readable.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { frameOutput } from '../src/main/agent/untrusted'
import { NetworkPrivacy } from '../src/main/llm/network-privacy'
import { compactRows, parseSafe } from '../src/main/parse/safe'
import { classify } from '@netaira/guard'
import { ManualClock, makeDevice, setClock, Shell } from '../../../packages/simulator/src/index.ts'

const fixture = (f: string) => readFileSync(join(__dirname, '../../../packages/parsers/test/apic', f), 'utf8')

/** What device-tools and the LLM door do: discover on the output, mask the frames, then the whole request again. */
function toModel(command: string, raw: string, mustParse = true): string {
  const p = new NetworkPrivacy()
  p.addSession({ name: 'apic1', host: '10.0.0.1', tags: [] })
  p.discover(raw)
  let text = frameOutput(p.mask('apic1'), p.mask(command), p.mask(raw))
  const parsed = parseSafe('apic', command, raw)
  if (mustParse) expect(parsed, `${command} parses`).not.toBeNull()
  if (parsed) text += '\n' + frameOutput(p.mask('apic1'), p.mask(command), compactRows(parsed).text, ' parsed="textfsm"')
  return p.protect(text)
}

const PRIVATE = /Acme|\bshop\b|\bweb\b|\bdb\b|\bLab\b|\btools\b|\bjump\b|vpc-esx1|esx1/

describe('APIC output to the model', () => {
  it('moquery: DN names are masked inside the DN, which stays readable', () => {
    const out = toModel("moquery -c fvCEp -f 'fv.CEp.mac==\"00:50:56:A1:20:01\"'", fixture('moquery_fvCEp.txt'))
    expect(out).not.toMatch(PRIVATE)
    expect(out).toMatch(/uni\/tn-label-\d+-[a-f0-9]{6}\/ap-label-\d+-[a-f0-9]{6}\/epg-label-\d+-[a-f0-9]{6}\/cep-00:50:56:A1:20:01/)
    // Stock names, addresses and fabric paths are evidence, not labels.
    expect(out).toContain('uni/tn-common/monepg-default')
    expect(out).toContain('topology/pod-1/paths-102/pathep-[eth1/7]')
    expect(out).toContain('10.1.20.21')
    expect(out).toContain('vlan-120')
  })

  it('show endpoints: the tenant, application and EPG lines and vPC names are masked in both frames', () => {
    const out = toModel('show endpoints', fixture('show_endpoints.txt'))
    expect(out).not.toMatch(PRIVATE)
    expect(out).toMatch(/Tenant {6}: label-\d+-[a-f0-9]{6}/)
    expect(out).toContain('00:50:56:A1:10:02')
    expect(out).toContain('eth1/3')
    expect(out).toContain('vlan-110')
  })

  it('a moquery description and a fabric node name are learned too', () => {
    const p = new NetworkPrivacy()
    const raw = ['Total Objects shown: 2', '', '# fv.Tenant', 'name     : Globex', 'descr    : Payroll tier', 'dn       : uni/tn-Globex', '', '# fabric.Node', 'name     : bldg7-leaf1', 'role     : leaf', 'dn       : topology/pod-1/node-101', ''].join('\n')
    const out = p.protect(raw)
    expect(out).not.toMatch(/Globex|Payroll|bldg7/)
    expect(out).toContain('topology/pod-1/node-101')
  })

  it('a name the conversation already masked is masked inside a DN later', () => {
    const p = new NetworkPrivacy()
    p.protect('Tenant      : Initech')
    expect(p.mask('moquery -d uni/tn-Initech/ap-x')).toMatch(/^moquery -d uni\/tn-label-1-[a-f0-9]{6}\/ap-x$/)
    // Not a DN: a plain word that only ends like a prefix is left alone.
    expect(p.protect('an out-of-band link')).toBe('an out-of-band link')
  })

  /** Every read the guard allows on APIC, on the simulated fabric (its tenants, EPGs, BDs, VRFs and switches are the seeded names). */
  const READS = [
    'show version', 'show controller', 'show fabric membership', 'show switch', 'show tenant', 'show bridge-domain', 'show epg', 'show vrf', 'show faults', 'show endpoints', 'show running-config',
    ...['fvTenant', 'fvAp', 'fvAEPg', 'fvBD', 'fvCtx', 'fvCEp', 'fvIp', 'fabricNode'].map((c) => `moquery -c ${c}`),
    'moquery -c fvAEPg -o json', 'acidiag fnvread', 'acidiag avread', 'acidiag version'
  ]
  const SEEDED = /\b(?:Acme|shop|web|db|Lab|lab|tools|jump|prod|leaf101|leaf102|spine201|apic2|apic3|esx1)\b/

  it.each(READS)('%s: no seeded name reaches the model', async (command) => {
    expect(classify(command, 'apic').kind, command).toBe('read')
    const T0 = Date.UTC(2026, 10, 24, 11, 2, 11)
    const d = makeDevice('apic', T0)
    setClock(d, new ManualClock(T0))
    let out = ''
    const sh = new Shell(d, { write: (s) => (out += s), close: () => {} }, 100_000, { user: 'admin', from: '10.0.0.50' })
    sh.start()
    await sh.idle()
    out = ''
    sh.input(command + '\r')
    await sh.idle()
    await new Promise((r) => setTimeout(r, 2))
    const raw = out.replace(/\r/g, '').split('\n').slice(1, -1).join('\n')
    expect(raw.trim().length, `${command} prints something`).toBeGreaterThan(0)
    const masked = toModel(command, raw, false)
    expect(masked.match(SEEDED)?.[0], `${command}:\n${masked}`).toBeUndefined()
  })
})
