/**
 * Pure text helpers for engineer-native features (ENGINEER-NATIVE research list): the hostname a
 * paste was written for, running-versus-startup saves, interface abbreviations and "Copy as
 * config". No DOM, no store: unit-tested in test/engineer-text.test.ts.
 */

// ---------------------------------------------------------------- paste: whose config is this?

/** A prompt at the start of a pasted line: `core-sw1#`, `core-sw1(config-if)#`, `core-sw1>` (Cisco style). */
const PASTED_PROMPT = /^([A-Za-z][\w.-]{0,62})(?:\((?:config[\w-]*)\))?[#>]/
/** A `hostname X` line in pasted configuration (IOS, NX-OS, EOS, ASA). */
const HOSTNAME_LINE = /^\s*(?:hostname|switchname)\s+("?)([A-Za-z][\w.-]{0,62})\1\s*$/i

/**
 * The device names a paste names for itself: a `hostname X` line, or a prompt it was copied with.
 * Lower-cased, deduplicated, in order of appearance.
 */
export function pastedHostnames(lines: readonly string[]): string[] {
  const out: string[] = []
  for (const line of lines) {
    const h = HOSTNAME_LINE.exec(line)?.[2] ?? PASTED_PROMPT.exec(line)?.[1]
    if (h && !out.includes(h.toLowerCase())) out.push(h.toLowerCase())
  }
  return out
}

/**
 * The name a paste was written for when it is not this device (`current`, its prompt hostname),
 * or null. Unknown current hostname: null (nothing to compare with).
 */
export function foreignHostname(lines: readonly string[], current: string | undefined): string | null {
  if (!current) return null
  const me = current.toLowerCase()
  // A prompt shows a hostname cut short (or the paste carries the FQDN): a prefix is the same device.
  return pastedHostnames(lines).find((h) => !h.startsWith(me) && !me.startsWith(h)) ?? null
}

// ---------------------------------------------------------------- running ≠ startup

/**
 * Platforms where configuration takes effect as typed and has to be saved to survive a reload,
 * and whose save confirmation saveSucceeded reads (checked against the simulator's vendors).
 */
export const SAVE_PLATFORMS: ReadonlySet<string> = new Set(['ios', 'iosxe', 'nxos', 'asa', 'eos'])

/**
 * The save to type for the engineer (never sent by Netaira): NX-OS has no `write memory`; IOS needs
 * `do` from configuration mode, while NX-OS, EOS and ASA take exec commands there as they are.
 */
export function saveCommandFor(platform: string, inConfig: boolean): string {
  if (platform === 'nxos') return 'copy running-config startup-config'
  return (inConfig && (platform === 'ios' || platform === 'iosxe') ? 'do ' : '') + 'write memory'
}

/**
 * A command that saves the running configuration, in any abbreviation IOS accepts: `wr`, `write`,
 * `write memory`, `wr mem`, `copy running-config startup-config`, `copy run start`, also from
 * configuration mode with `do`.
 */
export function isSaveCommand(command: string): boolean {
  const t = words(command)
  if (t.length === 1) return abbrev(t[0]!, 'write', 2)
  if (t.length === 2) return abbrev(t[0]!, 'write', 2) && abbrev(t[1]!, 'memory', 1)
  return t.length === 3 && abbrev(t[0]!, 'copy', 3) && abbrev(t[1]!, 'running-config', 3) && abbrev(t[2]!, 'startup-config', 3)
}

/** The command's words, lower case, without a leading `do` (configuration mode). */
const words = (command: string): string[] => command.trim().toLowerCase().replace(/^do\s+/, '').split(/\s+/).filter(Boolean)
/** `typed` abbreviates `word` (at least `min` characters, as the device would accept). */
const abbrev = (typed: string, word: string, min: number): boolean => typed.length >= min && word.startsWith(typed)

/** The device said the save worked: IOS `[OK]`, NX-OS and EOS `Copy complete`, `bytes copied`. */
export const saveSucceeded = (output: string): boolean => /\[OK\]|Copy complete|bytes copied in|Copy completed successfully/i.test(output)

/** A prompt line as the session's grammar reads it: its mode and the command typed after it. */
export interface ReadPrompt {
  config: boolean
  /** The grammar's mode id (`config`, `config-if`), for `enters`. */
  mode: string
  command: string
}

/** A device's rejection of the line above it (IOS family, EOS, NX-OS wording). */
const REJECTED = /^\s*% ?(?:Invalid input|Ambiguous|Incomplete)/m

/**
 * What a command block did to running ≠ startup, read from every prompt in it: a block can hold
 * several commands when they were typed ahead or pasted (the tracker only splits on quiet
 * prompts). Each prompted command, in order: a configuration line the device accepted that does
 * not just enter a sub-mode makes it 'unsaved'; a save the device confirmed makes it 'saved'.
 * null when the block changes nothing. Pure: `read` and `enters` come from the session's grammar.
 */
export function saveEffect(
  prompt: string,
  command: string,
  output: string,
  read: (line: string) => ReadPrompt | null,
  enters: (mode: string, command: string) => boolean
): 'unsaved' | 'saved' | null {
  const first = read(prompt + command)
  const steps: { at: ReadPrompt | null; command: string; reply: string[] }[] = [{ at: first, command, reply: [] }]
  for (const line of output.split('\n')) {
    const p = read(line)
    if (p) steps.push({ at: p, command: p.command, reply: [] })
    else steps.at(-1)!.reply.push(line)
  }
  let effect: 'unsaved' | 'saved' | null = null
  for (const s of steps) {
    const c = s.command.trim()
    if (!c) continue
    const reply = s.reply.join('\n')
    if (isSaveCommand(c)) {
      if (saveSucceeded(reply)) effect = 'saved'
      continue
    }
    if (!s.at?.config) continue
    // Moving around changes nothing; `do` runs an exec command; a rejected line changed nothing.
    if (/^(?:end|exit|do\s|\^Z)/i.test(c) || REJECTED.test(reply) || enters(s.at.mode, c)) continue
    effect = 'unsaved'
  }
  return effect
}

// ---------------------------------------------------------------- ping and traceroute

/** A command that runs until it finishes or Ctrl+Shift+6 stops it on IOS-family devices. */
export function isProbeCommand(command: string): boolean {
  const first = words(command)[0] ?? ''
  return abbrev(first, 'ping', 2) || abbrev(first, 'traceroute', 3)
}

// ---------------------------------------------------------------- interface names

/** Abbreviation → full Cisco/Arista interface type name, longest abbreviation first. */
const IF_TYPES: readonly [RegExp, string][] = [
  [/^(?:Gi|Gig|GigE)$/i, 'GigabitEthernet'],
  [/^Te$/i, 'TenGigabitEthernet'],
  [/^(?:Tw|Twe)$/i, 'TwentyFiveGigE'],
  [/^Fo$/i, 'FortyGigabitEthernet'],
  [/^Hu$/i, 'HundredGigE'],
  [/^Fa$/i, 'FastEthernet'],
  [/^Po$/i, 'Port-channel'],
  [/^Vl$/i, 'Vlan'],
  [/^Lo$/i, 'Loopback'],
  [/^Tu$/i, 'Tunnel'],
  [/^(?:Eth|Et)$/i, 'Ethernet'],
  [/^Se$/i, 'Serial'],
  [/^Ma$/i, 'Management'],
  [/^BE$/i, 'Bundle-Ether']
]

/** The full name of an abbreviated interface (`Gi1/0/3` → `GigabitEthernet1/0/3`), or null when it is not abbreviated. */
export function expandInterface(name: string): string | null {
  const m = /^([A-Za-z]+)(\d+(?:[/.:]\d+)*)$/.exec(name.trim())
  if (!m) return null
  const full = IF_TYPES.find(([re]) => re.test(m[1]!))?.[1]
  return full && full.toLowerCase() !== m[1]!.toLowerCase() ? full + m[2] : null
}

// ---------------------------------------------------------------- copy as config

/** Apply backspaces the way the terminal did (the pager erases `--More--` with them). */
function applyBackspaces(line: string): string {
  if (!line.includes('\b')) return line
  const cells: string[] = []
  let cursor = 0
  for (const ch of line) {
    if (ch === '\b') cursor = Math.max(0, cursor - 1)
    else cells[cursor++] = ch
  }
  return cells.join('')
}

const PROMPT_PREFIX = /^[A-Za-z][\w.-]{0,62}(?:\([\w./:-]{1,40}\))?[#>]\s?/
const NOT_CONFIG = /^(?:Building configuration\.\.\.|Current configuration\s*:.*|Enter configuration commands, one per line\..*|% .*)$/

/**
 * Typed at a prompt but not configuration: show (also `do show`), `end`, `exit` (not
 * `exit-address-family`), `configure terminal`, saves and copies. Each word must end the token.
 */
const EXEC_AT_PROMPT = /^(?:do\s+)?(?:sh(?:o(?:w)?)?(?:\s|$)|end$|exit$|conf(?:i(?:g(?:u(?:r(?:e)?)?)?)?)?(?:\s+t(?:e(?:r(?:m(?:i(?:n(?:a(?:l)?)?)?)?)?)?)?)?$|wr(?:i(?:t(?:e)?)?)?(?:\s|$)|copy\s)/i

/**
 * Terminal text as configuration to paste elsewhere: prompts (`R1(config-if)#`), pager residue
 * (`--More--`, its backspaces) and the device's banners ("Building configuration...") removed, the
 * commands typed at a prompt kept, trailing spaces trimmed, no blank runs at the ends.
 */
export function asConfig(text: string): string {
  const out: string[] = []
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = applyBackspaces(raw).replace(/\s*-+ ?More ?-+\s*/gi, '').replace(/\s+$/, '')
    const prompt = PROMPT_PREFIX.exec(line)
    if (prompt) {
      line = line.slice(prompt[0].length)
      // A bare prompt or a show/exit typed at one is not configuration.
      if (!line.trim() || EXEC_AT_PROMPT.test(line.trim())) continue
    }
    if (NOT_CONFIG.test(line.trim())) continue
    out.push(line)
  }
  while (out.length && !out[0]!.trim()) out.shift()
  while (out.length && !out.at(-1)!.trim()) out.pop()
  return out.join('\n')
}

/**
 * A command cut at a word boundary to fit `max` characters, with "…" when words were dropped: the
 * strip never shows half an address (`ping 10.0.0.`). The verb always stays.
 */
export function shortCommand(command: string, max = 16): string {
  const words = command.trim().split(/\s+/)
  let out = words[0] ?? ''
  for (const w of words.slice(1)) {
    if (out.length + 1 + w.length > max) return out + ' …'
    out += ' ' + w
  }
  return out
}
