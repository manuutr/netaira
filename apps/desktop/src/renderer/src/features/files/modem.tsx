import { ArrowDownToLine, ArrowUpFromLine, FolderSearch, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { isModem, MODEM_NAMES, type ModemProtocol, type TransferItem } from '@shared/files'
import { Button, Tooltip } from '../../design'
import { toast } from '../../lib/notify'
import { useUi } from '../../store'
import { formatBytes, subscribeTransfers, useFiles } from './store'
import { errorText } from '../../lib/errors'

/**
 * XMODEM/YMODEM over the terminal connection (ROMMON and bootloader recovery on a serial console,
 * also over Telnet and SSH). Started only by the user, from the tab menu or the palette, never by
 * device output: the device side is started first (`xmodem -c file` in ROMMON), then the tab.
 */
export interface ModemEntry {
  id: string
  title: string
  direction: 'upload' | 'download'
  protocol: ModemProtocol
}

export const MODEM_ENTRIES: ModemEntry[] = [
  { id: 'transfer.xmodemSend', title: 'Send file with XMODEM…', direction: 'upload', protocol: 'xmodem' },
  { id: 'transfer.xmodem1kSend', title: 'Send file with XMODEM-1K…', direction: 'upload', protocol: 'xmodem-1k' },
  { id: 'transfer.ymodemSend', title: 'Send file with YMODEM…', direction: 'upload', protocol: 'ymodem' },
  { id: 'transfer.xmodemReceive', title: 'Receive with XMODEM…', direction: 'download', protocol: 'xmodem' },
  { id: 'transfer.ymodemReceive', title: 'Receive with YMODEM…', direction: 'download', protocol: 'ymodem' }
]

/** Run one entry on a tab: main opens the file dialog (send) or uses the download folder (receive). */
export async function startModem(tabId: string, e: ModemEntry): Promise<void> {
  subscribeTransfers()
  const api = window.netaira.transfer
  try {
    const item = e.direction === 'upload' ? await api.modemSend({ tabId, protocol: e.protocol }) : await api.modemReceive({ tabId, protocol: e.protocol === 'ymodem' ? 'ymodem' : 'xmodem' })
    if (item && e.direction === 'download') void api.downloadDir().then((downloadDir) => useFiles.setState({ downloadDir }))
  } catch (err) {
    toast.error(e.direction === 'upload' ? 'Could not send the file' : 'Could not start the receive', { description: errorText(err) })
  }
}

/** The newest XMODEM/YMODEM transfer on a tab. */
function useModemItem(tabId: string): TransferItem | undefined {
  return useFiles((s) => {
    for (let i = s.items.length - 1; i >= 0; i--) {
      const it = s.items[i]!
      if (it.tabId === tabId && isModem(it.protocol)) return it
    }
    return undefined
  })
}

const STATE: Record<TransferItem['state'], string> = { queued: 'Waiting', running: '', done: 'Done', error: 'Failed', cancelled: 'Cancelled', skipped: 'Skipped' }

/**
 * A compact strip under the connection strip while an XMODEM/YMODEM transfer runs on this tab:
 * blocks, bytes, rate, retries, and Abort (CAN CAN to the device). After it ends the result stays
 * a few seconds (a failure until dismissed).
 */
export function ModemStrip({ tabId }: { tabId: string }): React.JSX.Element | null {
  useEffect(() => subscribeTransfers(), [])
  const it = useModemItem(tabId)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const finished = !!it && it.state !== 'running' && it.state !== 'queued'
  useEffect(() => {
    if (!it || !finished || it.state === 'error') return
    const timer = setTimeout(() => setDismissed(it.id), 8000)
    return () => clearTimeout(timer)
  }, [it?.id, it?.state, finished])
  if (!it || dismissed === it.id) return null
  const api = window.netaira.transfer
  const name = MODEM_NAMES[it.protocol as ModemProtocol]
  const Dir = it.direction === 'upload' ? ArrowUpFromLine : ArrowDownToLine
  const pct = it.size > 0 ? Math.min(100, (it.done / it.size) * 100) : 0
  const waiting = it.state === 'running' && !it.blocks
  const tone = it.state === 'error' ? 'text-danger' : it.state === 'done' ? 'text-ok' : 'text-fg-muted'
  const label = `${name} ${it.direction === 'upload' ? 'send' : 'receive'} ${it.localName}`
  return (
    <div data-modem-strip role="status" aria-label={label} className="absolute inset-x-0 top-7 z-10 flex h-7 items-center gap-2 overflow-hidden border-b border-line bg-surface px-3 text-2xs text-fg-muted">
      <Dir aria-hidden className="size-3.5 shrink-0 text-fg-subtle" />
      <span className="shrink-0 font-medium uppercase tracking-[0.02em] text-fg-subtle">{name}</span>
      <span className="min-w-0 truncate text-fg" title={it.localName}>
        {it.localName}
      </span>
      {it.state === 'running' || it.state === 'queued' ? (
        <span className="ml-auto flex shrink-0 items-center gap-3 tabular-nums">
          {waiting ? (
            <span>{it.direction === 'upload' ? 'Waiting for the device to ask for the file (NAK or C)…' : 'Asking the device to send…'}</span>
          ) : (
            <>
              <span>{it.blocks ?? 0} blocks</span>
              <span>
                {formatBytes(it.done)}
                {it.size ? ` of ${formatBytes(it.size)}` : ''}
              </span>
              <span>{formatBytes(it.speed)}/s</span>
              <span className={it.retries ? 'text-warn' : undefined}>{it.retries ?? 0} retries</span>
            </>
          )}
          <Button size="sm" variant="ghost" aria-label={`Abort ${label}`} onClick={() => void api.cancel(it.id)}>
            Abort
          </Button>
        </span>
      ) : (
        <span className={`ml-auto flex min-w-0 items-center gap-2 ${tone}`}>
          <span className="truncate" title={it.error}>
            {STATE[it.state]}
            {it.state === 'done' && ` · ${formatBytes(it.size || it.done)} · ${it.blocks ?? 0} blocks${it.retries ? ` · ${it.retries} retries` : ''}`}
            {it.error && ` · ${it.error}`}
          </span>
          {it.state === 'done' && it.direction === 'download' && (
            <Tooltip label="Show in folder">
              <Button variant="ghost" size="icon-sm" aria-label={`Show ${it.localName} in folder`} onClick={() => void api.reveal(it.id)}>
                <FolderSearch />
              </Button>
            </Tooltip>
          )}
          <Tooltip label="Dismiss">
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => setDismissed(it.id)}>
              <X />
            </Button>
          </Tooltip>
        </span>
      )}
      {(it.state === 'running' || it.state === 'queued') && it.size > 0 && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-accent transition-[width] duration-[var(--dur-base)]" style={{ width: `${pct}%` }} />}
    </div>
  )
}

/** The active tab, when it is connected (a transfer needs the live connection). */
export function modemTab(): string | null {
  const ui = useUi.getState()
  const t = ui.tabs.find((x) => x.tabId === ui.activeTabId)
  return t?.state === 'connected' ? t.tabId : null
}
