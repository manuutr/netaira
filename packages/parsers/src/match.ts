/**
 * Command → template matching over the ntc index (`@netaira/parsers/match`). Light: it imports the
 * index rows only, never the template texts, so a UI thread can ask "is there a parser for this
 * command?" and leave parsing to a worker.
 */
export { PLATFORM_MAP } from './platforms'
export { NTC_COMMIT } from './index.generated'
import { canonicalize, PLATFORM_IDS, type PlatformId } from '@netaira/cli-model'
import { BUNDLED, INDEX_ROWS } from './index.generated'
import { PLATFORM_MAP } from './platforms'
import { nativeParser, nativeTemplates } from './native'
import { compilePyRegex, pyMatch } from './pyre'

export interface IndexEntry {
  /** One template, or several joined by ':' (merged tables in clitable; not supported here). */
  template: string
  /** The ntc platform this entry matched for. */
  ntcPlatform: string
  /** The Command column as written in the index (before [[ ]] expansion). */
  commandSpec: string
}

interface CompiledEntry extends IndexEntry {
  platform: RegExp
  command: RegExp
}

/** clitable `_Completion`: `sh[[ow]]` → `sh(o(w)?)?`. */
export function expandCompletion(spec: string): string {
  return spec.replace(/(\[\[.+?\]\])/g, (m) => {
    const word = m.slice(2, -2)
    return '(' + [...word].join('(') + ')?'.repeat(word.length)
  })
}

let index: CompiledEntry[] | null = null
function getIndex(): CompiledEntry[] {
  if (!index)
    index = INDEX_ROWS.map(([template, , platform, command]) => ({
      template,
      platform: compilePyRegex(platform, { sticky: true }),
      command: compilePyRegex(expandCompletion(command), { sticky: true }),
      commandSpec: command,
      ntcPlatform: platform
    }))
  return index
}

/** Collapse whitespace; null when the command filters its output through a pipe. */
export function normalizeCommand(command: string): string | null {
  const c = command.trim().replace(/\s+/g, ' ')
  if (!c || c.includes('|')) return null
  return c
}

/**
 * The spellings of a command to try against the index, in order: as typed (what ntc itself would
 * match), lower-case (the index is case-sensitive, devices are not), and with its keywords expanded
 * through the cli-model command tree (`sh cdp nei` → `show cdp neighbors`), because the index often
 * requires a longer abbreviation than the device does. Parameters stay as typed.
 */
export function commandSpellings(platform: string, command: string): string[] {
  const c = normalizeCommand(command)
  if (!c) return []
  const out = [c, c.toLowerCase()]
  if ((PLATFORM_IDS as readonly string[]).includes(platform)) {
    try {
      const k = canonicalize(platform as PlatformId, 'exec', c)
      if (k.head.length) out.push([...k.head, ...k.rest].join(' ').toLowerCase())
    } catch {
      // An unparseable line keeps the spellings above.
    }
  }
  return [...new Set(out)]
}

/**
 * The index row ntc would pick for this command (first match wins, anchored at the start, like
 * clitable), bundled or not. Null for an unmapped platform, an empty command or a pipe. Each
 * spelling from `commandSpellings` is tried in turn; the first that matches any row wins.
 */
export function lookup(platform: string, command: string): IndexEntry | null {
  const ntc = PLATFORM_MAP[platform]
  if (!ntc) return null
  for (const c of commandSpellings(platform, command)) {
    for (const p of ntc) {
      for (const e of getIndex()) {
        if (!pyMatch(e.platform, p)) continue
        if (pyMatch(e.command, c)) return { template: e.template, ntcPlatform: p, commandSpec: e.commandSpec }
      }
    }
  }
  return null
}

/** How a parse result names its parser in the UI: `TextFSM · cisco_ios_show_version`, `Netaira parser · cisco_apic_moquery`. */
export function parserSource(template: string): string {
  return template.startsWith('netaira_') ? `Netaira parser · ${template.slice('netaira_'.length)}` : `TextFSM · ${template.replace(/\.textfsm$/, '')}`
}

/** The bundled template that parses `command` on `platform`, or null (no template, not bundled, a pipe). */
export function findTemplate(platform: string, command: string): string | null {
  const native = nativeParser(platform, command)
  if (native) return native.template
  const e = lookup(platform, command)
  return e && BUNDLED.has(e.template) ? e.template : null
}

export interface TemplateInfo {
  template: string
  ntcPlatform: string
  /** The index Command pattern (ntc syntax, e.g. `sh[[ow]] ip int[[erface]] br[[ief]]`); for Netaira's own parsers (`netaira_…`), an example command. */
  command: string
}

/** Bundled templates, optionally for one Netaira platform, in index order. */
export function listTemplates(platform?: string): TemplateInfo[] {
  const ntc = platform === undefined ? null : PLATFORM_MAP[platform]
  const out: TemplateInfo[] = nativeTemplates(platform)
  if (platform !== undefined && !ntc) return out
  const seen = new Set<string>()
  for (const p of ntc ?? [...new Set(Object.values(PLATFORM_MAP).flat())]) {
    for (const e of getIndex()) {
      if (!pyMatch(e.platform, p) || !BUNDLED.has(e.template)) continue
      const key = `${e.template}\0${e.commandSpec}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ template: e.template, ntcPlatform: p, command: e.commandSpec })
    }
  }
  return out
}
