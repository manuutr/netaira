import { ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight, FileClock, FolderOpen, Eye, GitCompareArrows, LocateFixed, Network, NotebookPen, Server, SquareTerminal } from 'lucide-react'
import { registerActions } from '../../lib/actions'
import { BACKUP_ACTIONS } from '../backups/actions'
import { activeBlocks, BLOCK_ACTIONS } from '../blocks/actions'
import { closeFiles, openFiles, useFiles } from '../files/store'
import { closeDevice, openDevice, useDevice } from '../device/store'
import { openForwards } from '../forwards/ForwardsDialog'
import { openTftp, stopTftp, tftpRunning } from '../tftp/TftpDialog'
import { useTrust } from '../trust/store'
import { toast } from '../../lib/notify'
import { MODEM_ENTRIES, modemTab, startModem } from '../files/modem'
import { sessionById, useUi } from '../../store'

/** The active tab, when it is an SSH session (files and forwarding need SSH). */
const sshTab = (): string | null => {
  const ui = useUi.getState()
  const t = ui.tabs.find((x) => x.tabId === ui.activeTabId)
  const s = t && sessionById(ui, t.sessionId)
  return t && s?.protocol === 'ssh' ? t.tabId : null
}

/** The active tab, when it is connected (live reads need a prompt). */
const liveTab = (): string | null => {
  const ui = useUi.getState()
  const t = ui.tabs.find((x) => x.tabId === ui.activeTabId)
  return t?.state === 'connected' ? t.tabId : null
}

/**
 * Actions other features declare in their own lists (config backups, command blocks, files and
 * port forwarding), moved into
 * the registry as they are: the palette lists them, the shortcut sheet and Settings → Keyboard show
 * them, and their keys (prompt navigation) are dispatched with every other shortcut, so they can
 * be rebound and never collide with device keys.
 */
let installed = false
export function installExternalActions(): void {
  if (installed) return
  installed = true
  registerActions([
    {
      id: 'files.toggle',
      title: () => (useFiles.getState().open ? 'Hide the files panel' : 'Files (SFTP/SCP)…'),
      category: 'Sessions',
      icon: FolderOpen,
      keywords: 'sftp scp files upload download transfer browser',
      // Mod+J: the bottom panel, as in VS Code and Zed (Ctrl+Shift+J / ⌘J); free of device keys.
      keys: ['Mod+J'],
      when: () => useFiles.getState().open || !!sshTab(),
      run: () => (useFiles.getState().open ? closeFiles() : openFiles(sshTab() ?? undefined))
    },
    {
      id: 'device.neighbors',
      title: () => (useDevice.getState().open && useDevice.getState().view === 'neighbors' ? 'Hide CDP/LLDP neighbors' : 'CDP/LLDP neighbors'),
      category: 'Sessions',
      icon: Network,
      keywords: 'cdp lldp neighbors neighbours topology links ports map',
      keys: ['Mod+Alt+G'],
      when: () => (useDevice.getState().open && useDevice.getState().view === 'neighbors') || !!liveTab(),
      run: () => (useDevice.getState().open && useDevice.getState().view === 'neighbors' ? closeDevice() : openDevice('neighbors', liveTab() ?? undefined))
    },
    {
      id: 'device.changeCheck',
      title: 'Change check (before and after)…',
      category: 'Sessions',
      icon: GitCompareArrows,
      keywords: 'pre post before after snapshot compare diff change check verify',
      keys: ['Mod+Alt+K'],
      when: () => !!liveTab(),
      run: () => openDevice('check', liveTab() ?? undefined)
    },
    {
      id: 'device.watch',
      title: 'Watch a show command…',
      category: 'Sessions',
      icon: Eye,
      keywords: 'watch repeat poll monitor refresh interval changes',
      keys: ['Mod+Alt+W'],
      when: () => !!liveTab(),
      run: () => openDevice('watch', liveTab() ?? undefined)
    },
    {
      id: 'device.findHost',
      title: 'Find host…',
      category: 'Sessions',
      icon: LocateFixed,
      keywords: 'find locate trace host ip mac address arp mac-address-table port access switch where is',
      when: () => !!liveTab(),
      run: () => openDevice('find', liveTab() ?? undefined)
    },
    {
      id: 'device.notes',
      title: 'Session notes',
      category: 'Sessions',
      icon: NotebookPen,
      keywords: 'notes memo circuit contact quirks',
      when: () => !!useUi.getState().activeTabId,
      run: () => openDevice('notes')
    },
    {
      id: 'tftp.open',
      // The built-in TFTP server (docs/design/TFTP.md): File menu, palette and status bar; no default key.
      title: () => (useTrust.getState().policy.locks.tftpDisabled ? 'TFTP server (turned off by your team policy)' : tftpRunning() ? 'TFTP server' : 'Start TFTP server…'),
      category: 'Sessions',
      icon: Server,
      keywords: 'tftp server serve image firmware upgrade copy flash bootflash',
      run: () => (useTrust.getState().policy.locks.tftpDisabled ? toast('The TFTP server is turned off by your team policy.') : openTftp())
    },
    {
      id: 'tftp.stop',
      title: 'Stop TFTP server',
      category: 'Sessions',
      icon: Server,
      keywords: 'tftp stop server',
      when: tftpRunning,
      run: stopTftp
    },
    {
      id: 'forwards.open',
      title: 'Port forwarding…',
      category: 'Sessions',
      icon: ArrowLeftRight,
      keywords: 'port forward tunnel local remote dynamic socks',
      when: () => !!sshTab(),
      run: () => {
        const t = sshTab()
        if (t) openForwards(t)
      }
    },
    // XMODEM/YMODEM: only ever started here or from the tab menu, never by device output.
    ...MODEM_ENTRIES.map((m) => ({
      id: m.id,
      title: m.title,
      category: 'Terminal' as const,
      icon: m.direction === 'upload' ? ArrowUpFromLine : ArrowDownToLine,
      keywords: 'xmodem ymodem serial console rommon bootloader recovery upload download file transfer',
      when: () => !!modemTab(),
      run: () => {
        const t = modemTab()
        if (t) void startModem(t, m)
      }
    })),
    ...BACKUP_ACTIONS.map((a) => ({ id: a.id, title: a.title, category: 'Automation' as const, icon: FileClock, keywords: a.keywords, when: a.when, run: a.run })),
    ...BLOCK_ACTIONS.map((a) => ({
      id: a.id,
      title: a.title,
      category: 'Terminal' as const,
      icon: SquareTerminal,
      keywords: a.keywords,
      ...(a.keys ? { keys: [a.keys] } : {}),
      when: () => {
        const c = activeBlocks()
        return !!c && (!a.needsBlock || !!c.current())
      },
      run: () => {
        const c = activeBlocks()
        if (c) a.run(c)
      }
    }))
  ])
}
