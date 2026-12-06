/**
 * Network-aware output highlighting for the terminal.
 *
 * Display only: it runs between the device stream and xterm, so session logs, the AI executor
 * and copy/paste all see the raw bytes. Colors are ANSI palette indexes, so they follow the
 * terminal theme (dark and light). Output that already carries its own colors, and full-screen
 * apps (alternate screen), pass through untouched.
 */

import { LIMITS, PALETTE_SLOTS, ruleRegExp, type HighlightRule, type PaletteSlot } from '@shared/highlight-rules'
import { negated, rungOf, type Rung } from './status-ladder'

const ESC = '\x1b'
const FG = (n: number) => `${ESC}[${n}m`
const OFF = `${ESC}[39m`
const BOLD = `${ESC}[1m`
const NORMAL = `${ESC}[22m`

const C = { red: 31, green: 32, yellow: 33, blue: 34, magenta: 35, cyan: 36 } as const

const paint = (s: string, color: number, bold = false) => (bold ? `${BOLD}${FG(color)}${s}${OFF}${NORMAL}` : `${FG(color)}${s}${OFF}`)
// ANSI faint halves glyph opacity after contrast correction. A muted palette color stays legible.
const dim = (s: string) => paint(s, 90)

// ---------------------------------------------------------------- token rules

const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const CISCO_LONG =
  'GigabitEthernet|TenGigabitEthernet|TwentyFiveGigE|FortyGigabitEthernet|HundredGigE|FourHundredGigE|TenGigE|FastEthernet|Ethernet|Port-channel|Bundle-Ether|Loopback|Vlan|Tunnel|Management|Serial|BDI|nve|Null|mgmt'
const CISCO_SHORT = 'Gi|Te|Tw|Fo|Hu|Fa|Eth|Et|Po|Lo|Vl|Tu|Ma|Se|BE'

/** Named groups; earlier alternatives win. */
const TOKEN = new RegExp(
  [
    // Error counters that are not zero: "5 input errors", "12 CRC", "Total output drops: 3".
    `(?<counter>\\b[1-9]\\d*(?= (?:input errors|output errors|CRC|frame|overrun|ignored|collisions|interface resets|runts|giants|throttles|output drops|input drops|late collision|deferred|lost carrier|no carrier|babbles|unknown protocol drops)\\b))`,
    `(?<mac>\\b[0-9a-fA-F]{4}\\.[0-9a-fA-F]{4}\\.[0-9a-fA-F]{4}\\b|\\b(?:[0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}\\b)`,
    `(?<ipv4>(?<![\\w.])${OCTET}(?:\\.${OCTET}){3}(?:\\/(?:3[0-2]|[12]?\\d))?(?![\\w.]))`,
    // IPv6: needs "::" or all 8 groups, so clock times like 00:01:02 never match.
    `(?<ipv6>(?<![\\w:.])(?=[0-9a-fA-F:]*::|(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4})[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){2,7}(?:\\/\\d{1,3})?(?![\\w:]))`,
    `(?<iface>(?<![\\w-])(?:(?:${CISCO_LONG}) ?\\d+(?:[/.:]\\d+)*|(?:${CISCO_SHORT})\\d+(?:[/.:]\\d+)*|(?:ge|xe|et|fe|so|gr|lt)-\\d+\\/\\d+\\/\\d+(?:[.:]\\d+)?|(?:ae|lo|em|fxp|me)\\d+(?:\\.\\d+)?|irb\\.\\d+)(?![\\w/]))`,
    // Off on purpose, with the protocol column after it ("administratively down down"): one neutral run.
    `(?<admin>\\badministratively down\\b(?: +down\\b)?)`,
    `(?<stamp>\\b(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d{1,6})?\\b)`,
    `(?<vlan>\\b[Vv][Ll][Aa][Nn] +\\d{1,4}\\b)`,
    // Status words (lib/status-ladder decides the colour). Case as devices print them, so prose
    // ("an active route") is left alone.
    `(?<status>(?<![/\\w-])(?:down|Down|DOWN|notconnect|notconnected|disabled|err-disabled|errdisabled|Idle|failed|Failed|FAILED|BLK|blocking|shutdown|inactive|suspended|notpresent|sfpAbsent|unreachable|Unreachable|Active|Connect|OpenSent|OpenConfirm|INIT|EXSTART|EXCHANGE|LOADING|2WAY|LRN|LIS|monitoring|testing|dormant|flapping|Flapping|up|Up|UP|connected|Established|ESTAB|FULL|FWD|forwarding|reachable|Reachable)(?![/\\w-]))`,
    `(?<quiet>\\b(?:unassigned|never)\\b)`
  ].join('|'),
  'g'
)

export interface NetworkTarget { text: string; start: number; kind: 'address' | 'interface' }

export function networkTargets(line: string): NetworkTarget[] {
  return Array.from(line.matchAll(TOKEN)).flatMap((m) => {
    const g = m.groups
    if (!g?.iface && !g?.ipv4 && !g?.ipv6) return []
    return [{ text: m[0], start: m.index, kind: g.iface ? 'interface' : 'address' }]
  })
}

const DROPS = /(\b(?:Total output drops|[Ii]nput drops|[Oo]utput drops|[Dd]rops): )([1-9]\d*)/g

function tokens(text: string): string {
  // "Total output drops: 3" style counters (rare; a separate pass keeps the main regex cheap).
  if (text.includes('drops: ')) {
    const parts = text.split(DROPS)
    if (parts.length > 1) {
      let out = ''
      for (let i = 0; i < parts.length; i += 3) out += tokenize(parts[i]!) + (i + 1 < parts.length ? parts[i + 1]! + paint(parts[i + 2]!, C.red, true) : '')
      return out
    }
  }
  return tokenize(text)
}

/**
 * `plain`: a `no …` config line, where a word like `shutdown` or `connected` is a keyword being
 * removed, not a state: status words stay uncoloured, addresses and interfaces keep theirs.
 */
/** BGP session states that are ordinary words elsewhere (`show users` has an Idle column). */
const BGP_WORD = /^(?:Idle|Active|Connect|OpenSent|OpenConfirm)$/
/**
 * Where those words are BGP states: a neighbor row of a summary (address, version, AS…) or a
 * `BGP state = …` line. Headers and other tables leave them plain.
 */
const BGP_LINE = /^\s*(?:\*?\s*[0-9A-Fa-f][0-9A-Fa-f.:]*\s+\d+\s+\d+\s|.*\bBGP state\s*=)/

function tokenize(text: string, plain = false): string {
  // RegExp.exec supplies the named groups directly, avoiding replace's per-match argument list.
  let result = ''
  let offset = 0
  for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
    const g = match.groups!
    // P2-1: a negated status ("not directly connected", "No Active Message Discriminator") describes
    // an absence: no good or bad colour.
    const skip = g.status && (plain || negated(text, match.index) || (BGP_WORD.test(match[0]) && !BGP_LINE.test(text)))
    result += text.slice(offset, match.index) + (skip ? match[0] : paintToken(match[0], g))
    offset = TOKEN.lastIndex
  }
  return result + text.slice(offset)
}

/** ANSI for a ladder rung. The terminal has no orange: severe shares danger's red; neutral is the muted grey. */
const RUNG_PAINT: Record<Rung, (s: string) => string> = {
  ok: (s) => paint(s, C.green),
  warn: (s) => paint(s, C.yellow),
  severe: (s) => paint(s, C.red),
  danger: (s) => paint(s, C.red),
  neutral: dim
}

function paintToken(token: string, groups: Record<string, string | undefined>): string {
  if (groups.counter) return paint(token, C.red, true)
  if (groups.mac) return paint(token, C.magenta)
  if (groups.ipv4 || groups.ipv6) return paint(token, C.cyan)
  if (groups.stamp) return dim(token)
  if (groups.admin) return dim(token)
  if (groups.vlan) return paint(token, C.magenta)
  if (groups.iface) return paint(token, C.blue)
  if (groups.status) {
    const rung = rungOf(token)
    return rung ? RUNG_PAINT[rung](token) : token
  }
  if (groups.quiet) return dim(token)
  return token
}

// ---------------------------------------------------------------- line rules

const PROMPT = /^([A-Za-z0-9_.@-]{1,63}(?:\([\w./:-]{1,40}\))?[#>])(?![#>=])/
const DEVICE_ERROR = /^\s*% ?(?:Invalid|Incomplete|Ambiguous|Unknown|Unrecognized|Bad|Error|Ivalid|Cannot|Not|No such|Unable|Command rejected|Authorization failed|Permission denied)/
const SYSLOG = /%[A-Z0-9_]+(?:-[A-Z0-9_]+)?-([0-7])-[A-Z0-9_]+/
const SECTION = /^(interface|router|line|vlan|vrf definition|vrf context|ip vrf|route-map|ip access-list|ipv6 access-list|ip prefix-list|policy-map|class-map|key chain|crypto|tacacs server|radius server|aaa|ntp|snmp-server|logging|hostname|username|spanning-tree|management api|daemon|banner)\b/

// ---------------------------------------------------------------- user rules

/** A user rule ready to paint: its RegExp (validated, global) and the SGR that turns its style on. */
export interface PaintRule {
  re: RegExp
  on: string
}

const slot = (s: PaletteSlot, base: number) => {
  const i = PALETTE_SLOTS.indexOf(s)
  return i < 8 ? base + i : base + 60 + i - 8
}

/** The SGR for a rule's style. It starts from plain text, so a user rule replaces built-in colour. */
export function ruleSgr(r: Pick<HighlightRule, 'fg' | 'bg' | 'bold' | 'underline'>): string {
  const codes = [22, 24, 39, 49]
  if (r.fg) codes.push(slot(r.fg, 30))
  if (r.bg) codes.push(slot(r.bg, 40))
  if (r.bold) codes.push(1)
  if (r.underline) codes.push(4)
  return `${ESC}[${codes.join(';')}m`
}

/** Compile rules for painting; refused or disabled ones are dropped. */
export function compileRules(rules: readonly HighlightRule[]): PaintRule[] {
  return rules.flatMap((r) => {
    const re = r.enabled ? ruleRegExp(r) : null
    return re ? [{ re, on: ruleSgr(r) }] : []
  })
}

interface Span { start: number; end: number; on: string }

/** Where user rules paint a line: earlier rules win where matches overlap. */
function ruleSpans(line: string, rules: readonly PaintRule[]): Span[] {
  const text = line.length > LIMITS.scan ? line.slice(0, LIMITS.scan) : line
  let owner: Int16Array | null = null
  for (let r = 0; r < rules.length; r++) {
    const re = rules[r]!.re
    re.lastIndex = 0
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const end = m.index + m[0].length
      if (end === m.index) {
        re.lastIndex++ // the validator refuses empty matches; never loop on one anyway
        continue
      }
      owner ??= new Int16Array(text.length).fill(-1)
      for (let k = m.index; k < end; k++) if (owner[k]! < 0) owner[k] = r
    }
  }
  if (!owner) return []
  const spans: Span[] = []
  for (let k = 0; k < owner.length; ) {
    const r = owner[k]!
    let e = k + 1
    while (e < owner.length && owner[e] === r) e++
    if (r >= 0) spans.push({ start: k, end: e, on: rules[r]!.on })
    k = e
  }
  return spans
}

// eslint-disable-next-line no-control-regex
const SGR_AT = /\x1b\[([0-9;]*)m/y
const RULE_OFF = `${ESC}[22;24;39;49m`

/**
 * Lay user rule spans over the built-in output. The built-in only emits SGR (bold 1/22, colour
 * 3x/9x/39), so its state is tracked through the string: inside a user span its codes are dropped,
 * and after the span the state in effect there is restored. Text is never added or removed.
 */
function overlay(painted: string, spans: Span[]): string {
  let out = ''
  let plain = 0
  let si = 0
  let inSpan = false
  let fg: string | null = null
  let bold = false
  const restore = () => RULE_OFF + (bold ? BOLD : '') + (fg ? `${ESC}[${fg}m` : '')
  for (let i = 0; i < painted.length; ) {
    if (painted.charCodeAt(i) === 0x1b) {
      SGR_AT.lastIndex = i
      const m = SGR_AT.exec(painted)
      if (m) {
        for (const code of m[1]!.split(';')) {
          if (code === '1') bold = true
          else if (code === '22') bold = false
          else if (code === '39') fg = null
          else if (/^(3[0-7]|9[0-7])$/.test(code)) fg = code
        }
        if (!inSpan) out += m[0]
        i += m[0].length
        continue
      }
    }
    if (inSpan && plain === spans[si]!.end) {
      out += restore()
      inSpan = false
      si++
    }
    if (!inSpan && si < spans.length && plain === spans[si]!.start) {
      out += spans[si]!.on
      inSpan = true
    }
    out += painted[i]
    plain++
    i++
  }
  return inSpan ? out + restore() : out
}

/**
 * Highlight one line (no newline inside). `bol` is false when it continues a line already on screen.
 * User rules, when given, paint over the built-in colours and win where they overlap.
 */
export function highlightLine(line: string, bol: boolean, rules?: readonly PaintRule[]): string {
  if (!line) return line
  const painted = builtinLine(line, bol)
  if (!rules?.length) return painted
  const spans = ruleSpans(line, rules)
  return spans.length ? overlay(painted, spans) : painted
}

function builtinLine(line: string, bol: boolean): string {
  if (bol) {
    if (DEVICE_ERROR.test(line)) return paint(line, C.red)
    const prompt = PROMPT.exec(line)
    // Prompt, then whatever was typed after it, left as typed.
    if (prompt) return BOLD + prompt[1]! + NORMAL + line.slice(prompt[1]!.length)
    if (/^\s*!/.test(line)) return dim(line)
    const desc = /^(\s*description )(.*)$/.exec(line)
    if (desc) return desc[1] + dim(desc[2]!)
    // P2-1: `no` is ordinary config syntax, not an error: left as typed, and its keywords are not states.
    const no = /^(\s*)(no)( .*)$/.exec(line)
    if (no) return no[1]! + no[2]! + tokenize(no[3]!, true)
    const sec = SECTION.exec(line)
    if (sec) return BOLD + sec[1] + NORMAL + tokens(line.slice(sec[1]!.length))
  }
  const sys = SYSLOG.exec(line)
  if (sys) {
    const sev = Number(sys[1])
    const color = sev <= 3 ? C.red : sev === 4 ? C.yellow : C.cyan
    const at = sys.index
    return tokens(line.slice(0, at)) + paint(sys[0], color, sev <= 3) + tokens(line.slice(at + sys[0].length))
  }
  return tokens(line)
}

// ---------------------------------------------------------------- stream

// CSI, OSC and other escape sequences, kept intact.
// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g
// eslint-disable-next-line no-control-regex
const SGR = /\x1b\[([0-9;]*)m/g
/**
 * Netaira's own status line from the session host (dim `[netaira] …`). The host batches output, so
 * it can share a chunk with the device's reply (a paced paste stopping at `% Invalid input`): its
 * dim colour is not the device colouring its output, and its text is written as it is.
 */
const NOTICE = /\x1b\[2m\[netaira\] [^\x1b]*\x1b\[0m/g
// eslint-disable-next-line no-control-regex
const ALT_ON = /\x1b\[\?(?:1049|1047|47)h/
// eslint-disable-next-line no-control-regex
const ALT_OFF = /\x1b\[\?(?:1049|1047|47)l/

/** Hold a trailing partial line of bulk output this long, so a token split across chunks still colors. */
const HOLD_MS = 12
const BULK = 128
/**
 * Above this input rate the stream is a flood (e.g. `cat` of a huge file), not something a person
 * reads live: highlighting steps aside so xterm runs at full speed, and resumes when it calms down.
 * Interactive output stays far below it; a fast `show tech` (several MB/s on a LAN) scrolls by
 * unhighlighted, which nobody can read at that speed anyway.
 */
const FLOOD_BYTES = 512 * 1024
const FLOOD_WINDOW_MS = 250
/** Time user rules may take on one chunk before they are skipped for the rest of it. */
export const USER_RULES_BUDGET_MS = 25

export class StreamHighlighter {
  private atLineStart = true
  private deviceColor = false
  private altScreen = false
  private held = ''
  private timer: ReturnType<typeof setTimeout> | null = null
  private windowStart = 0
  private windowBytes = 0

  constructor(
    private readonly write: (s: string) => void,
    private readonly enabled: () => boolean,
    private readonly now: () => number = () => performance.now(),
    /** The engineer's rules for this terminal (compiled; cached by the caller). */
    private readonly rules: () => readonly PaintRule[] = () => []
  ) {}

  /** True while the input rate is above the flood threshold. */
  get flooding(): boolean {
    return this.windowBytes > FLOOD_BYTES
  }

  private meter(n: number): void {
    const t = this.now()
    if (t - this.windowStart > FLOOD_WINDOW_MS) {
      this.windowStart = t
      this.windowBytes = 0
    }
    this.windowBytes += n
  }

  push(data: string): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    data = this.held + data
    this.held = ''
    if (!data) return
    this.meter(data.length)

    if (!this.enabled() || this.flooding || this.passthrough(data)) {
      this.write(data)
      this.track(data)
      return
    }

    // Bulk output that stops mid-line: keep the tail briefly (interactive echo is never held).
    const lastNl = Math.max(data.lastIndexOf('\n'), data.lastIndexOf('\r'))
    if (data.length >= BULK && lastNl >= 0 && lastNl < data.length - 1 && !data.includes(ESC, lastNl)) {
      this.held = data.slice(lastNl + 1)
      data = data.slice(0, lastNl + 1)
      this.timer = setTimeout(() => {
        this.timer = null
        const rest = this.held
        this.held = ''
        if (rest) this.emit(rest)
      }, HOLD_MS)
    }
    this.emit(data)
  }

  /** Flush anything held (e.g. before the terminal is disposed). */
  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.held) this.emit(this.held)
    this.held = ''
  }

  private emit(data: string): void {
    this.write(this.render(data))
    this.track(data)
  }

  private passthrough(data: string): boolean {
    if (this.altScreen || this.deviceColor || ALT_ON.test(data)) return true
    // The device colors its own output (Linux shells, some NOS): leave it alone.
    for (const m of data.replace(NOTICE, '').matchAll(SGR)) if (m[1] && !/^0*$/.test(m[1])) return true
    return false
  }

  /** Follow alternate-screen and device color state across chunks. */
  private track(data: string): void {
    if (ALT_ON.test(data)) this.altScreen = true
    if (ALT_OFF.test(data)) this.altScreen = false
    let last: string | undefined
    for (const m of data.matchAll(SGR)) last = m[1]
    if (last !== undefined) this.deviceColor = !!last && !/^0*$/.test(last)
    const tail = data.replace(ESCAPES, '')
    if (tail) this.atLineStart = /[\r\n]$/.test(tail)
  }

  private render(data: string): string {
    if (!data.includes('[netaira] ')) return this.renderText(data)
    let out = ''
    let last = 0
    for (const m of data.matchAll(NOTICE)) {
      out += this.renderText(data.slice(last, m.index)) + m[0]
      last = m.index + m[0].length
    }
    return out + this.renderText(data.slice(last))
  }

  private renderText(data: string): string {
    if (!data) return ''
    let rules = this.rules()
    // Review 1.5 M5: user rules get a time budget per chunk. Past it they are skipped for the rest
    // of the chunk (the built-in colouring stays), so no rule set can freeze the window.
    const started = rules.length ? this.now() : 0
    let out = ''
    let bol = this.atLineStart
    let last = 0
    const handleText = (text: string) => {
      for (const part of text.split(/(\r\n|\n|\r)/)) {
        if (part === '\r\n' || part === '\n' || part === '\r') {
          out += part
          bol = true
        } else if (part) {
          if (rules.length && this.now() - started > USER_RULES_BUDGET_MS) rules = []
          out += highlightLine(part, bol, rules)
          bol = false
        }
      }
    }
    for (const m of data.matchAll(ESCAPES)) {
      handleText(data.slice(last, m.index))
      out += m[0]
      last = m.index + m[0].length
    }
    handleText(data.slice(last))
    return out
  }
}

// ---------------------------------------------------------------- preview

export interface StyledRun {
  text: string
  /** Palette slot, or null for the default colour. */
  fg: PaletteSlot | null
  bg: PaletteSlot | null
  bold: boolean
  underline: boolean
}

const slotOf = (code: number, base: number): PaletteSlot | null => {
  const i = code - base
  if (i >= 0 && i < 8) return PALETTE_SLOTS[i]!
  if (i >= 60 && i < 68) return PALETTE_SLOTS[i - 52]!
  return null
}

/** Split highlighted text into styled runs (the SGR this file emits), for an HTML preview. */
export function sgrRuns(s: string): StyledRun[] {
  const runs: StyledRun[] = []
  let cur: Omit<StyledRun, 'text'> = { fg: null, bg: null, bold: false, underline: false }
  let last = 0
  const push = (text: string) => {
    if (text) runs.push({ text, ...cur })
  }
  for (const m of s.matchAll(SGR)) {
    push(s.slice(last, m.index))
    last = m.index + m[0].length
    const next = { ...cur }
    for (const code of (m[1] || '0').split(';').map(Number)) {
      if (code === 0) Object.assign(next, { fg: null, bg: null, bold: false, underline: false })
      else if (code === 1) next.bold = true
      else if (code === 22) next.bold = false
      else if (code === 4) next.underline = true
      else if (code === 24) next.underline = false
      else if (code === 39) next.fg = null
      else if (code === 49) next.bg = null
      else if ((code >= 30 && code <= 37) || (code >= 90 && code <= 97)) next.fg = slotOf(code, 30)
      else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) next.bg = slotOf(code, 40)
    }
    cur = next
  }
  push(s.slice(last))
  return runs
}
