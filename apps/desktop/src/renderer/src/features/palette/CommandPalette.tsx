import { SETTINGS, SETTINGS_SECTIONS } from '@shared/settings-registry'
import { openSettings } from '../../lib/settings-nav'
import { scrubTerminalText } from '../../lib/command-evidence'
import { terminals } from '../../lib/terminals'
import { Command, defaultFilter } from 'cmdk'
import { ArrowLeft, ChevronRight, CircleHelp, Folder as FolderIcon, Hash, Keyboard, MessageSquare, Server, Tag, TriangleAlert, Zap } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@shared/types'
import { Button, cn, CommandFooter, CommandInputRow, CommandSurface, fadeOutCopy, commandGroup, commandInput, commandRow, EmptyState, Kbd } from '../../design'
import { SessionStatus } from '../layout/StatusGlyph'
import { focusOrOpen, quickConnect } from '../../lib/connect'
import { parseQuickConnect } from '../../lib/quickconnect'
import { allActions, inPalette, keysOf, titleOf, useActionsVersion, useKeymap, CATEGORY_ORDER } from '../../lib/actions'
import { parsePalette, PLACEHOLDER, PREFIXES, takePaletteStart } from '../../lib/palette-mode'
import { describeTarget } from './QuickConnect'
import { useUi } from '../../store'
import { PaletteSnippets, PaletteGroupActions } from './palette-extras'
import { openSummon, useSummon } from '../summon/store'
import { ACTION, ASK, askScore, closedSessions, looksLikeTarget, rowTitle, wordScore } from './rank'

function Item({ onSelect, icon, children, shortcut, value, keywords, enter }: { onSelect: () => void; icon: ReactNode; children: ReactNode; shortcut?: string; value: string; keywords?: string[]; enter?: number }): React.JSX.Element {
  // On open only, the first rows rise in one after another: 15 ms apart, 105 ms at most.
  // Reduced motion turns the animation off globally (styles.css).
  return (
    <Command.Item
      value={value}
      keywords={keywords}
      onSelect={onSelect}
      className={cn(commandRow, enter !== undefined && 'animate-evidence-in [animation-fill-mode:backwards]')}
      style={enter !== undefined ? { animationDelay: `${enter * 15}ms` } : undefined}
    >
      {icon}
      <span className="flex-1 truncate">{children}</span>
      {shortcut && <Kbd keys={shortcut} />}
    </Command.Item>
  )
}

const group = commandGroup

const QUICK = '__quick-connect__'
const SETTING = 'setting '

/**
 * The quick-connect row always survives filtering and ranks first so Enter connects; it is only
 * offered for a clear target (looksLikeTarget). Commands and settings match on word prefixes or
 * keywords, never a scattered subsequence (wordScore). A prefix (`>`, `@`, …) is not part of the query.
 */
const filter = (value: string, search: string, keywords?: string[]) => {
  if (value === QUICK) return 2
  // Ask Aira always stays, last: Enter picks it only when nothing else matches.
  if (value.startsWith(ASK)) return askScore(parsePalette(search).query)
  if (value.startsWith('__help')) return 1
  const q = parsePalette(search).query
  if (!q) return 1
  const id = value.slice(value.lastIndexOf(' ') + 1)
  if (value.startsWith(ACTION)) return wordScore(rowTitle(value), q, [...(keywords ?? []), id])
  // Keep shortcuts to existing actions ahead of matches in settings keywords.
  if (value.startsWith(SETTING)) return wordScore(rowTitle(value, SETTING), q, keywords) * .45
  return defaultFilter(value, q, keywords)
}

/**
 * F14: with nothing typed, up to five commands that fit the moment sit above the sessions. Each is
 * safe as the Enter default (it opens or shows something; nothing is sent to a device).
 */
const SUGGEST_LIVE = ['ai.toggle', 'terminal.find', 'pane.splitRight', 'multi.run', 'layout.saveAs', 'session.quickConnect']
const SUGGEST_IDLE = ['session.new', 'session.quickConnect', 'session.import', 'app.lab', 'fleet.investigate', 'app.settings']

export type PaletteGroup = { kind: 'tag' | 'folder'; id: string; name: string; sessions: Session[] }

/** Sessions in a folder or any folder below it. */
export function sessionsInFolder(folderId: string, folders: { id: string; parentId: string | null }[], sessions: Session[]): Session[] {
  const ids = new Set([folderId])
  for (let grew = true; grew; ) {
    grew = false
    for (const f of folders) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) (ids.add(f.id), (grew = true))
  }
  return sessions.filter((s) => s.folderId && ids.has(s.folderId))
}

type FolderLike = { id: string; name: string; parentId: string | null }

/** "Core", or "DC1 Frankfurt / Core" when another folder has the same name. */
export function folderLabel(f: FolderLike, folders: readonly FolderLike[]): string {
  if (folders.filter((x) => x.name === f.name).length < 2) return f.name
  const parts = [f.name]
  const seen = new Set([f.id])
  for (let p = folders.find((x) => x.id === f.parentId); p && !seen.has(p.id); p = folders.find((x) => x.id === p!.parentId)) {
    seen.add(p.id)
    parts.unshift(p.name)
  }
  return parts.length > 1 ? parts.join(' / ') : `${f.name} (top level)`
}

/**
 * Mod+K: actions, sessions and quick connect; prefixes narrow it (`>` commands, `@` sessions,
 * `#` tags and folders, `!` snippets, `?` help). Actions come from the registry (lib/actions).
 */
export function CommandPalette(): React.JSX.Element | null {
  const { paletteOpen, sessions, tabs, folders } = useUi()
  const overrides = useKeymap((s) => s.overrides)
  useActionsVersion()
  const [search, setSearch] = useState('')
  const [picked, setPicked] = useState<PaletteGroup | null>(null)
  // A new query highlights its first result: show it. The list kept the last scroll offset, which
  // left the highlighted row hidden under the input.
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const id = requestAnimationFrame(() => { el.scrollTop = 0 })
    return () => cancelAnimationFrame(id)
  }, [search, picked])
  const [commandChosen, setCommandChosen] = useState(false)
  /** The rows are arriving (the first 300 ms after the palette opens). */
  const [entering, setEntering] = useState(false)
  useEffect(() => {
    if (paletteOpen) {
      setCommandChosen(false)
      setSearch(takePaletteStart())
      setPicked(null)
      setEntering(true)
      const t = setTimeout(() => setEntering(false), 300)
      return () => clearTimeout(t)
    }
  }, [paletteOpen])
  // Esc inside a picked tag or folder goes back to the `#` list first; a second Esc closes. A window
  // capture listener runs before the dialog's own Esc handler (document, capture) and stops it.
  useEffect(() => {
    if (!paletteOpen || !picked) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopImmediatePropagation()
      setPicked(null)
      setSearch('#')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [paletteOpen, picked])
  const { mode } = parsePalette(search)
  const typed = mode === 'sessions' ? search.slice(1).trim() : search
  // P1-8: only text with '.', '@' or ':' is offered as a target; a bare word is a search.
  const parsedTarget = (mode === 'all' || mode === 'sessions') && looksLikeTarget(typed) ? parseQuickConnect(typed) : null
  // "10.20" typed to find a session is a search until it is a whole address: no red row here (Mod+O says it).
  const quick = parsedTarget && !parsedTarget.ok && parsedTarget.error.startsWith('Invalid IPv4') ? null : parsedTarget
  // Typed targets connect as typed (no stored credential); say so when a saved session is the same device.
  const saved =
    quick?.ok
      ? sessions.find((s) => s.host.toLowerCase() === quick.target.host.toLowerCase() && s.port === quick.target.port && (!quick.target.username || s.username === quick.target.username))
      : undefined
  const close = () => {
    fadeOutCopy(document.querySelector('[data-command-surface]'))
    setCommandChosen(true)
    useUi.getState().set({ paletteOpen: false })
  }
  const run = (f: () => void) => () => {
    // Enter during the exit fade would re-fire the still-focused row.
    if (!useUi.getState().paletteOpen) return
    close()
    f()
  }
  const set = useUi.getState().set
  const show = { quick: mode === 'all' || mode === 'sessions', sessions: mode === 'all' || mode === 'sessions', actions: mode === 'all' || mode === 'commands' }

  const history = paletteOpen && mode === 'all' ? tabs.flatMap((tab) => {
    const ctl = terminals.get(tab.tabId)?.blocks
    return (ctl?.blocks ?? []).slice(-24).filter((b) => !b.start.isDisposed && b.command === scrubTerminalText(b.command))
      .map((b) => ({ id: tab.tabId, name: tab.title, command: b.command, at: b.closedAt }))
  }).sort((a, b) => b.at - a.at).slice(0, 20) : []
  const actions = allActions().filter(inPalette)
  actions.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category))

  const browsing = mode === 'all' && !search.trim()
  const live = tabs.some((t) => t.tabId === useUi.getState().activeTabId && t.state === 'connected')
  const suggested = browsing ? (live ? SUGGEST_LIVE : SUGGEST_IDLE).flatMap((id) => actions.filter((a) => a.id === id)).slice(0, 5) : []
  let order = 0
  const enter = () => (entering && browsing && order < 8 ? order++ : undefined)
  const normalized = (label: string) => label.replace(/[…&]/g, '').trim().toLowerCase()
  const matchingAction = actions.some((a) => normalized(titleOf(a)) === normalized(search))
  const settingRows = matchingAction ? SETTINGS.filter((def) => normalized(def.label) !== normalized(search)) : SETTINGS
  const tags = [...new Set(sessions.flatMap((s) => s.tags))].sort((a, b) => a.localeCompare(b))
  // G1: a device with an open tab is listed once, under Open connections; picking it focuses that tab.
  const devices = closedSessions(sessions, tabs)
  const query = parsePalette(search).query.trim()
  const searching = mode === 'all' && !!search.trim()
  const ask = () => {
    // Into the Ask Aira bar for the focused device, as a draft: nothing is sent until Enter there.
    openSummon()
    useSummon.setState({ draft: query })
  }
  const tabRows = tabs.map((t) => {
    const s = sessions.find((x) => x.id === t.sessionId)
    return (
      <Item key={t.tabId} enter={enter()} value={`tab ${t.title} ${t.tabId}`} keywords={s ? [s.name, s.host, s.username ?? '', s.platform, ...s.tags] : undefined} icon={<span className="flex w-4 justify-center"><SessionStatus tabs={[t]} /></span>} onSelect={run(() => useUi.getState().activate(t.tabId))}>
        {t.title} <span className="ml-1 text-xs text-fg-subtle">Open</span>
      </Item>
    )
  })
  const actionRows = (list: typeof actions) =>
    list.map((a) => {
      const Icon = a.icon ?? CircleHelp
      const t = titleOf(a)
      return (
        <Item key={a.id} value={`${ACTION}${t} ${a.id}`} keywords={a.keywords?.split(' ')} icon={<Icon />} shortcut={keysOf(a, overrides)[0]} onSelect={run(() => a.run())}>
          {t}
        </Item>
      )
    })
  const sessionRows = (list: Session[]) =>
    list.map((s) => (
      <Item key={s.id} enter={enter()} value={`connect ${s.name} ${s.host} ${s.platform} ${s.tags.join(' ')}`} icon={<Server />} onSelect={run(() => focusOrOpen(s))}>
        {s.name} <span className="ml-1 font-mono text-xs text-fg-subtle">{s.host}:{s.port}</span>
      </Item>
    ))

  const pick = (g: PaletteGroup) => {
    setPicked(g)
    setSearch('')
  }

  // A selected command can open another dialog in the same render. Release the palette's
  // keyboard handlers immediately so its exit animation cannot consume the next Escape.
  if (!paletteOpen && commandChosen) return null
  return (
    <CommandSurface open={paletteOpen} onOpenChange={(o) => set({ paletteOpen: o })} title="Command palette" description="Search sessions and actions">
      <Command loop filter={filter} className="flex min-h-0 flex-col">
        <CommandInputRow icon={picked ? (picked.kind === 'tag' ? <Hash /> : <FolderIcon />) : <ChevronRight />}>
          {picked && (
            <button
              type="button"
              onClick={() => setPicked(null)}
              className="flex h-5 shrink-0 items-center gap-1 rounded-sm bg-active px-1.5 text-xs text-fg transition-colors duration-[var(--dur-fast)] hover:bg-hover"
              aria-label={`Leave ${picked.name}`}
            >
              <ArrowLeft className="size-3" /> {picked.name}
            </button>
          )}
          <Command.Input
            value={search}
            onValueChange={setSearch}
            autoFocus
            onKeyDown={(e) => {
              // Backspace on an empty input leaves the picked group.
              if (picked && e.key === 'Backspace' && !search) setPicked(null)
            }}
            placeholder={picked ? `Sessions in ${picked.name}…` : PLACEHOLDER[mode]}
            aria-label="Command palette"
            className={commandInput}
          />
        </CommandInputRow>
        <Command.List ref={list} className="max-h-[min(440px,56vh)] overflow-auto p-1.5">
          <Command.Empty><EmptyState title="Nothing matches." action={<Button size="sm" onClick={() => setSearch(mode === 'all' ? '' : search.slice(0, 1))}>Clear search</Button>} /></Command.Empty>
          {picked ? (
            <>
              <PaletteGroupActions group={picked} onDone={close} />
              <Command.Group heading={`${picked.sessions.length} session${picked.sessions.length === 1 ? '' : 's'}`} className={group}>
                {sessionRows(picked.sessions)}
              </Command.Group>
            </>
          ) : (
            <>
              {mode === 'help' && (
                <Command.Group heading="Prefixes" className={group}>
                  {PREFIXES.filter((p) => p.mode !== 'help').map((p) => (
                    <Item key={p.prefix} value={`__help ${p.prefix}`} icon={<span className="flex w-4 justify-center font-mono text-sm text-fg">{p.prefix}</span>} onSelect={() => setSearch(p.prefix)}>
                      {p.label} <span className="ml-1 text-xs text-fg-subtle">{p.hint}</span>
                    </Item>
                  ))}
                  <Item value="__help shortcuts" icon={<Keyboard />} shortcut={(() => {
                    const a = allActions().find((x) => x.id === 'app.shortcuts')
                    return a ? keysOf(a, overrides)[0] : undefined
                  })()} onSelect={run(() => set({ shortcutsOpen: true }))}>
                    Keyboard shortcuts
                  </Item>
                </Command.Group>
              )}
              {suggested.length > 0 && (
                <Command.Group heading="Suggested" className={group}>
                  {suggested.map((a) => {
                    const Icon = a.icon ?? CircleHelp
                    const t = titleOf(a)
                    return (
                      <Item key={a.id} enter={enter()} value={`suggest ${t} ${a.id}`} icon={<Icon />} shortcut={keysOf(a, overrides)[0]} onSelect={run(() => a.run())}>
                        {t}
                      </Item>
                    )
                  })}
                  <Item value="browse all commands" enter={enter()} icon={<ChevronRight />} onSelect={() => setSearch('>')}>Browse all commands</Item>
                </Command.Group>
              )}
              {/* A typed target goes first, so Enter connects. */}
              {show.quick && quick && (
                <Command.Group heading="Quick connect" className={group}>
                  {quick.ok ? (
                    <Item value={QUICK} icon={<Zap />} onSelect={run(() => void quickConnect(quick.target))}>
                      Connect to <span className="ml-1 font-mono text-xs text-fg-subtle">{describeTarget(quick.target)}</span>
                      {saved && <span className="ml-2 text-2xs text-fg-subtle">· also saved as {saved.name}</span>}
                    </Item>
                  ) : (
                    <Command.Item value={QUICK} disabled className={cn(commandRow, 'text-danger [&_svg]:text-danger')}>
                      <TriangleAlert />
                      <span className="truncate">{quick.error}</span>
                    </Command.Item>
                  )}
                </Command.Group>
              )}
              {searching ? (
                // G13: one ranked list while typing: open connections, devices and commands compete on score.
                <Command.Group heading="Results" className={group}>
                  {tabRows}
                  {sessionRows(devices)}
                  {actionRows(actions)}
                </Command.Group>
              ) : (
                <>
                  {show.sessions && tabs.length > 0 && (
                    <Command.Group heading="Open connections" className={group}>
                      {tabRows}
                    </Command.Group>
                  )}
                  {show.sessions && devices.length > 0 && (
                    <Command.Group heading="Devices" className={group}>
                      {sessionRows(devices)}
                    </Command.Group>
                  )}
                </>
              )}
              {mode === 'groups' && (
                <>
                  {tags.length > 0 && (
                    <Command.Group heading="Tags" className={group}>
                      {tags.map((t) => {
                        const list = sessions.filter((s) => s.tags.includes(t))
                        return (
                          <Item key={t} value={`tag ${t}`} icon={<Tag />} onSelect={() => pick({ kind: 'tag', id: t, name: `#${t}`, sessions: list })}>
                            #{t} <span className="ml-1 text-xs text-fg-subtle">{list.length}</span>
                          </Item>
                        )
                      })}
                    </Command.Group>
                  )}
                  <Command.Group heading="Folders" className={group}>
                    {folders.map((f) => {
                      const list = sessionsInFolder(f.id, folders, sessions)
                      // Two folders with one name ("Core" under two sites) show where they live.
                      const path = folderLabel(f, folders)
                      return (
                        <Item key={f.id} value={`folder ${path} ${f.id}`} icon={<FolderIcon />} onSelect={() => pick({ kind: 'folder', id: f.id, name: path, sessions: list })}>
                          {path} <span className="ml-1 text-xs text-fg-subtle">{list.length}</span>
                        </Item>
                      )
                    })}
                  </Command.Group>
                </>
              )}
              {mode === 'snippets' && <PaletteSnippets onDone={close} />}
              {mode === 'all' && history.length > 0 && <Command.Group heading="Recent device commands" className={group}>
                {history.map((h, i) => <Item key={h.id + i} value={`device command ${h.command} ${h.name} ${i}`} icon={<ChevronRight />} onSelect={run(() => {
                  useUi.getState().activate(h.id)
                  terminals.get(h.id)?.term.paste(h.command)
                })}><span className="font-mono">{h.command}</span> <span className="ml-2 text-xs text-fg-subtle">{h.name} · Insert</span></Item>)}
              </Command.Group>}
              {mode === 'commands' && (
                <Command.Group heading="Commands" className={group}>
                  {actionRows(actions)}
                </Command.Group>
              )}
              {mode === 'all' && !!search.trim() && <Command.Group heading="Settings" className={group}>
                {settingRows.map((def) => <Item key={def.key} value={`${SETTING}${def.label} ${def.key}`} keywords={def.keywords?.split(' ')} icon={<Keyboard />} onSelect={run(() => openSettings(def.key))}>
                  {def.label} <span className="ml-2 text-xs text-fg-subtle">{SETTINGS_SECTIONS[def.section].title}</span>
                </Item>)}
              </Command.Group>}
              {searching && query.length > 1 && (
                <Command.Group heading="Aira" className={group}>
                  <Item value={`${ASK} ${query}`} icon={<MessageSquare />} onSelect={run(ask)}>
                    Ask Aira: <span className="ml-1 text-fg-muted">“{query}”</span>
                  </Item>
                </Command.Group>
              )}
            </>
          )}
        </Command.List>
        <CommandFooter hints={picked ? [['Enter', 'run'], ['Backspace', 'back'], ['Esc', 'back to #']] : [['Enter', 'run'], ['?', 'prefixes'], ['Mod+P', 'go to session'], ['Esc', 'close']]} />
      </Command>
    </CommandSurface>
  )
}
