import { ChangePlanDialog } from '../ai/ChangePlanDialog'
import { ChangeWindowDialog } from '../terminal/ChangeWindowDialog'
import { PersonaDialog } from '../ai/PersonaDialog'
import { installMakeRoom, keepWidth, narrowestPane, shrinkToMin } from './make-room'
import { PersonaGallery } from '../ai/PersonaGallery'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Group, Panel, type GroupImperativeHandle, type PanelImperativeHandle } from 'react-resizable-panels'
import { reducedMotion } from '../../design/theme'
import { viewTransition } from '../../design/view-transition'
import { AiPanel } from '../ai/AiPanel'
import { leavePanel } from '../../design/Dialog'
import { CommandPalette } from '../palette/CommandPalette'
import { QuickConnect } from '../palette/QuickConnect'
import { BulkEditDialog } from '../sessions/BulkEditDialog'
import { SessionDialog } from '../sessions/SessionDialog'
import { SessionTree } from '../sessions/SessionTree'
import { SettingsDialog } from '../settings/SettingsDialog'
import { AuditDialog } from '../audit/AuditDialog'
import { FilesSplit } from '../files/FilesSplit'
import { DeviceSplit } from '../device/DeviceSplit'
import { ForwardsDialog } from '../forwards/ForwardsDialog'
import { TftpDialog } from '../tftp/TftpDialog'
import { TerminalArea } from '../terminal/TerminalArea'
import { PromptHost } from '../../lib/prompt'
import { TagsDialogHost } from '../sessions/TagsDialog'
import { ConfirmHost } from '../../lib/confirm'
import { dispatchKey, useKeymap } from '../../lib/actions'
import { useUi } from '../../store'
import { cn } from '../../design'
import { useToastObstacle } from '../../lib/toast-avoid'
import { Divider } from '../../design/Divider'
import { fitSidePanels, onPanelSizesReset, panelSize, savePanelSize, sidePanel } from '../../lib/panel-sizes'
import { installBuiltinActions } from '../actions/builtin'
import { ShortcutSheet } from '../actions/ShortcutSheet'
import { ButtonBar } from '../snippets/ButtonBar'
import { SnippetEditor } from '../snippets/SnippetEditor'
import { SnippetConfirmDialog, SnippetVarsDialog } from '../snippets/SnippetDialogs'
import { installLayoutActions } from '../layouts/actions'
import { installSnippetActions } from '../snippets/actions'
import { installMultiActions } from '../multi/actions'
import { installMultiCheckActions } from '../multicheck/actions'
import { MultiCheckDialog } from '../multicheck/MultiCheckDialog'
import { installExternalActions } from '../actions/external'
import { installActivity } from '../activity/actions'
import { MultiDialog } from '../multi/MultiDialog'
import { FleetView } from '../fleet/FleetView'
import { installFleetActions } from '../fleet/actions'
import { installAssistantActions } from '../ai/actions'
import { SessionSwitcher } from './SessionSwitcher'
import { StatusBar } from './StatusBar'
import { TitleBar } from './TitleBar'
import { OpenConnections } from './OpenConnections'
import { TabCycler } from './TabCycler'
import { BufferView } from '../a11y/BufferView'
import { LiveRegion, useScreenReaderOffer } from '../a11y/LiveRegion'
import { installA11yActions } from '../a11y/actions'
import { installMenuActions } from '../menu/actions'
import { OverridesDialog } from '../overrides/OverridesDialog'

/**
 * The gap between two panels is the divider: transparent, with a 2 px line in its middle on hover
 * (after 200 ms), while dragging and on keyboard focus. A wider hit area sits around it. Collapsed
 * panels take theirs to zero, so the window edge keeps a single gap.
 */
const handle = cn(
  'relative w-[var(--panel-gap)] bg-transparent focus-visible:bg-transparent',
  'before:absolute before:inset-y-0 before:-left-1 before:-right-1 before:content-[""]',
  'after:absolute after:inset-y-2 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:bg-transparent after:content-[""] after:transition-colors after:duration-[var(--dur-fast)]',
  'data-[separator=hover]:after:bg-accent/50 data-[separator=hover]:after:delay-200 data-[separator=active]:after:bg-accent data-[separator=active]:after:delay-0 data-[separator=active]:after:duration-0 focus-visible:after:bg-accent'
)

/** Opens a closed panel at its saved width (its default after a reset), not at the one it closed with. */
function openAt(p: PanelImperativeHandle | null, px: number): void {
  if (!p?.isCollapsed()) return
  p.expand()
  if (Math.abs(p.getSize().inPixels - px) > 1) p.resize(px)
}

export function AppShell(): React.JSX.Element {
  const { sidebarOpen, aiOpen } = useUi()
  const left = useRef<PanelImperativeHandle | null>(null)
  const right = useRef<PanelImperativeHandle | null>(null)
  const avoidToasts = useToastObstacle<HTMLElement>()
  const group = useRef<GroupImperativeHandle | null>(null)
  useScreenReaderOffer()

  // Keep panels in sync with store toggles (keyboard / palette / divider). Opening or closing is
  // one View Transition: the panel and the terminal area take their final sizes in one step (the
  // terminal refits once), the dock or sidebar slides in or out above, and the terminal's own image
  // stays live. `shown*` lags the store until the transition's update so the old state is captured.
  const [shownSidebar, setShownSidebar] = useState(sidebarOpen)
  const [shownAi, setShownAi] = useState(aiOpen)
  // Whether each panel is open as far as this component knows: set at once by our own transitions
  // and by a divider's collapse or expand (not on the next render, which can come after the next
  // key: Home then Enter on a divider). A late resize report of a move already counted is ignored.
  const shown = useRef({ sidebar: sidebarOpen, ai: aiOpen })
  const showSidebar = (open: boolean) => {
    shown.current.sidebar = open
    setShownSidebar(open)
  }
  const showAi = (open: boolean) => {
    shown.current.ai = open
    setShownAi(open)
  }
  // A divider (drag or key) collapsed or expanded a panel: the store follows the panel's live state.
  // Never the resize report itself: under load a report can arrive after the next key (Home then
  // Enter), and a stale "collapsed" would leave the toggle off on an open panel. A panel that agrees
  // with what this component last showed changes nothing, so a resize while our own open or close
  // transition plays (store already moved, panel not yet) cannot undo it.
  const syncFromPanel = (which: 'sidebar' | 'ai') => {
    const p = (which === 'sidebar' ? left : right).current
    if (!p) return
    const open = !p.isCollapsed()
    const key = which === 'sidebar' ? 'sidebarOpen' : 'aiOpen'
    if (open === shown.current[which] || open === useUi.getState()[key]) return
    shown.current[which] = open
    useUi.getState().set({ [key]: open })
  }
  useLayoutEffect(() => {
    if (sidebarOpen === shownSidebar) return
    // A divider already collapsed or expanded the panel: nothing left to animate.
    if (left.current && left.current.isCollapsed() === !sidebarOpen) return showSidebar(sidebarOpen)
    viewTransition('panels', () => {
      const open = useUi.getState().sidebarOpen
      showSidebar(open)
      const p = left.current
      if (open) openAt(p, panelSize('sidebar', 260, 180, 480))
      if (!open && p && !p.isCollapsed()) p.collapse()
    })
  }, [sidebarOpen, shownSidebar])
  useLayoutEffect(() => {
    if (aiOpen === shownAi) return
    // A divider already collapsed or expanded the panel: nothing left to animate.
    if (right.current && right.current.isCollapsed() === !aiOpen) return showAi(aiOpen)
    viewTransition('panels', () => {
      const open = useUi.getState().aiOpen
      showAi(open)
      const p = right.current
      if (open) openAt(p, panelSize('ai', 380, 300, 720))
      if (!open && p && !p.isCollapsed()) p.collapse()
    })
  }, [aiOpen, shownAi])
  // Closed with the keyboard inside (Mod+I from Aira's box, Mod+B from the search): the next command
  // typed went nowhere. Noted before the panel turns inert, which takes the focus away.
  const held = useRef<{ sidebar: boolean; ai: boolean }>({ sidebar: false, ai: false })
  useEffect(() => useUi.subscribe((now, was) => {
    const inside = (label: string) => !!document.activeElement?.closest(`aside[aria-label="${label}"]`)
    if (was.sidebarOpen && !now.sidebarOpen) held.current.sidebar = inside('Sessions')
    if (was.aiOpen && !now.aiOpen) held.current.ai = inside('Assistant')
  }), [])
  useEffect(() => {
    if (!sidebarOpen && !shownSidebar && held.current.sidebar) leavePanel(document.querySelector('aside[aria-label="Sessions"]'))
    if (!aiOpen && !shownAi && held.current.ai) leavePanel(document.querySelector('aside[aria-label="Assistant"]'))
    if (!sidebarOpen && !shownSidebar) held.current.sidebar = false
    if (!aiOpen && !shownAi) held.current.ai = false
  }, [sidebarOpen, shownSidebar, aiOpen, shownAi])
  // The first frame: a panel stored closed starts collapsed (no transition).
  useEffect(() => {
    if (!useUi.getState().sidebarOpen) left.current?.collapse()
    if (!useUi.getState().aiOpen) right.current?.collapse()
  }, [])
  // A panel opened on a narrow window: the sidebar makes room for the terminals (C11).
  useEffect(() => {
    // Like the device panel's: the saved width survives the squeeze (make-room.ts).
    shrinkToMin.ai = () => {
      if (!right.current || right.current.isCollapsed()) return
      const keep = panelSize('ai', 380, 300, 720)
      right.current.resize(300)
      setTimeout(() => savePanelSize('ai', keep, 300), 400)
    }
    keepWidth.ai = () => {
      // As the device panel's (DeviceSplit): a panel that had no room to open opens once it has.
      const px = right.current && !right.current.isCollapsed() ? right.current.getSize().inPixels : panelSize('ai', 380, 300, 720)
      return () => {
        const p = right.current
        if (!p || !useUi.getState().aiOpen) return
        if (p.isCollapsed()) p.expand()
        if (Math.abs(p.getSize().inPixels - px) > 1) p.resize(px)
      }
    }
    const off = installMakeRoom(narrowestPane)
    return () => { off(); shrinkToMin.ai = undefined; keepWidth.ai = undefined }
  }, [])
  // The window changed: side panels keep their width, or give way until the terminals have room.
  useEffect(() => {
    const el = document.querySelector('[role="main"]')
    if (!el) return
    const off = [sidePanel('sidebar', left, 260, 180, 480), sidePanel('ai', right, 380, 300, 720)]
    let width = el.clientWidth
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width || !el.clientWidth) return
      width = el.clientWidth
      fitSidePanels(width)
    })
    watch.observe(el)
    return () => { watch.disconnect(); off.forEach((f) => f()) }
  }, [])
  // Settings → Appearance → Panel sizes → Reset: side panels go back to their defaults, a closed one when it opens.
  useEffect(
    () =>
      onPanelSizesReset(() => {
        if (left.current && !left.current.isCollapsed()) left.current.resize(260)
        if (right.current && !right.current.isCollapsed()) right.current.resize(380)
      }),
    []
  )

  // Launch: on the first paint after app start the chrome settles in, staggered (styles/motion.css).
  // Once per launch: not on reload, never in e2e runs (specs expect everything visible at once),
  // never under reduced motion. A timer ends it; nothing waits for animationend.
  useLayoutEffect(() => {
    let launched = true
    try {
      launched = !!sessionStorage.getItem('hopline.launched')
      sessionStorage.setItem('hopline.launched', '1')
    } catch { /* no storage: no choreography */ }
    if (launched || window.netaira?.testMode || reducedMotion()) return
    const root = document.documentElement
    root.dataset.launch = ''
    const timer = setTimeout(() => delete root.dataset.launch, 480)
    return () => {
      clearTimeout(timer)
      delete root.dataset.launch
    }
  }, [])

  useEffect(() => {
    installBuiltinActions()
    installSnippetActions()
    installMultiActions()
    installMultiCheckActions()
    installFleetActions()
    installAssistantActions()
    installA11yActions()
    installMenuActions()
    installLayoutActions()
    // Command blocks and config backups declare their own lists; they join the registry here.
    installExternalActions()
    installActivity()
    void useKeymap.getState().load()
    // One capture-phase handler for every app shortcut (lib/actions); unbound keys reach the device.
    const onKey = (e: KeyboardEvent) => void dispatchKey(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  return (
    <div className="flex h-full flex-col bg-app">
      {/* Landmarks (axe region / landmark-one-main): title bar, sessions, terminals, assistant, status bar. */}
      <TitleBar />
      {/* The panels sit as inset cards on the app base, one gap from each other and the window edge. */}
      <div className="min-h-0 flex-1 px-[var(--panel-gap)] pt-[var(--panel-gap)]">
      <Group role="main" aria-label="Device workspace" orientation="horizontal" className="h-full" groupRef={group}>
        <Panel
          id="sidebar"
          // A side panel keeps its width when the window changes: the room goes to the terminals.
          groupResizeBehavior="preserve-pixel-size"
          panelRef={left}
          defaultSize={panelSize('sidebar', 260, 180, 480)}
          minSize={180}
          maxSize={480}
          collapsible
          collapsedSize={0}
          // The panel clips; its own contents scroll (a scrollable wrapper with nothing to focus fails axe).
          style={{ overflow: 'hidden' }}
          onResize={(size) => {
            savePanelSize('sidebar', size.inPixels, 180)
            syncFromPanel('sidebar')
          }}
        >
          {/* Collapsed to zero width, its contents stay mounted: inert keeps Tab and screen readers out. */}
          <aside
            role="region"
            aria-label="Sessions"
            data-open={sidebarOpen || shownSidebar}
            data-shown={shownSidebar}
            className="side-dock panel-card flex h-full flex-col bg-surface"
            inert={!(sidebarOpen || shownSidebar)}
          >
            <OpenConnections />
            <div data-saved-sessions className="min-h-0 flex-1"><SessionTree /></div>
          </aside>
        </Panel>
        {/* A collapsed panel leaves no hairline at the window edge. */}
        <Divider label="Resize session sidebar" group={group} before="sidebar" after="main" horizontal collapsible={left} panel={left} onCollapsedChange={() => syncFromPanel('sidebar')} className={cn(handle, !shownSidebar && 'w-0')} />
        <Panel id="main" minSize={360} style={{ overflow: 'hidden' }}>
          <section aria-label="Terminals" data-vt-main="" className="panel-card flex h-full flex-col bg-term">
            <h1 className="sr-only">Netaira</h1>
            <LiveRegion />
            <ButtonBar />
            <div className="min-h-0 flex-1">
              <FilesSplit>
                <DeviceSplit>
                  <TerminalArea />
                </DeviceSplit>
              </FilesSplit>
            </div>
          </section>
        </Panel>
        <Divider label="Resize assistant panel" group={group} before="main" after="ai" horizontal collapsible={right} panel={right} onCollapsedChange={() => syncFromPanel('ai')} panelSide="after" className={cn(handle, !shownAi && 'w-0')} />
        <Panel
          id="ai"
          groupResizeBehavior="preserve-pixel-size"
          panelRef={right}
          defaultSize={panelSize('ai', 380, 300, 720)}
          minSize={300}
          maxSize={720}
          collapsible
          collapsedSize={0}
          style={{ overflow: 'hidden' }}
          onResize={(size) => {
            savePanelSize('ai', size.inPixels, 300)
            syncFromPanel('ai')
          }}
        >
          {/* Toasts stay off Aira's panel (her composer and card actions): they sit beside it (lib/toast-avoid). */}
          <aside ref={avoidToasts} role="region" aria-label="Assistant" data-open={aiOpen || shownAi} data-shown={shownAi} className="assistant-dock panel-card h-full bg-surface" inert={!(aiOpen || shownAi)}>
            <AiPanel shown={shownAi} />
          </aside>
        </Panel>
      </Group>
      </div>
      <footer data-statusbar="" className="shrink-0">
        <StatusBar />
      </footer>
      <CommandPalette />
      <SessionDialog />
      <BulkEditDialog />
      <ChangePlanDialog />
      <ChangeWindowDialog />
      <QuickConnect />
      <SettingsDialog />
      <AuditDialog />
      <ForwardsDialog />
      <TftpDialog />
      <SessionSwitcher />
      <TabCycler />
      <ShortcutSheet />
      <SnippetEditor />
      <SnippetVarsDialog />
      <SnippetConfirmDialog />
      <MultiDialog />
      <MultiCheckDialog />
      <FleetView />
      <BufferView />
      <PromptHost />
      <TagsDialogHost />
      <OverridesDialog />
      <PersonaGallery />
      <PersonaDialog />
      <ConfirmHost />
    </div>
  )
}
