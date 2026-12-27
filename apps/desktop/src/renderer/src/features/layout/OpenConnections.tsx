import { Cable, Columns2, Maximize2, X } from 'lucide-react'
import { ContextMenu as CM } from 'radix-ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn, CountBadge, Halo, PanelHeader, StatusDot, Tooltip } from '../../design'
import { SelectionIndicator } from '../../design/SelectionIndicator'
import { useListMotion } from '../../design/useListMotion'
import { panes } from '../../lib/layout'
import { requestCloseWorkspace, requestCloseWorkspaces } from '../../lib/confirm'
import { ContextItem, MenuChevron, MenuShortcut, MenuText, menuContent, menuDanger, menuItem, menuSeparator, menuSurface } from '../../design/Menu'
import { askText } from '../../lib/prompt'
import { isMac } from '../../lib/keys'
import { openAnother, reconnectTab, saveQuickSession } from '../../lib/connect'
import { connectionCount, splitTitle } from '../../lib/tab-title'
import { COLOR_CLASS } from '../sessions/colors'
import { openSetPlatform } from '../sessions/PlatformDetect'
import { openFiles } from '../files/store'
import { openForwards } from '../forwards/ForwardsDialog'
import { MODEM_ENTRIES, startModem } from '../files/modem'
import { backupTab } from '../backups/actions'
import { openBackups } from '../backups/store'
import { editedSince } from '../../lib/endpoint'
import { useMulti } from '../multi/store'
import { sessionById, useUi, type Workspace } from '../../store'
import { airaMarkWins, GLYPH_LABEL, StatusGlyph, UNSAVED_LABEL, UnsavedMark, useWorkspaceSummary } from './StatusGlyph'
import { AiraMark } from '../ai/AiraMark'
import { airaActivityText } from '../ai/aira-state'
import { useShortcutMap } from '../../lib/actions'
import { elapsed } from '../../lib/time'
import { useLive } from '../liveness/store'
import { useChangeWindow } from '../terminal/change-window'
import { DeviceName } from '../sessions/DeviceName'
import { placeOfTab, PlaceText, RowName } from '../sessions/Place'

const DRAG_THRESHOLD = 4

/** A still 6 px dot: a command of 10 s or more finished here while the tab was in the background. Never pulses. */
function FinishDot({ ms }: { ms: number }): React.JSX.Element {
  const label = 'Finished in ' + elapsed(ms)
  return (
    <Tooltip label={label}>
      <span role="img" aria-label={label} data-finish-dot="" className="flex size-4 items-center justify-center">
        <span className="size-1.5 rounded-full bg-accent" />
      </span>
    </Tooltip>
  )
}

function ConnectionRow({ ws, index, active, dragging, showIndex, onPointerDown }: {
  ws: Workspace
  index: number
  active: boolean
  dragging: boolean
  showIndex: boolean
  onPointerDown: (event: React.PointerEvent, ws: Workspace) => void
}): React.JSX.Element {
  const sc = useShortcutMap()
  const { title, glyph, focused, activity, tabs } = useWorkspaceSummary(ws)
  const aira = airaMarkWins(activity, glyph) ? activity : null
  const session = useUi((x) => sessionById(x, focused?.sessionId))
  const quick = useUi((x) => (focused ? x.quick.some((q) => q.id === focused.sessionId) : false))
  const windowSet = useChangeWindow((x) => (focused ? !!x.byTab[focused.tabId] : false))
  const edited = focused && session ? editedSince(focused, session, []) : null
  const accent = session?.color ? COLOR_CLASS[session.color] : undefined
  const paneCount = panes(ws.root).length
  const unsaved = tabs.some((t) => t.unsaved && t.state === 'connected')
  const s = useUi.getState()
  const digit = index < 8 ? index + 1 : undefined
  // A long command finished in one of this tab's panes while it was not focused (features/liveness).
  const finishedMs = useLive((x) => {
    for (const p of panes(ws.root)) {
      const f = p.tabId ? x[p.tabId]?.finished : undefined
      if (f) return f.ms
    }
    return undefined
  })
  const place = useUi((x) => (paneCount === 1 ? placeOfTab(x, focused?.tabId) : undefined))
  const hint = [title, place, focused?.detail ?? focused?.state, aira ? airaActivityText(aira) : glyph && GLYPH_LABEL[glyph], finishedMs !== undefined && 'Finished in ' + elapsed(finishedMs), quick && (session && session.name !== title ? `quick connect to ${session.name}, not saved` : 'quick connect, not saved'), unsaved && UNSAVED_LABEL, paneCount > 1 && `${paneCount} panes: ${tabs.map((t) => t.title).join(', ') || 'empty'}`, ws.zoomedPaneId && 'Pane zoomed', showIndex && digit && `Shortcut ${digit}`].filter(Boolean).join(' · ')

  const tab = (
    <div
      role="tab"
      aria-selected={active}
      aria-keyshortcuts="Delete Alt+Shift+ArrowUp Alt+Shift+ArrowDown"
      tabIndex={active ? 0 : -1}
      data-ws-id={ws.id}
      data-ws-index={index}
      data-active={active || undefined}
      data-color={session?.color ?? undefined}
      data-quick={quick || undefined}
      // The pointer hint is a Tooltip; screen readers still get it as the tab's description.
      aria-description={hint}
      // Arrow keys walk the tabs: the hint is for the pointer, so focus never opens it.
      onFocus={(e) => e.preventDefault()}
      onPointerDown={(e) => onPointerDown(e, ws)}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault()
          void requestCloseWorkspace(ws.id)
        }
      }}
      onClick={() => s.activateWs(ws.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          s.activateWs(ws.id)
        }
        if (e.key === 'Delete') {
          e.preventDefault()
          void requestCloseWorkspace(ws.id)
        }
        const direction = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
        if (direction || e.key === 'Home' || e.key === 'End') {
          e.preventDefault()
          if (direction && e.shiftKey && e.altKey) {
            s.moveWs(ws.id, index + direction)
            return
          }
          const rows = e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role=tab]')
          if (rows?.length) {
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (index + direction + rows.length) % rows.length
            rows[next]?.focus()
          }
        }
      }}
      className={cn(
        // A new connection slides 4 px and fades in on mount (useListMotion, on the --dur-base and --ease-out-quint tokens).
        'group relative z-[1] flex h-7 w-full shrink-0 cursor-default select-none items-center gap-2 rounded-md pl-3 pr-1 text-sm transition-colors duration-[var(--dur-fast)]',
        active ? 'font-medium text-fg' : 'text-fg-muted hover:bg-hover hover:text-fg active:bg-active',
        dragging && 'opacity-50'
      )}
    >
      {/* Aira is acting on a connection you are not looking at: the light runs along its row. On the
          current tab the light is in her panel instead (one light, one place). */}
      {aira && !active && (aira.phase === 'thinking' || aira.phase === 'working') && <Halo mode="run" />}
      <span aria-hidden className="flex w-4 shrink-0 items-center justify-center">
        {aira ? <AiraMark activity={aira} tooltip={false} /> : glyph && glyph !== 'unread' ? <StatusGlyph glyph={glyph} /> : finishedMs !== undefined ? <FinishDot ms={finishedMs} /> : glyph ? <StatusGlyph glyph={glyph} /> : focused && <StatusDot state={focused.state} />}
      </span>
      {/* The tooltip has the whole name. */}
      <span aria-hidden className="@container flex min-w-0 flex-1 items-baseline gap-2">
        {/* In the narrowest sidebar the name keeps the row; the tooltip has the place. */}
        {place ? <><RowName name={title} /><PlaceText place={place} className="@max-[7rem]:hidden" /></> : <DeviceName name={title} />}
      </span>
      <span className="sr-only">{title}</span>
      {/* Running ≠ startup on one of its sessions: a quiet warn ring, named in the row's tooltip. */}
      {unsaved && <UnsavedMark tip={false} />}
      {accent && <span aria-hidden className={cn('h-0.5 w-2.5 shrink-0 rounded-full', accent.bar)} />}
      {ws.zoomedPaneId && (
        <Tooltip label="Pane zoomed" shortcut={sc('pane.zoom')}>
          <Maximize2 aria-hidden className="size-3 shrink-0 text-fg-subtle" />
        </Tooltip>
      )}
      {/* P2-9: a split says what it is ("2 panes"); the members are in the row's tooltip, one per line. */}
      {paneCount > 1 && <span aria-hidden data-pane-count={paneCount} className="flex shrink-0 items-center gap-1 whitespace-nowrap text-2xs text-fg-subtle"><Columns2 className="size-3" />{paneCount} panes</span>}
      <span className="relative flex size-5 shrink-0 items-center justify-center">
        {showIndex && digit && <span aria-hidden className="text-xs tabular-nums text-fg-muted group-hover:invisible">{digit}</span>}
        {/* Delete and the context menu provide the keyboard equivalent of this pointer target. */}
        <Tooltip label={`Close ${title}`} shortcut={sc('tab.close')} side="right">
          <span
            aria-hidden
            data-tab-close
            onPointerDown={(e) => e.stopPropagation()}
            // The row's own hint stays closed while the pointer is on the close target.
            onPointerMove={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              void requestCloseWorkspace(ws.id)
            }}
            className={cn(
              'absolute inset-0 flex items-center justify-center rounded-sm text-fg-subtle transition-[opacity,background-color,color] duration-[var(--dur-fast)] hover:bg-hover hover:text-fg active:bg-active',
              'group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100',
              active && !showIndex ? 'opacity-100' : 'opacity-0'
            )}
          >
            <X className="size-3.5" />
          </span>
        </Tooltip>
      </span>
    </div>
  )
  const trigger = (
    <Tooltip label={hint} side="right">
      <CM.Trigger asChild>{tab}</CM.Trigger>
    </Tooltip>
  )
  const all = useUi((x) => x.workspaces)
  const others = all.filter((w) => w.id !== ws.id).map((w) => w.id)
  const below = all.slice(index + 1).map((w) => w.id)
  return (
    <CM.Root modal={false}>
      {trigger}
      <CM.Portal>
        <CM.Content {...menuSurface} className={menuContent}>
          {focused && (
            <>
              {quick && <ContextItem label={focused.title !== session?.name ? `Save as ${focused.title}…` : 'Save as session…'} onSelect={() => void saveQuickSession(focused.sessionId)} />}
              <ContextItem
                label="Rename…"
                onSelect={() =>
                  void askText('Rename tab', focused.title).then((t) => {
                    if (t?.trim()) s.updateTab({ tabId: focused.tabId, title: t.trim().slice(0, 120) })
                  })
                }
              />
              {!quick && session && <ContextItem label="Duplicate" keys={sc('session.duplicate')} onSelect={() => openAnother(session)} />}
              <ContextItem label="Reconnect" disabled={focused.state === 'connecting' || focused.state === 'reconnecting'} onSelect={() => reconnectTab(focused)} />
              <CM.Separator className={menuSeparator} />
              <ContextItem label="Set platform…" onSelect={() => openSetPlatform(focused.sessionId)} />
              <ContextItem label={windowSet ? 'Change window…' : 'Set a change window…'} onSelect={() => useChangeWindow.getState().edit(focused.tabId)} />
              {session?.protocol === 'ssh' && (
                <>
                  <ContextItem
                    label="Files (SFTP/SCP)…"
                    keys={sc('files.toggle')}
                    onSelect={() => {
                      s.activate(focused.tabId)
                      openFiles(focused.tabId)
                    }}
                  />
                  <ContextItem label="Port forwarding…" onSelect={() => openForwards(focused.tabId)} />
                </>
              )}
              <CM.Sub>
                <CM.SubTrigger className={menuItem} disabled={focused.state !== 'connected'}>
                  <MenuText label="XMODEM / YMODEM" />
                  <MenuChevron />
                </CM.SubTrigger>
                <CM.Portal>
                  <CM.SubContent {...menuSurface} className={menuContent} sideOffset={4}>
                    {MODEM_ENTRIES.filter((m) => m.direction === 'upload').map((m) => (
                      <ContextItem key={m.id} label={m.title} keys={sc(m.id)} onSelect={() => void startModem(focused.tabId, m)} />
                    ))}
                    <CM.Separator className={menuSeparator} />
                    {MODEM_ENTRIES.filter((m) => m.direction === 'download').map((m) => (
                      <ContextItem key={m.id} label={m.title} keys={sc(m.id)} onSelect={() => void startModem(focused.tabId, m)} />
                    ))}
                  </CM.SubContent>
                </CM.Portal>
              </CM.Sub>
              <ContextItem label="Run on many devices…" onSelect={() => useMulti.getState().show('run', { tabs: [focused.tabId] })} />
              <ContextItem label="Send to many devices…" onSelect={() => useMulti.getState().show('send', { tabs: [focused.tabId] })} />
              {!quick && (
                <>
                  <ContextItem label={!edited ? 'Back up config' : edited.moved ? 'Back up config at the new address' : 'Back up config with the edited settings'} onSelect={() => backupTab(focused.tabId)} />
                  <ContextItem label="Config backups…" onSelect={() => openBackups(focused.sessionId)} />
                </>
              )}
              <CM.Separator className={menuSeparator} />
            </>
          )}
          {all.length > 1 && <CM.Sub>
            <CM.SubTrigger className={menuItem}>
              <MenuText label="Move into split" />
              <MenuChevron />
            </CM.SubTrigger>
            <CM.Portal><CM.SubContent {...menuSurface} className={menuContent} sideOffset={4}>
              {all.filter((w) => w.id !== ws.id).map((w) => {
                const name = splitTitle(panes(w.root).map((p) => s.tabs.find((t) => t.tabId === p.tabId)?.title ?? '')) || 'Empty pane'
                return <ContextItem key={w.id} label={'Beside ' + name} onSelect={() => s.splitWorkspace(ws.id, w.focusedPaneId, 'row')} />
              })}
            </CM.SubContent></CM.Portal>
          </CM.Sub>}
          <ContextItem label="Close others" disabled={!others.length} onSelect={() => void requestCloseWorkspaces(others)} />
          <ContextItem label="Close tabs below" disabled={!below.length} onSelect={() => void requestCloseWorkspaces(below)} />
          {/* Closing a live session drops it: the one destructive entry. Delete on the tab does the same. */}
          <CM.Item className={cn(menuItem, menuDanger)} onSelect={() => void requestCloseWorkspace(ws.id)}>
            <MenuText label="Close tab" />
            <MenuShortcut keys={sc('tab.close') ?? 'Delete'} />
          </CM.Item>
        </CM.Content>
      </CM.Portal>
    </CM.Root>
  )
}

export function OpenConnections(): React.JSX.Element | null {
  const workspaces = useUi((s) => s.workspaces)
  const sessionCount = connectionCount(workspaces)
  const activeWsId = useUi((s) => s.activeWsId)
  const sidebarOpen = useUi((s) => s.sidebarOpen)
  const list = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; x0: number; y0: number; started: boolean } | null>(null)
  const suppressClick = useRef(false)
  const [dragView, setDragView] = useState<{ id: string; y?: number } | null>(null)
  // Jump digits show only while the jump modifier is held (Alt; ⌘ on macOS), like Linear and Arc.
  const [showIndex, setShowIndex] = useState(false)
  useEffect(() => {
    const jumpKey = isMac ? 'Meta' : 'Alt'
    // Shown after a 150 ms hold, so Alt+B / Alt+F line editing in the terminal never flashes digits.
    let timer: ReturnType<typeof setTimeout> | undefined
    const reset = () => {
      clearTimeout(timer)
      setShowIndex(false)
    }
    const down = (e: KeyboardEvent) => {
      if (e.key === jumpKey && !e.ctrlKey && !e.shiftKey && !e.repeat) timer = setTimeout(() => setShowIndex(true), 150)
      else if (e.key !== jumpKey && !/^\d$/.test(e.key)) clearTimeout(timer)
    }
    const up = (e: KeyboardEvent) => e.key === jumpKey && reset()
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', reset)
      clearTimeout(timer)
    }
  }, [])

  const keys = workspaces.map((ws) => ws.id).join('|')
  useListMotion(list, 'data-ws-id', keys)
  // Keep the active row in view. From layout offsets, not scrollIntoView: a row that just arrived is
  // still mid-slide (useListMotion), and its drawn box would leave it a few pixels short.
  useLayoutEffect(() => {
    const el = list.current
    const row = activeWsId && sidebarOpen ? el?.querySelector<HTMLElement>('[aria-selected=true]') : null
    if (!el || !row) return
    const top = row.offsetTop
    const bottom = top + row.offsetHeight
    if (top < el.scrollTop) el.scrollTop = top
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight
  }, [activeWsId, sidebarOpen, keys])

  useEffect(() => {
    const destination = (event: PointerEvent, id: string) => {
      const el = list.current
      if (!el) return null
      const rect = el.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return null
      const others = Array.from(el.querySelectorAll<HTMLElement>('[role=tab]')).filter((row) => row.dataset.wsId !== id)
      const before = others.findIndex((row) => {
        const box = row.getBoundingClientRect()
        return event.clientY < box.top + box.height / 2
      })
      if (before < 0) return { index: others.length, y: (others.at(-1)?.getBoundingClientRect().bottom ?? rect.top) - rect.top + el.scrollTop }
      return { index: before, y: others[before]!.getBoundingClientRect().top - rect.top + el.scrollTop }
    }
    const paneTarget = (event: PointerEvent) => {
      const pane = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-pane-id]')
      if (!pane) return null
      const rect = pane.getBoundingClientRect()
      const dir = (event.clientY - rect.top) / rect.height > .66 ? 'column' as const : 'row' as const
      return { pane, dir }
    }
    const clearTarget = () => document.querySelector('[data-split-target]')?.removeAttribute('data-split-target')
    const move = (e: PointerEvent) => {
      const d = drag.current
      if (!d) return
      if (!d.started && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_THRESHOLD) return
      d.started = true
      clearTarget()
      const dest = paneTarget(e)
      if (dest) dest.pane.dataset.splitTarget = dest.dir
      setDragView({ id: d.id, y: destination(e, d.id)?.y })
    }
    const up = (e: PointerEvent) => {
      const d = drag.current
      drag.current = null
      if (!d?.started) return
      suppressClick.current = true
      setTimeout(() => (suppressClick.current = false), 0)
      clearTarget()
      const dest = paneTarget(e)
      if (dest) useUi.getState().splitWorkspace(d.id, dest.pane.dataset.paneId!, dest.dir)
      else {
        const drop = destination(e, d.id)
        if (drop) useUi.getState().moveWs(d.id, drop.index)
      }
      setDragView(null)
    }
    const cancel = () => {
      clearTarget()
      drag.current = null
      setDragView(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [])

  const onPointerDown = (e: React.PointerEvent, ws: Workspace) => {
    if (e.button !== 0) return
    drag.current = { id: ws.id, x0: e.clientX, y0: e.clientY, started: false }
  }

  if (!workspaces.length) return null
  return (
    <div data-open-connections className="flex max-h-[40%] min-h-0 shrink-0 flex-col border-b border-line bg-surface pb-2">
      {/* No hairline under the title: the list belongs to it, and the section ends with one. */}
      <PanelHeader title={<h2 id="open-connections-title">Open connections</h2>} icon={<Cable />} className="border-b-0 pr-3">
        {/* Review F24: sessions, not tabs (a split tab holds two). */}
        <CountBadge n={sessionCount} />
      </PanelHeader>
      <div
        ref={list}
        role="tablist"
        aria-labelledby="open-connections-title"
        aria-orientation="vertical"
        data-show-index={showIndex || undefined}
        className="relative min-h-0 overflow-y-auto overscroll-contain px-1.5"
        onClickCapture={(e) => {
          if (suppressClick.current) {
            e.stopPropagation()
            e.preventDefault()
          }
        }}
      >
        {activeWsId && <SelectionIndicator kind="tab" value={activeWsId} items={keys} />}
        {workspaces.map((ws, index) => (
          <ConnectionRow key={ws.id} ws={ws} index={index} active={ws.id === activeWsId}
            dragging={dragView?.id === ws.id} showIndex={showIndex} onPointerDown={onPointerDown} />
        ))}
        {/* The drop line glides between gaps on the spring (transform only). */}
        {dragView?.y !== undefined && <span aria-hidden data-drop-line className="pointer-events-none absolute inset-x-2 top-0 z-10 h-px bg-accent transition-transform duration-[var(--dur-fast)] ease-[var(--ease-spring)]" style={{ transform: `translateY(${dragView.y}px)` }} />}
      </div>
    </div>
  )
}
