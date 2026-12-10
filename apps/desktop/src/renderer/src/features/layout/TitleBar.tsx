import { Columns2, Copy, Minus, PanelLeft, PanelRight, Rows2, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FrameState } from '@shared/types'
import { Button, cn, Halo, Tooltip } from '../../design'
import { useAiraActivity } from '../ai/useAiraState'
import { isMac } from '../../lib/keys'
import { useShortcutMap } from '../../lib/actions'
import { useUi } from '../../store'
import { INLINE_MENUS_MIN_WIDTH, MenuBar } from '../menu/MenuBar'
import { NewMenuButton } from './NewMenu'
import { GlassButtonGroupItem } from '../../components/liquid-glass'
import { useMakeRoomNotice } from './make-room'

export function TitleBar(): React.JSX.Element {
  const sc = useShortcutMap()
  const hasWs = useUi((s) => s.workspaces.length > 0)
  const sidebarOpen = useUi((x) => x.sidebarOpen)
  const roomNotice = useMakeRoomNotice((x) => x.shown)
  // After the chip goes, a dot on the toggle still says the sessions were moved aside, not closed.
  const roomAside = useMakeRoomNotice((x) => x.aside) && !sidebarOpen && !roomNotice
  const aiOpen = useUi((x) => x.aiOpen)
  // Aira finishes on this tab while her panel is closed: one lap of light on the button that opens it.
  const activeTabId = useUi((u) => u.activeTabId)
  const activity = useAiraActivity(activeTabId ? [activeTabId] : [])
  const busy = useRef(false)
  const [lap, setLap] = useState(0)
  useEffect(() => {
    if (busy.current && !activity && !aiOpen) setLap((n) => n + 1)
    busy.current = !!activity
  }, [activity, aiOpen])
  const frame = useFrame()
  const mac = frame ? frame.platform === 'darwin' : isMac
  const wide = useWide(INLINE_MENUS_MIN_WIDTH)
  // One 28 px square for every title-bar icon button (Button ghost: hover fill, press fill).
  const iconBtn = 'size-7 rounded-md text-fg-subtle [-webkit-app-region:no-drag]'
  return (
    <header
      data-titlebar=""
      // Empty title-bar space drags the window. Controls opt out.
      className="relative flex h-[var(--titlebar-h)] shrink-0 select-none items-stretch bg-app [-webkit-app-region:drag]"
      // Double-click on empty bar space maximises. Windows and macOS do it themselves (the page never
      // sees that double-click); Linux window managers may not, so it is done here there.
      onDoubleClick={(e) => {
        if (frame?.platform !== 'linux') return
        if ((e.target as HTMLElement).closest('button,[role=menuitem],[role=menubar]')) return
        void window.netaira.frame.toggleMaximize()
      }}
    >
      {/* macOS: room for the native traffic lights (gone in full screen). */}
      {mac && !frame?.fullScreen && <span aria-hidden className="w-[76px] shrink-0" />}
      {/* Windows and Linux: the in-app menu bar (macOS has the native one). */}
      {frame && !mac && <MenuBar compact={!wide} />}
      <div className="relative flex shrink-0 items-center px-1.5">
        <Tooltip label={sidebarOpen ? 'Hide sessions' : roomAside ? 'Show sessions · hidden to make room' : 'Show sessions'} shortcut={sc('view.sidebar')}>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle session sidebar"
            aria-controls="sidebar"
            aria-pressed={sidebarOpen}
            aria-description={roomAside ? 'Hidden to make room' : undefined}
            className={cn(iconBtn, 'relative', sidebarOpen && 'text-fg')}
            onClick={() => useUi.getState().set({ sidebarOpen: !sidebarOpen })}
          >
            <PanelLeft />
            {roomAside && <span aria-hidden data-room-aside className="pointer-events-none absolute right-1 top-1 size-1.5 rounded-full bg-accent" />}
          </Button>
        </Tooltip>
        {/* Opening a panel hid the sessions to make room (make-room.ts): said here, beside the
            toggle that brings them back, never over the terminal. Gone after 6 s or once they are back. */}
        {roomNotice && !sidebarOpen && (
          <span role="status" data-make-room-chip className="ml-1 flex h-6 items-center gap-1.5 rounded-md bg-raised pl-2 pr-0.5 text-xs text-fg-muted ring-1 ring-inset ring-line animate-fade-in [-webkit-app-region:no-drag]">
            Sessions hidden
            <button type="button" className="h-5 rounded-sm px-1.5 font-medium text-accent hover:bg-hover" onClick={() => useUi.getState().set({ sidebarOpen: true })}>
              Show
            </button>
          </span>
        )}
      </div>
      <div data-titlebar-drag className="min-w-0 flex-1" />
      <div className="relative flex shrink-0 items-center gap-2 px-1.5">
        <NewMenuButton
          before={hasWs && (
            <>
              <Tooltip label="Split right" shortcut={sc('pane.splitRight')}>
                <GlassButtonGroupItem aria-label="Split right" className="px-0" onClick={() => useUi.getState().split('row')}>
                  <Columns2 />
                </GlassButtonGroupItem>
              </Tooltip>
              <Tooltip label="Split down" shortcut={sc('pane.splitDown')}>
                <GlassButtonGroupItem aria-label="Split down" className="px-0" onClick={() => useUi.getState().split('column')}>
                  <Rows2 />
                </GlassButtonGroupItem>
              </Tooltip>
            </>
          )}
        />
        <Tooltip label={aiOpen ? 'Hide Aira' : 'Show Aira'} shortcut={sc('ai.toggle')}>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Toggle Aira"
            aria-controls="ai"
            aria-pressed={aiOpen}
            className={cn('relative h-7 gap-1.5 rounded-md px-2 [-webkit-app-region:no-drag]', aiOpen && 'bg-active text-fg')}
            onClick={() => useUi.getState().set({ aiOpen: !aiOpen })}
          >
            {lap > 0 && !aiOpen && <Halo key={lap} mode="once" />}
            {/* P2-12: one name for her everywhere (menu, panel, palette). */}
            <PanelRight /> Aira
          </Button>
        </Tooltip>
      </div>
      {!mac && frame && <WindowControls maximized={frame.maximized} />}
    </header>
  )
}

/** The window is at least `px` wide (inline menus or the compact ≡ button). */
function useWide(px: number): boolean {
  const q = `(min-width: ${px}px)`
  const [wide, setWide] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const m = matchMedia(q)
    const on = () => setWide(m.matches)
    // Read it again here: a resize between the first render and this effect (after paint) fires a
    // change event nobody hears, and the bar would stay compact at full width (e2e: the hidden
    // window is sized to 1440 at ready-to-show, right in that gap).
    on()
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [q])
  return wide
}

/** The frame's platform and maximised / full-screen state (null until main answers). */
function useFrame(): FrameState | null {
  const [s, setS] = useState<FrameState | null>(null)
  useEffect(() => {
    const f = window.netaira.frame
    if (!f) return
    void f.state().then(setS)
    return f.onState(setS)
  }, [])
  return s
}

/** Windows and Linux: minimal minimise / maximise / close at the right end of the title bar. */
function WindowControls({ maximized }: { maximized: boolean }): React.JSX.Element {
  const btn =
    // Colour-only press feedback, like the native caption buttons (no scale).
    'relative flex h-full w-11 items-center justify-center text-fg-subtle outline-none transition-colors duration-[var(--dur-fast)] [-webkit-app-region:no-drag] hover:bg-hover hover:text-fg active:bg-active [&_svg]:size-3.5'
  return (
    <div className="flex shrink-0 items-stretch" role="group" aria-label="Window">
      <button type="button" tabIndex={-1} aria-label="Minimize" className={btn} onClick={() => void window.netaira.frame.minimize()}>
        <Minus />
      </button>
      <button type="button" tabIndex={-1} aria-label={maximized ? 'Restore' : 'Maximize'} className={btn} onClick={() => void window.netaira.frame.toggleMaximize()}>
        {maximized ? <Copy className="-scale-x-100" /> : <Square className="size-3!" />}
      </button>
      {/* danger-fg on the danger fill: white on dark red in light themes, near-black on light red in dark ones. */}
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close window"
        className={cn(btn, 'hover:bg-danger hover:text-danger-fg active:bg-danger/85 active:text-danger-fg')}
        onClick={() => void window.netaira.frame.close()}
      >
        <X />
      </button>
    </div>
  )
}
