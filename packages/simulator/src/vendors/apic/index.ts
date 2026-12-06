/**
 * Cisco APIC shell personality (`apic1#`): the NX-OS style `show` commands, `moquery` in its
 * default block format (and `-o json`), `acidiag fnvread`/`avread`/`version`, and the pipe
 * programs Netaira allows (`grep`, `egrep`, `head`, `tail`, `wc`). Everything renders from
 * `d.vendor.apic` (devices/apic.ts). Any other word is answered like bash does
 * (`bash: x: command not found`); nothing here changes state, because Netaira never sends a
 * write to an APIC.
 *
 * Layouts follow docs/research/cli-cisco-apic.md [unverified on a real APIC]. The shell does not
 * page: output goes straight to the terminal, as bash does.
 */
import type { ControlResult, PagerSpec, Personality, PromptReason, Session, TabResult } from '../../core/personality.ts'
import type { Device } from '../../state.ts'
import type { ApicEndpoint, ApicVendor } from '../../devices/apic.ts'

export const APIC_PAGER: PagerSpec = {
  text: () => '--More--',
  erase: (t) => '\r' + ' '.repeat(t.length) + '\r',
  keys: { ' ': 'page', '\r': 'line', '\n': 'line', q: 'quit', Q: 'quit', '\x03': 'quit' },
  other: 'page'
}

const SHOWS = ['version', 'controller', 'fabric', 'switch', 'tenant', 'bridge-domain', 'epg', 'vrf', 'faults', 'endpoints', 'running-config']
const PROGRAMS = ['show', 'moquery', 'acidiag']

/** Split a shell line into words: quotes group and are removed (no expansion is modelled). */
export function shellWords(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote = ''
  let any = false
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = ''
      else cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      any = true
    } else if (ch === ' ' || ch === '\t') {
      if (cur || any) out.push(cur)
      cur = ''
      any = false
    } else cur += ch
  }
  if (cur || any) out.push(cur)
  return out
}

/** Split on `|` outside quotes. */
function pipeline(line: string): string[] {
  const parts: string[] = []
  let cur = ''
  let quote = ''
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = ''
      cur += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
      cur += ch
    } else if (ch === '|') {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  parts.push(cur)
  return parts.map((p) => p.trim())
}

type Attrs = [string, string][]
interface Mo {
  cls: string
  attrs: Attrs
}

const MOD_TS = '2026-11-20T09:14:02.118+00:00'
const dnOf = (mo: Mo) => mo.attrs.find(([k]) => k === 'dn')?.[1] ?? ''
const base = (dn: string, rn: string, name: string, extra: Attrs): Attrs => [
  ['name', name],
  ['annotation', ''],
  ['childAction', ''],
  ['descr', ''],
  ['dn', dn],
  ...extra,
  ['extMngdBy', ''],
  ['lcOwn', 'local'],
  ['modTs', MOD_TS],
  ['nameAlias', ''],
  ['rn', rn],
  ['status', ''],
  ['uid', '15374']
]

/** Every managed object the simulator knows, in class order. */
function objects(v: ApicVendor): Mo[] {
  const out: Mo[] = []
  for (const n of v.nodes) {
    const dn = `topology/pod-${n.pod}/node-${n.id}`
    out.push({
      cls: 'fabricNode',
      attrs: [
        ['address', n.address],
        ['adSt', 'on'],
        ['annotation', ''],
        ['childAction', ''],
        ['delayedHeartbeat', 'no'],
        ['dn', dn],
        ['extMngdBy', ''],
        ['fabricSt', n.role === 'controller' ? 'unknown' : 'active'],
        ['id', String(n.id)],
        ['lcOwn', 'local'],
        ['model', n.model],
        ['modTs', MOD_TS],
        ['monPolDn', 'uni/fabric/monfab-default'],
        ['name', n.name],
        ['nameAlias', ''],
        ['nodeType', 'unspecified'],
        ['role', n.role],
        ['serial', n.serial],
        ['status', ''],
        ['uid', '0'],
        ['vendor', 'Cisco Systems, Inc'],
        ['version', n.version]
      ]
    })
  }
  for (const t of v.tenants) {
    const tdn = `uni/tn-${t.name}`
    out.push({ cls: 'fvTenant', attrs: base(tdn, `tn-${t.name}`, t.name, [['monPolDn', 'uni/tn-common/monepg-default'], ['ownerKey', ''], ['ownerTag', '']]).map(([k, x]) => [k, k === 'descr' ? t.descr : x]) })
    for (const c of t.vrfs) out.push({ cls: 'fvCtx', attrs: base(`${tdn}/ctx-${c}`, `ctx-${c}`, c, [['pcEnfDir', 'ingress'], ['pcEnfPref', 'enforced'], ['pcTag', '49153']]) })
    for (const b of t.bds) out.push({ cls: 'fvBD', attrs: base(`${tdn}/BD-${b}`, `BD-${b}`, b, [['arpFlood', 'no'], ['unicastRoute', 'yes'], ['unkMacUcastAct', 'proxy']]) })
    for (const a of t.apps) {
      out.push({ cls: 'fvAp', attrs: base(`${tdn}/ap-${a.name}`, `ap-${a.name}`, a.name, [['prio', 'unspecified']]) })
      for (const e of a.epgs) out.push({ cls: 'fvAEPg', attrs: base(`${tdn}/ap-${a.name}/epg-${e.name}`, `epg-${e.name}`, e.name, [['floodOnEncap', 'disabled'], ['isAttrBasedEPg', 'no'], ['pcEnfPref', 'unenforced'], ['pcTag', '32771'], ['prefGrMemb', 'exclude'], ['shutdown', 'no']]) })
    }
  }
  for (const ep of v.endpoints) {
    const dn = `uni/tn-${ep.tenant}/ap-${ep.app}/epg-${ep.epg}/cep-${ep.mac}`
    out.push({
      cls: 'fvCEp',
      attrs: [
        ['name', ep.mac],
        ['annotation', ''],
        ['childAction', ''],
        ['contName', ''],
        ['dn', dn],
        ['encap', ep.encap],
        ['extMngdBy', ''],
        ['fabricPathDn', ep.vpc ? `topology/pod-1/protpaths-${ep.nodes.join('-')}/pathep-[${ep.iface}]` : `topology/pod-1/paths-${ep.nodes[0]}/pathep-[${ep.iface}]`],
        ['id', '0'],
        ['idepdn', ''],
        ['ip', ep.ips[0] ?? '0.0.0.0'],
        ['lcC', 'learned'],
        ['lcOwn', 'local'],
        ['mac', ep.mac],
        ['mcastAddr', 'not-applicable'],
        ['modTs', MOD_TS],
        ['monPolDn', 'uni/tn-common/monepg-default'],
        ['nameAlias', ''],
        ['rn', `cep-${ep.mac}`],
        ['status', ''],
        ['uid', '0'],
        ['uuid', ''],
        ['vmmSrc', '']
      ]
    })
    for (const ip of ep.ips) out.push({ cls: 'fvIp', attrs: [['addr', ip], ['annotation', ''], ['childAction', ''], ['dn', `${dn}/ip-[${ip}]`], ['modTs', MOD_TS], ['rn', `ip-[${ip}]`], ['status', '']] })
  }
  return out
}

/** `fvTenant` → `fv.Tenant`, as moquery prints the class. */
const dotted = (cls: string) => cls.replace(/^([a-z]+)(.*)$/, '$1.$2')

function blockOf(mo: Mo): string {
  const w = Math.max(...mo.attrs.map(([k]) => k.length)) + 1
  return [`# ${dotted(mo.cls)}`, ...mo.attrs.map(([k, v]) => `${k.padEnd(w)}: ${v}`.trimEnd())].join('\n')
}

/** `fv.Tenant.name=="x"`, `!=`, and `*"x"` (contains); anything else selects nothing. */
function filterOf(f: string): ((mo: Mo) => boolean) | null {
  const m = /^([a-z]+)\.(\w+)\.(\w+)\s*(==|!=|\*)\s*"([^"]*)"$/.exec(f.trim())
  if (!m) return null
  const [, pre, rest, attr, op, val] = m
  return (mo) => {
    if (mo.cls !== `${pre}${rest}`) return false
    const v = mo.attrs.find(([k]) => k === attr)?.[1]
    if (v === undefined) return false
    return op === '==' ? v === val : op === '!=' ? v !== val : v.includes(val!)
  }
}

export class ApicPersonality implements Personality {
  readonly s: Session
  readonly d: Device
  abortKeys = ['\x03']
  pager = APIC_PAGER

  constructor(s: Session) {
    this.s = s
    this.d = s.d
  }

  private get v(): ApicVendor {
    return (this.d.vendor as { apic: ApicVendor }).apic
  }

  banner(): string {
    return this.d.motd !== undefined ? `${this.d.motd}\n` : 'Application Policy Infrastructure Controller\n'
  }

  prompt(_reason: PromptReason): string {
    return `${this.d.hostname}# `
  }

  async execute(line: string): Promise<void> {
    if (!line.trim()) return
    const [first, ...stages] = pipeline(line)
    let out = this.run(shellWords(first ?? ''))
    for (const st of stages) out = this.filter(shellWords(st), out)
    if (out) await this.s.print(out.replace(/\n$/, ''), { noMore: true })
  }

  private run(w: string[]): string {
    const head = w[0] ?? ''
    if (head === 'show') return this.show(w.slice(1))
    if (head === 'moquery') return this.moquery(w.slice(1))
    if (head === 'acidiag') return this.acidiag(w.slice(1))
    return `bash: ${head}: command not found`
  }

  private filter(w: string[], text: string): string {
    const lines = text.replace(/\n$/, '').split('\n')
    const prog = w[0] ?? ''
    const args = w.slice(1)
    if (prog === 'grep' || prog === 'egrep') {
      const flags = args.filter((a) => /^-[a-zA-Z]+$/.test(a)).join('')
      const pat = args.filter((a, i) => !a.startsWith('-') && !/^-[ABCm]$/.test(args[i - 1] ?? '')).at(0) ?? ''
      let re: RegExp
      try {
        re = new RegExp(pat, flags.includes('i') ? 'i' : '')
      } catch {
        return `${prog}: Invalid regular expression`
      }
      const hit = lines.filter((l) => re.test(l) !== flags.includes('v'))
      return flags.includes('c') ? String(hit.length) : hit.join('\n')
    }
    if (prog === 'head' || prog === 'tail') {
      const n = Number(args[0] === '-n' ? args[1] : (args[0] ?? '-10').slice(1)) || 10
      return (prog === 'head' ? lines.slice(0, n) : lines.slice(-n)).join('\n')
    }
    if (prog === 'wc') return String(lines.length)
    return `bash: ${prog}: command not found`
  }

  private show(w: string[]): string {
    if (!w.length) return 'Error: Incomplete command'
    const hits = SHOWS.filter((s) => s.startsWith(w[0]!))
    const sub = hits.includes(w[0]!) ? w[0]! : hits.length === 1 ? hits[0]! : undefined
    if (!sub) return hits.length > 1 ? 'Error: Ambiguous command' : 'Error: Invalid command'
    const v = this.v
    switch (sub) {
      case 'version': {
        const rows = v.nodes.map((n) => ` ${n.role.padEnd(10)}  ${String(n.pod).padEnd(10)}  ${String(n.id).padEnd(10)}  ${n.name.padEnd(24)}  ${n.version}`)
        return [' Role        Pod         Node        Name                      Version', ' ----------  ----------  ----------  ------------------------  --------------------', ...rows].join('\n')
      }
      case 'controller':
      case 'fabric':
      case 'switch': {
        const nodes = v.nodes.filter((n) => (sub === 'controller' ? n.role === 'controller' : n.role !== 'controller'))
        const rows = nodes.map((n) => ` ${n.serial.padEnd(13)}  ${String(n.id).padEnd(7)}  ${n.name.padEnd(9)}  ${n.model.padEnd(15)}  ${n.role.padEnd(10)}  ${'active'.padEnd(6)}  ${String(n.pod).padEnd(3)}  ${n.address.padEnd(12)}  ${n.version}`)
        return [' Serial Number  Node ID  Name       Model            Role        State   Pod  Address       Version', ' -------------  -------  ---------  ---------------  ----------  ------  ---  ------------  ---------------', ...rows].join('\n')
      }
      case 'tenant': {
        const rows = v.tenants.filter((t) => !w[1] || t.name === w[1]).map((t) => ` ${t.name.padEnd(12)}  ${t.descr}`.trimEnd())
        return [' Tenant        Description', ' ------------  --------------------', ...rows].join('\n')
      }
      case 'bridge-domain': {
        const rows = v.tenants.flatMap((t) => t.bds.map((b) => ` ${t.name.padEnd(12)}  ${b.padEnd(14)}  ${t.vrfs[0]!.padEnd(13)}  ${'yes'.padEnd(15)}  no`))
        return [' Tenant        Bridge Domain   VRF            Unicast Routing  ARP Flood', ' ------------  --------------  -------------  ---------------  ---------', ...rows].join('\n')
      }
      case 'epg': {
        const rows = v.tenants.flatMap((t) => t.apps.flatMap((a) => a.epgs.map((e) => ` ${t.name.padEnd(12)}  ${a.name.padEnd(12)}  ${e.name.padEnd(10)}  ${e.bd.padEnd(14)}  ${e.encap}`)))
        return [' Tenant        Application   AEPg        Bridge Domain   Encap', ' ------------  ------------  ----------  --------------  ----------', ...rows].join('\n')
      }
      case 'vrf': {
        const rows = v.tenants.flatMap((t) => t.vrfs.map((c) => ` ${t.name.padEnd(12)}  ${c.padEnd(12)}  enforced`))
        return [' Tenant        VRF           Policy Enforcement', ' ------------  ------------  ------------------', ...rows].join('\n')
      }
      case 'faults': {
        // One EPG fault per tenant with applications: its DN and description name the EPG.
        const rows = v.tenants.flatMap((t) => t.apps.slice(0, 1).flatMap((a) => a.epgs.slice(-1).map((e) => ` F0467   minor     ${MOD_TS.slice(0, 19)}  uni/tn-${t.name}/ap-${a.name}/epg-${e.name}/nwissues  Configuration failed for EPG ${e.name} due to Invalid VLAN Configuration`)))
        return [' Code    Severity  Last Transition      DN                                         Description', ' ------  --------  -------------------  -----------------------------------------  ------------------------------', ...rows].join('\n')
      }
      case 'endpoints':
        return this.endpoints(w.slice(1))
      case 'running-config':
        return this.runningConfig()
      default:
        return ''
    }
  }

  /** The NX-OS style export of the fabric policy (tenants, VRFs, bridge domains, EPGs). `[unverified layout]` */
  private runningConfig(): string {
    const out = ['# Command: show running-config', `# Time: ${new Date(this.d.bootedAt).toUTCString()}`, "  aaa banner 'Application Policy Infrastructure Controller'", '  aaa authentication login console', '    realm local', '    exit']
    for (const n of this.v.nodes.filter((x) => x.role !== 'controller')) out.push(`  switch ${n.id}`, `    hostname ${n.name}`, '    exit')
    for (const t of this.v.tenants.filter((x) => x.apps.length)) {
      out.push(`  tenant ${t.name}`)
      if (t.descr) out.push(`    description '${t.descr}'`)
      for (const c of t.vrfs) out.push(`    vrf context ${c}`, '      exit')
      for (const b of t.bds) out.push(`    bridge-domain ${b}`, `      vrf member ${t.vrfs[0]}`, '      exit')
      for (const a of t.apps) {
        out.push(`    application ${a.name}`)
        for (const e of a.epgs) out.push(`      epg ${e.name}`, `        bridge-domain member ${e.bd}`, '        exit')
        out.push('      exit')
      }
      out.push('    exit')
    }
    return out.join('\n')
  }

  /** `show endpoints [ip A | mac M]`: one table per tenant, application and EPG. */
  private endpoints(w: string[]): string {
    let eps: ApicEndpoint[] = this.v.endpoints
    if (w[0] === 'ip' && w[1]) eps = eps.filter((e) => e.ips.includes(w[1]!))
    else if (w[0] === 'mac' && w[1]) eps = eps.filter((e) => e.mac.toLowerCase() === w[1]!.toLowerCase())
    else if (w.length) return 'Error: Invalid command'
    const out = ['Legends:', '(P):Primary VLAN', '(S):Secondary VLAN', '', '', 'Dynamic Endpoints:']
    const groups = new Map<string, ApicEndpoint[]>()
    for (const e of eps) {
      const k = `${e.tenant}\0${e.app}\0${e.epg}`
      groups.set(k, [...(groups.get(k) ?? []), e])
    }
    for (const [k, list] of groups) {
      const [tenant, app, epg] = k.split('\0')
      out.push(`Tenant      : ${tenant}`, `Application : ${app}`, `AEPg        : ${epg}`, '')
      out.push(' End Point MAC      IP Address                              Source        Node        Interface   Encap')
      out.push(' -----------------  --------------------------------------  ------------  ----------  ----------  ---------------')
      for (const e of list) {
        const node = e.nodes.join(' ')
        const iface = e.vpc ? e.iface : e.iface
        out.push(` ${e.mac.padEnd(17)}  ${(e.ips[0] ?? '---').padEnd(38)}  ${'learned'.padEnd(12)}  ${node.padEnd(10)}  ${iface.padEnd(10)}  ${e.encap}`)
        for (const ip of e.ips.slice(1)) out.push(` ${''.padEnd(17)}  ${ip.padEnd(38)}`.trimEnd())
      }
      out.push('')
    }
    if (!eps.length) out.push('', 'Total Dynamic Endpoints: 0')
    else out.push(`Total Dynamic Endpoints: ${eps.length}`)
    out.push('Total Static Endpoints: 0')
    return out.join('\n')
  }

  private moquery(w: string[]): string {
    let classes: string[] = []
    let dn: string | undefined
    let filter: string | undefined
    let output = 'block'
    for (let i = 0; i < w.length; i++) {
      const a = w[i]!
      const next = w[i + 1]
      if (['-c', '--klass'].includes(a) && next) classes = next.split(',')
      else if (['-d', '--dn'].includes(a) && next) dn = next
      else if (['-f', '--filter'].includes(a) && next) filter = next
      else if (['-o', '--output'].includes(a) && next) output = next
      else if (['-x', '--options', '-a', '--attrs'].includes(a) && next) {
        // Query options and attribute selection are accepted and not modelled.
      } else {
        return `usage: Command line cousin to visore [-h] [-i HOST] [-p PORT] [-d DN] [-c KLASS] [-f FILTER] [-a ATTRS] [-o OUTPUT] [-u USER] [-x [OPTIONS [OPTIONS ...]]]\nmoquery: error: unrecognized arguments: ${a}`
      }
      i++
    }
    if (!classes.length && !dn) return 'moquery: error: one of the arguments -c/--klass -d/--dn is required'
    let mos = objects(this.v)
    if (classes.length) mos = mos.filter((m) => classes.includes(m.cls))
    if (dn) mos = mos.filter((m) => dnOf(m) === dn)
    if (filter !== undefined) {
      const f = filterOf(filter)
      if (!f) return `Error: Invalid filter: ${filter}`
      mos = mos.filter(f)
    }
    if (output === 'json') {
      const imdata = mos.map((m) => ({ [m.cls]: { attributes: Object.fromEntries(m.attrs) } }))
      return JSON.stringify({ totalCount: String(mos.length), imdata }, null, 2)
    }
    if (!mos.length) return 'No Mos found'
    return [`Total Objects shown: ${mos.length}`, '', ...mos.map((m) => blockOf(m) + '\n')].join('\n')
  }

  private acidiag(w: string[]): string {
    const sub = w[0]
    if (sub === 'version') return this.v.nodes.find((n) => n.role === 'controller')?.version.replace(/^(\d+\.\d+)\((\w+)\)$/, '$1.$2') ?? ''
    if (sub === 'fnvread') {
      const rows = this.v.nodes
        .filter((n) => n.role !== 'controller')
        .map((n) => `${String(n.id).padStart(8)}${String(n.pod).padStart(9)}${n.name.padStart(21)}${n.serial.padStart(17)}${`${n.address}/32`.padStart(19)}${n.role.padStart(9)}${'active'.padStart(13)}   0`)
      return ['      ID   Pod ID                 Name    Serial Number         IP Address    Role        State   LastUpdMsgId', '-'.repeat(110), ...rows, '', `Total ${rows.length} nodes`].join('\n')
    }
    if (sub === 'avread') {
      return this.v.nodes
        .filter((n) => n.role === 'controller')
        .map((n) => `Local appliance ID=${n.id} ADDRESS=${n.address} TEP ADDRESS=10.0.0.0/16 ROUTABLE IP ADDRESS=0.0.0.0 CHASSIS_ID=0000000${n.id}-aaaa-bbbb-cccc-ddddeeeeffff\nappliance id=${n.id} address=${n.address} tep address=10.0.0.0/16 oob address=192.168.10.${n.id}/24 version=${n.version} lm(t):${n.id}(${MOD_TS}) serial=${n.serial} active=YES health=(applnc:255 lm(t):${n.id}(${MOD_TS}))`)
        .join('\n')
    }
    return `acidiag: unknown or unsupported command "${sub ?? ''}" in the simulator`
  }

  help(line: string): string {
    const words = shellWords(line)
    if (words.length <= 1 && !/\s$/.test(line)) return '\n' + PROGRAMS.filter((p) => p.startsWith(words[0] ?? '')).join('  ') + '\n'
    if (words[0] === 'show') return '\n' + SHOWS.map((s) => `  ${s}`).join('\n') + '\n'
    return '\n'
  }

  tab(line: string): TabResult {
    const words = shellWords(line)
    if (words.length === 1 && !/\s$/.test(line)) {
      const opts = PROGRAMS.filter((p) => p.startsWith(words[0]!))
      if (opts.length === 1) return { line: opts[0] + ' ' }
      if (opts.length > 1) return { list: opts.join('  '), line }
    }
    if (words[0] === 'show' && words.length === 2 && !/\s$/.test(line)) {
      const opts = SHOWS.filter((s) => s.startsWith(words[1]!))
      if (opts.length === 1) return { line: `show ${opts[0]} ` }
      if (opts.length > 1) return { list: opts.join('  '), line }
    }
    return { bell: true }
  }

  control(key: 'c' | 'z', _line: string): ControlResult {
    return { echo: key === 'c' ? '^C\n' : '^Z\n' }
  }
}

export const apicFactory = (s: Session): Personality => new ApicPersonality(s)
