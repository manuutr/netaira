import { useEffect, useReducer, useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import type { PromptAnswer, PromptRequest } from '@shared/types'
import { Button, cn, Dialog, Input, Label } from '@/design'
import { useUi } from '../../store'
import { QUIET_MS, typingIn, waitsForTab } from './waiting'

/** How long a sign-in answer holds the dialog when nothing else releases it (a backstop only). */
const HOLD_MS = 8000

/**
 * Shows connection prompts (changed host key, MFA rounds, passphrases) one at a time.
 * Prompts queue: a reconnect storm can't stack dialogs on top of each other.
 *
 * A sign-in answer holds the dialog ("Signing in…") until the device decides: a rejected password
 * or the next hop's question swaps in place, and the dialog closes once the tab connects or goes
 * down. It used to close on Enter and open again a moment later for a wrong password, a blink.
 *
 * It never takes the keyboard from work on another device (waiting.ts): a reconnect in the background
 * waits, with a key on its row, until its tab is focused.
 */
export function PromptDialog(): React.JSX.Element | null {
  const [queue, setQueue] = useState<PromptRequest[]>([])
  const [held, setHeld] = useState<PromptRequest | null>(null)
  useEffect(() => {
    const offAsk = window.netaira.prompts.onAsk((r) => {
      // G7: the sign-in dialog never stacks on the quick-connect panel that started the connection.
      if (useUi.getState().quickOpen) useUi.getState().set({ quickOpen: false })
      setHeld(null)
      setQueue((q) => [...q, r])
    })
    const offDone = window.netaira.prompts.onDone((id) => setQueue((q) => q.filter((r) => r.id !== id)))
    return () => {
      offAsk()
      offDone()
    }
  }, [])
  // The hold ends when the tab stops connecting (connected, down, closed), or at the backstop.
  const heldTab = held?.tabId
  const heldState = useUi((s) => (heldTab ? s.tabs.find((t) => t.tabId === heldTab)?.state ?? 'closed' : undefined))
  useEffect(() => {
    if (!heldTab) return
    if (heldState !== 'connecting' && heldState !== 'reconnecting') return setHeld(null)
    const timer = setTimeout(() => setHeld(null), HOLD_MS)
    return () => clearTimeout(timer)
  }, [heldTab, heldState])
  const tabs = useUi((s) => s.tabs)
  const activeTabId = useUi((s) => s.activeTabId)
  const waiting = queue.filter((r) => waitsForTab(r, tabs, activeTabId)).flatMap((r) => r.tabId ?? []).join(' ')
  useEffect(() => useUi.getState().setSignIn(waiting ? waiting.split(' ') : []), [waiting])
  const next = queue.find((r) => !waitsForTab(r, tabs, activeTabId))
  // Once open, a dialog stays (also from one question to the next); only opening waits for a pause.
  const open = useRef(false)
  const openedFrom = useRef<HTMLElement | null>(null)
  const typedAt = useRef({ terminal: -Infinity, field: -Infinity })
  const [, recheck] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const where = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey ? typingIn(e.target) : null
      if (where) typedAt.current[where] = performance.now()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  const reconnecting = !!next?.tabId && tabs.some((t) => t.tabId === next.tabId && t.state === 'reconnecting')
  const lastTyped = reconnecting ? Math.max(typedAt.current.terminal, typedAt.current.field) : typedAt.current.terminal
  const pause = !next || open.current ? 0 : lastTyped + QUIET_MS - performance.now()
  useEffect(() => {
    if (pause <= 0) return
    const timer = setTimeout(recheck, pause)
    return () => clearTimeout(timer)
  })
  const current = (pause > 0 ? undefined : next) ?? held ?? undefined
  // Where the keyboard was before the first of several questions: the next one opens from a field that goes.
  if (current && !open.current) openedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  open.current = !!current
  if (!current) return null
  const busy = !next
  const reply = (v: PromptAnswer) => {
    if (busy) return setHeld(null)
    // By id: a prompt may have been answered elsewhere (onDone) or queued meanwhile.
    setQueue((q) => q.filter((r) => r.id !== current.id))
    if (v !== null && current.tabId) setHeld(current)
    void window.netaira.prompts.answer(current.id, v)
  }
  // Keyed by tab, so the next question for the same connection replaces this one in place.
  return <PromptBody key={current.tabId ?? current.id} req={current} busy={busy} reply={reply} openedFrom={openedFrom.current} />
}

function PromptBody({ req, busy, reply, openedFrom }: { req: PromptRequest; busy: boolean; reply: (v: PromptAnswer) => void; openedFrom: HTMLElement | null }): React.JSX.Element {
  const p = req.prompt
  const host = p.host
  // The session, and its host when the name doesn't already say it ("admin@10.0.0.5" is not "admin@10.0.0.5 (10.0.0.5)").
  const where = req.sessionName && req.sessionName !== host ? (req.sessionName.includes(host) ? req.sessionName : `${req.sessionName} (${host})`) : host
  const [values, setValues] = useState<string[]>(() => (p.kind === 'keyboard-interactive' ? p.prompts.map(() => '') : ['']))
  const first = useRef<HTMLInputElement>(null)
  // A new question in the same dialog (a rejected password, the next hop): fresh, empty fields,
  // focused. Never carry a typed secret over to another question.
  const asked = useRef(req.id)
  useEffect(() => {
    if (asked.current === req.id) return
    asked.current = req.id
    setValues(p.kind === 'keyboard-interactive' ? p.prompts.map(() => '') : [''])
    first.current?.focus()
  }, [req.id, p])
  // Radix focuses the first focusable element (the header's close button) once the portal has
  // mounted, which is after our effects run; Enter would then cancel. Pick the target here instead.
  const focusOnOpen = (target: React.RefObject<HTMLElement | null>) => (e: Event) => {
    if (!target.current) return
    e.preventDefault()
    target.current.focus()
  }

  const fields = p.kind === 'keyboard-interactive' ? p.prompts : [{ prompt: p.label, echo: false }]
  const title = p.kind === 'keyboard-interactive' ? p.name || 'Authentication' : p.secret === 'passphrase' ? 'Key passphrase' : 'Password'
  // An empty k-i instructions line used to read "<host> asks:" with nothing after it (P2-6). The
  // device's own title often names the session already ("Sign in to core-sw1"): then nothing repeats it.
  const description =
    p.kind === 'keyboard-interactive'
      ? p.instructions || (title.includes(req.sessionName || host) ? undefined : where)
      : `${where} needs your ${p.secret}. It is used for this connection only.`
  const errorId = `prompt-error-${req.id}`
  // The last rejection is old news once the next answer is on its way: hidden, its line kept so
  // the dialog doesn't shrink and grow back.
  const error = busy ? undefined : req.error
  const submit = () => {
    if (!busy) reply(p.kind === 'keyboard-interactive' ? values : values[0] ?? '')
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && reply(null)}
      onOpenAutoFocus={focusOnOpen(first)}
      uninvited
      openedFrom={openedFrom}
      title={title}
      description={description}
      footer={
        <>
          <Button onClick={() => reply(null)}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={busy} aria-busy={busy || undefined}>
            {busy ? 'Signing in…' : 'Continue'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {fields.map((f, i) => (
          <div key={i} className="space-y-1">
            <Label htmlFor={`prompt-${i}`}>{f.prompt.replace(/:\s*$/, '')}</Label>
            <Input
              id={`prompt-${i}`}
              ref={i === 0 ? first : undefined}
              autoFocus={i === 0}
              disabled={busy}
              aria-invalid={i === 0 && !!error ? true : undefined}
              aria-describedby={i === 0 && error ? errorId : undefined}
              type={f.echo ? 'text' : 'password'}
              autoComplete={f.echo ? 'one-time-code' : 'off'}
              value={values[i] ?? ''}
              onChange={(e) => setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </div>
        ))}
        {req.error && (
          <p id={errorId} role={error ? 'alert' : undefined} className={cn('flex items-start gap-1.5 text-xs text-danger', !error && 'invisible')}>
            <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            {req.error}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
