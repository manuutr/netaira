import { useEffect, useState } from 'react'
import { isProduction } from '@shared/environment'
import { Button, Dialog, Label } from '../../design'
import { toast } from '../../lib/notify'
import { useUi } from '../../store'
import { useAi } from './store'

const AREA = 'w-full resize-y rounded-md border border-line-strong bg-surface px-2.5 py-1.5 font-mono text-xs leading-5 text-fg placeholder:text-fg-subtle focus:border-accent/60 focus:outline-none'

const linesOf = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

/** `show interfaces description => Gi0/1 uplink`: the command, and what the user expects to see. */
export function parseVerify(text: string): { command: string; expect: string }[] {
  return linesOf(text).map((l) => {
    const at = l.indexOf('=>')
    const command = (at < 0 ? l : l.slice(0, at)).trim()
    const expect = at < 0 ? '' : l.slice(at + 2).trim()
    return { command, expect: expect || 'check the output' }
  })
}

/**
 * Plan a change (competitor gap G6): the engineer writes the lines, how to undo them and how to
 * check them. Main runs them through the same guard, team policy, approval card, safety net and
 * confirm/rollback as Aira's changes. No model is asked.
 */
export function ChangePlanDialog(): React.JSX.Element {
  const tabId = useUi((s) => s.planFor)
  const tab = useUi((s) => s.tabs.find((t) => t.tabId === tabId))
  const session = useUi((s) => s.sessions.find((x) => x.id === tab?.sessionId))
  const readOnly = useUi((s) => s.settings?.aiReadOnly ?? true)
  const [commands, setCommands] = useState('')
  const [rollback, setRollback] = useState('')
  const [verify, setVerify] = useState('')
  const [rationale, setRationale] = useState('')
  const [busy, setBusy] = useState(false)

  // A new plan per opening; the text stays if the dialog is closed by a refusal shown elsewhere.
  useEffect(() => {
    if (!tabId) return
    setCommands('')
    setRollback('')
    setVerify('')
    setRationale('')
  }, [tabId])

  const close = () => useUi.getState().set({ planFor: null })
  const blocked = readOnly ? 'Read-only mode is on, so Netaira sends no changes.' : isProduction(session) ? 'This session is tagged Production, so Netaira sends only show commands to it.' : null
  const ready = !!tab && linesOf(commands).length > 0 && !blocked && !busy

  const submit = async () => {
    if (!tab || !ready) return
    setBusy(true)
    try {
      await useAi.getState().runPlan({ tabId: tab.tabId, commands: linesOf(commands), rollback: linesOf(rollback), verify: parseVerify(verify), rationale: rationale.trim() })
      useUi.getState().set({ planFor: null, aiOpen: true })
    } catch (e) {
      toast.error('The plan was not sent', { description: e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={!!tabId}
      onOpenChange={(o) => !o && close()}
      title={`Plan a change${tab ? ` on ${session?.name ?? tab.title}` : ''}`}
      description="Netaira checks every line, shows it for your approval, arms the device's safety net, runs your checks, then waits for you to confirm or roll back."
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!ready} onClick={() => void submit()}>
            Review and approve
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {blocked && (
          <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-xs text-fg">
            {blocked}
          </p>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="plan-commands">Configuration lines</Label>
          <textarea id="plan-commands" aria-label="Configuration lines" rows={6} spellCheck={false} className={AREA} value={commands} onChange={(e) => setCommands(e.target.value)} placeholder={'interface GigabitEthernet0/1\n description uplink-to-core'} />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="plan-rollback">Rollback lines</Label>
          <textarea id="plan-rollback" aria-label="Rollback lines" rows={3} spellCheck={false} className={AREA} value={rollback} onChange={(e) => setRollback(e.target.value)} placeholder={'interface GigabitEthernet0/1\n no description'} />
          <p className="text-2xs text-fg-subtle">Optional where the device has a safety net Netaira can arm; required elsewhere.</p>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="plan-verify">Checks</Label>
          <textarea id="plan-verify" aria-label="Checks" rows={2} spellCheck={false} className={AREA} value={verify} onChange={(e) => setVerify(e.target.value)} placeholder="show interfaces description => Gi0/1 uplink-to-core" />
          <p className="text-2xs text-fg-subtle">One show command per line, optionally followed by =&gt; and what you expect to see.</p>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="plan-reason">Reason</Label>
          <input id="plan-reason" aria-label="Reason" className={AREA} value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="CHG-1042: label the uplink" />
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
