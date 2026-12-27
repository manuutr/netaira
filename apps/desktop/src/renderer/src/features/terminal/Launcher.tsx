import { Command } from 'cmdk'
import { Import, MessageSquare, PanelsTopLeft, Plus, Search, SquareTerminal, X, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useListTop } from '../../lib/use-list-top'
import { FoundStatus, MoreRows } from '../../design/MoreRows'
import { EXACT, findable, MAX_ROWS, ranked, sessionScore } from '../../lib/session-rank'
import type { Session } from '@shared/types'
import { Button, cn, EmptyState, Loading, commandGroup, commandRow, Kbd } from '../../design'
import { createQuickSession, folderPath } from '../../lib/connect'
import { asAddress, endpoint, parseQuickConnect } from '../../lib/quickconnect'
import { viaJump } from '../../lib/endpoint'
import { describeTarget } from '../palette/QuickConnect'
import { useUi } from '../../store'
import { openImport } from '../import/store'
import { showWorkspaceChat } from '../ai/workspace-chat'
import { showOverview } from '../workspace/store'
import { useShortcutMap } from '../../lib/actions'
import { FirstRun, usePrivacyFirst } from '../onboarding/FirstRun'
import { useOnboarding } from '../onboarding/store'
import { recentSessions, useRecent } from '../menu/recent'
import { LauncherSearch } from './LauncherSearch'
import { useGlass } from '../../design/glass'

/** At rest the launcher lists this many recent sessions; the tree beside it has the rest (P1-6). */
const LAUNCHER_RECENTS = 5


/**
 * "Connect to…": one quick-connect input, shown in an empty split pane and when no tab is open.
 * At rest it lists up to five recent sessions, not the saved list the tree beside it already
 * shows (engineer-native P1-6); typing searches every saved session. Choosing a session calls
 * `onPick`; Esc calls `onDismiss` (closes an empty pane).
 */
export function Launcher({
  onPick,
  onDismiss,
  focused = true,
  compact = false
}: {
  onPick: (s: Session) => void
  onDismiss?: () => void
  focused?: boolean
  compact?: boolean
}): React.JSX.Element {
  const sc = useShortcutMap()
  const sessions = useUi((s) => s.sessions)
  const loaded = useUi((s) => s.loaded)
  const loadError = useUi((s) => s.loadError)
  const folders = useUi((s) => s.folders)
  const clearedAt = useRecent((s) => s.clearedAt)
  const [q, setQ] = useState('')
  const list = useListTop(q)
  const input = useRef<HTMLInputElement>(null)
  // The empty workspace (no tab open): the glass field. An empty split keeps the compact list, and so
  // does the high-contrast theme (glass bends what is behind it, the opposite of what it is for).
  const glass = useGlass() && !compact && !onDismiss

  useEffect(() => {
    if (!focused || glass) return
    // Dropped when another pane is chosen before the frame comes.
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [focused, glass])

  // The first-run privacy step waits: it goes first, so its decision is on screen (review P1).
  // Latched: once the steps lead, they stay on top (no jump, no remount) after Continue.
  const pendingPrivacy = usePrivacyFirst() && !compact && !onDismiss
  const [led, setLed] = useState(false)
  if (pendingPrivacy && !led) setLed(true)
  const privacyFirst = pendingPrivacy || led
  const airaStep = useOnboarding((s) => s.airaStep)
  const parsed = parseQuickConnect(q)
  // A clear target (not a bare word that is probably a search): connect now, or save it first.
  const quick = parsed?.ok && !parsed.target.bare ? parsed.target : null
  // Typing searches every saved session; at rest only the recent ones show (none behind the
  // first-run steps, P2-10).
  const found = q.trim() ? ranked(sessions.map((s) => ({ row: s, score: sessionScore(q, { ...findable(s), rest: [s.platform, s.protocol, folderPath(folders, s.folderId), ...(s.tags ?? [])] }) }))) : null
  const listed = found ? found.slice(0, MAX_ROWS).map((r) => r.row) : privacyFirst ? [] : recentSessions(sessions, clearedAt).slice(0, LAUNCHER_RECENTS)
  // A whole address connects as typed, unless it is a saved one's, or the first labels of its name
  // ("r1.lima" of r1.lima.example.net): 10.0.0.1 must not open 10.0.0.10.
  const top = found?.[0]
  const savedFirst = !!top && (top.score >= EXACT || !/^[\d.]+$/.test(quick?.host ?? '') && [top.row.name, top.row.host].some((n) => n.toLowerCase().startsWith(`${q.trim().toLowerCase()}.`)))
  const sessionRows = listed.length > 0 && (
    <Command.Group heading={q.trim() ? 'Saved sessions' : 'Recent'} className={commandGroup}>
      {listed.map((s) => {
        const path = folderPath(folders, s.folderId)
        const address = endpoint(s) + viaJump(s, sessions)
        return (
          <Command.Item
            key={s.id}
            value={s.id}
            onSelect={() => onPick(s)}
            className={cn(commandRow, 'grid h-auto min-h-10 grid-cols-1 @[400px]/launcher:grid-cols-[minmax(0,1fr)_minmax(0,32%)] gap-x-3 gap-y-0 py-1')}
          >
            <SessionLine s={s} path={path} address={address} />
          </Command.Item>
        )
      })}
      <MoreRows found={found?.length ?? 0} />
    </Command.Group>
  )
  const connectRows = (quick || (!q && (loaded || loadError))) && (
    <Command.Group heading="Connection actions" data-offer="" className={commandGroup}>
      {quick && (
        <Command.Item
          value={`quick connect ${q}`}
          onSelect={() => void createQuickSession(quick).then((s) => s && onPick(s))}
          className={commandRow}
        >
          <Zap />
          <span className="truncate">
            Connect to <span className="font-mono text-xs text-fg-subtle">{describeTarget(quick)}</span>
          </span>
        </Command.Item>
      )}
      <Command.Item
        value={`new host ${q}`}
        onSelect={() =>
          useUi.getState().set({
            editing: {
              open: true,
              session: quick
                ? { name: quick.host, host: quick.host, username: quick.username, port: quick.port, protocol: quick.protocol, platform: quick.platform, options: quick.serial ? { serial: quick.serial } : {} }
                : undefined
            }
          })
        }
        className={commandRow}
      >
        {quick ? <><Plus /><span className="truncate">Add host {asAddress(q.trim())}…</span></> : <ConnectionAction kind="new" />}
      </Command.Item>
      {!q && (
        <>
          <Command.Item value="quick connect" onSelect={() => useUi.getState().set({ quickOpen: true })} className={commandRow}>
            <ConnectionAction kind="quick" />
          </Command.Item>
          <Command.Item value="import sessions" keywords={['securecrt', 'mobaxterm', 'putty', 'ssh_config', 'csv', 'netbox']} onSelect={() => openImport()} className={commandRow}>
            <ConnectionAction kind="import" />
          </Command.Item>
        </>
      )}
    </Command.Group>
  )
  // Drawn like the terminal it stands in for: top-left, on the terminal's own background, no card.
  return (
    <div className="@container/launcher flex h-full w-full overflow-y-auto overflow-x-hidden bg-term" data-launcher="">
      <div className={cn('mx-auto w-full max-w-[680px]', compact ? 'px-3 pt-3' : privacyFirst ? 'px-6 py-6' : 'px-6 pt-[clamp(24px,7vh,60px)] pb-4')}>
        {privacyFirst && <FirstRun lead />}
        {!compact && (
          <div className="mb-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <SquareTerminal aria-hidden className="size-5 shrink-0 text-accent" />
              <h2 className="mr-auto text-title text-fg">Connect to a session</h2>
              {/* While the first-run steps are on Meet Aira, her step is the one way in (two "Ask Aira"
                  buttons a few rows apart opened different things). One weight for both header tools. */}
              {!(airaStep && !onDismiss) && <Button size="sm" variant="ghost" onClick={showWorkspaceChat}><MessageSquare />Ask Aira</Button>}
              <Button size="sm" variant="ghost" onClick={showOverview}><PanelsTopLeft />Session overview</Button>
            </div>
            {loadError && <p role="alert" className="mt-1 text-xs text-danger">Could not read your sessions. Quick connect still works.</p>}
          </div>
        )}
        {glass ? (
          <>
            <LauncherSearch onPick={onPick} focused={focused} onQuery={setQ} />
            {/* At rest, under the field (it covers this list while it holds results): recent sessions and the ways to add some. */}
            <div className="-mx-1 mt-2 py-1">
              {listed.length > 0 && !q.trim() && (
                <RestGroup heading="Recent">
                  {listed.map((s) => {
                    const path = folderPath(folders, s.folderId)
                    const address = endpoint(s) + viaJump(s, sessions)
                    return (
                      <RestRow key={s.id} onClick={() => onPick(s)} className="grid h-auto min-h-10 grid-cols-1 @[400px]/launcher:grid-cols-[minmax(0,1fr)_minmax(0,32%)] gap-x-3 gap-y-0 py-1 text-left">
                        <SessionLine s={s} path={path} address={address} />
                      </RestRow>
                    )
                  })}
                </RestGroup>
              )}
              {(loaded || loadError) && (
                <RestGroup heading="Connection actions">
                  <RestRow onClick={() => useUi.getState().set({ editing: { open: true } })}>
                    <ConnectionAction kind="new" />
                  </RestRow>
                  <RestRow onClick={() => useUi.getState().set({ quickOpen: true })}>
                    <ConnectionAction kind="quick" />
                  </RestRow>
                  <RestRow onClick={() => openImport()}>
                    <ConnectionAction kind="import" />
                  </RestRow>
                </RestGroup>
              )}
              {!loaded && !loadError && <div className="px-2 py-2 text-sm text-fg-subtle"><Loading what="sessions" /></div>}
            </div>
          </>
        ) : (
        <Command
          loop
          shouldFilter={false}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && (q || onDismiss)) {
              e.preventDefault()
              e.stopPropagation()
              if (q) setQ('')
              else onDismiss?.()
            }
          }}
        >
          <FoundStatus typed={q} />
          <div className="flex items-center gap-2 rounded-md border border-line-strong bg-surface px-2.5 focus-within:border-accent">
            <Search className="size-3.5 shrink-0 text-fg-subtle" />
            <Command.Input
              ref={input}
              value={q}
              onValueChange={setQ}
              aria-label="Connect to session"
              placeholder="Search sessions or enter user@host"
              className="h-9 min-w-0 flex-1 bg-transparent font-mono text-sm text-fg placeholder:font-sans placeholder:text-fg-subtle focus:outline-none"
            />
            {q && (
              <Button variant="ghost" size="icon-sm" aria-label="Clear session search"
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation() }}
                onClick={() => {
                  setQ('')
                  input.current?.focus()
                }}
              >
                <X />
              </Button>
            )}
          </div>
          <Command.List ref={list} className="-mx-1 mt-1 max-h-[min(360px,50vh)] overflow-auto py-1">
            <Command.Empty className="px-2 py-2 text-sm text-fg-subtle">
              {!loaded && !loadError ? <Loading what="sessions" /> : <EmptyState title="No saved session matches." hint="Type user@host to connect, or add a session" shortcut="session.new" />}
            </Command.Empty>
            {/* An address that only looks like a saved one ("10.0.0.1", saved: 10.0.0.10) connects as typed: that row goes first. */}
            {quick && !savedFirst ? <>{connectRows}{sessionRows}</> : <>{sessionRows}{connectRows}</>}
          </Command.List>
        </Command>
        )}
        <div className="mt-1 flex flex-wrap border-t border-line pt-2 items-center gap-x-4 gap-y-1.5 text-2xs text-fg-subtle">
          <span className="flex items-center gap-1.5">
            <Kbd keys={sc('session.switcher') ?? 'Mod+P'} /> go to session
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd keys={sc('palette.open') ?? 'Mod+K'} /> commands
          </span>
          {(onDismiss || q) && (
            <span className="flex items-center gap-1.5">
              <Kbd keys="Esc" /> {q ? 'clear search' : 'close pane'}
            </span>
          )}
        </div>
        {!compact && !onDismiss && !privacyFirst && <FirstRun />}
      </div>
    </div>
  )
}

/** A heading and its rows under the glass field, at rest. */
function RestGroup({ heading, children }: { heading: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section aria-label={heading} data-launcher-group={heading} className="px-1 py-0.5">
      <h3 className="px-2 pb-0.5 pt-2 text-2xs font-medium text-fg-subtle">{heading}</h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  )
}

function RestRow({ onClick, className, children }: { onClick: () => void; className?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <li>
      <button type="button" onClick={onClick} className={cn(commandRow, 'w-full hover:bg-hover hover:text-fg focus-visible:bg-active focus-visible:text-fg focus-visible:outline-none', className)}>
        {children}
      </button>
    </li>
  )
}

/** A saved session's row: its name, the address under it and, in a wide launcher, its folder. */
function SessionLine({ s, path, address }: { s: Session; path: string; address: string }): React.JSX.Element {
  return (
    <>
      <span className="truncate font-medium text-fg" title={s.name}>{s.name}</span>
      {path && <span className="hidden @[400px]/launcher:block col-start-2 row-span-2 row-start-1 truncate text-right text-2xs text-fg-subtle" title={path}>{path}</span>}
      <span className="col-start-1 row-start-2 truncate font-mono text-2xs text-fg-muted" title={address}>{address}</span>
    </>
  )
}

const connectionActions = {
  new: { icon: Plus, label: 'New session…', hint: 'Save a device', action: 'session.new' },
  quick: { icon: Zap, label: 'Quick connect…', hint: 'Connect without saving', action: 'session.quickConnect' },
  import: { icon: Import, label: 'Import sessions…', hint: 'Files or NetBox', action: 'session.import' }
}

function ConnectionAction({ kind }: { kind: keyof typeof connectionActions }): React.JSX.Element {
  const { icon: Icon, label, hint, action } = connectionActions[kind]
  const shortcut = useShortcutMap()(action)
  return (
    <>
      <Icon />
      <span className="mr-auto truncate">{label}</span>
      <span className="hidden @[440px]/launcher:block text-xs text-fg-muted">{hint}</span>
      <span aria-hidden className="hidden @[320px]/launcher:flex w-24 justify-end">{shortcut && <Kbd keys={shortcut} />}</span>
    </>
  )
}
