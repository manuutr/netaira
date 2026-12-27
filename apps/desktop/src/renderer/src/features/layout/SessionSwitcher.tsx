import { asConnected } from '@shared/endpoint'
import { Command } from 'cmdk'
import { FileSearch, LayoutGrid, MessagesSquare, Network, Search, Server } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Session } from '@shared/types'
import { Button, EmptyState, CommandFooter, CommandInputRow, CommandSurface, commandGroup, commandInput, commandRow } from '../../design'
import { focusOrOpen, folderPath, openInSplit } from '../../lib/connect'
import { pointsAt, viaJump } from '../../lib/endpoint'
import { terminals } from '../../lib/terminals'
import { sessionById, useUi, type Tab } from '../../store'
import { lastOutput } from '../terminal/TerminalHost'
import { SessionStatus, StatusGlyph } from './StatusGlyph'
import { useActivityList } from '../activity/store'
import { jumpTo } from '../activity/jump'
import { useLayouts } from '../layouts/store'
import { openSavedLayout } from '../layouts/open'
import { layoutSummary } from '../../lib/saved-layouts'
import { showWorkspaceChat } from '../ai/workspace-chat'
import { useFleet } from '../fleet/store'
import { fleetSummary } from '../fleet/summary'
import { showPackets, usePackets } from '../packets/store'
import { ago } from '../../lib/time'
import { closedSessions } from '../palette/rank'
import { useListTop } from '../../lib/use-list-top'
import { FoundStatus, MoreRows } from '../../design/MoreRows'
import { useLingering } from '../../lib/use-lingering'
import { findable, loose, MAX_ROWS, ranked, sessionScore, tabScore, wordsScore, type Ranked } from '../../lib/session-rank'
import { nameScore } from '../../lib/name-score'

const row = commandRow
const group = commandGroup

/** The name tells two devices apart: the address and the folder give way first. */
const nameCls = 'max-w-[65%] shrink-0 truncate text-fg'

function Secondary({ s }: { s: Session | undefined }): React.JSX.Element | null {
  const folders = useUi((x) => x.folders)
  const sessions = useUi((x) => x.sessions)
  if (!s) return null
  const path = folderPath(folders, s.folderId)
  return (
    <>
      <span className="truncate font-mono text-xs text-fg-subtle">
        {s.username ? `${s.username}@` : ''}
        {s.host}
        {viaJump(s, sessions)}
      </span>
      {path && <span className="truncate text-2xs text-fg-subtle">{path}</span>}
    </>
  )
}

function OpenRow({ tab, session, onPick }: { tab: Tab; session: Session | undefined; onPick: (v: string) => void }): React.JSX.Element {
  const value = `open:${tab.tabId}`
  return (
    <Command.Item value={value} onSelect={() => onPick(value)} className={row}>
      {/* P2-11: one fixed 16 px status/icon column for open connections and hosts alike. */}
      <span className="flex w-3.5 shrink-0 justify-center">
        <SessionStatus tabs={[tab]} />
      </span>
      <span className={nameCls}>{tab.title}</span>
      {/* Where it is, not where the session has moved to since. */}
      <Secondary s={session && asConnected(session, tab.endpoint)} />
      <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-fg-subtle">{lastOutput.get(tab.tabId) ? ago(lastOutput.get(tab.tabId)!) : ''}</span>
    </Command.Item>
  )
}

/**
 * Mod+P: "Go to session", and anywhere else worth jumping to. Fuzzy over what needs you
 * first (the activity list), then open connections, saved layouts, the Workspace chat, the fleet run
 * and the open packet capture, then saved sessions. Enter focuses an open session (or connects a
 * host); Alt+Enter opens it in a split to the right. A "needs you" row only navigates.
 */
export function SessionSwitcher(): React.JSX.Element | null {
  return useLingering(useUi((s) => s.switcherOpen)) ? <Switcher /> : null
}

function Switcher(): React.JSX.Element {
  const open = useUi((s) => s.switcherOpen)
  const tabs = useUi((s) => s.tabs)
  const sessions = useUi((s) => s.sessions)
  const quick = useUi((s) => s.quick)
  const needs = useActivityList().needs
  const layouts = useLayouts((s) => s.items)
  const fleet = useFleet(useShallow((s) => ({ status: s.status, lanes: s.lanes, startedAt: s.startedAt, endedAt: s.endedAt, asked: s.asked })))
  const capture = usePackets((s) => s.view?.name)
  const [value, setValue] = useState('')
  const [query, setQuery] = useState('')
  const list = useListTop(query)
  useEffect(() => { if (open) setQuery('') }, [open])
  const set = useUi.getState().set

  const pick = (v: string, split: boolean) => {
    set({ switcherOpen: false })
    const kind = v.slice(0, v.indexOf(':'))
    const id = v.slice(v.indexOf(':') + 1)
    if (kind === 'need') {
      const item = needs.find((n) => n.id === id)
      if (item) jumpTo(item)
    } else if (kind === 'layout') {
      const l = useLayouts.getState().items.find((x) => x.id === id)
      if (l) void openSavedLayout(l)
    } else if (kind === 'view') {
      if (id === 'workspace') showWorkspaceChat()
      else if (id === 'fleet') useFleet.getState().show()
      else if (id === 'packets') showPackets()
    } else if (kind === 'open') {
      const tab = useUi.getState().tabs.find((t) => t.tabId === id)
      const s = tab && sessionById(useUi.getState(), tab.sessionId)
      // A split opens the session again: not for a tab still on the address from before an edit.
      if (split && s && pointsAt(tab, s)) openInSplit(s)
      else if (tab) useUi.getState().activate(tab.tabId)
    } else {
      const s = useUi.getState().sessions.find((x) => x.id === id)
      if (s) (split ? openInSplit : focusOrOpen)(s)
    }
  }

  // A name that isn't a device's: just below the same name on a session.
  const other = (name: string, ...rest: string[]) => (query.trim() ? 0.98 * Math.max(nameScore(name, query), wordsScore(query, [name], rest)) || 0.44 * loose(name, query, rest) : 1)
  // The group with the best match comes first, so Enter opens it; equals keep this order.
  const groups = (
    [
      {
        heading: 'Needs you',
        rows: needs.map((n) => ({
          score: query.trim() ? Math.max(nameScore(n.name, query), wordsScore(query, [n.name])) || 0.44 * loose(n.name, query, [n.verb, 'needs you']) : 1,
          row: (
            <Command.Item key={n.id} value={`need:${n.id}`} onSelect={() => pick(`need:${n.id}`, false)} className={row}>
              <span className="flex w-3.5 shrink-0 justify-center">
                <StatusGlyph glyph={n.kind === 'auth' ? 'auth' : n.kind === 'unknown' ? 'unknown' : 'approval'} tooltip={false} />
              </span>
              <span className="truncate text-fg">{n.name}</span>
              <span className="truncate text-xs text-fg-muted">{n.verb}</span>
            </Command.Item>
          )
        }))
      },
      {
        heading: 'Open connections',
        rows: tabs.map((t) => {
          const s = sessionById({ sessions, quick }, t.sessionId)
          return { score: tabScore(query, t, s), row: <OpenRow key={t.tabId} tab={t} session={s && pointsAt(t, s) ? s : undefined} onPick={(v) => pick(v, false)} /> }
        })
      },
      {
        heading: 'Layouts',
        rows: layouts.map((l) => ({
          score: other(l.name, 'layout'),
          row: (
            <Command.Item key={l.id} value={`layout:${l.id}`} onSelect={() => pick(`layout:${l.id}`, false)} className={row}>
              <LayoutGrid />
              <span className="truncate text-fg">{l.name}</span>
              <span className="truncate text-xs text-fg-subtle">{layoutSummary(l)}</span>
            </Command.Item>
          )
        }))
      },
      {
        heading: 'Go to',
        rows: [
          {
            score: other('workspace chat', 'assistant', 'ask'),
            row: (
              <Command.Item key="workspace" value="view:workspace" onSelect={() => pick('view:workspace', false)} className={row}>
                <MessagesSquare />
                <span className="truncate text-fg">Workspace chat</span>
              </Command.Item>
            )
          },
          ...(fleet.status !== 'idle'
            ? [
                {
                  score: other('fleet run', 'investigation', fleet.asked),
                  row: (
                    <Command.Item key="fleet" value="view:fleet" onSelect={() => pick('view:fleet', false)} className={row}>
                      <Network />
                      <span className="truncate text-fg">Fleet run</span>
                      <span className="truncate text-xs text-fg-subtle">{fleetSummary(fleet)}</span>
                    </Command.Item>
                  )
                }
              ]
            : []),
          ...(capture
            ? [
                {
                  score: other('packet capture', 'pcap', capture),
                  row: (
                    <Command.Item key="packets" value="view:packets" onSelect={() => pick('view:packets', false)} className={row}>
                      <FileSearch />
                      <span className="truncate text-fg">Packet capture</span>
                      <span className="truncate font-mono text-xs text-fg-subtle">{capture}</span>
                    </Command.Item>
                  )
                }
              ]
            : [])
        ]
      },
      {
        // A host with an open connection is already listed above, under the name its tab shows (G1).
        heading: 'Sessions',
        rows: closedSessions(sessions, tabs).map((s) => ({
          score: sessionScore(query, findable(s)),
          row: (
            <Command.Item key={s.id} value={`host:${s.id}`} onSelect={() => pick(`host:${s.id}`, false)} className={row}>
              <Server />
              <span className={nameCls}>{s.name}</span>
              <Secondary s={s} />
            </Command.Item>
          )
        }))
      }
    ] satisfies { heading: string; rows: Ranked<React.JSX.Element>[] }[]
  )
    .map((g) => ({ ...g, rows: ranked<React.JSX.Element>(g.rows) }))
    .filter((g) => g.rows.length > 0)
    .sort((a, b) => b.rows[0]!.score - a.rows[0]!.score)

  return (
    <CommandSurface
      open={open}
      onOpenChange={(o) => set({ switcherOpen: o })}
      title="Go to session"
      description="Search open connections and saved sessions"
      onCloseAutoFocus={(e) => {
        // Focus goes to the terminal we switched to, not back to the one we came from.
        e.preventDefault()
        requestAnimationFrame(() => {
          // Something opened since has it (the palette, a dialog, Find): typing must not reach the device behind.
          const now = document.activeElement
          if (now && now !== document.body && !now.classList.contains('xterm-helper-textarea')) return
          const id = useUi.getState().activeTabId
          if (id) terminals.get(id)?.focus()
        })
      }}
    >
          <Command
            loop
            shouldFilter={false}
            value={value}
            onValueChange={setValue}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.altKey && value) {
                e.preventDefault()
                pick(value, true)
              }
            }}
          >
            <FoundStatus typed={query} />
            <CommandInputRow icon={<Search />}>
              <Command.Input value={query} onValueChange={setQuery} autoFocus placeholder="Go to session…" className={commandInput} />
            </CommandInputRow>
            <Command.List ref={list} className="max-h-[min(440px,60vh)] overflow-auto p-1">
              <Command.Empty><EmptyState title="No session matches." hint={query ? 'Try a device name or address.' : 'Save a device to open it here.'} action={<Button size="sm" onClick={() => query ? setQuery('') : set({ switcherOpen: false, editing: { open: true } })}>{query ? 'Clear search' : 'Add a device'}</Button>} /></Command.Empty>
              {groups.map((g) => (
                <Command.Group key={g.heading} heading={g.heading} className={group}>
                  {g.rows.slice(0, MAX_ROWS).map((r) => r.row)}
                  <MoreRows found={g.rows.length} />
                </Command.Group>
              ))}
            </Command.List>
            <CommandFooter hints={[['Enter', 'go to'], ['Alt+Enter', 'open in split'], ['Ctrl+Tab', 'recent tabs']]} />
          </Command>
    </CommandSurface>
  )
}
