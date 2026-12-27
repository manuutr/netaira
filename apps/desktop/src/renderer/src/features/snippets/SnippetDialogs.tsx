import { Check, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { snippetVars, valueProblem } from '@shared/snippets'
import type { SnippetVar } from '@shared/productivity'
import { GlassSlideToConfirm } from '../../components/liquid-glass'
import { Button, canConfirm, cn, ConfigConfirm, Dialog, Input } from '../../design'
import { reducedMotion } from '../../design/theme'
import { terminals } from '../../lib/terminals'
import { platformLabel } from '../../lib/platforms'
import { sentence } from '../../lib/sentence'
import { placeOfTab } from '../sessions/Place'
import { useUi } from '../../store'
import { applySnippet, finish, learnedValues, useSnippets } from './store'

/** One variable: a text field with the values the terminal learned (interfaces, VLANs…) as suggestions. */
function VarField({ v, tabId, value, onChange, autoFocus, onSubmit }: { v: SnippetVar; tabId: string; value: string; onChange: (s: string) => void; autoFocus: boolean; onSubmit: () => void }): React.JSX.Element {
  const known = learnedValues(tabId, v.source)
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const q = value.trim().toLowerCase()
  const matches = useMemo(() => known.filter((k) => k.toLowerCase().includes(q) && k !== value).slice(0, 8), [known, q, value])
  const problem = value ? valueProblem(value) : null
  const listId = `var-${v.name}-list`
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-2 text-xs font-medium text-fg-muted">
        <code className="font-mono text-fg">{`{{${v.name}}}`}</code>
        {v.source && <span className="text-2xs font-normal text-fg-subtle">{known.length ? `${known.length} learned from this device` : `Run a ${v.source} listing to learn values`}</span>}
      </span>
      <div>
        <Input
          autoFocus={autoFocus}
          role="combobox"
          aria-label={v.name}
          aria-expanded={open && matches.length > 0}
          aria-controls={listId}
          aria-invalid={!!problem}
          value={value}
          className="font-mono text-xs"
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={(e) => {
            onChange(e.target.value)
            setOpen(true)
            setHi(0)
          }}
          onKeyDown={(e) => {
            if (open && matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              setHi((h) => (h + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
            } else if (e.key === 'Enter' && open && matches.length && hi >= 0 && matches[hi] && matches[hi] !== value && !(e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              onChange(matches[hi]!)
              setOpen(false)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              onSubmit()
            } else if (e.key === 'Escape' && open && matches.length) {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
            }
          }}
        />
        {open && matches.length > 0 && (
          <ul id={listId} role="listbox" className="mt-1 max-h-40 overflow-auto rounded-md border border-line bg-surface p-1">
            {matches.map((m, i) => (
              <li
                key={m}
                role="option"
                aria-selected={i === hi}
                onMouseDown={(e) => {
                  e.preventDefault()
                  onChange(m)
                  setOpen(false)
                }}
                className={cn('flex h-7 cursor-default items-center rounded-md px-2 font-mono text-xs text-fg-muted', i === hi && 'bg-active text-fg')}
              >
                {m}
              </li>
            ))}
          </ul>
        )}
      </div>
      {problem && <span className="mt-1 block text-2xs text-danger">{problem}</span>}
    </label>
  )
}

/** Fill a snippet's {{variables}} before it is inserted or run. */
export function SnippetVarsDialog(): React.JSX.Element {
  const req = useSnippets((s) => s.vars)
  const [values, setValues] = useState<Record<string, string>>({})
  useEffect(() => setValues({}), [req])
  const vars = req ? snippetVars(req.snippet.body) : []
  const ok = vars.every((v) => !valueProblem(values[v.name] ?? ''))
  const close = () => useSnippets.setState({ vars: null })
  const submit = () => {
    if (!req || !ok) return
    close()
    void applySnippet(req.snippet, req.tabId, values)
  }
  const preview = req ? req.snippet.body.replace(/\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g, (m, n: string) => values[n]?.trim() || m) : ''
  return (
    <Dialog
      open={!!req}
      onOpenChange={(o) => !o && close()}
      title={req ? req.snippet.name : ''}
      description={req?.snippet.mode === 'insert' ? 'Typed at the prompt without Enter.' : 'Checked by the guard before it runs.'}
      className="w-[min(520px,92vw)]"
      footer={
        <>
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!ok} onClick={submit}>
            {req?.snippet.mode === 'insert' ? 'Insert' : 'Continue'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {req && vars.map((v, i) => <VarField key={v.name} v={v} tabId={req.tabId} value={values[v.name] ?? ''} onChange={(s) => setValues((x) => ({ ...x, [v.name]: s }))} autoFocus={i === 0} onSubmit={submit} />)}
        <pre className="selectable overflow-x-auto rounded-md bg-term p-2 font-mono text-xs leading-[1.55] text-fg-muted" aria-label="Preview">
          {preview}
        </pre>
      </div>
    </Dialog>
  )
}

/** Confirm a config or disruptive snippet run: the exact lines, the platform wrapper, and the typed hostname. */
export function SnippetConfirmDialog(): React.JSX.Element {
  const req = useSnippets((s) => s.confirm)
  const [typed, setTyped] = useState('')
  const approve = useRef<HTMLButtonElement>(null)
  const slide = useRef<HTMLDivElement>(null)
  // A disruptive run is under way from the slide: closing now only hides the dialog (the plan is
  // already spent), and the terminal gets the focus back.
  const [ran, setRan] = useState<string | null>(null)
  useEffect(() => {
    setTyped('')
    // Kept while the dialog leaves (its close focus reads it), cleared by the next request.
    if (req) setRan(null)
  }, [req])
  const plan = req?.plan
  const place = useUi((s) => placeOfTab(s, req?.tabId))
  const disruptive = plan?.kind === 'disruptive'
  const confirmed = canConfirm(disruptive ? 'disruptive' : 'config', plan?.confirm, typed)
  const decide = (yes: boolean) => {
    if (!req) return
    useSnippets.setState({ confirm: null })
    void finish(req.snippet, req.tabId, req.plan.planId, yes, yes && disruptive ? typed : undefined)
  }
  const hide = () => useSnippets.setState((s) => (s.confirm === req ? { confirm: null } : s))
  // The slide's promise: the run itself. The slide shows how it went (the toast says why it failed),
  // then the dialog goes: a plan runs once, so there is nothing to slide again.
  const run = async () => {
    if (!req || !confirmed) throw new Error('Not confirmed')
    setRan(req.tabId)
    const ok = await finish(req.snippet, req.tabId, req.plan.planId, true, typed)
    setTimeout(hide, ok ? 700 : 1600)
    if (!ok) throw new Error('Not run')
  }
  return (
    <Dialog
      open={!!req}
      onOpenChange={(o) => !o && (ran ? hide() : decide(false))}
      title={req ? `Run “${req.snippet.name}” on ${plan!.sessionName}?` : ''}
      description={disruptive ? 'Disruptive: this can take traffic or access down.' : 'A configuration change. It runs exactly these lines.'}
      className="w-[min(560px,92vw)]"
      // The slide's glass draws past its own box: the body does not scroll (and clip it), the lines do.
      // In a window too short for all of it, the slide must still be in reach.
      bodyClassName={disruptive ? 'overflow-visible px-4 py-3.5 [@media(max-height:720px)]:overflow-y-auto' : undefined}
      onOpenAutoFocus={(e) => {
        if (!disruptive) {
          e.preventDefault()
          approve.current?.focus()
        }
      }}
      onCloseAutoFocus={
        ran
          ? (e) => {
              e.preventDefault()
              terminals.get(ran)?.focus()
            }
          : undefined
      }
      footer={
        <>
          <span className="mr-auto self-center text-2xs text-fg-subtle">Logged in the audit log with your name.</span>
          <Button variant="secondary" onClick={() => (ran ? hide() : decide(false))}>
            <X /> Cancel
          </Button>
          {!disruptive && (
            <Button ref={approve} variant="primary" disabled={!confirmed} onClick={() => decide(true)}>
              <Check /> Apply
            </Button>
          )}
        </>
      }
    >
      {plan && (
        <ConfigConfirm
          testId="snippet-confirm"
          linesClassName={disruptive ? 'max-h-[30vh]' : undefined}
          kind={disruptive ? 'disruptive' : 'config'}
          target={
            <>
              {plan.sessionName}
              {place && <> · <span data-place className="text-fg">{place}</span></>} · {platformLabel(plan.platform)}
              {plan.hostname && <> · prompt <code className="font-mono text-fg">{plan.hostname}</code></>}
            </>
          }
          reasons={[sentence(plan.reason)]}
          before={plan.wrapper?.before}
          lines={plan.lines}
          after={plan.wrapper?.after}
          hostname={plan.confirm}
          typed={typed}
          onTyped={setTyped}
          // Enter in the hostname field goes on to the slide (End or a held Enter runs it there).
          onSubmit={() => slide.current?.querySelector<HTMLElement>('[role=slider]')?.focus()}
        />
      )}
      {disruptive && (
        // A disruptive run is a deliberate drag, not a click: it arms once the hostname is typed.
        <div ref={slide} className="mt-3">
          <GlassSlideToConfirm
            hint={!reducedMotion()}
            shimmer={!reducedMotion()}
            disabled={!confirmed || !plan?.confirm}
            fillClassName="bg-danger text-white"
            pendingLabel="Running"
            successLabel="Ran"
            errorLabel="Not run"
            onConfirm={run}
          >
            Slide to run disruptive
          </GlassSlideToConfirm>
        </div>
      )}
    </Dialog>
  )
}
