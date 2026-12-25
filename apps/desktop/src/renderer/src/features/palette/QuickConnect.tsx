import { SESSION_PLATFORM_LABELS as PLATFORM_LABELS } from '@netaira/guard'
import { Check, CornerDownLeft, Loader2, Server, TriangleAlert, X, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { cn, CommandFooter, CommandInputRow, CommandSurface, commandInput, commandRow } from '../../design'
import { recentEndpoints } from '../../lib/quick-history'
import { focusOrOpen, quickConnect } from '../../lib/connect'
import { endpoint, parseQuickConnect, quickMatches, type QuickTarget } from '../../lib/quickconnect'
import { useUi } from '../../store'
import { reconnectTab } from '../terminal/ConnectionStrip'

const PROTO_LABEL: Record<QuickTarget['protocol'], string> = { ssh: 'SSH', telnet: 'Telnet', raw: 'Raw TCP', serial: 'Serial' }

/** One line describing what Enter will do: "SSH · admin@10.0.0.1:2222 · Cisco IOS-XE". */
export function describeTarget(t: QuickTarget): string {
  const s = t.serial
  const extra = s ? `${s.dataBits}${s.parity[0]!.toUpperCase()}${s.stopBits}${s.flow !== 'none' ? ' ' + s.flow : ''}` : PLATFORM_LABELS[t.platform]
  return [PROTO_LABEL[t.protocol], t.label, extra].join(' · ')
}

/** Why it failed, without the address (it is in the box above): "Connection refused". */
export function failReason(detail: string | undefined, label: string): string {
  const d = (detail ?? '').trim()
  const why = d.startsWith(label + ':') ? d.slice(label.length + 1).trim() : d
  return why ? why[0]!.toUpperCase() + why.slice(1) : 'Connection failed'
}

const EXAMPLES = [
  ['SSH', 'admin@192.0.2.1:2222', '192.0.2.1'],
  ['Telnet', 'telnet://lab-switch:2003', 'lab-switch'],
  ['Raw TCP', 'raw://192.0.2.1:4001', '192.0.2.1'],
  ['Serial', 'serial:///dev/ttyUSB0?baud=115200', '/dev/ttyUSB0']
] as const

/** Mod+O: connect to a host without saving it first. */
export function QuickConnect(): React.JSX.Element {
  const open = useUi((s) => s.quickOpen)
  const [pending, setPending] = useState<string | null>(null)
  const tab = useUi((s) => pending ? s.tabs.find((t) => t.sessionId === pending) : undefined)
  const state = tab?.state
  // A failed try leaves the address ready to edit; Enter tries the same one again, in the same tab.
  const failed = state === 'down' ? tab : undefined
  const busy = !!pending && !failed
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const fillTarget = (endpoint: string, select?: string) => {
    setPending(null)
    setText(endpoint)
    input.current?.focus()
    if (select) {
      const start = endpoint.indexOf(select)
      requestAnimationFrame(() => {
        if (input.current?.value === endpoint) input.current.setSelectionRange(start, start + select.length)
      })
    }
  }
  useEffect(() => {
    if (open) { setText(''); setPending(null) }
  }, [open])
  useEffect(() => {
    if (!open || state !== 'connected') return
    const timer = setTimeout(() => useUi.getState().set({ quickOpen: false }), 200)
    return () => clearTimeout(timer)
  }, [open, state])
  const sessions = useUi((s) => s.sessions)
  // P2-6: saved sessions and recent endpoints that start with what is typed.
  const recents = useMemo(() => open ? recentEndpoints() : [], [open])
  const matches = useMemo(() => open ? quickMatches(text, sessions, recents) : { sessions: [], recents: [] }, [open, text, sessions, recents])
  const suggestions = matches.recents
  const anyMatch = matches.sessions.length + suggestions.length > 0
  const parsed = parseQuickConnect(text)
  // Round 8: "10.1.1." is an address half typed, not a mistake yet: the error waits for a pause
  // (or Enter) instead of flashing red on every keystroke.
  const [settled, setSettled] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 700)
    return () => clearTimeout(timer)
  }, [text])
  const browse = !pending && (anyMatch || !text.trim())
  const error = text.trim() && settled === text && !parsed?.ok && !anyMatch
    ? parsed?.error ?? 'Enter a hostname, IP address or serial path.'
    : null
  const close = () => useUi.getState().set({ quickOpen: false })
  const go = async () => {
    if (!parsed?.ok) return setSettled(text)
    if (busy) return
    if (failed) return reconnectTab(failed)
    setPending('opening')
    const session = await quickConnect(parsed.target)
    setPending(session?.id ?? null)
  }

  return (
    <CommandSurface
      open={open}
      onOpenChange={(o) => useUi.getState().set({ quickOpen: o })}
      title="Quick connect"
      description="Connect to a host without saving it"
    >
          <form className="shrink-0"
            onSubmit={(e) => {
              e.preventDefault()
              go()
            }}
          >
            <CommandInputRow icon={<Zap />}>
              <input
                autoFocus
                ref={input}
                aria-invalid={!!error}
                aria-describedby={error ? 'quick-error' : failed ? 'quick-failed' : undefined}
                aria-controls={browse ? 'quick-endpoints' : undefined}
                onKeyDown={(e) => {
                  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && browse) {
                    e.preventDefault()
                    const rows = history.current?.querySelectorAll('button')
                    rows?.[e.key === 'ArrowDown' ? 0 : rows.length - 1]?.focus()
                  }
                }}
                spellCheck={false}
                aria-label="Quick connect"
                value={text}
                readOnly={busy}
                onChange={(e) => {
                  setText(e.target.value)
                  if (failed) setPending(null)
                }}
                placeholder="Enter user@host:port or find a saved session"
                className={cn(commandInput, 'font-mono placeholder:font-sans')}
              />
              {text && !busy && (
                <button type="button" aria-label="Clear address" onClick={() => fillTarget('')} className="grid size-7 shrink-0 place-items-center rounded-md text-fg-muted hover:bg-hover hover:text-fg">
                  <X className="size-4" />
                </button>
              )}
            </CommandInputRow>
          </form>
          <div id="quick-connect-hint" className="min-h-0 overflow-y-auto px-3 py-3 text-sm">
            <div aria-live="polite">
              {failed && parsed?.ok && (
                <p id="quick-failed" className="mb-1 flex min-h-7 items-center gap-2.5 px-2 text-danger">
                  <TriangleAlert className="size-3.5 shrink-0" />
                  {failReason(failed.detail, parsed.target.label)}
                </p>
              )}
              {parsed?.ok ? (
                <button type="button" disabled={busy} onClick={() => void go()} className="flex h-7 w-full cursor-default items-center gap-2.5 rounded-md bg-active px-2 text-left text-fg">
                  <span className="flex-1 truncate">
                    {state === 'connected' ? 'Connected: ' : failed ? 'Try again: ' : pending ? 'Connecting: ' : 'Connect: '}<span className="font-mono text-xs text-fg-muted">{describeTarget(parsed.target)}</span>
                  </span>
                  {state === 'connected' ? <Check className="size-3.5 animate-evidence-in text-ok" /> : busy ? <Loader2 className="size-3.5 animate-spin text-warn" /> : <CornerDownLeft className="size-3.5 text-fg-subtle" />}
                </button>
              ) : error ? (
                <p id="quick-error" className="flex min-h-7 items-center gap-2.5 break-all px-2 text-danger">
                  <TriangleAlert className="size-3.5 shrink-0" />
                  {error}
                </p>
              ) : text.trim() && !anyMatch ? (
                <p className="flex min-h-7 items-center px-2 text-xs text-fg-muted">Enter a hostname, IP address or serial path.</p>
              ) : null}
            </div>
            {browse && <div id="quick-endpoints" ref={history} onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
              const button = (e.target as HTMLElement).closest('button')
              if (!button) return
              e.preventDefault()
              const all = [...(history.current?.querySelectorAll('button') ?? [])]
              const next = all[all.indexOf(button) + (e.key === 'ArrowDown' ? 1 : -1)]
              if (next) next.focus()
              else input.current?.focus()
            }} className={cn('space-y-1', parsed?.ok && 'mt-2 border-t border-line pt-2')}>
              {matches.sessions.length > 0 && <div role="group" aria-label="Saved sessions">
                <p className="px-2 pb-0.5 text-2xs font-medium text-fg-subtle">Saved sessions</p>
                {matches.sessions.map((s) => <button key={s.id} type="button" className={cn(commandRow, 'w-full transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg focus-visible:bg-active focus-visible:text-fg active:bg-active')} onClick={() => { close(); focusOrOpen(s) }}>
                  <Server /><span className="truncate">{s.name}</span><span className="truncate font-mono text-2xs text-fg-subtle">{endpoint(s)}</span>
                </button>)}
              </div>}
              {suggestions.length > 0 && <div role="group" aria-label="Recent endpoints">
                <p className="px-2 pb-0.5 text-2xs font-medium text-fg-subtle">Recent endpoints</p>
                {suggestions.map((endpoint) => <button key={endpoint} type="button" className={cn(commandRow, 'w-full font-mono text-xs transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg focus-visible:bg-active focus-visible:text-fg active:bg-active')} onClick={() => fillTarget(endpoint)}><span className="truncate">{endpoint}</span></button>)}
              </div>}
              {!text.trim() && (
                <div role="group" aria-label="Connection examples" className={anyMatch ? 'mt-2 border-t border-line pt-2' : undefined}>
                  <p className="px-2 pb-1 text-xs font-medium text-fg-muted">Choose an example to edit</p>
                  {EXAMPLES.map(([protocol, example, host]) => (
                    <button key={protocol} type="button" className={cn(commandRow, 'h-8 w-full hover:bg-hover hover:text-fg focus-visible:bg-active')} onClick={() => fillTarget(example, host)}>
                      <span className="w-16 shrink-0 text-left font-medium text-fg">{protocol}</span>
                      <span className="truncate font-mono text-xs">{example}</span>
                      <CornerDownLeft aria-hidden className="ml-auto" />
                    </button>
                  ))}
                  <p className="mt-2 px-2 text-xs text-fg-subtle">To keep a connection, choose “Save as session” on its tab.</p>
                </div>
              )}
            </div>}
          </div>
          <CommandFooter hints={[
            ...(browse ? [['↑ ↓', 'browse'] as [string, string]] : []),
            ...(!busy && parsed?.ok ? [['Enter', failed ? 'try again' : 'connect'] as [string, string]] : []),
            ['Esc', 'close']
          ]} />
    </CommandSurface>
  )
}
