import { asConnected } from '@shared/endpoint'
import { endpoint } from '../../lib/quickconnect'
import { useEffect, useState } from 'react'
import { SquareActivity } from 'lucide-react'
import { cn, dataText, Popover, PopoverContent, PopoverTrigger, Tooltip } from '../../design'
import { uiNum } from '../../design/typography'
import { cliModeLabel } from '../../lib/layout'
import { sessionById, useUi, type Tab } from '../../store'
import { writeClipboard } from '../../lib/clipboard'
import { toast } from '../../lib/notify'
import { notifyError } from '../../lib/connect'
import { detectedText, useTabPlatform } from '../sessions/PlatformDetect'
import { AlertJump } from '../terminal/ConnectionStrip'
import { useSignals } from '../terminal/liveness'
import { RttSparkline } from './Sparkline'
import { useLive } from './store'
import { fmtWhen } from '../../lib/time'
import { durationText, MODE_TEXT, sessionSummary } from './session-text'

function useCliMode(tab: Tab): keyof typeof MODE_TEXT | undefined {
  const mode = useLive((s) => s[tab.tabId]?.mode)
  return tab.state === 'connected' ? cliModeLabel(mode, tab.configMode) : undefined
}

/** The activity blip: replays on traffic (vitals are applied at most once per frame). */
function Activity({ id }: { id: string }): React.JSX.Element {
  const at = useSignals((s) => {
    const v = s[id]?.vitals
    return Math.max(v?.rxAt ?? 0, v?.txAt ?? 0)
  })
  return <span aria-hidden className="relative inline-flex h-3 w-0.5">{at > 0 && <span key={at} className="activity-blip" />}</span>
}

/** One row's value that copies itself on click: an address or a log path engineers paste elsewhere. */
function CopyValue({ text, what }: { text: string; what: string }): React.JSX.Element {
  const copy = async () => {
    try { await writeClipboard(text); toast.success(what + ' copied') }
    catch (err) { notifyError('Could not copy the ' + what.toLowerCase(), err) }
  }
  return (
    <Tooltip label="Click to copy" side="top">
      <button type="button" aria-label={`${what} ${text}, copy`} onClick={() => void copy()} className={cn('-mx-1 min-w-0 truncate rounded-sm px-1 text-left text-fg hover:bg-hover active:bg-active', dataText)}>
        {text}
      </button>
    </Tooltip>
  )
}

/**
 * The session popover's rows (P2-3), shared by the status bar's Session item and the pane strip's
 * info button (one body, so they never disagree): what an engineer reaches for, each once. Address
 * and log path copy on click. Mounted only while open, so "Connected for" ticks only then.
 */
export function SessionRows({ tab }: { tab: Tab }): React.JSX.Element {
  const mode = useCliMode(tab)
  const vitals = useSignals((s) => s[tab.tabId]?.vitals)
  const session = useUi((s) => sessionById(s, tab.sessionId))
  const platform = useTabPlatform(tab)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(t)
  }, [])
  const connectedAt = vitals?.connectedAt
  const rtt = vitals?.sampledAt ? vitals.echoRtt : undefined
  const address = session ? endpoint(asConnected(session, tab.endpoint)) : ''
  const row = 'contents'
  const dt = 'text-fg-subtle'
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 text-xs">
      {tab.state !== 'connected' && (
        <div className={row}><dt className={dt}>State</dt><dd className="text-fg">{tab.state}</dd></div>
      )}
      {address && (
        <div className={row} data-session-row="address"><dt className={dt}>Address</dt><dd className="min-w-0"><CopyValue text={address} what="Address" /></dd></div>
      )}
      {platform?.state === 'known' && (
        <div className={row} data-session-row="platform"><dt className={dt}>Platform</dt><dd className="text-fg">{detectedText(platform.platform, platform.version)}</dd></div>
      )}
      {mode && (
        <div className={row} data-session-row="mode">
          <dt className={dt}>Mode</dt>
          <dd data-cli-mode={mode} className={cn('min-w-0 truncate', mode === 'config' ? 'text-warn' : 'text-fg')}>
            {MODE_TEXT[mode]}{mode === 'config' && tab.cliMode && <span className={dataText}> · {tab.cliMode}</span>}
          </dd>
        </div>
      )}
      {connectedAt && (
        <div className={row} data-session-row="uptime">
          <dt className={dt}>Connected for</dt>
          <dd className={cn('text-fg', uiNum)} title={fmtWhen(connectedAt, { seconds: true })}>{durationText(now - connectedAt)}</dd>
        </div>
      )}
      {tab.state === 'connected' && (
        <div className={row} data-session-row="rtt">
          <dt className={dt}>Round trip</dt>
          <dd className={cn('flex items-center gap-2 text-fg', uiNum)}>
            <span aria-label="Device echo round trip">{rtt !== undefined ? `${rtt} ms` : 'Waiting for an echo'}</span>
            <RttSparkline id={tab.tabId} className="shrink-0" />
          </dd>
        </div>
      )}
      {/* Where the connection got to (the last step: "Authenticated as admin"): the strip shows it only for a moment. */}
      {vitals?.steps.length ? (
        <div className={row} data-session-row="login">
          <dt className={dt}>Connection</dt>
          <dd className="min-w-0 truncate text-fg-muted">{vitals.steps.at(-1)}</dd>
        </div>
      ) : null}
      {tab.logPath && (
        <div className={row} data-session-row="log"><dt className={dt}>Log file</dt><dd className="min-w-0"><CopyValue text={tab.logPath} what="Log path" /></dd></div>
      )}
    </dl>
  )
}

/**
 * G9: the focused session in one status-bar item. The bar shows "Session" (and a CFG badge while
 * the device is in configuration mode: that is a safety state, so it stays glanceable). Mode,
 * how long it has been connected and the echo round trip with its sparkline live in the popover.
 * A severe syslog count stays in the bar beside it: it is an alert with a jump, not a vital.
 */
export function SessionItem({ tab, name, className }: { tab: Tab; name: string; className: string }): React.JSX.Element {
  const mode = useCliMode(tab)
  const summary = useSignals((s) => {
    const v = s[tab.tabId]?.vitals
    return sessionSummary(undefined, undefined, v?.sampledAt ? v.echoRtt : undefined)
  })
  const [open, setOpen] = useState(false)
  const label = `Session${mode === 'config' ? ' CFG' : ''} details, ${name}`
  const tip = [mode ? MODE_TEXT[mode] : tab.state === 'connected' ? undefined : tab.state, summary].filter(Boolean).join(' · ')
  return (
    <span className="flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip label={tip ? `Session · ${tip}` : 'Session'} side="top" disabled={open}>
          <PopoverTrigger data-testid="session-item" aria-label={label} className={cn(className, 'data-[state=open]:bg-active data-[state=open]:text-fg')}>
            {/* An icon like its neighbours (Overview, Files, Device); the label folds with theirs below 1000 px. */}
            <SquareActivity aria-hidden className="size-3" />
            <span className="max-[1000px]:hidden">Session</span>
            <Activity id={tab.tabId} />
            {mode === 'config' && (
              <span data-cfg-badge className="rounded-sm bg-warn-soft px-1 text-2xs font-medium text-warn">CFG</span>
            )}
          </PopoverTrigger>
        </Tooltip>
        <PopoverContent
          side="top"
          align="end"
          sideOffset={8}
          aria-label={label}
          className="w-72"
          // Focus the popover, not its first copy button: its tooltip would take the first Esc.
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus() }}
          onCloseAutoFocus={(event) => {
            // A keyboard shortcut can open another dialog while this popover is unmounting.
            const active = document.activeElement
            if (active && active !== document.body && event.currentTarget instanceof HTMLElement && !event.currentTarget.contains(active)) event.preventDefault()
          }}
        >
          <p className="mb-2 truncate text-sm font-medium text-fg">{name}</p>
          <SessionRows tab={tab} />
        </PopoverContent>
      </Popover>
      <AlertJump tab={tab} />
    </span>
  )
}
