import { Command } from 'cmdk'
import { FileSearch, LayoutGrid, MessagesSquare, Network, Search, Server } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Session } from '@shared/types'
import { Button, EmptyState, CommandFooter, CommandInputRow, CommandSurface, commandGroup, commandInput, commandRow } from '../../design'
import { focusOrOpen, folderPath, openInSplit } from '../../lib/connect'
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
import { byName } from '../../lib/session-rank'

const row = commandRow
const group = commandGroup

/** The name tells two devices apart: the address and the folder give way first. */
const nameCls = 'max-w-[65%] shrink-0 truncate text-fg'

function Secondary({ s }: { s: Session | undefined }): React.JSX.Element | null {
  const folders = useUi((x) => x.folders)
  if (!s) return null
  const path = folderPath(folders, s.folderId)
  return (
    <>
      <span className="truncate font-mono text-xs text-fg-subtle">
        {s.username ? `${s.username}@` : ''}
        {s.host}
      </span>
      {path && <span className="truncate text-2xs text-fg-subtle">{path}</span>}
    </>
  )
}

function OpenRow({ tab, session, onPick }: { tab: Tab; session: Session | undefined; onPick: (v: string) => void }): React.JSX.Element {
  const value = `open:${tab.tabId}`
  return (
    <Command.Item value={value} keywords={[tab.title, session?.host ?? '', session?.username ?? '']} onSelect={() => onPick(value)} className={row}>
      {/* P2-11: one fixed 16 px status/icon column for open connections and hosts alike. */}
      <span className="flex w-3.5 shrink-0 justify-center">
        <SessionStatus tabs={[tab]} />
      </span>
      <span className={nameCls}>{tab.title}</span>
      <Secondary s={session} />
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
export function SessionSwitcher(): React.JSX.Element {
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
      if (split && s) openInSplit(s)
      else if (tab) useUi.getState().activate(tab.tabId)
    } else {
      const s = useUi.getState().sessions.find((x) => x.id === id)
      if (s) (split ? openInSplit : focusOrOpen)(s)
    }
  }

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
          const id = useUi.getState().activeTabId
          if (id) terminals.get(id)?.focus()
        })
      }}
    >
          <Command
            loop
            filter={byName}
            value={value}
            onValueChange={setValue}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.altKey && value) {
                e.preventDefault()
                pick(value, true)
              }
            }}
          >
            <CommandInputRow icon={<Search />}>
              <Command.Input value={query} onValueChange={setQuery} autoFocus placeholder="Go to session…" className={commandInput} />
            </CommandInputRow>
            <Command.List ref={list} className="max-h-[min(440px,60vh)] overflow-auto p-1">
              <Command.Empty><EmptyState title="No session matches." hint={query ? 'Try a device name or address.' : 'Save a device to open it here.'} action={<Button size="sm" onClick={() => query ? setQuery('') : set({ switcherOpen: false, editing: { open: true } })}>{query ? 'Clear search' : 'Add a device'}</Button>} /></Command.Empty>
              {needs.length > 0 && (
                <Command.Group heading="Needs you" className={group}>
                  {needs.map((n) => (
                    <Command.Item key={n.id} value={`need:${n.id}`} keywords={[n.name, n.verb, 'needs you']} onSelect={() => pick(`need:${n.id}`, false)} className={row}>
                      <span className="flex w-3.5 shrink-0 justify-center">
                        <StatusGlyph glyph={n.kind === 'auth' ? 'auth' : n.kind === 'unknown' ? 'unknown' : 'approval'} tooltip={false} />
                      </span>
                      <span className="truncate text-fg">{n.name}</span>
                      <span className="truncate text-xs text-fg-muted">{n.verb}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {tabs.length > 0 && (
                <Command.Group heading="Open connections" className={group}>
                  {tabs.map((t) => (
                    <OpenRow key={t.tabId} tab={t} session={sessionById({ sessions, quick }, t.sessionId)} onPick={(v) => pick(v, false)} />
                  ))}
                </Command.Group>
              )}
              {layouts.length > 0 && (
                <Command.Group heading="Layouts" className={group}>
                  {layouts.map((l) => (
                    <Command.Item key={l.id} value={`layout:${l.id}`} keywords={[l.name, 'layout']} onSelect={() => pick(`layout:${l.id}`, false)} className={row}>
                      <LayoutGrid />
                      <span className="truncate text-fg">{l.name}</span>
                      <span className="truncate text-xs text-fg-subtle">{layoutSummary(l)}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              <Command.Group heading="Go to" className={group}>
                <Command.Item value="view:workspace" keywords={['workspace chat', 'assistant', 'ask']} onSelect={() => pick('view:workspace', false)} className={row}>
                  <MessagesSquare />
                  <span className="truncate text-fg">Workspace chat</span>
                </Command.Item>
                {fleet.status !== 'idle' && (
                  <Command.Item value="view:fleet" keywords={['fleet run', 'investigation', fleet.asked]} onSelect={() => pick('view:fleet', false)} className={row}>
                    <Network />
                    <span className="truncate text-fg">Fleet run</span>
                    <span className="truncate text-xs text-fg-subtle">{fleetSummary(fleet)}</span>
                  </Command.Item>
                )}
                {capture && (
                  <Command.Item value="view:packets" keywords={['packet capture', 'pcap', capture]} onSelect={() => pick('view:packets', false)} className={row}>
                    <FileSearch />
                    <span className="truncate text-fg">Packet capture</span>
                    <span className="truncate font-mono text-xs text-fg-subtle">{capture}</span>
                  </Command.Item>
                )}
              </Command.Group>
              <Command.Group heading="Sessions" className={group}>
                {/* A host with an open connection is already listed above, under the name its tab shows (G1). */}
                {closedSessions(sessions, tabs).map((s) => (
                  <Command.Item
                    key={s.id}
                    value={`host:${s.id}`}
                    keywords={[s.name, s.host, s.username, s.platform]}
                    onSelect={() => pick(`host:${s.id}`, false)}
                    className={row}
                  >
                    <Server />
                    <span className={nameCls}>{s.name}</span>
                    <Secondary s={s} />
                  </Command.Item>
                ))}
              </Command.Group>
            </Command.List>
            <CommandFooter hints={[['Enter', 'go to'], ['Alt+Enter', 'open in split'], ['Ctrl+Tab', 'recent tabs']]} />
          </Command>
    </CommandSurface>
  )
}
