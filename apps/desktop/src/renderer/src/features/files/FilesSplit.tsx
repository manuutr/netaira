import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { Group, Panel, type GroupImperativeHandle, type PanelImperativeHandle } from 'react-resizable-panels'
import { Divider } from '../../design/Divider'
import { onPanelSizesReset, panelSize, savePanelSize, whenMoved } from '../../lib/panel-sizes'
import { activeTab, sessionById, useUi } from '../../store'
import { FilesPanel } from './FilesPanel'
import { closeFiles, focusTerminal, useFiles } from './store'

const handle =
  'relative h-px bg-line transition-colors duration-[var(--dur-fast)] data-[separator=hover]:bg-accent/50 data-[separator=hover]:delay-200 data-[separator=active]:bg-accent data-[separator=active]:delay-0 data-[separator=active]:duration-0 before:absolute before:inset-x-0 before:-top-1 before:-bottom-1 before:content-[""]'

/** The height the terminals always keep. */
const TERMINALS_MIN = 160

/** The terminal area with the files panel below it (collapsed until opened from the tab menu). */
export function FilesSplit({ children }: { children: ReactNode }): React.JSX.Element {
  const open = useFiles((s) => s.open)
  const ref = useRef<PanelImperativeHandle | null>(null)
  const group = useRef<GroupImperativeHandle | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  /** The height chosen for it, or what fits: when it opens, when the window changes, after a reset. */
  const fit = useCallback(() => {
    const p = ref.current
    if (!p || p.isCollapsed() || !box.current) return
    const room = box.current.clientHeight - TERMINALS_MIN - 1
    const want = Math.max(180, Math.min(panelSize('files', 300, 180, 640), room))
    if (Math.abs(p.getSize().inPixels - want) > 1) p.resize(want)
  }, [])
  /** Keys whose new height cannot be read yet, and a fit that waits for them: it would undo them. */
  const keyed = useRef<{ now: number; fit: boolean; from: number | null }>({ now: 0, fit: false, from: null })
  // Only a height someone sets is remembered: not what a small window leaves, nor a key that had no room.
  const saveKeyed = (from: number) => {
    const k = keyed.current
    k.now++
    const px = () => ref.current?.getSize().inPixels ?? 0
    k.from ??= from
    whenMoved(px, from, () => box.current?.clientHeight ?? 0, (moved) => {
      if (!--k.now) k.from = null
      if (moved) savePanelSize('files', px(), 180)
      if (k.now || !k.fit) return
      k.fit = false
      fit()
    })
  }
  /** The height remembered when the divider was taken. */
  const taken = useRef(300)
  /** Closed by the drag still going on (its divider is disabled then, and no longer reads as held). */
  const draggedShut = useRef(false)
  const held = () => !!box.current?.querySelector(':scope > [data-separator="active"]')
  useEffect(() => {
    const el = box.current!
    let due = 0
    let seen = el.clientHeight
    const take = () => { taken.current = panelSize('files', 300, 180, 640) }
    el.addEventListener('pointerdown', take, true)
    const drop = () => { draggedShut.current = false }
    for (const t of ['pointerup', 'pointercancel', 'blur'] as const) window.addEventListener(t, drop)
    const watch = new ResizeObserver(() => {
      if (el.clientHeight === seen) return
      seen = el.clientHeight
      cancelAnimationFrame(due)
      due = requestAnimationFrame(() => {
        if (held()) return
        if (keyed.current.now) keyed.current.fit = true
        else fit()
      })
    })
    watch.observe(el)
    const off = onPanelSizesReset(fit)
    return () => { for (const t of ['pointerup', 'pointercancel', 'blur'] as const) window.removeEventListener(t, drop); el.removeEventListener('pointerdown', take, true); watch.disconnect(); cancelAnimationFrame(due); off() }
  }, [fit])
  useEffect(() => useUi.subscribe((current, previous) => {
    if (!current.settings?.filesOnConnect || current.tabs === previous.tabs) return
    const tab = activeTab(current)
    if (tab?.state === 'connected' && previous.tabs.find((t) => t.tabId === tab.tabId)?.state !== 'connected' && sessionById(current, tab.sessionId)?.protocol === 'ssh') {
      useFiles.setState({ open: true, wantFocus: false })
    }
  }), [])
  // A resize notification can lag a key press, or be coalesced with the resize before it.
  // The closed divider is disabled: only an explicit open request, or the drag that closed it, reopens Files.
  const syncCollapse = () => {
    if (ref.current?.isCollapsed() && useFiles.getState().open) closeFiles()
  }
  useLayoutEffect(() => {
    const p = ref.current
    if (!p) return
    if (open && p.isCollapsed()) {
      p.expand()
      fit()
    }
    if (!open && !p.isCollapsed()) p.collapse()
  }, [open, fit])
  return (
    <Group orientation="vertical" className="h-full" groupRef={group} elementRef={box}>
      <Panel id="terminals" minSize={TERMINALS_MIN} style={{ overflow: 'hidden' }}>
        {children}
      </Panel>
      {/* Closed: no handle to grab (the panel opens from the tab menu). */}
      <Divider
        label="Resize files panel"
        group={group}
        before="terminals"
        after="files"
        horizontal={false}
        collapsible={ref}
        panel={ref}
        panelSide="after"
        className={open ? handle : 'pointer-events-none h-0'}
        disabled={!open}
        onKeyed={(toggled, from) => {
          if (!toggled) return saveKeyed(from)
          // Closed before the key ahead of it was saved: the height it left is `from`.
          const start = keyed.current.from
          if (start !== null && Math.abs(from - start) > 1) savePanelSize('files', from, 180)
        }}
        onCollapsedChange={() => {
          syncCollapse()
          if (!useFiles.getState().open) focusTerminal()
        }}
      />
      <Panel
        id="files"
        panelRef={ref}
        defaultSize={0}
        minSize={180}
        maxSize={640}
        groupResizeBehavior="preserve-pixel-size"
        collapsible
        collapsedSize={0}
        style={{ overflow: 'hidden' }}
        onResize={(size) => {
          // Dragged closed: the heights passed on the way down are not the one to open at.
          if (held()) savePanelSize('files', size.inPixels || taken.current, 180)
          if (size.inPixels === 0 && held()) draggedShut.current = true
          if (size.inPixels === 0 && open) syncCollapse()
          if (size.inPixels === 0 || useFiles.getState().open) return
          // Dragged closed and out again without letting go.
          if (draggedShut.current) useFiles.setState({ open: true, wantFocus: false })
          // Height given to it while closed (the window grew back, or a drag went on after its button): none.
          else requestAnimationFrame(() => { if (!useFiles.getState().open) ref.current?.collapse() })
        }}
      >
        {open && <FilesPanel />}
      </Panel>
    </Group>
  )
}
