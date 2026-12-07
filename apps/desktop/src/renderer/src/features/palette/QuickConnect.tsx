import { SESSION_PLATFORM_LABELS as PLATFORM_LABELS } from '@netaira/guard'
import { Check, CornerDownLeft, Loader2, Server, TriangleAlert, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn, CommandFooter, CommandInputRow, CommandSurface, commandInput, commandRow } from '../../design'
import { recentEndpoints } from '../../lib/quick-history'
import { focusOrOpen, quickConnect } from '../../lib/connect'
import { parseQuickConnect, quickMatches, type QuickTarget } from '../../lib/quickconnect'
import { useUi } from '../../store'

const PROTO_LABEL: Record<QuickTarget['protocol'], string> = { ssh: 'SSH', telnet: 'Telnet', raw: 'Raw TCP', serial: 'Serial' }

/** One line describing what Enter will do: "SSH · admin@10.0.0.1:2222 · Cisco IOS-XE". */
export function describeTarget(t: QuickTarget): string {
  const s = t.serial
  const extra = s ? `${s.dataBits}${s.parity[0]!.toUpperCase()}${s.stopBits}${s.flow !== 'none' ? ' ' + s.flow : ''}` : PLATFORM_LABELS[t.platform]
  return [PROTO_LABEL[t.protocol], t.label, extra].join(' · ')
}

const EXAMPLES = ['admin@10.0.0.1:2222', 'ssh://admin@core-sw1', 'telnet://ts1:2003', 'serial:///dev/ttyUSB0?baud=115200']

/** Mod+O: connect to a host without saving it first. */
export function QuickConnect(): React.JSX.Element {
  const open = useUi((s) => s.quickOpen)
  const [pending, setPending] = useState<string | null>(null)
  const state = useUi((s) => pending ? s.tabs.find((tab) => tab.sessionId === pending)?.state : undefined)
  const [text, setText] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const history = useRef<HTMLDivElement>(null)
  const acceptHistory = (endpoint: string) => {
    setText(endpoint)
    input.current?.focus()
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
  const matches = open ? quickMatches(text, sessions.filter((s) => !s.ephemeral), recentEndpoints()) : { sessions: [], recents: [] }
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
  const showError = !!parsed && !parsed.ok && settled === text
  const close = () => useUi.getState().set({ quickOpen: false })
  const go = async () => {
    if (!parsed?.ok) return setSettled(text)
    if (pending) return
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
      aria-describedby="quick-connect-hint"
    >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              go()
            }}
          >
            <CommandInputRow icon={<Zap />}>
              <input
                autoFocus
                ref={input}
                aria-autocomplete="list"
                aria-controls={anyMatch && !pending ? 'quick-endpoints' : undefined}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' && !pending && anyMatch) {
                    e.preventDefault()
                    history.current?.querySelector('button')?.focus()
                  }
                }}
                spellCheck={false}
                aria-label="Quick connect"
                value={text}
                readOnly={!!pending}
                onChange={(e) => setText(e.target.value)}
                placeholder="user@host:port, telnet://host, serial:///dev/ttyUSB0"
                className={cn(commandInput, 'font-mono placeholder:font-sans')}
              />
            </CommandInputRow>
          </form>
          <div id="quick-connect-hint" className="px-4 py-3 text-sm" aria-live="polite">
            {parsed?.ok ? (
              <button type="button" disabled={!!pending} onClick={() => void go()} className="flex h-7 w-full cursor-default items-center gap-2.5 rounded-md bg-active px-2 text-left text-fg">
                <span className="flex-1 truncate">
                  {state === 'connected' ? 'Connected: ' : state === 'down' ? 'Connection failed: ' : pending ? 'Connecting: ' : 'Connect: '}<span className="font-mono text-xs text-fg-muted">{describeTarget(parsed.target)}</span>
                </span>
                {state === 'connected' ? <Check className="size-3.5 animate-evidence-in text-ok" /> : pending && state !== 'down' ? <Loader2 className="size-3.5 animate-spin text-warn" /> : <CornerDownLeft className="size-3.5 text-fg-subtle" />}
              </button>
            ) : parsed && !parsed.ok && showError ? (
              <p className="flex min-h-7 items-center gap-2.5 px-2 text-danger">
                <TriangleAlert className="size-3.5 shrink-0" />
                {parsed.error}
              </p>
            ) : (
              <div className="flex flex-col gap-1 px-2 py-1 text-xs text-fg-subtle">
                <span>Not saved: use “Save as session” on the tab to keep it.</span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 font-mono">
                  {EXAMPLES.map((x) => (
                    <button key={x} type="button" className="cursor-default transition-colors duration-[var(--dur-fast)] hover:text-fg" onClick={() => setText(x)}>
                      {x}
                    </button>
                  ))}
                </span>
              </div>
            )}
            {state === 'down' && <button className="mt-1 flex h-7 items-center rounded-md px-2 text-accent transition-colors duration-[var(--dur-fast)] hover:bg-hover active:bg-active" onClick={close}>Show connection details</button>}
            {!pending && anyMatch && <div id="quick-endpoints" ref={history} onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
              const button = (e.target as HTMLElement).closest('button')
              if (!button) return
              e.preventDefault()
              const all = [...(history.current?.querySelectorAll('button') ?? [])]
              const next = all[all.indexOf(button) + (e.key === 'ArrowDown' ? 1 : -1)]
              if (next) next.focus()
              else input.current?.focus()
            }} className="mt-2 space-y-1 border-t border-line pt-2">
              {matches.sessions.length > 0 && <div role="group" aria-label="Saved sessions">
                <p className="px-2 pb-0.5 text-2xs font-medium text-fg-subtle">Saved sessions</p>
                {matches.sessions.map((s) => <button key={s.id} type="button" className={cn(commandRow, 'w-full transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg focus-visible:bg-active focus-visible:text-fg active:bg-active')} onClick={() => { close(); focusOrOpen(s) }}>
                  <Server /><span className="truncate">{s.name}</span><span className="truncate font-mono text-2xs text-fg-subtle">{s.username ? s.username + '@' : ''}{s.host}:{s.port}</span>
                </button>)}
              </div>}
              {suggestions.length > 0 && <div role="group" aria-label="Recent endpoints">
                <p className="px-2 pb-0.5 text-2xs font-medium text-fg-subtle">Recent endpoints</p>
                {suggestions.map((endpoint) => <button key={endpoint} type="button" className={cn(commandRow, 'w-full font-mono text-xs transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg focus-visible:bg-active focus-visible:text-fg active:bg-active')} onClick={() => acceptHistory(endpoint)}><span className="truncate">{endpoint}</span></button>)}
              </div>}
            </div>}
          </div>
          <CommandFooter hints={[['Enter', 'connect'], ['Esc', 'close']]} />
    </CommandSurface>
  )
}
