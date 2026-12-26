/**
 * The TFTP server dialog and status-bar item (docs/design/TFTP.md § 9). The page only asks: main
 * picks the folder with its own dialog, finds the bind, and confirms with its own message box
 * before anything listens. Restrained: one column of settings, then the running view.
 */
import { Copy, FolderOpen, Play, Plus, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { TFTP_MINUTES, tftpExample, type TftpFolderView, type TftpInterface, type TftpMinutes, type TftpStatus } from '@shared/tftp'
import { Badge, Button, cn, Dialog, Input, Label, Segmented, Select, Toggle, Tooltip, dataText } from '../../design'
import { writeClipboard } from '../../lib/clipboard'
import { toast } from '../../lib/notify'
import { sessionById, useUi } from '../../store'
import { useTrust } from '../trust/store'
import { formatBytes } from '../files/store'
import { errorText } from '../../lib/errors'
import { orSay } from '../../lib/report'

interface TftpState {
  open: boolean
  status: TftpStatus
  /** performance.now() when `status` arrived (the countdown runs from there). */
  at: number
}
export const useTftp = create<TftpState>(() => ({ open: false, status: { state: 'idle' }, at: 0 }))

let subscribed = false
function subscribe(): void {
  if (subscribed || !window.netaira?.tftp) return
  subscribed = true
  window.netaira.tftp.onEvent((status) => {
    const was = useTftp.getState().status
    useTftp.setState({ status, at: performance.now() })
    if (status.state === 'idle' && was.state !== 'idle') toast(`TFTP server stopped${status.lastStop ? `: ${status.lastStop}` : ''}`)
  })
  void window.netaira.tftp.status().then((status) => useTftp.setState({ status, at: performance.now() }))
}

export function openTftp(): void {
  subscribe()
  useTftp.setState({ open: true })
}

export function stopTftp(): void {
  void orSay('Could not stop the TFTP server', window.netaira.tftp.stop())
}

export function tftpRunning(): boolean {
  return useTftp.getState().status.state !== 'idle'
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Milliseconds left, ticking once a second while a run exists. */
function useRemaining(): number {
  const { status, at } = useTftp()
  const [, tick] = useState(0)
  useEffect(() => {
    if (status.state === 'idle') return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [status.state])
  return status.state === 'idle' ? 0 : status.remainingMs - (performance.now() - at)
}

/** The status-bar item: `TFTP 10.20.0.5:69 · 12:41`, plus transfers and drops. */
export function TftpStatusItem({ className }: { className: string }): React.JSX.Element | null {
  useEffect(subscribe, [])
  const status = useTftp((s) => s.status)
  const left = useRemaining()
  if (status.state === 'idle') return null
  const active = status.transfers.filter((t) => t.state === 'running').length
  const where = `${status.wildcard ? 'all interfaces' : status.address}:${status.port}`
  const finishing = status.state === 'winding-down'
  const rest = [finishing ? `finishing ${active} transfer${active === 1 ? '' : 's'}` : clock(left), ...(!finishing && active ? [`${active} transfer${active === 1 ? '' : 's'}`] : []), ...(status.drops.packets ? [`${status.drops.packets} dropped`] : [])].join(' · ')
  // The address is data (mono); the rest is UI text with tabular figures, so the countdown doesn't jitter.
  const minutes = Math.ceil(left / 60_000)
  return (
    <Tooltip label="TFTP server: show transfers, extend or stop" side="top">
      <button
        data-testid="tftp-status-item"
        aria-label={`TFTP server on ${status.wildcard ? 'all interfaces' : status.address}, port ${status.port}, ${finishing ? 'finishing' : `${minutes} minute${minutes === 1 ? '' : 's'} left`}`}
        className={cn(className, 'tabular-nums', left < 60_000 && !finishing ? 'text-warn hover:text-warn' : '')}
        onClick={openTftp}
      >
        TFTP <span className={dataText}>{where}</span> · {rest}
      </button>
    </Tooltip>
  )
}

const MINUTE_ITEMS = TFTP_MINUTES.map((m) => ({ value: String(m) as `${TftpMinutes}`, label: m === 60 ? '1 hour' : `${m} min` }))
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/

/** Each view lays out its own body and footer band: the footer's buttons need the view's state (design/Dialog.tsx has the same band). */
const BODY = 'flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 py-3.5'
const FOOTER = 'flex shrink-0 justify-end gap-2 border-t border-line bg-surface px-4 py-2.5'

function StartForm(): React.JSX.Element {
  const ui = useUi.getState()
  const tab = ui.tabs.find((t) => t.tabId === ui.activeTabId)
  const session = tab ? sessionById(ui, tab.sessionId) : undefined
  const receiveLocked = useTrust((s) => s.policy.locks.tftpReceiveDisabled)
  const [ifaces, setIfaces] = useState<TftpInterface[]>([])
  const [bind, setBind] = useState('')
  const [port, setPort] = useState('69')
  const [folder, setFolder] = useState<TftpFolderView | null>(null)
  const [allow, setAllow] = useState('')
  const [receive, setReceive] = useState(false)
  const [minutes, setMinutes] = useState<`${TftpMinutes}`>('15')
  const [error, setError] = useState<string | null>(null)
  const [token, setToken] = useState<string | null>(null)
  // Port below 1024 refused on Linux: the dialog offers the one-time fixes (docs/guide/connections.md).
  const [lowPortRefused, setLowPortRefused] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const api = window.netaira.tftp
    void Promise.all([api.interfaces(), api.folder(), tab ? api.peer(tab.tabId) : Promise.resolve(null)]).then(([list, f, peer]) => {
      setIfaces(list)
      setFolder(f)
      const pick = list.find((i) => i.address === peer?.local) ?? list.find((i) => !i.loopback) ?? list[0]
      if (pick) setBind(`${pick.iface}|${pick.address}`)
      if (peer?.remote) setAllow(peer.remote)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [iface, address] = bind.split('|') as [string, string]
  const chosen = ifaces.find((i) => i.iface === iface && i.address === address)
  const allowList = allow.split(/[\s,]+/).filter(Boolean)
  const badAllow = allowList.find((a) => !IPV4.test(a))
  const portN = Number(port)
  // Port 0 (any free port) is for end-to-end tests only; main refuses it otherwise.
  const portOk = /^\d{1,5}$/.test(port) && portN <= 65535 && (portN >= 1 || window.netaira.testMode)
  const canStart = !!chosen && portOk && allowList.length > 0 && allowList.length <= 16 && !badAllow && !!folder && !folder.refusal && !folder.reading && !busy
  const example = chosen && portOk ? tftpExample(session?.platform, chosen.address, portN) : null
  const start = async (wildcardToken?: string) => {
    if (!chosen) return
    setBusy(true)
    setError(null)
    setLowPortRefused(false)
    try {
      const r = await window.netaira.tftp.start({ iface: chosen.iface, address: chosen.address, port: portN, allow: allowList, receive: wildcardToken ? false : receive, minutes: Number(minutes) as TftpMinutes, ...(wildcardToken ? { wildcardToken } : {}) })
      if (r.ok) {
        setToken(null)
        return
      }
      if (r.code === 'cancelled') return
      setError(r.error)
      setToken(r.wildcardToken ?? null)
      setLowPortRefused(r.code === 'EACCES' && document.documentElement.dataset.os === 'linux' && portN < 1024)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  // The chosen path shows at once; the files follow (on Windows the listing asks PowerShell, which
  // can take seconds). A later Choose… wins over an earlier listing still on its way.
  const listing = useRef(0)
  const list = async () => {
    const n = ++listing.current
    const f = await window.netaira.tftp.folder()
    if (n === listing.current) setFolder(f)
  }
  const choose = async () => {
    const n = ++listing.current
    const f = await orSay('Could not use that folder', window.netaira.tftp.chooseFolder())
    if (!f || n !== listing.current) return
    setFolder(f)
    if (f.reading) void list()
  }
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault()
        if (canStart) void start()
      }}
    >
      <div className={BODY}>
      <div className="grid grid-cols-[1fr_7rem] gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tftp-address">Address</Label>
          <div className="flex items-center gap-2">
            <Select id="tftp-address" value={bind} onChange={(e) => setBind(e.target.value)} className="flex-1">
              {ifaces.map((i) => (
                <option key={`${i.iface}|${i.address}`} value={`${i.iface}|${i.address}`}>
                  {i.iface} · {i.cidr ?? i.address}
                </option>
              ))}
            </Select>
            {chosen && !chosen.loopback && (
              <Tooltip label="Reachable from your network, by the allowed devices only">
                <Badge tone="warn">network</Badge>
              </Tooltip>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="tftp-port">Port</Label>
          <Input id="tftp-port" inputMode="numeric" value={port} onChange={(e) => {
            setPort(e.target.value.trim())
            // The refusal was about the port it tried: another port makes it (and its sysctl line) stale.
            if (lowPortRefused) { setError(null); setLowPortRefused(false) }
          }} aria-invalid={!portOk} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label>Folder</Label>
        <div className="flex items-center gap-2">
          <span data-testid="tftp-folder" className="min-w-0 flex-1 truncate font-mono text-xs text-fg-muted">
            {folder?.path ?? '…'}
          </span>
          <Button type="button" size="sm" onClick={() => void choose()}>
            <FolderOpen />
            Choose…
          </Button>
        </div>
        {folder?.refusal ? (
          <p className="flex items-center gap-2 text-xs text-warn">
            {folder.refusal}
            {folder.retry && (
              <Button type="button" size="sm" variant="ghost" onClick={() => void list()}>
                Try again
              </Button>
            )}
          </p>
        ) : folder?.reading ? (
          <ul aria-label="Files served" aria-busy className="rounded-md border border-line bg-surface text-xs">
            <li className="px-2 py-1.5 text-fg-subtle">Reading the folder…</li>
          </ul>
        ) : (
          folder && (
            <>
              <ul aria-label="Files served" className="max-h-32 overflow-auto rounded-md border border-line bg-surface text-xs">
                {folder.files.length === 0 && <li className="px-2 py-1.5 text-fg-subtle">No files yet. Copy the image or config into this folder.</li>}
                {folder.files.map((f) => (
                  <li key={f.name} className="flex justify-between gap-3 px-2 py-1">
                    <span className="truncate font-mono">{f.name}</span>
                    <span className="shrink-0 tabular-nums text-fg-subtle">{formatBytes(f.size)}</span>
                  </li>
                ))}
              </ul>
              {folder.skipped > 0 && <p className="text-xs text-fg-subtle">{folder.skipped === 1 ? '1 file is' : `${folder.skipped} files are`} not served (hidden, links or unsupported names).</p>}
            </>
          )
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tftp-allow">Allowed devices</Label>
        <Input id="tftp-allow" placeholder="The device's address on the TFTP network" value={allow} onChange={(e) => setAllow(e.target.value)} aria-invalid={!!badAllow} />
        {badAllow ? <p className="text-xs text-danger">{`${badAllow} is not an IPv4 address.`}</p> : <p className="text-xs text-fg-subtle">Only these addresses get an answer. A device may send from another interface than the one you connect to.</p>}
      </div>
      {/* Its words beside it: a bare switch in a form said nothing about what it lets in (1.9.1). */}
      <Toggle inline className="-ml-1.5 self-start" checked={receive && !receiveLocked} onChange={setReceive} disabled={receiveLocked} label="Let devices send files to this folder" hint={receiveLocked ? 'Managed by policy' : receive ? 'New files only, up to 256 MB each' : undefined} />
      <div className="flex flex-col gap-1.5">
        <Label>Stop after</Label>
        <Segmented label="Stop after" value={minutes} onChange={setMinutes} items={MINUTE_ITEMS} size="sm" />
      </div>
      {example && (
        <div className="flex items-center gap-2 rounded-md border border-line bg-surface px-2 py-1.5">
          <code className="min-w-0 flex-1 truncate font-mono text-xs">{example}</code>
          <Button type="button" size="sm" variant="ghost" aria-label="Copy the device command" onClick={() => void writeClipboard(example).then(() => toast.success('Command copied'))}>
            <Copy />
            Copy
          </Button>
        </div>
      )}
      {session?.platform === 'junos' && <p className="text-xs text-fg-subtle">Junos does not copy over TFTP. Use the Files panel (SCP) instead.</p>}
      {error && (
        <div role="alert" className="text-xs text-danger">
          {error}
          {lowPortRefused && <LinuxLowPort port={portN} useHighPort={() => { setPort('6969'); setError(null); setLowPortRefused(false) }} />}
          {token && (
            <div className="mt-2 flex flex-col items-start gap-2 text-fg-muted">
              <span>macOS only allows port {port} on all network interfaces. Only the allowed addresses are answered. Receiving is turned off.</span>
              <Button type="button" size="sm" onClick={() => void start(token)} disabled={busy}>
                Listen on all addresses
              </Button>
            </div>
          )}
        </div>
      )}
      </div>
      <div className={FOOTER}>
        <Button type="button" variant="secondary" onClick={() => useTftp.setState({ open: false })}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!canStart}>
          <Play />
          Start
        </Button>
      </div>
    </form>
  )
}

function RunningView({ status }: { status: Extract<TftpStatus, { state: 'running' | 'starting' | 'winding-down' }> }): React.JSX.Element {
  const left = useRemaining()
  const windows = navigator.userAgent.includes('Windows')
  const extend = async () => {
    const r = await orSay('Could not extend the TFTP server', window.netaira.tftp.extend())
    if (r && !r.ok) toast.error('Could not extend the TFTP server', { description: r.error })
  }
  return (
    <div className="flex min-h-0 flex-col">
      <div className={BODY}>
      <div className="text-xs text-fg-muted">
        <div className="font-mono text-sm text-fg">
          {status.wildcard ? 'All interfaces' : status.address}:{status.port}
        </div>
        <div className="truncate font-mono">{status.folder}</div>
        <div>
          {status.state === 'winding-down' ? `Finishing transfers · ${clock(left)} at most` : `${clock(left)} left`} · allowed {status.allow.join(', ')} · receiving {status.receive ? 'on' : 'off'}
        </div>
      </div>
      {windows && status.quiet && <p className="text-xs text-fg-subtle">If the device times out, allow Netaira through Windows Defender Firewall for this network.</p>}
      <section aria-label="Transfers">
        <div className="mb-1 text-xs font-medium text-fg-muted">Transfers</div>
        {status.transfers.length === 0 ? (
          <p className="text-xs text-fg-subtle">None yet.</p>
        ) : (
          <ul className="max-h-48 overflow-auto rounded-md border border-line text-xs">
            {[...status.transfers].reverse().map((t) => (
              <li key={t.id} className="flex items-center gap-2 border-b border-line px-2 py-1 last:border-b-0">
                <span className="w-8 shrink-0 text-fg-subtle">{t.dir === 'get' ? 'sent' : 'got'}</span>
                <span className="min-w-0 flex-1 truncate font-mono">{t.file}</span>
                <span className="shrink-0 font-mono text-fg-subtle">{t.client}</span>
                <span className="shrink-0 tabular-nums">{formatBytes(t.bytes)}{t.total ? ` / ${formatBytes(t.total)}` : ''}</span>
                <Tooltip label={t.error ?? ''} disabled={!t.error}>
                  <span className={cn('shrink-0', t.state === 'done' ? 'text-ok' : t.state === 'running' ? 'text-fg-muted' : 'text-danger')}>
                    {t.state === 'timeout' ? 'timed out' : t.state === 'error' ? 'failed' : t.state}
                  </span>
                </Tooltip>
              </li>
            ))}
          </ul>
        )}
      </section>
      {status.drops.packets > 0 && (
        <section aria-label="Not allowed">
          <div className="mb-1 text-xs font-medium text-fg-muted">Not allowed</div>
          <ul className="text-xs">
            {status.drops.sources.map((s) => (
              <li key={s.address} className="flex justify-between font-mono">
                <span>{s.address}</span>
                <span className="tabular-nums text-fg-subtle">{s.count}</span>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-fg-subtle">
            {status.drops.packets} packets dropped from {status.drops.distinct}
            {status.drops.overflow ? '+' : ''} addresses. To allow one, stop and start again with it.
          </p>
        </section>
      )}
      </div>
      <div className={FOOTER}>
        <Button variant="secondary" onClick={() => useTftp.setState({ open: false })}>
          Close
        </Button>
        <Button onClick={() => void extend()} disabled={!status.canExtend}>
          <Plus />
          Extend 15 min
        </Button>
        <Button variant="danger" onClick={stopTftp}>
          <Square />
          Stop server
        </Button>
      </div>
    </div>
  )
}

export function TftpDialog(): React.JSX.Element {
  useEffect(subscribe, [])
  const open = useTftp((s) => s.open)
  const status = useTftp((s) => s.status)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && useTftp.setState({ open: false })} title="TFTP server" fill bodyClassName="" description={status.state === 'idle' ? 'Serve a folder to your devices for a few minutes. Only the devices you allow get an answer.' : undefined} className="w-[min(560px,94vw)]">
      {status.state === 'idle' ? <StartForm /> : <RunningView status={status} />}
    </Dialog>
  )
}

/** The commands an administrator runs once so Netaira (never root) can use a port below 1024. */
const lowPortCommand = (port: number) => `sudo sysctl -w net.ipv4.ip_unprivileged_port_start=${port}`

function LinuxLowPort({ port, useHighPort }: { port: number; useHighPort: () => void }) {
  const command = lowPortCommand(port)
  return (
    <div data-testid="tftp-low-port" className="mt-2 flex flex-col items-start gap-2 text-fg-muted">
      <span>Use a port above 1023 if the device accepts one (AOS-CX: <code className={dataText}>copy tftp://address:6969/file …</code>):</span>
      <Button type="button" size="sm" onClick={useHighPort}>Use port 6969</Button>
      <span>Or allow low ports once, in a terminal on this computer (any program can then use ports {port}–1023; the guide lists a narrower redirect):</span>
      <div className="flex w-full items-center gap-1.5">
        <code className={cn(dataText, 'min-w-0 flex-1 select-text truncate rounded-sm bg-active px-1.5 py-1 text-fg')} title={command}>{command}</code>
        <Button type="button" size="sm" aria-label="Copy the sysctl command" onClick={() => void writeClipboard(command).then(() => toast('Copied'), () => toast.error('Could not copy'))}><Copy /> Copy</Button>
      </div>
    </div>
  )
}
