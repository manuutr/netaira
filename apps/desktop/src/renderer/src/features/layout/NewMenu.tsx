import { ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { NEW_MENU_DEFAULT, type NewMenuItem, type NewMenuPrefs } from '@shared/ux'
import { Button, Dialog, Kbd, MenuShortcut, Tooltip, cn } from '../../design'
import { GlassButtonGroup, GlassButtonGroupItem } from '../../components/liquid-glass'
import { GlassDropdownMenu, GlassDropdownMenuContent, GlassDropdownMenuItem, GlassDropdownMenuSeparator, GlassDropdownMenuTrigger } from '../../components/liquid-glass/glass-dropdown-menu'
import { kbdLabel } from '../../design/Kbd'
import { glassEscape } from '../../design/glass-escape'
import { isMac } from '../../lib/keys'
import { getAction, runAction, useActionsVersion, useShortcutMap } from '../../lib/actions'
import { notifyError } from '../../lib/connect'

/** What each item is called in the "+" menu (the palette keeps the action's own, longer title). */
export const NEW_MENU_LABELS: Record<NewMenuItem, string> = {
  'session.new': 'New session…',
  'session.quickConnect': 'Quick connect…',
  'session.newSerial': 'Serial console…',
  'app.lab': 'Lab device',
  'fleet.investigate': 'Fleet investigation…',
  'packets.open': 'Packet capture…',
  'layout.open': 'Open layout…',
  'ai.scope.workspace': 'Workspace chat'
}

interface NewMenuState {
  prefs: NewMenuPrefs
  customizing: boolean
  load: () => Promise<void>
  /** Save in main (validated and normalised there); the menu shows what main kept. */
  save: (next: NewMenuPrefs) => Promise<void>
}

export const useNewMenu = create<NewMenuState>((set, get) => ({
  prefs: NEW_MENU_DEFAULT,
  customizing: false,
  load: async () => {
    try {
      set({ prefs: await window.netaira.ux.newMenu.get() })
    } catch {
      /* keep the default menu */
    }
  },
  save: async (next) => {
    const before = get().prefs
    set({ prefs: next })
    try {
      set({ prefs: await window.netaira.ux.newMenu.set(next) })
    } catch (e) {
      set({ prefs: before })
      notifyError('Could not save the menu', e)
    }
  }
}))

/** Items this build can run (the lab exists only in builds that bundle the simulator). */
const runnable = (id: NewMenuItem) => !!getAction(id)

/** Review F28: at most this many three-modifier chords (Ctrl+Shift+Alt+… off macOS) in the "+" menu. */
export const MAX_LONG_CHORDS = 2

/**
 * The shortcut shown beside each "+" item: every short chord, and only the first MAX_LONG_CHORDS
 * long ones in menu order (the rest stay in the palette, tooltips and Settings › Keyboard). Nothing
 * is rebound; this only keeps the menu readable.
 */
export function menuHints(ids: readonly NewMenuItem[], sc: (id: string) => string | undefined, mac = isMac): Map<NewMenuItem, string | undefined> {
  let long = 0
  return new Map(
    ids.map((id) => {
      const keys = sc(id)
      const isLong = !!keys && kbdLabel(keys, mac).split('+').length >= 4
      return [id, isLong && ++long > MAX_LONG_CHORDS ? undefined : keys]
    })
  )
}

/**
 * The title bar's actions as one body of glass (`before`: the split buttons, when a workspace is
 * open), ending in "+": start a session, a connection, an investigation, a capture or a chat. The
 * menu swells out of the whole group (Liquid Glass: Share, Open).
 */
export function NewMenuButton({ before }: { before?: React.ReactNode }): React.JSX.Element {
  useActionsVersion()
  const sc = useShortcutMap()
  const prefs = useNewMenu((s) => s.prefs)
  useEffect(() => void useNewMenu.getState().load(), [])
  const shown = prefs.order.filter((id) => runnable(id) && !prefs.hidden.includes(id))
  const hints = menuHints(shown, sc)
  // The tooltip steps aside while the menu is out: an open tooltip would take its Escape.
  const [open, setOpen] = useState(false)
  const escape = glassEscape(() => setOpen(false))
  return (
    <>
      <GlassDropdownMenu open={open} onOpenChange={setOpen}>
        <GlassButtonGroup aria-label="Workspace" size="sm" className="bg-raised text-fg [-webkit-app-region:no-drag]">
          {before}
          <Tooltip label="New" shortcut={sc('session.new')} disabled={open}>
            <GlassDropdownMenuTrigger asChild>
              <GlassButtonGroupItem aria-label="New" className="px-0" onKeyDown={escape}>
                <Plus />
              </GlassButtonGroupItem>
            </GlassDropdownMenuTrigger>
          </Tooltip>
        </GlassButtonGroup>
        <GlassDropdownMenuContent align="end" aria-label="New" onKeyDown={escape}>
          {shown.map((id) => (
            <GlassDropdownMenuItem key={id} data-new-item={id} onSelect={() => void runAction(id)}>
              <span className="min-w-0 flex-1 truncate">{NEW_MENU_LABELS[id]}</span>
              <MenuShortcut keys={hints.get(id)} />
            </GlassDropdownMenuItem>
          ))}
          {shown.length > 0 && <GlassDropdownMenuSeparator />}
          <GlassDropdownMenuItem onSelect={() => useNewMenu.setState({ customizing: true })}>
            Customize this menu…
          </GlassDropdownMenuItem>
        </GlassDropdownMenuContent>
      </GlassDropdownMenu>
      <CustomizeNewMenu />
    </>
  )
}

/** Reorder and hide the "+" items. Changes save as they are made; hidden items stay in the palette. */
function CustomizeNewMenu(): React.JSX.Element {
  const sc = useShortcutMap()
  const { prefs, customizing, save } = useNewMenu()
  const items = prefs.order.filter(runnable)
  const move = (id: NewMenuItem, by: -1 | 1) => {
    const order = [...prefs.order]
    const from = order.indexOf(id)
    // Step over items this build does not show (the lab), so one press always moves a visible row.
    let to = from + by
    while (to >= 0 && to < order.length && !runnable(order[to]!)) to += by
    if (to < 0 || to >= order.length) return
    order.splice(from, 1)
    order.splice(to, 0, id)
    void save({ ...prefs, order }).then(() => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-customize-item="${id}"] input`)?.focus()))
  }
  const toggle = (id: NewMenuItem, on: boolean) => void save({ ...prefs, hidden: on ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id] })
  const changed = JSON.stringify(prefs) !== JSON.stringify(NEW_MENU_DEFAULT)
  return (
    <Dialog
      open={customizing}
      onOpenChange={(o) => useNewMenu.setState({ customizing: o })}
      title="Customize the + menu"
      description="Hidden items stay in the command palette."
      className="max-w-md"
      footer={
        <>
          <Button size="sm" variant="ghost" className="mr-auto" disabled={!changed} onClick={() => void save(NEW_MENU_DEFAULT)}>
            Reset
          </Button>
          <Button size="sm" variant="primary" onClick={() => useNewMenu.setState({ customizing: false })}>
            Done
          </Button>
        </>
      }
    >
      <ul aria-label="Menu items" className="-mx-1">
        {items.map((id, i) => {
          const on = !prefs.hidden.includes(id)
          const keys = sc(id)
          return (
            <li
              key={id}
              data-customize-item={id}
              className="group flex h-8 items-center gap-2 rounded-md px-1 hover:bg-hover"
              onKeyDown={(e) => {
                if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                e.preventDefault()
                move(id, e.key === 'ArrowUp' ? -1 : 1)
              }}
            >
              <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                <input type="checkbox" checked={on} onChange={(e) => toggle(id, e.target.checked)} className="size-3.5 accent-[var(--color-accent)]" />
                <span className={cn('truncate', on ? 'text-fg' : 'text-fg-subtle')}>{NEW_MENU_LABELS[id].replace(/…$/, '')}</span>
              </label>
              {keys && <Kbd keys={keys} />}
              <Button variant="ghost" size="icon-sm" aria-label={`Move ${NEW_MENU_LABELS[id].replace(/…$/, '')} up`} disabled={i === 0} onClick={() => move(id, -1)}>
                <ArrowUp />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label={`Move ${NEW_MENU_LABELS[id].replace(/…$/, '')} down`} disabled={i === items.length - 1} onClick={() => move(id, 1)}>
                <ArrowDown />
              </Button>
            </li>
          )
        })}
      </ul>
      <p className="mt-2 text-2xs text-fg-subtle">
        <Kbd keys="Alt+ArrowUp" /> and <Kbd keys="Alt+ArrowDown" /> move the focused item.
      </p>
    </Dialog>
  )
}
