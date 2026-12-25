import { useEffect, useRef, type ReactNode } from 'react'
import { Group, Panel, type GroupImperativeHandle, type PanelImperativeHandle } from 'react-resizable-panels'
import { Divider } from '../../design/Divider'
import { panelSize, savePanelSize, sidePanel } from '../../lib/panel-sizes'
import { DevicePanel } from './DevicePanel'
import { useUi } from '../../store'
import { forgetTab, useDevice } from './store'
import { keepWidth, shrinkToMin } from '../layout/make-room'

const handle =
  'relative w-px bg-line transition-colors duration-[var(--dur-fast)] data-[separator=hover]:bg-accent/50 data-[separator=hover]:delay-200 data-[separator=active]:bg-accent data-[separator=active]:delay-0 data-[separator=active]:duration-0 before:absolute before:inset-y-0 before:-left-1 before:-right-1 before:content-[""]'

/** The terminals with the device panel (neighbors, change check) docked on their right, collapsed until opened. */
export function DeviceSplit({ children }: { children: ReactNode }): React.JSX.Element {
  const open = useDevice((s) => s.open)
  const ref = useRef<PanelImperativeHandle | null>(null)
  const group = useRef<GroupImperativeHandle | null>(null)
  useEffect(() => sidePanel('device', ref, 360, 264, 640), [])
  // A closed tab's readings go with it (main keeps a before snapshot by session until Netaira quits).
  useEffect(() => useUi.subscribe((cur, prev) => {
    if (cur.tabs === prev.tabs) return
    for (const t of prev.tabs) if (!cur.tabs.some((x) => x.tabId === t.tabId)) forgetTab(t.tabId)
  }), [])
  useEffect(() => {
    // An automatic squeeze for this window, not a new preference: the saved width comes back after
    // the resize reports have landed, so a wider window opens the panel at your size again.
    shrinkToMin.device = () => {
      if (!ref.current || ref.current.isCollapsed()) return
      const keep = panelSize('device', 360, 264, 640)
      ref.current.resize(264)
      setTimeout(() => savePanelSize('device', keep, 264), 400)
    }
    keepWidth.device = () => {
      // Opened without room for its minimum (the other panel and the sessions took it), the panel
      // stayed collapsed while the store says open: once the room is back, it opens at its width.
      const px = ref.current && !ref.current.isCollapsed() ? ref.current.getSize().inPixels : panelSize('device', 360, 264, 640)
      return () => {
        const p = ref.current
        if (!p || !useDevice.getState().open) return
        if (p.isCollapsed()) p.expand()
        if (Math.abs(p.getSize().inPixels - px) > 1) p.resize(px)
      }
    }
    return () => { shrinkToMin.device = undefined; keepWidth.device = undefined }
  }, [])
  useEffect(() => {
    const p = ref.current
    if (!p) return
    if (open && p.isCollapsed()) {
      p.expand()
      const want = panelSize('device', 360, 264, 640)
      if (p.getSize().inPixels < 264 || want !== 360) p.resize(want)
    }
    if (!open && !p.isCollapsed()) p.collapse()
  }, [open])
  return (
    <Group orientation="horizontal" className="h-full" groupRef={group}>
      <Panel id="terminal-column" minSize={160} style={{ overflow: 'hidden' }}>
        <div data-terminal-column="" className="h-full">{children}</div>
      </Panel>
      <Divider label="Resize device panel" group={group} before="terminal-column" after="device" horizontal collapsible={ref} panel={ref} panelSide="after" className={open ? handle : 'pointer-events-none w-0'} disabled={!open} />
      <Panel
        groupResizeBehavior="preserve-pixel-size"
        id="device"
        panelRef={ref}
        defaultSize={0}
        minSize={264}
        maxSize={640}
        collapsible
        collapsedSize={0}
        style={{ overflow: 'hidden' }}
        onResize={(size) => {
          savePanelSize('device', size.inPixels, 264)
          const isOpen = size.inPixels > 0
          if (isOpen !== useDevice.getState().open) useDevice.setState({ open: isOpen })
        }}
      >
        {open && <DevicePanel />}
      </Panel>
    </Group>
  )
}
