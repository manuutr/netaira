import { randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import type { Session } from '@shared/types'
import { attr } from '../agent/untrusted'
import { ACI_STOCK } from '../controllers/clients'

type Kind = 'device' | 'label'
const hostField = /^(?:HOST_?NAME|DEVICE_?ID|SYSTEM_?NAME|NEIGHBOR(?:_NAME)?)$/i
const labelField = /^(?:DESCRIPTION|PORT_DESCRIPTION|INTERFACE_DESCRIPTION|ALIAS)$/i
const dnsName = /(?<![\w.-])(?:[\da-z][\da-z-]{0,62}\.)+[a-z][a-z\d-]{1,62}(?![\w-]|\.[\w-])/gi
// AOS-CX `show lldp neighbor-info detail` labels them `Neighbor Chassis-Name` (`System-Name` on newer releases).
const neighbor = /^\s*(?:-\s*)?(?:Device ID|(?:Local |Remote )?System Name|SysName|Neighbor (?:Chassis|System)-Name)\s*:\s*(.+?)\s*$/i
const declaration = /^\s*(?:set\s+(?:system\s+)?)?(?:host[- ]?name|sysname)[\s:]+["']?([\w.-]+)/i
const prompt = /^\s*(?:(?:[\w.-]+@)|(?:[\w/-]+:))?([\w.-]+)(?:\([\w/-]+\))?[#>]/
const syslogHost = /^(?:<\d+>)?(?:\d{4}\s+)?[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?\s+([\w.-]+)\s+(?:%|[\w-]+\[\d+\]:)/
const description = /^\s*(?:(?:set\s+(?:interfaces\s+\S+\s+(?:unit\s+\d+\s+)?)?)?(?:description|alias))\s*(?::\s*|\s+)(.+?)\s*$/i
// BGP `neighbor <peer> description X` (IOS, NX-OS, EOS, the Junos set form), SNMP `location X`, static `ip host NAME`.
const peerDescription = /^\s*(?:set\s+protocols\s+bgp\s+(?:group\s+\S+\s+)?)?neighbor\s+\S+\s+description\s+(.+?)\s*$/i
const snmpLocation = /^\s*(?:(?:snmp-server|set\s+snmp)\s+location\s+(.+?)|location\s+("[^"\n]+")\s*;?)\s*$/i
const staticHost = /^\s*ip\s+host\s+(?:vrf\s+\S+\s+)?([\w.-]+)\s+\S/i
const portDescription = /^\s*(?:-\s*)?(?:(?:Local |Remote )?Port Description|ifAlias)\s*:\s*(.+?)\s*$/i
// `<hostname> uptime is …` (IOS, IOS XE `show version`). NX-OS prints "Kernel uptime is" and
// "System uptime is": words, not hosts (aliasing "System" would rewrite it everywhere).
const uptimeHost = /^\s*(?!(?:kernel|system|switch|router|controller|chassis)\s)([\w.-]+)\s+uptime is\s/i
// VLAN names. `show vlan` (IOS, NX-OS, EOS) and Junos `show vlans` headers; the Cisco-style
// `vlan 10` stanza's ` name X`; the Junos `set vlans NAME`. Stock names are evidence, not labels:
// masking "default" would rewrite that word everywhere.
const vlanHeader = /^\s*(?:VLAN\s+(Name)\s+Status|Routing instance\s+(VLAN name)\s+Tag)\b/i
// A row: Cisco-style `10  NAME  active …` (a VLAN ID first), Junos `instance  NAME  100` (a tag third).
const vlanRow = { cisco: /^\s*\d{1,4}\s+(\S+)\s+\S/, junos: /^\s*\S+\s+(\S+)(?:\s+\S+){0,5}?\s+\d{1,4}(?:\s|$)/ }
// A Junos LLDP row starts with the local interface (ge-0/0/1, xe-0/1/1, et-0/0/24, em0, fxp0).
const junosLldpRow = /^\s*(?:[a-z]{2,4}-\d+\/\d+\/\d+|[a-z]{2,4}\d+)(?:\.\d+)?\s/
// A prompt with a command after it (`user@sw1> show vlans 100`, `sw1#ping 10.0.0.1`): the next
// command, never a table row, though a Junos row's shape would read it as one.
const promptLine = /^\s*[\w.@:/()-]+[>#$%]/
const vlanStanza = /^vlan\s+\d[\d,-]*\s*$/i
const junosVlan = /^\s*set\s+vlans\s+("[^"]+"|\S+)/i
const stockVlan = /^(?:default|vlan\d+|(?:fddi|token-ring|fddinet|trnet|trcrf|trbrf)-default|default-switch)$/i
// A VLAN named after its role in one plain word ("Management", "Voice") says nothing about the
// customer, and aliasing it would rewrite that word in every line ("Management address").
const roleVlan = /^(?:management|mgmt|voice|data|users?|guests?|servers?|web|native|printers?|wifi|wireless|lab|dmz|iot|storage|backup|vmotion|cameras?|security|transit|uplink)$/i
// Junos `show lldp neighbors`: the system name is the last column.
const lldpSystemHeader = /^\s*Local Interface\s.*\bSystem Name\s*$/i
// An interface name. LLDP and CDP port descriptions are often just the port's own name
// ("GigabitEthernet1/0/1", "ge-0/0/3", "1/1/1"): aliasing that as a label would rewrite the
// interface in every line ("label-2 is up") and hide nothing private. Without a family prefix only
// slot/port digits count ("1/1/1"): a bare number or "123456/ACME" may be a circuit ID. Numbers are
// at most four digits and segments are numbers or a node part (RP0, CPU0): "PO88213" and
// "eth0.acmecorp" are labels.
const interfaceName = /^(?:(?:(?:hundred|fourhundred|forty|twentyfive|ten|two)?gig(?:abit)?(?:e|ethernet)?|fastethernet|ethernet|eth|gi|te|fa|fo|hu|tw|et|ge|xe|mge|ae|lo|loopback|port-channel|po|vlan|mgmt|mgmteth|management|bundle-ether|be|tunnel|tu|irb|reth|em|fxp|me|serial|se|nve|vl)-?\d{1,4}(?:[/.:](?:\d{1,4}|[a-z]{2,3}\d{1,2}))*|\d{1,4}(?:\/\d{1,4})+)$/i
const panInterfaceComment = /^\s*set\s+network\s+interface\s+\S+\s+\S+(?:\s+\S+)*?\s+comment\s+(.+?)\s*$/i
// Cisco ACI (APIC moquery, show endpoints, fault text): policy names sit inside DNs after a
// relative-name prefix (`uni/tn-Acme/ap-shop/epg-web`, `pathep-[vpc-esx1]`). The plain mask cannot
// see them (a name right after `-` is part of a longer word), so DN names are learned here and
// masked by a DN-aware pass that keeps the DN readable (`uni/tn-label-1-…/ap-label-2-…`).
const ACI_RN = 'tn|ap|epg|BD|ctx|out|brc|instP|esg|lDevVip|cif'
const aciDnName = new RegExp(`(?<=/)(?:${ACI_RN})-([A-Za-z0-9_.:-]+?)(?=[/\\]\\s'",)]|$)`, 'gm')
const aciPathEp = /pathep-\[([A-Za-z0-9_.:-]+)\]/g
// `show endpoints` heads each table with `Tenant : X`, `Application : X`, `AEPg : X`.
const aciContext = /^\s*(?:Tenant|Application|AEPg)\s+:\s+(\S+)\s*$/
// moquery block output: `# fabric.Node` (or top.System) objects name a switch or controller.
const moClass = /^#\s*([a-z]+\.[A-Za-z]\w*)\s*$/
const moName = /^name\s*:\s+(\S+)\s*$/
// Free text an operator wrote on any object (`descr : Payroll web tier`).
const moLabel = /^(?:descr|nameAlias)\s*:\s+(.+?)\s*$/
// A `show endpoints` row: MAC, IP, source, node(s), interface, encap. A vPC or policy-group
// interface (`vpc-esx1`) is a name someone chose; `eth1/3` is not.
const aciEndpointRow = /^\s*(?:[0-9A-F]{2}:){5}[0-9A-F]{2}\s+\S+\s+\S+\s+\d+(?:\s+\d+)?\s+(\S+)\s+\S+\s*$/i
const fieldValue = (value: string) => value.trim().replace(/;$/, '').trim().replace(/^(["'])(.*)\1$/, '$2')
const esc = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** One in-memory dictionary per chat or fleet investigation. Only fleet session aliases resolve to targets. */
export class NetworkPrivacy {
  private readonly salt = randomBytes(3).toString('hex')
  private readonly aliases = new Map<string, string>()
  private readonly issued = new Set<string>()
  private readonly frameNames = new Map<string, string>()
  private readonly displayNames = new Map<string, string>()
  /** alias → the value as first seen (case kept): controller queries name an object by its alias. */
  private readonly originals = new Map<string, string>()
  private pattern: RegExp | undefined
  private dnPattern: RegExp | undefined
  private size = 0

  remember(value: string, kind: Kind): string {
    const key = value.trim().toLowerCase()
    const existing = this.aliases.get(key)
    if (existing) return existing
    if (!key || /^[-–]+$/.test(key) || key === '<redacted>' || this.issued.has(key)) return value
    if (kind === 'label' && interfaceName.test(key)) return value
    // Never send a partially protected request when a dump exceeds the dictionary budget.
    if (this.aliases.size >= 4096 || this.size + key.length > 128_000) {
      throw new Error('Too many private network labels in this conversation. Start a new chat with a smaller selection.')
    }
    const alias = kind + '-' + (this.aliases.size + 1) + '-' + this.salt
    this.aliases.set(key, alias)
    this.issued.add(alias)
    this.originals.set(alias, value.trim())
    if (kind === 'device') this.frameNames.set(attr(key), alias)
    this.size += key.length
    this.pattern = undefined
    this.dnPattern = undefined
    return alias
  }

  addSession(session: Pick<Session, 'name' | 'host' | 'tags'>): string {
    const alias = this.remember(session.name, 'device')
    this.displayNames.set(alias, session.name)
    if (session.host) this.remember(session.host, 'device')
    if (session.host && !isIP(session.host) && session.host.includes('.')) this.remember(session.host.split('.')[0]!, 'device')
    for (const tag of session.tags ?? []) this.remember(tag, 'label')
    return alias
  }

  /** Show saved session names in local streaming answers, even when a token splits over deltas. */
  displayStream(emit: (s: string) => void) {
    let pending = ''
    const alias = /device-\d+-[a-f0-9]{6}/gi
    const display = (s: string) => s.replace(alias, (token) => this.displayNames.get(token.toLowerCase()) ?? token)
    return {
      write: (delta: string) => {
        const text = pending + delta
        const tail = /(?<![\w-])(?:d|de|dev|devi|devic|device(?:-\d*(?:-[a-f0-9]{0,5})?)?)$/i.exec(text)
        pending = tail?.[0] ?? ''
        const ready = text.slice(0, text.length - pending.length)
        if (ready) emit(display(ready))
      },
      flush: () => { if (pending) emit(display(pending)) }
    }
  }

  /**
   * The real value behind one alias this conversation issued, for a controller query parameter
   * (a tenant or EPG the model only knows by its alias). Anything else comes back unchanged.
   * Never used for device commands: those refuse placeholders (`hasPlaceholder`).
   */
  reveal(value: string): string {
    const v = value.trim()
    return /^(?:device|label)-\d+-[a-f0-9]{6}$/i.test(v) ? (this.originals.get(v.toLowerCase()) ?? value) : value
  }

  /**
   * Every alias this conversation issued, anywhere in the text, back to its real value: an outside
   * tool's argument ("interfaces of device-2-a1b2c3") names the object by what the model saw, and the
   * server needs the real name. Text that only looks like an alias stays. Never used for device
   * commands (those refuse placeholders) or for anything a model reads.
   */
  unmaskText(text: string): string {
    return text.replace(/(?<![\w-])(?:device|label)-\d+-[a-f0-9]{6}(?![\w-])/gi, (token) => this.originals.get(token.toLowerCase()) ?? token)
  }

  /** Network placeholders may be discussed, but must never be written to a device. */
  hasPlaceholder(line: string): boolean {
    return (line.match(/(?:device|label)-\d+-[a-f0-9]{6}\b/gi) ?? []).some((token) => this.issued.has(token.toLowerCase()))
  }

  private rememberVlan(name: string): void {
    const value = fieldValue(name)
    if (value && !stockVlan.test(value) && !roleVlan.test(value)) this.remember(value, 'label')
  }

  private rememberHost(value: string): void {
    this.remember(value, 'device')
    if (value.includes('.') && !isIP(value)) this.remember(value.split('.')[0]!, 'device')
  }

  discoverField(name: string, value: string): void {
    if (hostField.test(name)) this.remember(value, 'device')
    if (labelField.test(name)) this.remember(value, 'label')
  }

  private rememberAci(name: string): void {
    if (!ACI_STOCK.test(name) && !/^eth\d/i.test(name)) this.remember(name, 'label')
  }

  /** Learn fields before masking, including a name repeated earlier in a question or output. */
  discover(text: string): void {
    for (const m of text.matchAll(aciDnName)) this.rememberAci(m[1]!)
    for (const m of text.matchAll(aciPathEp)) this.rememberAci(m[1]!)
    let moquery = ''
    for (const m of text.matchAll(dnsName)) {
      // Dotted MAC addresses and validation paths are evidence rather than DNS names.
      if (/^(?:[a-f\d]{4}\.){2}[a-f\d]{4}$/i.test(m[0]) || /^verify\.\d+\.(?:expect|command)$/.test(m[0])) continue
      this.remember(m[0], 'device')
    }
    let columns: string[] = []
    let fixed: { start: number; end?: number; states: boolean } | undefined
    let neighborLocalColumn: number | undefined
    // Where the name column starts in a VLAN table, or the system name in a Junos LLDP table.
    let vlanColumn: number | undefined
    // Where the name column ends (the Status or Tag header): a name of several words fills it.
    let vlanEnd: number | undefined
    let vlanStyle: 'cisco' | 'junos' = 'cisco'
    // Depth inside a Junos `vlans { NAME { … } }` block (0: not in one); names sit at depth 1.
    let junosVlansDepth = 0
    let lldpSystemColumn: number | undefined
    let inVlanStanza = false
    for (const line of text.split(/\r?\n/)) {
      const aci = aciContext.exec(line)
      if (aci) this.rememberAci(aci[1]!)
      const mo = moClass.exec(line)
      if (mo) moquery = mo[1]!
      else if (!line.trim()) moquery = ''
      const moHost = moquery === 'fabric.Node' || moquery === 'top.System' ? moName.exec(line) : null
      if (moHost) this.rememberHost(moHost[1]!)
      const moText = moquery ? moLabel.exec(line) : null
      if (moText) this.remember(moText[1]!, 'label')
      const ep = aciEndpointRow.exec(line)
      if (ep) this.rememberAci(ep[1]!)
      if (junosVlansDepth > 0) {
        const named = junosVlansDepth === 1 ? /^\s+([^\s{};]+)\s*\{\s*$/.exec(line) : null
        if (named) this.rememberVlan(named[1]!)
        junosVlansDepth += (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0)
      } else if (/^\s*vlans\s*\{\s*$/.test(line)) junosVlansDepth = 1
      for (const field of line.matchAll(/<(description|port-description|host-name|hostname|system-name)>([^<>]+)<\/\1>/gi)) {
        this.discoverField(field[1]!.replace(/-/g, '_'), field[2]!)
      }
      const anglePrompt = /^\s*<([\w.-]+)>\s*(?:(?:display|show)\b|$)/i.exec(line)
      if (anglePrompt) this.remember(anglePrompt[1]!, 'device')
      if (!line.trim() || /^\s*[<[]/.test(line)) {
        columns = []
        fixed = undefined
        neighborLocalColumn = undefined
        vlanColumn = undefined
        lldpSystemColumn = undefined
        continue
      }
      // A stanza ends at the next top-level line.
      if (!/^\s/.test(line)) inVlanStanza = vlanStanza.test(line)
      else if (inVlanStanza) {
        const named = /^\s+name\s+(.+?)\s*$/i.exec(line)
        if (named) this.rememberVlan(named[1]!)
      }
      const junos = junosVlan.exec(line)
      if (junos) this.rememberVlan(junos[1]!)
      const vlans = vlanHeader.exec(line)
      if (vlans) {
        vlanColumn = line.indexOf((vlans[1] ?? vlans[2])!)
        vlanStyle = vlans[1] ? 'cisco' : 'junos'
        const end = line.slice(vlanColumn).search(vlans[1] ? /\bStatus\b/i : /\bTag\b/i)
        vlanEnd = end > 0 ? vlanColumn + end : undefined
        fixed = undefined
        continue
      }
      if (vlanColumn !== undefined) {
        if (/^\s*[-=\s]+$/.test(line)) continue
        // A wrapped ports (or Junos interfaces) row starts right of the name column.
        if (line.search(/\S/) > vlanColumn) continue
        const row = promptLine.test(line) ? null : vlanRow[vlanStyle].exec(line)
        if (row) {
          // The whole column when the name fits in it ("Guest WiFi"); a longer name pushes the
          // next column right, and then only its first word is certain.
          const cell = vlanEnd !== undefined && /\s/.test(line[vlanEnd - 1] ?? '') ? line.slice(vlanColumn, vlanEnd).trim() : ''
          // The whole name, and its first word on its own (a customer or site name in free text).
          if (cell && cell.startsWith(row[1]!) && cell !== row[1]) this.rememberVlan(cell)
          this.rememberVlan(row[1]!)
          continue
        }
        // Not a row (a prompt, the next command): the table is over, read the line as usual.
        vlanColumn = undefined
      }
      const lldp = lldpSystemHeader.exec(line)
      if (lldp) {
        lldpSystemColumn = line.search(/System Name\s*$/i)
        fixed = undefined
        continue
      }
      if (lldpSystemColumn !== undefined) {
        if (junosLldpRow.test(line)) {
          const name = line.slice(lldpSystemColumn).trim()
          if (name && !/\s/.test(name)) this.rememberHost(name)
          continue
        }
        lldpSystemColumn = undefined
      }
      const cells = line.split('\t')
      if (cells.length > 1) {
        if (cells.some((c) => hostField.test(c) || labelField.test(c))) columns = cells
        else if (cells.length === columns.length) {
          for (const [i, col] of columns.entries()) {
            this.discoverField(col, cells[i]!)
          }
        }
        continue
      }
      // IOS CDP/LLDP summaries put a remote device ID in the first column. Long
      // identities can occupy a row of their own before an indented interface.
      const neighborHeader = /^\s*Device[ -]ID\s+(?=Local\s+(?:Intrfce|Intf|Interface)\b)/i.exec(line)
      if (neighborHeader) {
        neighborLocalColumn = neighborHeader[0].length
        fixed = undefined
        continue
      }
      if (neighborLocalColumn !== undefined) {
        if (/^\s*[-=]+\s*$/.test(line) || line.search(/\S/) >= neighborLocalColumn) continue
        const cell = /^\s*([\w.-]+)(?:\s{2,}|$)/.exec(line)
        if (cell && !prompt.test(line)) {
          this.remember(cell[1]!, 'device')
          continue
        }
        neighborLocalColumn = undefined
      }
      const detail = portDescription.exec(line)
      if (detail) {
        this.remember(fieldValue(detail[1]!), 'label')
        fixed = undefined
        continue
      }
      if (/^\s*(?:Port|Interface|Interface-name)\s+/i.test(line)) {
        const col = /\b(?:Description|Name)\b/i.exec(line)
        if (col) {
          const next = /\S/.exec(line.slice(col.index + col[0].length))
          fixed = { start: col.index, states: /(?:Protocol|Proto|Link)\s+Description/i.test(line), end: next ? next.index + col.index + col[0].length : undefined }
          continue
        }
      }
      if (fixed && /^\s*[-=\s]+$/.test(line)) continue
      if (fixed && /^\s*[\w./:-]*\d[\w./:-]*\s/.test(line)) {
        const row = fixed.states && /^\s*\S+\s+(?:admin(?:istratively)?\s+down|\S+)\s+\S+\s+(.+)$/.exec(line)
        this.remember(row ? row[1]! : line.slice(fixed.start, fixed.end), 'label')
        continue
      }
      fixed = undefined
      const host = neighbor.exec(line) ?? declaration.exec(line) ?? prompt.exec(line) ?? syslogHost.exec(line) ?? staticHost.exec(line) ?? uptimeHost.exec(line)
      if (host) this.rememberHost(fieldValue(host[1]!))
      const located = snmpLocation.exec(line)
      const label = (description.exec(line) ?? peerDescription.exec(line) ?? panInterfaceComment.exec(line))?.[1] ?? located?.[1] ?? located?.[2]
      if (label) this.remember(fieldValue(label), 'label')
    }
  }

  mask(text: string): string {
    if (!this.aliases.size) return text
    // Preserve tool framing, including random frame IDs. Session names in attributes are escaped
    // and capped by the frame builder, so match their actual on-wire spelling separately.
    return text.split(/(<\/?(?:device_output|terminal_output|device_report|task) id="[a-f\d]{12}"(?: (?:device|command|parsed|lane_status|untrusted)="[^"<>\n]*")*>)/g).map((chunk, i) =>
      i % 2 ? chunk.replace(/( (?:device|command)=")([^"]*)"/g, (_m, prefix: string, value: string) => {
        if (prefix === ' device="') {
          const alias = this.frameNames.get(value.toLowerCase().trim())
          if (alias) return prefix + alias + '"'
        }
        const plain = value.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
        const masked = this.replace(plain)
        return prefix + (plain === masked ? value : attr(masked, 200)) + '"'
      }) : this.replace(chunk)
    ).join('')
  }

  private replace(text: string): string {
    const keys = [...this.aliases.keys()].sort((a, b) => b.length - a.length).map(esc).join('|')
    this.pattern ??= new RegExp('(?<![\\p{L}\\p{N}_-])(?:' + keys + ')(?![\\p{L}\\p{N}_-])', 'giu')
    // A name inside an ACI DN, right after its relative-name prefix (`tn-Acme/`, `pathep-[vpc-esx1]`).
    this.dnPattern ??= new RegExp(`(?<=/(?:${ACI_RN})-)(?:${keys})(?![\\p{L}\\p{N}_.:-])`, 'giu')
    const lookup = (value: string) => this.aliases.get(value.toLowerCase()) ?? value
    return text.replace(this.pattern, lookup).replace(this.dnPattern, lookup)
  }

  protect(text: string): string {
    this.discover(text)
    return this.mask(text)
  }
}
