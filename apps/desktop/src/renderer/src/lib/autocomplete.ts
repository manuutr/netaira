/**
 * F9 terminal autocomplete, the pure part (no xterm, no DOM): what to suggest for the line being
 * typed at the device prompt, and the values learned from output the user already ran.
 *
 * - Suggestions come from cli-model `complete()` for the session's platform and the mode the
 *   prompt shows. They are computed from the locally tracked line on each keystroke (never from
 *   the device echo, which can be a round trip away); the echo only re-syncs the line after Tab,
 *   `?`, history recall or a paste, when the local copy is unknown.
 * - Live values (interfaces, VLANs, VRFs, BGP/OSPF neighbours) are harvested passively: when the
 *   user runs the platform's own listing command (`show ip interface brief`, …), its output is
 *   parsed. Nothing is ever sent to get them. Every value is device-supplied text that accepting a
 *   completion would type back into the device, so each kind has a strict whitelist.
 */
import { complete, PROFILES, resolve, type Candidate, type LiveSource, type LiveValues, type ModeId, type PlatformId } from '@netaira/cli-model'
import { cleanTerminalText, promptState } from '@shared/cli'

export interface Suggestion {
  /** Characters to append (ghost text); '' when there is no unique completion. */
  ghost: string
  /** The word being completed. */
  partial: string
  /** What could come next, with help (keywords, parameters, learned values). */
  candidates: Candidate[]
  /**
   * Where the keywords come from (ENGINEER-NATIVE P1-3): `device` when this device answered `?` at
   * this point of the line in this session (its words win), `model` for Netaira's command model,
   * which the hint list marks as suggestions.
   */
  source: 'device' | 'model'
}

const NONE: Suggestion = { ghost: '', partial: '', candidates: [], source: 'model' }
/** Longer than any CLI line worth completing; beyond it, suggesting costs more than it helps. */
const MAX_LINE = 240

export function suggest(platform: PlatformId, mode: ModeId, line: string, live: LiveValues = {}, device?: DeviceHelp): Suggestion {
  if (line.length > MAX_LINE || !line.trim()) return NONE
  try {
    const c = complete(platform, mode, line, live)
    const model: Suggestion = { ghost: c.ghost, partial: c.partial, candidates: c.candidates.slice(0, 24), source: 'model' }
    const said = device?.lookup(mode, line)
    return said ? preferDevice(model, said) : model
  } catch {
    return NONE
  }
}

/**
 * The device's own `?` list wins over the model: keywords it did not list are dropped (so is a
 * ghost that would complete to one), keywords only it listed are added with its help, and a single
 * device keyword matching the typed part becomes the ghost. Parameters and learned values stay.
 */
function preferDevice(model: Suggestion, said: { partial: string; words: ReadonlyMap<string, string> }): Suggestion {
  const partial = model.partial.toLowerCase()
  const listed = [...said.words].filter(([w]) => w.toLowerCase().startsWith(partial))
  const names = new Set(listed.map(([w]) => w.toLowerCase()))
  const kept = model.candidates.filter((c) => c.kind !== 'keyword' || names.has(c.text.toLowerCase()))
  const known = new Set(kept.filter((c) => c.kind === 'keyword').map((c) => c.text.toLowerCase()))
  const added: Candidate[] = listed.filter(([w]) => !known.has(w.toLowerCase())).map(([w, help]) => ({ text: w, kind: 'keyword', help }))
  const candidates = [...kept.filter((c) => c.kind === 'keyword'), ...added, ...kept.filter((c) => c.kind !== 'keyword')].slice(0, 24)
  const word = (model.partial + model.ghost).toLowerCase()
  let ghost = model.ghost && !model.ghost.includes(' ') && !names.has(word) ? '' : model.ghost
  if (!ghost && listed.length === 1 && candidates.every((c) => c.kind === 'keyword' || c.kind === 'cr')) ghost = listed[0]![0].slice(model.partial.length)
  return { ghost, partial: model.partial, candidates, source: 'device' }
}

// -----------------------------------------------------------------------------------------------
// The device's own `?` help

/** A keyword the device listed: typed back into the device if accepted, so a strict whitelist. */
const HELP_WORD = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,47}$/
/** Placeholders in help (`WORD`, `A.B.C.D`, `<1-4094>`, `<cr>`, `LINE`): not keywords to type. */
const PLACEHOLDER = /^(?:<.*>|[A-Z][A-Z0-9_.:-]*|A\.B\.C\.D(?:\/nn)?|X:X:X:X::X(?:\/<0-128>)?)$/
const MAX_HELP_KEYS = 200
const MAX_HELP_CAPTURE = 64 * 1024

/** Where in a line a `?` asks: the words before the one being typed, and the typed part of it. */
export function helpPoint(line: string): { context: string; partial: string } {
  const words = line.trimStart().split(/\s+/)
  const partial = /\s$/.test(line) || !line.trim() ? '' : words.pop() ?? ''
  return { context: words.filter(Boolean).join(' ').toLowerCase(), partial }
}

/** The keywords and their help from a `?` listing (as the device printed it, prompt lines removed). */
export function parseHelp(body: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const raw of cleanTerminalText(body).split('\n')) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim() || /^%|^\s*(?:Possible completions|Exec commands|Global configuration):?/i.test(line)) continue
    // "  arp           IP ARP table" (one keyword and its help) or "interfaces  inventory  ip" (partial `sh i?`).
    const pair = /^\s+(\S+)\s{2,}(\S.*)$/.exec(line)
    const words = pair ? [[pair[1]!, pair[2]!.trim()] as const] : line.trim().split(/\s{2,}|\s+/).map((w) => [w, ''] as const)
    for (const [w, help] of words) {
      if (PLACEHOLDER.test(w) || !HELP_WORD.test(w)) continue
      out.set(w, help.slice(0, 80))
    }
  }
  return out
}

/**
 * The words this device listed for `?`, per mode and point in the line, learned passively from
 * the user's own `?` (Netaira never sends one). Fed with the line the `?` followed and the output
 * until the device redraws its prompt.
 */
export class DeviceHelp {
  private said = new Map<string, { partial: string; words: Map<string, string> }>()
  private capture: { mode: ModeId; line: string | null; text: string; waited: boolean } | null = null
  /** A listing whose line is not known yet: `settle` files it. */
  private unfiled: Map<string, string> | null = null

  constructor(private readonly platform: () => PlatformId | null) {}

  /**
   * The user pressed `?` after `line` (the line before the `?`) at a prompt in `mode`. Null: not known
   * here (after Tab or history recall, with keys perhaps not echoed yet); `settle` says it later.
   */
  asked(line: string | null, mode: ModeId | null): void {
    this.capture = mode && (line?.length ?? 0) <= MAX_LINE ? { mode, line, text: '', waited: false } : null
    this.unfiled = null
  }

  /** The user sent `data`: a line sent or given up ends the wait (Enter in a listing only pages it). */
  sent(data: string): void {
    if (/[\r\x03\x15\x1a]/.test(data)) this.unfiled = null
    if (/[\x03\x15\x1a]/.test(data) || (data.includes('\r') && !this.capture?.text.includes('?'))) this.capture = null
  }

  /** Device output (raw). The listing ends at the redrawn prompt. */
  output(data: string): void {
    const c = this.capture
    if (!c) return
    c.text += data
    if (c.text.length > MAX_HELP_CAPTURE) return void (this.capture = null)
    const p = this.platform()
    if (!p) return
    const tail = c.text.slice(-512)
    const st = promptState(tail, p)
    if (st.mode === 'unknown') return
    // Drop the echoed `?` line and the redrawn prompt: what is left is the listing.
    const at = c.text.lastIndexOf(st.prompt)
    const full = at >= 0 ? c.text.slice(0, at) : c.text
    // The `?` itself not echoed before this prompt: a redraw for a key before it (Tab), the listing is
    // still to come. A device that never echoes it can only answer at once.
    const echoed = /\?[^\S\n]*\n/.exec(full)
    const from = echoed ? echoed.index + echoed[0].length : full.indexOf('\n') + 1 || full.length
    const words = parseHelp(full.slice(from))
    if (!echoed && (!words.size || c.waited)) {
      c.text = at >= 0 ? c.text.slice(at) : ''
      c.waited = true
      return
    }
    this.capture = null
    if (!words.size) return
    // The mode of the redrawn prompt: a Ctrl+Z just before the `?` was still on its way when it was pressed.
    if (c.line !== null) return this.file(st.detected?.mode ?? c.mode, c.line, words)
    this.unfiled = words
  }

  /** Whether a listing waits for `settle`. */
  get waiting(): boolean {
    return !!this.unfiled
  }

  /**
   * The screen, while a listing waits: `asked` is the line that ends in `?` above it, `now` the redrawn
   * one below. Filed only when the redrawn line is whole; half a line would put the words at another point.
   */
  settle(asked: string, now: { mode: ModeId; pending: string }): void {
    if (!this.unfiled || asked.length > MAX_LINE || !now.pending.startsWith(asked)) return
    this.file(now.mode, asked, this.unfiled)
    this.unfiled = null
  }

  private file(mode: ModeId, line: string, words: Map<string, string>): void {
    const { context, partial } = helpPoint(line)
    const key = mode + '\u0000' + context
    if (this.said.size >= MAX_HELP_KEYS && !this.said.has(key)) this.said.delete(this.said.keys().next().value!)
    this.said.set(key, { partial: partial.toLowerCase(), words })
  }

  /** What the device listed at this point of `line`, if it answered `?` there (with a covering partial). */
  lookup(mode: ModeId, line: string): { partial: string; words: ReadonlyMap<string, string> } | undefined {
    const { context, partial } = helpPoint(line)
    const hit = this.said.get(mode + '\u0000' + context)
    return hit && partial.toLowerCase().startsWith(hit.partial) ? hit : undefined
  }
}

// -----------------------------------------------------------------------------------------------
// Live values

/** The sources harvested (the ones the brief names: interfaces, VLANs, VRFs, neighbours). */
export const HARVESTED: readonly LiveSource[] = ['interfaces', 'vlans', 'vrfs', 'bgp-neighbors', 'ospf-neighbors']

const MAX_VALUES = 512
const MAX_CAPTURE = 256 * 1024

/**
 * Whitelists. A value is typed into the device if the user accepts it, so: no whitespace, no
 * control characters, nothing the CLI would read as a separator, pipe, comment or quote, and a
 * short length. Interface names keep their own characters (`/`, `.`, `:`); VLAN ids are numbers.
 */
const SAFE: Record<string, RegExp> = {
  interfaces: /^[A-Za-z][A-Za-z0-9\-/.:]{0,47}$/,
  vlans: /^(?:[1-9]\d{0,2}|[1-3]\d{3}|40[0-8]\d|409[0-4])$/,
  vrfs: /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/,
  'bgp-neighbors': /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/,
  'ospf-neighbors': /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/
}

export const safeValue = (source: LiveSource, v: string): boolean => !!SAFE[source]?.test(v)

/** Header and filler words that sit in the first column of listings and are never names. */
const NOT_A_NAME = /^(?:name|vrf|default|interface|port|vlan|status|id|neighbor|neighbour|total|codes?|address|protocol|type|-+|=+)$/i

const IPV4_AT_START = /^\s*((?:\d{1,3}\.){3}\d{1,3})\b/

/** Pull one source's values out of a listing's output (as the device printed it). */
export function parseLive(platform: PlatformId, source: LiveSource, output: string): string[] {
  const lines = cleanTerminalText(output).split('\n')
  const out = new Set<string>()
  const add = (v: string | undefined) => {
    if (v && safeValue(source, v) && !NOT_A_NAME.test(v)) out.add(v)
  }
  const ifs = PROFILES[platform].interfaces
  /** A real interface name of this platform: its full-name pattern, or a type prefix (full or short) plus its numbering. */
  const isInterface = (w: string): boolean => {
    if (ifs.fullName) return ifs.fullName.test(w)
    if (ifs.opaque) return false
    const lw = w.toLowerCase()
    return ifs.types.some((t) => [t.full, ...t.short].some((pre) => lw.startsWith(pre.toLowerCase()) && ifs.numbering.test(w.slice(pre.length))))
  }
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) continue
    switch (source) {
      case 'interfaces': {
        const w = line.trim().split(/\s+/)[0]!
        if (isInterface(w)) add(w)
        break
      }
      case 'vlans':
        add(/^\s*(\d{1,4})\s/.exec(line)?.[1])
        break
      case 'vrfs': {
        // `show vrf` style: the name in the first column of a data row (indented continuation rows skipped).
        if (/^\s/.test(line)) break
        add(line.split(/\s+/)[0])
        break
      }
      case 'bgp-neighbors':
      case 'ospf-neighbors':
        add(IPV4_AT_START.exec(line)?.[1])
        break
    }
    if (out.size >= MAX_VALUES) break
  }
  return [...out]
}

/** The live sources whose listing command `line` is on this platform (after abbreviation expansion). */
export function liveSourcesFor(platform: PlatformId, mode: ModeId, line: string): LiveSource[] {
  if (!line.trim() || line.includes('|')) return []
  let expanded: string
  try {
    expanded = resolve(platform, mode, line).expanded.trim().toLowerCase()
  } catch {
    return []
  }
  const out: LiveSource[] = []
  for (const src of HARVESTED) {
    const b = PROFILES[platform].live[src]
    if (!b) continue
    let want: string
    try {
      want = resolve(platform, mode, b.command).expanded.trim().toLowerCase()
    } catch {
      continue
    }
    if (want === expanded) out.push(src)
  }
  return out
}

/**
 * Per-tab cache of learned values plus the capture in progress. Fed with the line the user ran
 * (on Enter) and the output that follows, until the next prompt.
 */
export class LiveHarvest {
  readonly values: { -readonly [K in LiveSource]?: string[] } = {}
  private capture: { sources: LiveSource[]; text: string } | null = null

  constructor(private readonly platform: () => PlatformId | null) {}

  /**
   * The user pressed Enter on `line` in `mode`. `shown` is the line as the screen draws it (the
   * device's echo), tried when the locally tracked copy names no listing: the two can disagree
   * after a lost or reordered key, and the output parsed is the listing's own either way.
   */
  ran(line: string, mode: ModeId | null, shown?: string): void {
    const p = this.platform()
    this.capture = null
    if (!p || !mode) return
    let sources = liveSourcesFor(p, mode, line)
    if (!sources.length && shown && shown !== line) sources = liveSourcesFor(p, mode, shown)
    if (sources.length) this.capture = { sources, text: '' }
  }

  /** Device output (raw). Ends the capture at the next prompt. */
  output(data: string): void {
    const c = this.capture
    if (!c) return
    c.text += data
    if (c.text.length > MAX_CAPTURE) {
      this.capture = null
      return
    }
    const p = this.platform()
    if (!p) return
    const tail = c.text.slice(-512)
    const st = promptState(tail, p)
    if (st.mode === 'unknown' || st.pending.trim()) return
    // The listing ended: drop the rest of the echoed command line (everything up to the first line
    // break) and the final prompt, then parse.
    const full = c.text.slice(0, c.text.length - tail.length) + tail.slice(0, tail.lastIndexOf(st.prompt) >= 0 ? tail.lastIndexOf(st.prompt) : tail.length)
    const nl = full.indexOf('\n')
    const body = nl >= 0 ? full.slice(nl + 1) : ''
    for (const src of c.sources) {
      const vals = parseLive(p, src, body)
      if (vals.length) this.values[src] = vals
    }
    this.capture = null
  }

  get live(): LiveValues {
    return this.values
  }
}

/** The mode for completion from the screen (prompt line and the two above, for Junos `[edit]`). */
export function screenMode(platform: PlatformId, screenTail: string): { mode: ModeId; pending: string } | null {
  const st = promptState(screenTail, platform)
  if (st.mode === 'unknown' || !st.detected) return null
  return { mode: st.detected.mode, pending: st.pending }
}

/**
 * What the typed line becomes after the screen (current: device output after our last key) shows
 * `pending` after the prompt, or undefined to keep `local`. The screen wins, except while the echo
 * of keys already sent is still on its way (the screen then shows a prefix of the local line). A
 * fresh, bare prompt resets it: a line adopted from someone else's echo (the assistant's command)
 * must not survive the next prompt, or "@ai" typed there would go to the device. The exception is
 * a line the user started from an empty prompt (`typed`), whose first key is still in flight.
 */
export function reconcileLine(local: string | null, pending: string, blocked: boolean, typed = false): string | undefined {
  if (blocked || local === pending) return undefined
  // A bare prompt under a line the user is typing is the echo still on its way (other output, such
  // as the end of a login banner, can land between a first key and its echo): keep it.
  if (pending === '') return typed ? undefined : ''
  if (local === null || !local.startsWith(pending) || local.slice(pending.length).includes('?')) return pending
  return undefined
}
