// First: decides the storage identity before anything reads the app's name or profile (legacy-identity.ts).
import './legacy-identity'
import { AccountClients } from './llm/account-clients'
import { setProviderEventLog } from './llm/cloud-http'
import { app, BrowserWindow, clipboard, dialog, Notification, powerMonitor, session, shell, type WebContents } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { networkInterfaces, release } from 'node:os'
import { join } from 'node:path'
import type { VaultInfo } from '@shared/types'
import { AuditLog } from './db/audit'
import { openDb, type DB } from './db'
import { Repo } from './db/repo'
import { visibleDevices } from './db/legacy-lab'
import { OnePassword } from './secrets/onepassword'
import { registerCoreIpc, setTrustedPage, trustedSender, type Pickers } from './ipc'
import { APP_HOST, APP_INDEX, APP_SCHEME, registerAppScheme, serveApp } from './app-protocol'
import { FolderSync, SYNC_PASSPHRASE_SETTING } from './backup/sync'
import { NetBoxStore } from './importer/netbox'
import { registerTermIpc } from './ipc/term'
import { registerAgentIpc } from './ipc/agent'
import { registerMcpIpc } from './ipc/mcp'
import { McpService } from './mcp/service'
import { registerMcpClientIpc } from './ipc/mcp-client'
import { OutsideServerStore } from './mcp-client/store'
import { OutsideToolsService } from './mcp-client/service'
import { registerBlocksIpc } from './ipc/blocks'
import { Agent } from './agent/agent'
import { WorkspaceChat } from './agent/workspace-chat'
import { personaBlock } from './agent/persona'
import { workspaceChatHandlers } from './ipc/workspace-chat'
import { PlatformDetector } from './detect'
import { AiService } from './llm/service'
import { registerAiIpc } from './ipc/ai'
import { registerLinksIpc } from './ipc/links'
import { frameOptions, registerWindowIpc, watchFrame } from './ipc/window'
import { keymapHandlers, multiHandlers, registerProductivityIpc, snippetHandlers } from './ipc/productivity'
import { MultiService } from './productivity/multi'
import { DeviceReads } from './productivity/device-reads'
import { MultiCheckService } from './productivity/multi-check'
import { deviceReadHandlers, multiCheckHandlers, watchHandlers } from './ipc/device-reads'
import { WatchService } from './productivity/watch'
import { FleetService } from './fleet/service'
import { registerFleetIpc } from './ipc/fleet'
import { registerParser } from './productivity/parsers'
import { parseSafe } from './parse/safe'
import { ProductivityStore } from './productivity/store'
import { GuardedRunner } from './productivity/runner'
import { SnippetService } from './productivity/snippets'
import { PacketWorkspace } from './packets/workspace'
import { packetsHandlers } from './ipc/packets'
import { registerAll } from './ipc'
import { registerFilesIpc } from './ipc/files'
import { registerTftpIpc } from './ipc/tftp'
import { spawnTftpHost } from './tftp/process'
import { TftpService } from './tftp/service'
import { registerBackupIpc } from './ipc/backups'
import { BackupService } from './backups/service'
import { BackupStore } from './backups/store'
import { isLocked } from './vault/datakey'
import { SessionHostClient } from './host/client'
import { PromptBroker } from './prompts'
import { SettingsService } from './settings'
import { ScrollbackStore } from './store/scrollback'
import { legacyUnseal, noKeychain, osKeychain, testKeychain } from './vault'
import { UnlockBroker } from './vault/unlock'
import { Vault } from './vault/vault'
import { loadPolicy, PolicyService } from './policy/policy'
import { EgressLog } from './egress/store'
import { registerTrustIpc } from './ipc/trust'
import { registerControllerIpc } from './ipc/controllers'
import { ControllerStore } from './controllers/store'
import { ControllerService } from './controllers/service'
import { DocumentLibrary } from './documents/library'
import { registerDocumentsIpc } from './ipc/documents'
import { DOCUMENT_EXTENSIONS } from '@shared/documents'
import { registerVendorApiIpc } from './ipc/vendor-api'
import { FortiApiStore, PANOS_NS } from './vendor-api/store'
import { FortiApiService } from './vendor-api/service'
import { PanosApiService } from './vendor-api/panos-service'
import { UxStore } from './ux'
import { registerUxIpc } from './ipc/ux'
import { Notifier, type DesktopNote } from './notify'
import { parseDeepLink, type DeepLink } from '@shared/settings-registry'
import { resolveOverrides } from '@shared/ux'
import { setupPrivacy, startCrashpadIfOptedIn } from './privacy'
import { isSmoke, runSmoke } from './smoke'
import { flushAll } from './flush'
import windowIcon from '../../build/icons/256x256.png?asset'
import { installMenu, openArg, savedPlacement, sendCommand, setupAppMenu, trackPlacement } from './app-menu'
import { dialogText } from './dialog-text'

// The vault reads its own records before the repo exists (the repo needs the vault's key).
const peekSetting = (db: DB, k: string): string | undefined => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) as { value: string } | undefined)?.value
const putSetting = (db: DB, k: string, v: string | null): void => {
  if (v === null) db.prepare('DELETE FROM settings WHERE key = ?').run(k)
  else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v)
}

/** True only in the benchmark's own local build (electron.vite.config.ts); never in a release. */
declare const __NETAIRA_BENCH_BUILD__: boolean
const benchBuild = typeof __NETAIRA_BENCH_BUILD__ === 'boolean' && __NETAIRA_BENCH_BUILD__

// P8 I4: a packaged build refuses to run with a remote-debugging switch. Electron has no fuse for
// it, and over CDP a same-user process could drive the renderer and its bridge. (`--inspect` on
// main is fused off.) The benchmark's own unfused build is the one exception.
const debugRefused = app.isPackaged && !benchBuild && ['remote-debugging-port', 'remote-debugging-pipe'].some((s) => app.commandLine.hasSwitch(s))
if (debugRefused) {
  console.error('[netaira] refusing to start with a remote-debugging switch')
  app.exit(1)
}

// P8 M4: the renderer is served from app://hopline (app-protocol.ts), registered before ready.
registerAppScheme()

/** The dev server (unpackaged builds only): in a packaged build it would load any page with the full bridge. */
const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const devOrigin = (() => {
  try {
    return devUrl ? new URL(devUrl).origin : null
  } catch {
    return null
  }
})()
/** The app's own origin: app://hopline, or the dev server in unpackaged builds. */
const ownOrigin = (u: URL): boolean => (u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST && !u.port && !u.username) || (!!devOrigin && u.origin === devOrigin)
/** The app's own page (origin and path; the hash route varies). */
const ownPage = (u: URL): boolean => ownOrigin(u) && (u.pathname === '/index.html' || (!!devOrigin && u.origin === devOrigin && u.pathname === '/'))
const parsed = (raw: string | undefined): URL | null => {
  try {
    return raw ? new URL(raw) : null
  } catch {
    return null
  }
}

/**
 * Every web contents (the window, and anything that might ever be created): no navigation away,
 * no redirects, no new windows (links go through links:open, which asks in main), no webviews
 * (P8 M4, C-L3, I5).
 */
app.on('web-contents-created', (_e, wc: WebContents) => {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-redirect', (e) => e.preventDefault())
  wc.on('will-frame-navigate', (e) => {
    if (!e.isSameDocument) e.preventDefault()
  })
  wc.on('will-attach-webview', (e) => e.preventDefault())
})

/**
 * Chromium permissions (P8 C-L2): only the clipboard, which the terminal uses for copy and paste,
 * and only for the app's own page. Camera, microphone, geolocation, notifications (main shows
 * those itself), HID, serial (node-serialport in the host), USB and the rest are denied.
 */
const ALLOWED_PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write'])
function lockPermissions(): void {
  const s = session.defaultSession
  s.setPermissionRequestHandler((wc, permission, cb, details) => {
    const u = parsed(details.requestingUrl) ?? parsed(wc.getURL())
    cb(ALLOWED_PERMISSIONS.has(permission) && !!u && ownOrigin(u))
  })
  s.setPermissionCheckHandler((_wc, permission, origin) => {
    const u = parsed(origin)
    return ALLOWED_PERMISSIONS.has(permission) && !!u && ownOrigin(u)
  })
  s.setDevicePermissionHandler(() => false)
}

if (process.platform === 'linux' && /microsoft/i.test(release())) {
  if (process.env['NETAIRA_GPU'] === '1') {
    // WSLg can stall the GPU thread rasterizing new UI tiles. Keep WebGL and GPU
    // compositing for xterm while Chromium rasterizes the surrounding UI on the CPU.
    app.commandLine.appendSwitch('disable-gpu-rasterization')
  } else {
    // Software compositing avoids diagonal artifacts on bordered elements under WSLg.
    app.disableHardwareAcceleration()
  }
}

// Hidden test windows (dev builds only) sit off-screen. Chromium can treat an off-screen window as
// occluded (Windows' native occlusion check, macOS occlusion state) and stop drawing it: then
// media-query changes, animations and IntersectionObserver reports wait for a frame that never comes.
if (process.env['NETAIRA_HIDDEN'] === '1' && !app.isPackaged) {
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

// After a key, Chromium holds back timers and messages until the next frame, so a page's own response
// paints first. In a terminal the echo *is* one of those messages: it waited up to a frame, then for
// another one to be drawn (key → echo on screen 26 ms; 9 ms without it, docs/PERFORMANCE.md). One
// switch for every disabled feature: a second --disable-features would replace the first.
app.commandLine.appendSwitch(
  'disable-features',
  [app.commandLine.getSwitchValue('disable-features'), 'DeferRendererTasksAfterInput', ...(process.env['NETAIRA_HIDDEN'] === '1' && !app.isPackaged ? ['CalculateNativeWinOcclusion'] : [])].filter(Boolean).join(',')
)

/** Multi-device runs, stopped when the window that started them reloads or closes. */
let multi: MultiService | undefined
let multiCheck: MultiCheckService | undefined
let watch: WatchService | undefined
/** Fleet runs (F10), stopped the same way. */
let fleet: FleetService | undefined
let snippets: SnippetService | undefined
/** Waits for scrollback writes (set once the store exists): window close and quit flush first (L8). */
let scrollbackIdle: (() => Promise<void>) | null = null
/** A quit is under way: it was confirmed, and before-quit ran its flush. */
let quitting = false

/** "Close 3 open sessions?" before a window closes or Netaira quits. True: go ahead. */
function confirmClose(n: number, win?: BrowserWindow): boolean {
  // e2e (dev builds only) skips the prompt; a packaged build always asks.
  if (n === 0 || (process.env['NETAIRA_E2E'] && !app.isPackaged)) return true
  const ask: Electron.MessageBoxSyncOptions = {
    type: 'question',
    buttons: ['Close sessions and quit', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: `Close ${n} open session${n === 1 ? '' : 's'}?`,
    detail: win ? 'Every device connection in this window will end.' : 'Every device connection will end.'
  }
  return (win ? dialog.showMessageBoxSync(win, ask) : dialog.showMessageBoxSync(ask)) === 0
}

function createWindow(host?: SessionHostClient): void {
  // Honoured in packaged builds too (window placement only, nothing else): the startup benchmark
  // runs the packaged app and must not pop a window over the user's desktop (docs/PERFORMANCE.md).
  const hidden = process.env['NETAIRA_HIDDEN'] === '1'
  // Where the window was last time on these displays (never under test: tests place it themselves).
  const placed = hidden ? null : savedPlacement({ width: 900, height: 560 })
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    ...(placed?.bounds ?? {}),
    minWidth: 900,
    minHeight: 560,
    backgroundColor: '#0d0e10',
    // Linux takes the window and taskbar icon from here (Windows and macOS from the executable).
    ...(process.platform === 'linux' ? { icon: windowIcon } : {}),
    // Frameless: the tabs are the title bar (ipc/window.ts).
    ...frameOptions(),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      // No DevTools in a packaged build (P8 I4); there is no menu path to them either.
      devTools: !app.isPackaged || benchBuild,
      // Hidden test windows must keep rendering and running timers at full speed.
      ...(hidden ? { backgroundThrottling: false } : {}),
      // e2e (dev builds only): the renderer keeps its clipboard in memory, never the user's real one.
      ...(process.env['NETAIRA_E2E'] && !app.isPackaged ? { additionalArguments: ['--netaira-e2e'] } : {})
    },
    // Off-screen, out of the taskbar and never focusable: the user's desktop is untouched, but the
    // page still counts as visible, so rendering and animation frames run at full speed.
    ...(hidden ? { x: -32000, y: -32000, skipTaskbar: true, focusable: false } : {})
  })
  // Tests run with NETAIRA_HIDDEN=1: the window renders and takes input but stays off-screen and never steals focus.
  win.once('ready-to-show', () => {
    performance.mark('netaira:main:readyToShow')
    if (hidden) {
      // Off-screen at the full test size, whatever the display: an OS may fit a new window to a
      // small screen (a CI runner's 1024x768), which would wrap device output and move drag targets.
      win.setBounds({ x: -32000, y: -32000, width: 1440, height: 900 })
      win.showInactive()
    } else {
      if (placed?.maximized) win.maximize()
      win.show()
    }
  })
  if (!hidden) {
    trackPlacement(win)
    if (placed?.zoom) win.webContents.once('did-finish-load', () => win.webContents.setZoomLevel(placed.zoom))
  }
  watchFrame(win)
  // A reload or close drops the renderer's ports: close its tabs so nothing keeps running unseen.
  const wc = win.webContents
  wc.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) (host?.closeFor(wc), multi?.cancelFor(wc), multiCheck?.cancelFor(wc), watch?.stopFor(wc), fleet?.cancelFor(wc), snippets?.dropFor(wc))
  })
  wc.on('destroyed', () => (host?.closeFor(wc), multi?.cancelFor(wc), multiCheck?.dropFor(wc), watch?.stopFor(wc), fleet?.cancelFor(wc), snippets?.dropFor(wc)))
  // No new windows and no navigation: see 'web-contents-created' above. Links go through links:open.
  // Closing the window ends every session in it: ask first.
  let flushed = false
  win.on('close', (e) => {
    // A quit asked before it shut anything down (before-quit): asking here, after, Cancel left a dead window.
    if (flushed || quitting) return
    if (!confirmClose(host?.openCount(win.webContents) ?? 0, win)) return void e.preventDefault()
    // Review L8: every tab saves its scrollback before the window goes, then the window closes
    // (a quit flushes every window itself in before-quit).
    if (!scrollbackIdle) return
    e.preventDefault()
    flushed = true
    void flushAll([win.webContents], scrollbackIdle).finally(() => {
      if (!win.isDestroyed()) win.close()
    })
  })

  // Dev-only: NETAIRA_SCREENSHOT=out.png [NETAIRA_HASH=#/design] captures the window and quits.
  const shot = process.env['NETAIRA_SCREENSHOT']
  const typing = process.env['NETAIRA_TYPE']
  const reply = process.env['NETAIRA_PROMPT_REPLY']
  const keys = process.env['NETAIRA_KEYS']
  const sendKeys = (text: string) => {
    for (const ch of text.replace(/\\r/g, '\r')) {
      if (ch === '\r') {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' })
        win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' })
      } else {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: ch })
        win.webContents.sendInputEvent({ type: 'char', keyCode: ch })
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: ch })
      }
    }
  }
  // Dev-only: type NETAIRA_KEYS as real key events (exercises xterm's input path, e.g. "@ai").
  const typeKeys = () => keys && setTimeout(() => sendKeys(keys), Number(process.env['NETAIRA_KEYS_DELAY'] ?? 2500))
  if (reply && !app.isPackaged) {
    // Dev-only: answer the first password prompt for scripted screenshots, once it has focus.
    const poll = async (tries: number): Promise<void> => {
      const ready = await win.webContents.executeJavaScript(`document.activeElement?.getAttribute('type') === 'password'`).catch(() => false)
      if (!ready) return void (tries > 0 && setTimeout(() => void poll(tries - 1), 200))
      win.webContents.insertText(reply)
      sendKeys('\r')
      typeKeys()
    }
    win.webContents.once('did-finish-load', () => void poll(100))
  } else if (keys && !app.isPackaged) win.webContents.once('did-finish-load', () => typeKeys())
  if (typing && !app.isPackaged) {
    // Dev-only: type into the focused terminal once it is connected (\r separated lines).
    const lines = typing.replace(/\\r/g, '\r').split(/(?<=\r)/)
    const next = (i: number) => i < lines.length && (sendKeys(lines[i]!), setTimeout(() => next(i + 1), 700))
    setTimeout(() => next(0), Number(process.env['NETAIRA_TYPE_DELAY'] ?? 2500))
  }
  if (shot && !app.isPackaged) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win.webContents.capturePage()
        writeFileSync(shot, img.toPNG())
        app.quit()
      }, Number(process.env['NETAIRA_SHOT_DELAY'] ?? 1500))
    })
  }

  const hash = process.env['NETAIRA_HASH']?.replace(/^#/, '')
  // Every finished load (the first one, a reload) delivers a deep link that waited for the page.
  wc.on('did-finish-load', () => {
    if (!pendingLink || BrowserWindow.getAllWindows()[0] !== win) return
    const link = pendingLink
    pendingLink = null
    wc.send('app:deep-link', link)
  })
  // A dev server URL only in dev builds (devUrl above): in a packaged (signed) build it would load
  // any page with the full preload bridge. Otherwise the app's own origin, never file:// (P8 M4).
  if (devUrl) void win.loadURL(devUrl + (hash ? `#${hash}` : ''))
  else void win.loadURL(APP_INDEX + (hash ? `#${hash}` : ''))
}

// Isolated profile for tests and side-by-side dev instances (ignored in packaged builds).
if (process.env['NETAIRA_USER_DATA'] && !app.isPackaged) app.setPath('userData', process.env['NETAIRA_USER_DATA'])
else if (__NETAIRA_DEV_LAB__ && !app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'Netaira Development'))

/**
 * The application menu lives in app-menu.ts (tree: shared/menu.ts). Windows and Linux get no native
 * menu: Electron's default one would bind Ctrl+R / Ctrl+W (reload, close) and drop every live
 * session, and those keys belong to the device. The renderer draws the menu bar there instead.
 */
const broadcast = (channel: string, payload: unknown): void => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send(channel, payload)
}

/** Native dialogs for main-owned file access. e2e replaces `dialog` methods via app.evaluate. */
const pickers: Pickers = {
  openKeyFile: async () => {
    const r = await dialog.showOpenDialog({ title: 'Choose a private key', defaultPath: join(app.getPath('home'), '.ssh'), properties: ['openFile', 'showHiddenFiles'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  saveExport: async (name) => {
    const r = await dialog.showSaveDialog({ title: 'Export Netaira data', defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Netaira export', extensions: ['netaira'] }] })
    return r.canceled ? null : (r.filePath ?? null)
  },
  openExport: async () => {
    const r = await dialog.showOpenDialog({ title: 'Import Netaira data', filters: [{ name: 'Netaira export', extensions: ['netaira', 'hopline'] }], properties: ['openFile'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  pickDir: async () => {
    const r = await dialog.showOpenDialog({ title: 'Choose a sync folder', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  pickLogDir: async () => {
    const r = await dialog.showOpenDialog({ title: 'Choose the session log folder', properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  openImport: async ({ title, dir, filters, defaultPath }) => {
    const r = await dialog.showOpenDialog({
      title,
      defaultPath,
      ...(filters?.length ? { filters } : {}),
      properties: dir ? ['openDirectory'] : ['openFile', 'showHiddenFiles']
    })
    return r.canceled ? null : (r.filePaths[0] ?? null)
  },
  sshConfigPath: () => join(app.getPath('home'), '.ssh', 'config'),
  confirm: async (message, detail, ok) => {
    const opts = { type: 'warning' as const, buttons: [ok, 'Cancel'], defaultId: 1, cancelId: 1, message, detail }
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    return (await (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts))).response === 0
  }
}

/**
 * netaira:// deep links (shared/settings-registry.ts). Registered with the OS only in packaged
 * builds, so dev runs and tests never claim the scheme on the developer's machine. The URL is
 * untrusted: parseDeepLink allow-lists it, and it only ever navigates inside Settings.
 */
const DEEP_LINK_SCHEMES = ['netaira', 'hopline'] as const
const isDeepLinkArg = (a: string): boolean => DEEP_LINK_SCHEMES.some((s) => a.startsWith(`${s}://`))
let pendingLink: DeepLink | null = null
function deliverLink(url: string): void {
  const link = parseDeepLink(url)
  if (!link) return
  const win = BrowserWindow.getAllWindows()[0]
  if (!win || win.webContents.isLoading()) {
    pendingLink = link
    return
  }
  if (win.isMinimized()) win.restore()
  win.webContents.send('app:deep-link', link)
}
app.on('open-url', (e, url) => {
  e.preventDefault()
  deliverLink(url)
})
/**
 * Startup gate. `--smoke` loads the native modules and exits (smoke.ts). A second instance (a
 * netaira:// link clicked while Netaira runs) hands its arguments to the first one and exits at
 * once: `app.quit()` alone would still let `ready` fire, and the second process would open the
 * database, run migrations and initialise the vault on the same profile (review M4). Nothing
 * below runs unless this process is the primary instance.
 * e2e (dev builds only): NETAIRA_E2E_SINGLE_INSTANCE=1 takes the lock like a packaged build.
 */
const smoke = isSmoke()
const lockInstance = app.isPackaged || (!!process.env['NETAIRA_E2E'] && process.env['NETAIRA_E2E_SINGLE_INSTANCE'] === '1')
const primary = !debugRefused && !smoke && (!lockInstance || app.requestSingleInstanceLock())
if (smoke && !debugRefused) void runSmoke().then((code) => app.exit(code))
else if (!primary && !debugRefused) app.exit(0)
if (primary && lockInstance) {
  app.on('second-instance', (_e, argv) => {
    if (!app.isPackaged) (globalThis as { __netairaSecondInstance?: number }).__netairaSecondInstance = ((globalThis as { __netairaSecondInstance?: number }).__netairaSecondInstance ?? 0) + 1
    const url = argv.find(isDeepLinkArg)
    const win = BrowserWindow.getAllWindows()[0]
    if (win) (win.isMinimized() && win.restore(), win.focus())
    if (url) deliverLink(url)
    // A jump list entry (Windows): connect to that recent session in the running window.
    const open = openArg(argv)
    if (open) sendCommand('session.openRecent', open, win)
  })
}
if (primary && app.isPackaged) {
  // hopline:// is the scheme from before the rename: links people saved keep working.
  for (const scheme of DEEP_LINK_SCHEMES) app.setAsDefaultProtocolClient(scheme)
  const first = process.argv.find(isDeepLinkArg)
  if (first) pendingLink = parseDeepLink(first)
}
// e2e (dev builds only): deliver a deep link the way the OS would.
if (process.env['NETAIRA_E2E'] && !app.isPackaged) (globalThis as { __netairaDeepLink?: (url: string) => void }).__netairaDeepLink = deliverLink

/** e2e (dev builds only): desktop notifications are recorded here instead of shown. */
const recordedNotes: DesktopNote[] = []
if (process.env['NETAIRA_E2E'] && !app.isPackaged) (globalThis as { __netairaNotes?: DesktopNote[] }).__netairaNotes = recordedNotes

if (primary) void app.whenReady().then(async () => {
  if (lockInstance && !app.isPackaged) console.log('[netaira-e2e] startup ran')
  // Startup benchmark marks (bench/specs/startup.bench.ts reads them; no effect otherwise).
  performance.mark('netaira:main:whenReady')
  installMenu()
  // P8 M4 / C-L2 / C-L4: serve the renderer, allow only the clipboard, and take IPC only from the app's own page.
  serveApp(join(__dirname, '../renderer'))
  lockPermissions()
  setTrustedPage(ownPage)
  // e2e (dev builds only): the sender check, so a spec can feed it frames that aren't the app's page.
  if (process.env['NETAIRA_E2E'] && !app.isPackaged) (globalThis as { __netairaIpcSender?: unknown }).__netairaIpcSender = { trustedSender }
  mkdirSync(app.getPath('userData'), { recursive: true })
  const db = openDb(join(app.getPath('userData'), 'hopline.db'))
  // e2e on machines without a keyring (CI, WSL): a stand-in keychain, dev builds only.
  // A master password set by a test still wins (the vault checks for it first).
  const e2eKeys = !!process.env['NETAIRA_E2E'] && !app.isPackaged
  const rawSettings = { getSetting: (k: string) => peekSetting(db, k), setSetting: (k: string, v: string | null) => putSetting(db, k, v) }
  const vault = new Vault({
    settings: rawSettings,
    // NETAIRA_E2E_NO_KEYCHAIN=1: the stand-in reports no keychain, like Linux without a keyring.
    keychain: e2eKeys ? (process.env['NETAIRA_E2E_NO_KEYCHAIN'] ? noKeychain : testKeychain) : osKeychain,
    // Linux fires no lock-screen event; where the OS reports a locked screen, the auto-lock timer sees it.
    screenLocked: () => {
      try {
        return powerMonitor.getSystemIdleState(60) === 'locked'
      } catch {
        return false
      }
    }
  })
  const repo = new Repo(db, vault.key, legacyUnseal)
  // Team policy (docs/POLICY.md): loaded once, before anything reads a setting. Invalid fails closed.
  const policy = new PolicyService(loadPolicy())
  if (policy.info.state === 'invalid') console.error(`[netaira] team policy ${policy.info.source} is invalid (${policy.info.error}): read-only on, AI off`)
  else if (policy.info.state === 'active') console.log(`[netaira] team policy loaded from ${policy.info.source}`)
  const settings = new SettingsService(repo, vault.key, legacyUnseal, () => policy.locks)
  // e2e (dev builds only): the first-run privacy screen is answered, unless a spec tests it.
  if (e2eKeys && process.env['NETAIRA_E2E_FIRST_RUN'] !== '1' && !settings.get().privacyReviewed) settings.update({ privacyReviewed: true })
  // "What left this machine": every model request as sent, encrypted under the data key.
  const egress = new EgressLog(db, vault.key)
  const netbox = new NetBoxStore(repo, vault.key)
  const fortiApi = new FortiApiStore(repo, vault.key)
  const outsideStore = new OutsideServerStore(repo, vault.key)
  const panosApi = new FortiApiStore(repo, vault.key, PANOS_NS)
  vault.on('ephemeral', () => {
    // Session-only vault: whatever was saved last run is under a key that no longer exists.
    repo.dropEphemeralSecrets()
    settings.dropEphemeralApiKey()
    netbox.dropEphemeralToken()
    fortiApi.dropEphemeralTokens()
    outsideStore.dropEphemeralSecrets()
    panosApi.dropEphemeralTokens()
    egress.dropAll()
    // Folder sync stays configured but asks for its passphrase again.
    repo.setSetting(SYNC_PASSPHRASE_SETTING, null)
  })
  await vault.init().catch((e) => console.error('[netaira] vault init failed:', e))
  if (vault.info().mode === 'keychain' && !vault.info().locked) {
    // One-time move of pre-DEK secrets (sealed one by one with safeStorage) under the data key.
    await repo.migrateLegacySecrets().catch((e) => console.error('[netaira] legacy credential migration deferred:', e))
    await settings.migrateLegacyApiKey().catch((e) => console.error('[netaira] legacy API key migration deferred:', e))
  }
  // Defense in depth: a folder cycle (from an older version or a hand-edited database) would hide
  // every session below it.
  const cut = repo.repairFolderCycles()
  if (cut) console.warn(`[netaira] moved ${cut} folder(s) out of a cycle to the top level`)
  const development = __NETAIRA_DEV_LAB__ && !app.isPackaged ? await import('./lab') : undefined
  if (development) await development.seedDevelopmentSessions(repo)
  const devices = visibleDevices(repo, !!development)
  // Commands are stored redacted; the keyed hash of the original needs the data key (see db/audit.ts:
  // derived while unlocked, dropped on lock, NULL hash while locked).
  const audit = new AuditLog(db, vault.key)
  void audit.prime()
  vault.on('change', (info: VaultInfo) => (info.locked ? audit.forget() : void audit.prime()))
  const scrollback = new ScrollbackStore(join(app.getPath('userData'), 'scrollback'), vault.key)
  scrollbackIdle = () => scrollback.idle()
  // Not with an empty list: a lost database must not take the history with it.
  if (repo.listSessions().length) void scrollback.prune((id) => !!repo.getSession(id))
  const sync = new FolderSync(repo, vault.key)
  // Two windows: each hears what the other changed (one reload for a burst of changes).
  let telling: ReturnType<typeof setTimeout> | undefined
  repo.onChange = () => {
    sync.markDirty()
    clearTimeout(telling)
    telling = setTimeout(() => BrowserWindow.getAllWindows().length > 1 && broadcast('sessions:changed', null), 200)
  }
  sync.on('status', (s) => broadcast('sync:status', s))
  const unlock = new UnlockBroker(vault, () => broadcast('vault:unlockRequest', null))
  vault.on('change', (info: VaultInfo) => {
    broadcast('vault:state', info)
    if (!info.locked) sync.resume()
  })
  vault.startAutoLock()
  // Lock when the machine sleeps or the screen locks. Linux has no lock-screen event: there it is
  // suspend, the polled idle state (screenLocked above) and the idle timer.
  powerMonitor.on('suspend', () => vault.lock())
  powerMonitor.on('lock-screen', () => vault.lock())
  powerMonitor.on('shutdown', () => vault.lock())
  // 1Password CLI, for profiles that keep their password there. e2e (dev builds only) never runs the
  // real `op`: only a fake in NETAIRA_E2E_OP_DIR, or none at all.
  const e2eOp = process.env['NETAIRA_E2E_OP_DIR']
  const onePassword = new OnePassword(e2eKeys ? { candidates: () => (e2eOp ? [join(e2eOp, process.platform === 'win32' ? 'op.exe' : 'op')] : []) } : {})
  registerCoreIpc({ repo, settings, audit, scrollback, vault, unlock, sync, pickers, netbox, onePassword, skipVaultConfirm: e2eKeys, developmentLab: !!development })
  void sync.start()
  const prompts = new PromptBroker()
  const term = new SessionHostClient(repo, settings, prompts, () => unlock.request())
  // The policy's extra blocked commands: refused in main before signing, and again in the host.
  term.policyRules = policy.locks.blockedCommands
  // Before the session host starts, so an opted-in user's host crashes are caught too.
  startCrashpadIfOptedIn(settings)
  term.start()
  // F8: sessions on Auto-detect are identified on connect (an audited probe at most; see detect.ts).
  const detector = new PlatformDetector({
    host: term,
    audit,
    settings: () => settings.get(),
    save: (s, platform, detection) => (s.ephemeral ? term.ephemeral.update(s.id, { platform, detected: detection }) : repo.setDetectedPlatform(s.id, platform, detection))
  })
  term.onAutoConnected = (tab) => detector.onConnected(tab)
  registerTermIpc(term, prompts, repo)
  // SFTP/SCP and port forwards (Phase 4): local files only through main, every transfer audited.
  const files = registerFilesIpc({ host: term, audit, readOnly: () => !!settings.get().aiReadOnly, confirm: pickers.confirm })
  term.onReopened = (tabId) => files.forwards.restore(tabId)
  // The TFTP server (docs/design/TFTP.md): main-owned folder and confirmation, its own process per run.
  const tftp = new TftpService<WebContents>({
    platform: process.platform,
    interfaces: () => networkInterfaces(),
    ownsTab: (tabId, wc) => !!term.owned(tabId, wc),
    peerOf: (tabId) => term.request((id) => ({ t: 'peer', id, tabId })),
    audit,
    locks: () => policy.locks,
    confirm: async (wc, message, detail, ok) => {
      const opts = { type: 'warning' as const, buttons: [ok, 'Cancel'], defaultId: 1, cancelId: 1, message, detail }
      const win = BrowserWindow.fromWebContents(wc)
      const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      return r.response === 0
    },
    pickFolder: async (wc, defaultPath) => {
      const opts = { title: 'Choose the folder to serve over TFTP', defaultPath, properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] }
      const win = BrowserWindow.fromWebContents(wc)
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    spawn: spawnTftpHost,
    env: process.env,
    // e2e (dev builds only): a stand-in home inside the test profile, so a run never creates
    // ~/Netaira TFTP on the real machine (CONTRIBUTING rule 8).
    home: e2eKeys ? join(app.getPath('userData'), 'e2e-home') : app.getPath('home'),
    userData: app.getPath('userData'),
    allowPort0: e2eKeys,
    broadcast: (status) => broadcast('tftp:event', status),
    vaultLocked: () => vault.info().locked,
    screenLocked: () => {
      try {
        return powerMonitor.getSystemIdleState(60) === 'locked'
      } catch {
        return false
      }
    },
    clock: { now: () => performance.now(), wall: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) }
  })
  registerTftpIpc(tftp)
  // Sleep and shutdown end a run at once; a locked screen or vault winds it down (§ 3.4). Wired
  // directly: a keychain-mode vault never locks.
  powerMonitor.on('suspend', () => tftp.stop('the computer went to sleep'))
  powerMonitor.on('shutdown', () => tftp.stop('the computer is shutting down'))
  powerMonitor.on('resume', () => {
    tftp.check('resume')
    tftp.stop('the computer resumed from sleep')
  })
  powerMonitor.on('lock-screen', () => tftp.windDown('screen locked'))
  vault.on('change', (info: VaultInfo) => info.locked && tftp.windDown('vault locked'))
  app.on('window-all-closed', () => tftp.stop('the last window closed'))
  term.onClosed = (tabId) => files.forwards.forget(tabId)
  // Config backups: guarded reads on a connected tab, or on a background connection (stored credentials
  // only, always closed) like a multi-device run; encrypted history, schedules while the app runs.
  const backupStore = new BackupStore(db, vault.key, Date.now, audit)
  const backups = new BackupService({ host: term, repo: devices, audit, settings: () => settings.get(), store: backupStore, changed: () => broadcast('backups:changed', null) })
  // Older versions were encrypted with an AAD that did not bind the session: re-encrypt them once the
  // data key is available (now, or at the next unlock).
  const migrateBackups = () => void backupStore.migrateAad().catch((e) => isLocked(e) || console.error('[netaira] backup AAD migration:', e))
  vault.on('change', (info: VaultInfo) => (info.locked ? backupStore.forget() : migrateBackups()))
  migrateBackups()
  registerBackupIpc({
    service: backups,
    store: backupStore,
    audit,
    confirm: pickers.confirm,
    saveFile: async (name) => {
      const r = await dialog.showSaveDialog({ title: 'Export configuration', defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Text', extensions: ['txt', 'cfg', 'conf'] }] })
      return r.canceled ? null : (r.filePath ?? null)
    }
  })
  backups.start()
  // Only a tab the user opened counts: background connections (multi runs, background backups) would
  // otherwise re-trigger the pending backup from inside its own capture.
  term.onConnected = (tab) => {
    if (!term.tabsOf(tab.session.id).some((t) => t.tabId === tab.tabId)) return
    void backups.onConnected(tab.session.id).catch((e) => console.error('[netaira] scheduled backup on connect:', e))
  }
  // e2e hook (dev builds only): lets tests crash the session host from the main process.
  if (process.env['NETAIRA_E2E'] && !app.isPackaged) (globalThis as { __netairaHost?: SessionHostClient }).__netairaHost = term
  // e2e (dev builds only): a local fake Anthropic API, so a key pasted in a test never leaves the machine.
  // Development builds log each client event's type (never its text): [provider-event] chatgpt|copilot.
  const accounts = new AccountClients(join(app.getPath('userData'), 'provider-accounts'), settings, undefined, undefined, undefined, app.isPackaged ? undefined : (line) => console.log(line))
  // ...and [provider-event] for the API providers (Anthropic, OpenAI, Gemini, Ollama).
  if (!app.isPackaged) setProviderEventLog((line) => console.log(line))
  vault.on('change', () => { if (vault.info().locked) accounts.interrupt() })
  app.once('will-quit', () => accounts.close())
  const ai = new AiService(settings, { accounts, vaultLocked: () => vault.info().locked, anthropicBaseURL: e2eKeys ? (process.env['NETAIRA_E2E_ANTHROPIC_URL'] ?? 'http://127.0.0.1:9') : undefined, policy, egress })
  registerAiIpc(ai)
  registerTrustIpc({
    egress,
    policy,
    audit,
    saveFile: async (name) => {
      // The egress log and the audit log (JSON Lines or Markdown) export through here.
      const isAudit = name.startsWith('netaira-audit-')
      const md = name.endsWith('.md')
      const r = await dialog.showSaveDialog({ title: isAudit ? 'Export audit log' : 'Export what left this machine', defaultPath: join(app.getPath('documents'), name), filters: [md ? { name: 'Markdown', extensions: ['md'] } : { name: 'JSON Lines', extensions: ['jsonl'] }] })
      return r.canceled ? null : (r.filePath ?? null)
    }
  })
  registerLinksIpc(pickers.confirm)
  registerWindowIpc()
  setupAppMenu({ firstRecent: app.isPackaged ? openArg(process.argv) : undefined, confirm: pickers.confirm, logDir: () => settings.get().logDir, newWindow: () => createWindow(term) })
  // Phase 6: onboarding, overrides, custom themes, saved layouts and the bundled simulator lab.
  const ux = new UxStore(repo)
  const lab = development ? new development.SimulatorLab(repo, join(app.getPath('userData'), 'lab_host_key')) : undefined
  registerUxIpc(ux, lab, {
    openTheme: async () => {
      const r = await dialog.showOpenDialog({ title: 'Import a theme', filters: [{ name: 'Themes', extensions: ['json', 'itermcolors', 'ini', 'rtcp', 'termcolors'] }], properties: ['openFile'] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    saveTheme: async (name) => {
      const r = await dialog.showSaveDialog({ title: 'Export theme', defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Netaira theme', extensions: ['json'] }] })
      return r.canceled ? null : (r.filePath ?? null)
    },
    openRules: async () => {
      const r = await dialog.showOpenDialog({ title: 'Import highlight rules', filters: [{ name: 'Highlight rules', extensions: ['json'] }], properties: ['openFile'] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    saveRules: async (name) => {
      const r = await dialog.showSaveDialog({ title: 'Export highlight rules', defaultPath: join(app.getPath('documents'), name), filters: [{ name: 'Highlight rules', extensions: ['json'] }] })
      return r.canceled ? null : (r.filePath ?? null)
    },
    openPersona: async () => {
      const r = await dialog.showOpenDialog({ title: 'Import a persona', filters: [{ name: 'Persona', extensions: ['json'] }], properties: ['openFile'] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    }
  }, { reopenLastLayout: () => settings.get().reopenLastLayout, builtinPersonasOnly: () => policy.locks.builtinPersonasOnly })
  term.overridesFor = (s) => resolveOverrides(ux.overrides(), repo.listFolders(), { session: s }).values
  ux.onOverridesChange = () => term.refreshPace()
  const e2eNotes = !!process.env['NETAIRA_E2E'] && !app.isPackaged
  const notifier = new Notifier({
    settings: () => settings.get(),
    focused: () => BrowserWindow.getAllWindows().some((w) => w.isFocused()),
    show: (n, onClick) => {
      if (e2eNotes) return void recordedNotes.push(n)
      if (!Notification.isSupported()) return
      const note = new Notification({ title: n.title, body: n.body, silent: n.kind === 'disconnect' })
      note.on('click', onClick)
      note.show()
    },
    // The window that owns the tab (or ran the fleet investigation), then the tab itself.
    reveal: (target) => {
      const wc = target.what === 'fleet' ? fleetOwner : target.tabId ? term.windowOf(target.tabId) : null
      const live = wc && !wc.isDestroyed() ? wc : null
      const win = (live && BrowserWindow.fromWebContents(live)) || BrowserWindow.getAllWindows()[0]
      if (!win) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      if (live) live.send('app:reveal', target)
    }
  })
  /** The window that started the latest fleet run: its notification goes back there. */
  let fleetOwner: WebContents | null = null
  /** When each agent run started (its first event), for the "finished" notification's 30 s floor. */
  const runStarted = new Map<string, number>()
  // P8 D-L4: a background connection that trusts a new host key leaves an audit row.
  term.onBackgroundHostKey = (tab, k) =>
    audit.append({
      sessionId: tab?.session.id ?? null,
      sessionName: tab?.session.name ?? '(background connection)',
      host: `${k.host}:${k.port}`,
      source: 'app',
      command: '(host key)',
      kind: 'host-key',
      decision: 'confirmed',
      reason: `trusted a new host key on first use on a background connection, without asking: ${k.fingerprint}`,
      approver: null,
      durationMs: null,
      bytes: null,
      redactions: null
    })
  // Review H1: a changed host key is asked natively by main, and every key decision on a user's tab is audited.
  term.confirmHostKeyChange = (q) =>
    pickers.confirm(
      `The host key of ${dialogText(q.host, 80)}:${q.port} has changed`,
      `"${dialogText(q.sessionName)}" offered a different key than the one you trusted before. This happens after a device is replaced, re-imaged or its keys are regenerated. It can also mean someone is intercepting the connection: replace the key only if you know why it changed.\n\nTrusted: ${q.known.join(', ')}\nOffered now: ${q.offered}`,
      'Replace key and connect'
    )
  term.onHostKey = (tab, k, what) =>
    audit.append({
      sessionId: tab.session.ephemeral ? null : tab.session.id,
      sessionName: tab.session.name,
      host: `${k.host}:${k.port}`,
      source: 'app',
      command: '(host key)',
      kind: 'host-key',
      decision: what === 'refused' ? 'rejected' : 'confirmed',
      reason:
        what === 'trusted'
          ? `trusted a new host key on first use: ${k.fingerprint}`
          : what === 'replaced'
            ? `replaced the stored host key ${k.previous?.join(', ') ?? ''} with ${k.fingerprint}`
            : `refused a changed host key ${k.fingerprint} (stored: ${k.previous?.join(', ') ?? ''})`,
      approver: what === 'trusted' ? null : 'user',
      durationMs: null,
      bytes: null,
      redactions: null
    })
  term.onePassword = onePassword
  // Which profile's password came from 1Password, and the reference: never the value.
  term.onCredentialFrom1Password = (e) =>
    audit.append({
      sessionId: e.target.id,
      sessionName: e.target.name,
      host: `${e.session.host}:${e.session.port}`,
      source: 'app',
      command: '(credential from 1Password)',
      kind: 'credential',
      decision: 'executed',
      reason: `read the password of profile "${e.profile}" from 1Password (${e.reference})${e.session.id !== e.target.id ? ` for jump host ${e.session.name}` : ''}${e.background ? ' for a background connection' : ''}`,
      approver: null,
      durationMs: null,
      bytes: null,
      redactions: null
    })
  term.onDropped = (tab, info) => {
    notifier.disconnect(tab.session.id, tab.session.name, info.detail, info.state === 'reconnecting', tab.tabId)
  }
  const controllerStore = new ControllerStore(repo)
  /** A controller's credential profile: username and password (a 1Password reference read now). Main only. */
  const controllerCredential = async (id: string): Promise<{ username: string; password: string }> => {
    const c = await repo.resolveCredential(id)
    if (!c) throw new Error('The controller\'s credential profile no longer exists: choose another in Settings › Controllers')
    if (c.kind !== 'password') throw new Error('A controller needs a password credential profile')
    const password = c.secretRef ? await onePassword.read(c.secretRef) : c.secret
    if (!password) throw new Error('The controller\'s credential profile has no stored password')
    return { username: c.username, password }
  }
  registerControllerIpc(new ControllerService({ store: controllerStore, credential: controllerCredential }))
  // Outside tools (G4): MCP servers the engineer saved; connected only from Settings or a run.
  const outside = new OutsideToolsService({ store: outsideStore, locks: () => policy.locks, settings, version: app.getVersion(), confirm: pickers.confirm })
  registerMcpClientIpc(outside)
  // Local documents (G7): indexed in the data folder, searched by Aira; a team policy can turn them off.
  const documents = new DocumentLibrary(join(app.getPath('userData'), 'documents'))
  void documents.load()
  const documentsEnabled = () => !policy.locks.documentsDisabled
  registerDocumentsIpc({
    library: documents,
    disabled: () => !documentsEnabled(),
    pick: async (wc) => {
      const opts = { title: 'Add documents', filters: [{ name: 'Documents', extensions: [...DOCUMENT_EXTENSIONS] }], properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[] }
      const win = BrowserWindow.fromWebContents(wc)
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return r.canceled ? [] : r.filePaths.slice(0, 50)
    },
    reveal: (path) => shell.showItemInFolder(path)
  })
  const agent = new Agent({
    term,
    controllers: { list: () => controllerStore.list(), credential: controllerCredential },
    settings,
    audit,
    provider: () => ai.provider(),
    locks: () => policy.locks,
    // G3: a proposal card shows its stanza's running config, read first (agent/proposals.ts readStanzas).
    stanzaReads: true,
    fortiApi,
    outside: { forRun: () => outside.forRun(), service: outside, egress: () => ({ log: egress, required: policy.locks.egressLogRequired }) },
    documents: { library: documents, enabled: documentsEnabled },
    panosApi,
    emit: (e) => {
      // Only the window that owns the tab hears about its agent run (P8 I6).
      const wc = term.windowOf(e.tabId)
      if (wc && !wc.isDestroyed()) wc.send('agent:event', e)
      if (e.type === 'proposal') notifier.approval(e.proposalId, term.get(e.tabId)?.session.name ?? 'a session', e.commands.length, !!e.disruptive, e.tabId)
      if (!runStarted.has(e.runId) && e.type !== 'done') runStarted.set(e.runId, Date.now())
      if (e.type === 'done') {
        const at = runStarted.get(e.runId)
        runStarted.delete(e.runId)
        if (at !== undefined) notifier.answered(e.tabId, term.get(e.tabId)?.session.name ?? 'a session', Date.now() - at, !!e.error)
      }
    }
  })
  registerAgentIpc(agent, (tabId, wc) => term.ownedBy(tabId, wc as Electron.WebContents))
  // Agent access (G3): the local MCP server for outside agents. Off unless turned on, and never under a limiting policy.
  const mcp = new McpService({
    repo,
    settings,
    locks: () => policy.locks,
    tabs: () => term.windowTabs(),
    call: (tabId, name, input, signal) => agent.mcpCall(tabId, name, input, signal),
    maskedName: (tabId) => agent.maskedName(tabId),
    version: app.getVersion(),
    // e2e (dev builds only): the setup line is kept for the spec instead of the user's real clipboard.
    copy: (text) => (process.env['NETAIRA_E2E'] && !app.isPackaged ? ((globalThis as { __netairaCopied?: string }).__netairaCopied = text) : clipboard.writeText(text)),
    onStatus: (s) => broadcast('mcp:status', s)
  })
  registerMcpIpc(mcp)
  void mcp.sync()
  fortiApi.prune((id) => !!repo.getSession(id))
  panosApi.prune((id) => !!repo.getSession(id))
  registerVendorApiIpc(new FortiApiService(fortiApi, repo), new PanosApiService(panosApi, repo))
  registerAll(workspaceChatHandlers((wc) => new WorkspaceChat(
    devices.inventory,
    () => ai.provider(),
    (e) => { if (!wc.isDestroyed()) wc.send('workspaceChat:progress', e) },
    () => personaBlock(settings.get(), policy.locks.builtinPersonasOnly),
    () => policy.locks
  )))
  // Phase 4: keymap, snippets and the button bar, send-to-many and multi-device runs.
  const productivity = new ProductivityStore(repo)
  const runner = new GuardedRunner({ term, settings, audit })
  const packetWindows = new WeakMap<Electron.WebContents, PacketWorkspace>()
  registerAll(packetsHandlers((wc) => {
    const current = packetWindows.get(wc)
    if (current) return current
    const workspace = new PacketWorkspace({
      runner, owns: (tabId) => term.ownedBy(tabId, wc),
      stage: (s, canFinish = false) => { if (!wc.isDestroyed()) wc.send('packets:stage', s, canFinish) },
      progress: (e) => { if (!wc.isDestroyed()) wc.send('packets:progress', e) },
      choose: () => pickers.openImport({ title: 'Open packet capture', dir: false, filters: [{ name: 'Packet captures', extensions: ['pcap', 'pcapng', 'cap'] }] }),
      saveAs: async (name) => {
        const r = await dialog.showSaveDialog({ title: 'Save packet capture', defaultPath: name })
        return r.canceled ? null : r.filePath ?? null
      },
      download: (id) => files.transfers.captureDownload(wc, id),
      destination: (tabId, path) => files.transfers.captureDestination(tabId, wc, path),
      receive: (tabId, path, signal, stage) => files.transfers.receiveCapture(tabId, wc, path, signal, stage),
      provider: () => ai.provider(), sessions: devices.listSessions, persona: () => personaBlock(settings.get(), policy.locks.builtinPersonasOnly),
      locks: () => policy.locks
    })
    packetWindows.set(wc, workspace)
    const release = () => workspace.close()
    wc.on('did-navigate', release)
    wc.once('destroyed', release)
    return workspace
  }))
  // Multi-device Table tab: the bundled TextFSM templates, in a vm with a time budget (parse/safe.ts).
  registerParser((platform, command, text, opts) => parseSafe(platform, command, text, opts?.budgetMs, opts?.budget))
  multi = new MultiService({ host: term, runner, repo: devices, emit: (wc, ev) => !(wc as Electron.WebContents).isDestroyed() && (wc as Electron.WebContents).send('multi:event', ev) })
  snippets = new SnippetService(productivity, runner, repo)
  registerProductivityIpc({ ...keymapHandlers(productivity), ...snippetHandlers(productivity, snippets, (tabId, wc) => term.ownedBy(tabId, wc as Electron.WebContents)), ...multiHandlers(multi) })
  registerBlocksIpc({ term, audit, settings, owns: (tabId, wc) => term.ownedBy(tabId, wc as Electron.WebContents) })
  // Live neighbours and change checks of the open tab (read-only, through the guard, kept in memory).
  registerAll(deviceReadHandlers(new DeviceReads({ runner, repo: devices, host: term }), (tabId, wc) => term.ownedBy(tabId, wc as Electron.WebContents)))
  // Check across a change window's devices: background connections only, in memory per window.
  multiCheck = new MultiCheckService({ runner, host: term, repo: devices, emit: (wc, ev) => !(wc as Electron.WebContents).isDestroyed() && (wc as Electron.WebContents).send('multicheck:event', ev) })
  registerAll(multiCheckHandlers(multiCheck))
  // Watch a show command (read-only, through the guard; a background connection unless asked otherwise).
  watch = new WatchService({ host: term, runner, emit: (wc, ev) => !(wc as Electron.WebContents).isDestroyed() && (wc as Electron.WebContents).send('watch:event', ev) })
  registerAll(watchHandlers(watch, (tabId, wc) => term.ownedBy(tabId, wc as Electron.WebContents)))
  // F10 fleet agent (read-only): a coordinator and per-device workers on background connections.
  fleet = new FleetService({
    host: term,
    repo: devices,
    settings,
    audit,
    provider: () => ai.provider(),
    emit: (wc, ev) => {
      const w = wc as Electron.WebContents
      if (w.isDestroyed()) return
      w.send('fleet:event', ev)
      if (ev.type !== 'run') return
      if (ev.status === 'running') fleetOwner = w
      else notifier.fleetDone(ev.devices.filter((d) => !d.excluded).length, Date.now() - ev.startedAt, ev.status)
    },
    policy: () => ({ fleetMaxConcurrency: policy.locks.fleetMaxConcurrency, fleetMaxTokenBudget: policy.locks.fleetMaxTokenBudget, aiOff: policy.aiOff() })
  })
  registerFleetIpc(fleet)
  // Phase 7: update checks (D8, the only phone-home) and opt-in crash reports (D7).
  const privacy = setupPrivacy({ repo, settings, policy, liveSessions: () => term.liveCount(), freezeSessions: (on) => (term.installingUpdate = on), otherSessions: () => term.sessionsSeen(), broadcast, confirm: pickers.confirm, egress })
  // Paste pacing follows Settings at once on open tabs (privacy owns onChange first; chain after it).
  const privacyOnChange = settings.onChange
  settings.onChange = (s) => {
    privacyOnChange?.(s)
    term.refreshPace()
    void mcp.sync()
    void outside.sync()
  }
  app.on('before-quit', (e) => {
    // Review L8: first save every window's scrollback (the vault and the store must still be up),
    // then quit for real.
    if (!quitting) {
      e.preventDefault()
      const open = BrowserWindow.getAllWindows().reduce((n, w) => n + term.openCount(w.webContents), 0)
      if (!confirmClose(open)) return
      quitting = true
      void flushAll(BrowserWindow.getAllWindows().map((w) => w.webContents), () => scrollback.idle()).finally(() => app.quit())
      return
    }
    privacy.updates.stop()
    void privacy.crash.close()
    // Dumps Crashpad wrote after an opt-out in this run (it cannot be stopped) go now (M2).
    privacy.crash.sweepDumps()
    // Fleet runs first: their lanes send Ctrl-C and close their background tabs while the host is up.
    fleet?.cancelAll()
    agent.dispose()
    void mcp.stop()
    outside.killAll()
    tftp.stop('Netaira quit')
    term.shutdown()
    backups.stop()
    sync.stop()
    vault.stop()
    void lab?.stop()
  })
  performance.mark('netaira:main:createWindow')
  createWindow(term)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow(term)
  })
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
