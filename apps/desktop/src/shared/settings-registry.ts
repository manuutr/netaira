/**
 * Every setting the user can find, as data: where it lives (tab and section), what it is called
 * and what else people might type to find it. It drives Settings search, `openSettings(key)` (every
 * "change this" link in the app), the `netaira://settings/<section>/<key>` deep links, and which
 * keys a session or folder may override.
 *
 * Pure (no DOM, no React), shared by main (deep-link validation) and the renderer.
 * test/settings-registry.test.ts checks that every `<Row k="…">` in the settings sources is listed
 * here and every listed row exists, so the search can't drift from the dialog.
 */

/** Left-nav tabs of the Settings dialog. */
export type SettingsTab = 'general' | 'assistant' | 'connections' | 'terminal' | 'themes' | 'keyboard' | 'credentials' | 'security' | 'privacy' | 'data'

export const SETTINGS_TABS: readonly [SettingsTab, string][] = [
  ['general', 'Workspace'],
  ['assistant', 'Assistant'],
  ['connections', 'Connections'],
  ['terminal', 'Terminal'],
  ['themes', 'Themes & fonts'],
  ['keyboard', 'Keyboard'],
  ['credentials', 'Credentials'],
  ['security', 'Security'],
  ['privacy', 'Updates & privacy'],
  ['data', 'Sync & export']
]

/** Sections, the second path part of a deep link. Each belongs to one tab. */
export const SETTINGS_SECTIONS = {
  assistant: { tab: 'assistant', title: 'Assistant' },
  connections: { tab: 'connections', title: 'Connections' },
  logging: { tab: 'connections', title: 'Logging' },
  terminal: { tab: 'terminal', title: 'Terminal' },
  paste: { tab: 'terminal', title: 'Paste' },
  appearance: { tab: 'general', title: 'Appearance' },
  notifications: { tab: 'general', title: 'Notifications' },
  themes: { tab: 'themes', title: 'Themes & fonts' },
  keyboard: { tab: 'keyboard', title: 'Keyboard' },
  credentials: { tab: 'credentials', title: 'Credentials' },
  security: { tab: 'security', title: 'Security' },
  updates: { tab: 'privacy', title: 'Updates' },
  crash: { tab: 'privacy', title: 'Crash reports' },
  data: { tab: 'data', title: 'Sync & export' }
} as const satisfies Record<string, { tab: SettingsTab; title: string }>

export type SettingsSection = keyof typeof SETTINGS_SECTIONS

export interface SettingDef {
  /** A Settings field name where there is one, otherwise a stable id for the row. */
  key: string
  section: SettingsSection
  label: string
  /** Extra words search matches on (synonyms, the old name, the SecureCRT/PuTTY term). */
  keywords?: string
}

/** The rows, in dialog order. Keys are stable: deep links and `openSettings` calls name them. */
export const SETTINGS: readonly SettingDef[] = [
  // Assistant
  { key: 'aiProvider', section: 'assistant', label: 'Provider', keywords: 'ai anthropic openai gemini chatgpt github copilot subscription sign in ollama local model llm' },
  { key: 'apiKey', section: 'assistant', label: 'API key', keywords: 'anthropic openai gemini key token claude' },
  { key: 'aiAccount', section: 'assistant', label: 'Account', keywords: 'chatgpt codex github copilot subscription sign in disconnect' },
  { key: 'aiModel', section: 'assistant', label: 'Model', keywords: 'claude opus sonnet haiku openai gpt gemini ollama chatgpt codex copilot account default' },
  { key: 'aiEffort', section: 'assistant', label: 'Effort', keywords: 'reasoning thinking effort budget fast slow low medium high think' },
  { key: 'ollamaEndpoint', section: 'assistant', label: 'Ollama server', keywords: 'endpoint url local air-gapped' },
  { key: 'aiConnection', section: 'assistant', label: 'Connection', keywords: 'test connection assistant' },
  { key: 'assistantPersonas', section: 'assistant', label: 'Persona', keywords: 'aira name avatar personality tone bot character style teacher reviewer terse' },
  { key: 'controllers', section: 'assistant', label: 'Controllers', keywords: 'catalyst center dna center dnac apic aci meraki dashboard cisco path trace endpoint fault api controller' },
  { key: 'mcpClient', section: 'assistant', label: 'Outside tools', keywords: 'mcp client server netbox ip fabric meraki nautobot outside external tools model context protocol stdio' },
  { key: 'documents', section: 'assistant', label: 'Documents', keywords: 'runbook standard design guide vendor manual knowledge library search cite citation markdown reference' },
  { key: 'mcpServer', section: 'assistant', label: 'Agent access', keywords: 'mcp server claude code codex outside external agent model context protocol token' },
  { key: 'mcpToken', section: 'assistant', label: 'Connect an agent', keywords: 'mcp token claude code command json' },
  { key: 'mcpPort', section: 'assistant', label: 'Agent access port', keywords: 'mcp port localhost' },
  { key: 'aiReadOnly', section: 'assistant', label: 'Read-only mode', keywords: 'safety changes config write allow' },
  { key: 'iosxeRevertTimer', section: 'assistant', label: 'IOS-XE revert timer', keywords: 'safety net rollback revert timer configure confirm ios-xe iosxe cisco archive automatic undo' },
  { key: 'aiLocalOnly', section: 'assistant', label: 'Keep the assistant on this machine', keywords: 'local only on-device offline ollama localhost air-gapped cloud privacy' },
  { key: 'summonDoubleTap', section: 'assistant', label: 'Double-tap Ctrl to ask', keywords: 'summon ask netaira shortcut modifier command key cmd quick' },
  { key: 'inlineHints', section: 'assistant', label: 'Inline hints', keywords: 'explain fix error chip selection ask catch-up summarize suggestions proactive' },
  { key: 'aiRunTokenBudget', section: 'assistant', label: 'Run budget', keywords: 'tokens cost limit' },
  { key: 'egressLog', section: 'assistant', label: 'Log what leaves', keywords: 'egress privacy what left this machine' },
  { key: 'commandTimeoutMs', section: 'assistant', label: 'Command timeout', keywords: 'agent seconds wait' },
  { key: 'outputCapBytes', section: 'assistant', label: 'Output cap', keywords: 'agent size limit kb' },
  // Connections
  { key: 'keepAliveSec', section: 'connections', label: 'Keep-alive', keywords: 'ssh keepalive idle timeout anti-idle' },
  { key: 'filesOnConnect', section: 'connections', label: 'Open Files on SSH connect', keywords: 'sftp scp files browser moba connect automatically' },
  { key: 'autoReconnect', section: 'connections', label: 'Auto-reconnect', keywords: 'retry drop reconnect backoff' },
  { key: 'reopenLastLayout', section: 'connections', label: 'Reopen last layout on launch', keywords: 'layouts restore tabs splits startup session' },
  { key: 'knownHosts', section: 'connections', label: 'Known hosts', keywords: 'host keys fingerprint tofu ssh' },
  // Connections → Logging
  { key: 'logDir', section: 'logging', label: 'Log folder', keywords: 'session log directory path' },
  { key: 'logTemplate', section: 'logging', label: 'Log file name', keywords: 'template tokens pattern' },
  { key: 'logTimestamps', section: 'logging', label: 'Timestamp each line', keywords: 'time prefix log' },
  { key: 'logRotateDaily', section: 'logging', label: 'New log file daily', keywords: 'rotate midnight log' },
  // Terminal
  { key: 'reduceMotion', section: 'appearance', label: 'Reduce motion', keywords: 'accessibility animations transitions' },
  { key: 'termSmoothCaret', section: 'terminal', label: 'Smooth caret movement', keywords: 'cursor bar motion' },
  { key: 'termCursorStyle', section: 'terminal', label: 'Cursor', keywords: 'caret blink block bar underline' },
  { key: 'termRestoreScrollback', section: 'terminal', label: 'Restore history', keywords: 'scrollback saved history reconnect' },
  { key: 'termScrollback', section: 'terminal', label: 'Scrollback', keywords: 'lines buffer history memory' },
  { key: 'termHighlight', section: 'terminal', label: 'Output highlighting', keywords: 'colour color syntax highlight' },
  { key: 'termHighlightSets', section: 'terminal', label: 'Highlight rules', keywords: 'keyword custom pattern regex colour color highlight rule set import export' },
  { key: 'termScreenReader', section: 'terminal', label: 'Screen reader mode', keywords: 'accessibility a11y screen reader nvda jaws voiceover orca narrator announce blind' },
  { key: 'termAutocomplete', section: 'terminal', label: 'Autocomplete', keywords: 'ghost text completion hints suggestions' },
  // Terminal → Paste
  { key: 'pasteLineDelayMs', section: 'paste', label: 'Line delay', keywords: 'paste pacing line send delay securecrt slow dropped characters' },
  { key: 'pasteCharDelayMs', section: 'paste', label: 'Character delay', keywords: 'paste pacing character send delay securecrt slow dropped characters' },
  { key: 'pasteWaitPrompt', section: 'paste', label: 'Wait for the prompt between lines', keywords: 'paste pacing prompt wait slow device config' },
  // Workspace → Appearance
  { key: 'theme', section: 'appearance', label: 'Theme', keywords: 'dark light app ui mode' },
  { key: 'buttonBar', section: 'appearance', label: 'Button bar', keywords: 'snippets buttons toolbar' },
  { key: 'workspaceTour', section: 'appearance', label: 'Workspace tour', keywords: 'walkthrough help onboarding learn start' },
  { key: 'gettingStarted', section: 'appearance', label: 'Getting started', keywords: 'onboarding checklist first run' },
  { key: 'panelSizes', section: 'appearance', label: 'Panel sizes', keywords: 'divider resize sidebar width layout splitter reset keyboard accessibility' },
  // Workspace → Notifications
  { key: 'notifyApprovals', section: 'notifications', label: 'Approvals waiting', keywords: 'desktop notification alert approve proposal' },
  { key: 'notifyDisconnects', section: 'notifications', label: 'Unexpected disconnects', keywords: 'desktop notification alert dropped connection lost' },
  { key: 'notifyFinished', section: 'notifications', label: 'Long runs finished', keywords: 'desktop notification alert assistant answer done fleet run finished complete' },
  // Themes & fonts
  { key: 'themeLibrary', section: 'themes', label: 'Terminal palettes', keywords: 'terminal theme browse preset dark light colours colors palette scheme preview' },
  { key: 'themeGenerator', section: 'themes', label: 'Theme generator', keywords: 'oklch custom colours colors accent create' },
  { key: 'themeImport', section: 'themes', label: 'Import and export', keywords: 'itermcolors iterm2 json share theme' },
  { key: 'termFontFamily', section: 'themes', label: 'Font', keywords: 'terminal typeface monospace family' },
  { key: 'termFontSize', section: 'themes', label: 'Size and spacing', keywords: 'terminal font size line height zoom' },
  { key: 'fontPreview', section: 'themes', label: 'Font preview', keywords: 'ligatures nerd font glyphs powerline' },
  // Keyboard
  { key: 'keymap', section: 'keyboard', label: 'Shortcuts', keywords: 'keybindings keymap hotkeys rebind' },
  // Credentials
  { key: 'credentials', section: 'credentials', label: 'Credential profiles', keywords: 'passwords keys username login' },
  // Security
  { key: 'vaultMode', section: 'security', label: 'Protection', keywords: 'vault keychain master password session-only' },
  { key: 'masterPassword', section: 'security', label: 'Master password', keywords: 'vault change password' },
  { key: 'autoLock', section: 'security', label: 'Auto-lock', keywords: 'vault idle lock minutes' },
  // Sync & export
  { key: 'configBackups', section: 'data', label: 'Config backups', keywords: 'running-config history diff schedule' },
  { key: 'exportFile', section: 'data', label: 'Export', keywords: 'backup file passphrase' },
  { key: 'importFile', section: 'data', label: 'Import from a file', keywords: 'restore netaira file' },
  { key: 'folderSync', section: 'data', label: 'Folder sync', keywords: 'sync dropbox git onedrive machines' },
  { key: 'importSessions', section: 'data', label: 'Sessions from other tools', keywords: 'import securecrt mobaxterm putty ssh_config csv' },
  { key: 'netbox', section: 'data', label: 'NetBox / Nautobot', keywords: 'source of truth inventory import sync' },
  { key: 'updateAutoCheck', section: 'updates', label: 'Automatic update checks', keywords: 'update upgrade new version auto check github' },
  { key: 'updateChannel', section: 'updates', label: 'Update channel', keywords: 'beta stable release channel' },
  { key: 'crashReports', section: 'crash', label: 'Send crash reports', keywords: 'crash report sentry telemetry privacy error' },
  { key: 'crashReportDsn', section: 'crash', label: 'Crash report server', keywords: 'dsn sentry glitchtip self-hosted' }
]

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]))

export const settingDef = (key: string): SettingDef | undefined => BY_KEY.get(key)

export const isSection = (s: string): s is SettingsSection => Object.hasOwn(SETTINGS_SECTIONS, s)

export const tabOfSection = (s: SettingsSection): SettingsTab => SETTINGS_SECTIONS[s].tab

/** Where a target lands: a tab, and maybe a row. */
export interface SettingsTarget {
  tab: SettingsTab
  section?: SettingsSection
  key?: string
}

/**
 * Rows that moved to another section, by their old section: links written before the move
 * (`netaira://settings/terminal/termFontSize`) still land on the row (engineer-native P1-11).
 */
const MOVED_FROM: Readonly<Record<string, SettingsSection>> = { termFontFamily: 'terminal', termFontSize: 'terminal' }

/** Keys that became part of another row: the Terminal tab's theme dropdown is the palette list now; the ligature switch (the terminal never joined them) is the preview's note. */
const ALIASES: Readonly<Record<string, { key: string; from: SettingsSection }>> = { termTheme: { key: 'themeLibrary', from: 'terminal' }, termLigatures: { key: 'fontPreview', from: 'terminal' } }

/** The definition a `section/key` pair names: in that section, or moved out of it. */
const defIn = (section: SettingsSection, key: string): SettingDef | undefined => {
  const alias = ALIASES[key]
  if (alias && alias.from === section) return settingDef(alias.key)
  const def = settingDef(key)
  return def && (def.section === section || MOVED_FROM[key] === section) ? def : undefined
}

/**
 * Resolve what `openSettings` was given: a setting key ("keepAliveSec"), a section
 * ("notifications"), a tab ("security"), or "section/key". Unknown targets open Workspace.
 */
export function resolveTarget(target: string | undefined): SettingsTarget {
  if (!target) return { tab: 'general' }
  const [a, b] = target.split('/')
  if (b !== undefined && a && isSection(a)) {
    const def = defIn(a, b)
    return def ? { tab: tabOfSection(def.section), section: def.section, key: def.key } : { tab: tabOfSection(a), section: a }
  }
  const def = settingDef(ALIASES[target]?.key ?? target)
  if (def) return { tab: tabOfSection(def.section), section: def.section, key: def.key }
  if (isSection(target)) return { tab: tabOfSection(target), section: target }
  const tab = SETTINGS_TABS.find(([id]) => id === target)
  return { tab: tab ? tab[0] : 'general' }
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')

export interface SettingHit {
  def: SettingDef
  /** Higher is better: label prefix > label word > section > keyword. */
  score: number
}

/**
 * Search every setting. Each word of the query must match the label, the section title or the
 * keywords; results are ordered by how well the label matches, then dialog order.
 */
export function searchSettings(query: string, extra: readonly SettingDef[] = []): SettingHit[] {
  const words = norm(query).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const hits: SettingHit[] = []
  ;[...SETTINGS, ...extra].forEach((def, i) => {
    const label = norm(def.label)
    const section = norm(SETTINGS_SECTIONS[def.section].title).replace('&', '& and')
    const keywords = norm(`${def.keywords ?? ''} ${def.key}`)
    let score = 0
    for (const w of words) {
      if (label.startsWith(w)) score += 8
      else if (label.split(/[\s/-]+/).some((x) => x.startsWith(w))) score += 6
      else if (label.includes(w)) score += 4
      else if (section.includes(w)) score += 2
      else if (keywords.includes(w)) score += 1
      else return
    }
    hits.push({ def, score: score * 1000 - i })
  })
  return hits.sort((a, b) => b.score - a.score)
}

/** `netaira://settings/<section>/<key>`: what a deep link asks for, or null if it is not one we accept. */
export type DeepLink = { kind: 'settings'; section?: SettingsSection; key?: string }

/**
 * Parse a `netaira://` URL (or `hopline://`, the scheme before the rename) from the OS. The URL is untrusted (any web page can launch one), so it
 * only ever navigates: settings sections and keys must be in the registry, nothing else is read.
 */
export function parseDeepLink(url: string): DeepLink | null {
  if (typeof url !== 'string' || url.length > 200) return null
  const m = /^(?:netaira|hopline):\/\/settings(?:\/([a-z]{1,20})(?:\/([A-Za-z0-9]{1,40}))?)?\/?$/.exec(url.trim())
  if (!m) return null
  const [, section, key] = m
  if (!section) return { kind: 'settings' }
  if (!isSection(section)) return null
  if (!key) return { kind: 'settings', section }
  const def = defIn(section, key)
  return def ? { kind: 'settings', section: def.section, key: def.key } : { kind: 'settings', section }
}
