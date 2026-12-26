import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { createInputController } from '@ui-sdk/react/input'
import { Eye, EyeOff, KeyRound, ShieldAlert } from 'lucide-react'
import { toast } from '../../lib/notify'
import type { VaultInfo } from '@shared/types'
import { GlassInput, GlassInputError } from '@/components/liquid-glass/glass-input'
import { sweepFrom, sweepPage } from '@/components/liquid-glass/glass-sweep'
import { Button, Dialog, Label, PasswordInput } from '@/design'
import { reducedMotion } from '@/design/theme'
import { useGlass } from '@/design/glass'
import { notifyError } from '@/lib/connect'
import { useUi } from '@/store'
import { errorText } from '../../lib/errors'

/** Open the unlock dialog (status bar, settings, or main asking for a stored secret). */
export const openUnlock = (): void => void window.dispatchEvent(new Event('netaira:unlock'))

/**
 * After the user declined to unlock while a saved layout opens, its other terminals would each ask
 * main for a stored secret and the dialog would come back once per pane. Until `until`, such
 * requests are declined at once (the device then prompts as usual). Only the layout opener sets it.
 */
let quietUntil = 0
export const quietUnlockRequests = (until: number): void => void (quietUntil = until)

/** Fired when the unlock dialog closes, unlocked or not. */
export const UNLOCK_CLOSED = 'netaira:unlock-closed'

/** The unlock's band, in the accent's teal: deep, vivid, light, pale (back of the wake to its front). */
const TEAL = ['#064a42', '#0a8a7a', '#5ec9b6', '#c8f5ec']

/**
 * The sweep leans a picture of the page, and that picture cannot hold a terminal (xterm draws on a
 * WebGL canvas it cannot read): with one on screen the terminal would blank for the lean, so the
 * page just closes the dialog there. Unlocking at startup, over the empty workspace, turns.
 */
const terminalOnScreen = () => [...document.querySelectorAll('.xterm')].some((el) => el.getClientRects().length > 0)


/**
 * Master-password unlock. The password goes to main once per attempt and is never kept here:
 * the field is cleared on every attempt and when the dialog closes.
 */
export function UnlockDialog(): React.JSX.Element | null {
  const vault = useUi((s) => s.vault)
  const [open, setOpen] = useState(false)
  // Opened because main is waiting (a connect needs a stored secret): closing means "skip".
  const [requested, setRequested] = useState(false)
  const [pw, setPw] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(false)
  // While the page turns behind the band (sweepPage), the dialog stays up until the turn swaps it
  // out, even though the vault already reads unlocked (main broadcasts it before the call returns).
  const [turning, setTurning] = useState(false)
  const [field] = useState(createInputController)
  // Our own field where glass does not draw (no WebGL2) or is not wanted (high contrast).
  const glass = useGlass()
  const input = useRef<HTMLInputElement>(null)
  const focusField = () => (glass ? field.focus() : input.current?.focus())
  const unlockButton = useRef<HTMLButtonElement>(null)
  /** Asked for by a connection, also still true while the dialog leaves (`requested` is not). */
  const forConnection = useRef(false)

  useEffect(() => {
    const show = () => {
      forConnection.current = false
      setOpen(true)
    }
    window.addEventListener('netaira:unlock', show)
    const off = window.netaira.vault.onUnlockRequest(() => {
      if (Date.now() < quietUntil) return void window.netaira.vault.skipUnlock()
      forConnection.current = true
      setRequested(true)
      setOpen(true)
    })
    return () => {
      window.removeEventListener('netaira:unlock', show)
      off()
    }
  }, [])
  // Locked at startup (the first state we see): ask right away. A later lock (auto-lock, "Lock
  // now") waits until something needs a secret.
  const seen = useRef(false)
  useEffect(() => {
    if (!vault) return
    if (!seen.current && vault.mode === 'master' && vault.locked) setOpen(true)
    seen.current = true
    if (!vault.locked) setOpen(false)
  }, [vault])

  if (!vault || vault.mode !== 'master') return null
  const close = () => {
    setOpen(false)
    setPw('')
    setShown(false)
    setError(null)
    if (requested) void window.netaira.vault.skipUnlock()
    setRequested(false)
    window.dispatchEvent(new Event(UNLOCK_CLOSED))
  }
  const submit = () => {
    if (!pw || busy) return
    setBusy(true)
    setError(null)
    const attempt = pw
    setPw('')
    const work = window.netaira.vault.unlock(attempt)
    // What turns the page: the dialog goes and the workspace is there.
    const change = () =>
      flushSync(() => {
        setTurning(false)
        setBusy(false)
        setShown(false)
        setRequested(false)
        setOpen(false)
      })
    work.then(
      (info) => useUi.getState().set({ vault: info }),
      (e) => {
        setTurning(false)
        setBusy(false)
        setError(errorText(e))
        setTimeout(focusField, 0)
      }
    )
    // The one sweep in the app: unlocking turns the whole screen. A wrong password lets the page go
    // without turning it (the work fails). Not inside another view transition (a theme change).
    const button = unlockButton.current
    // (The kit reads the system's reduced motion; Netaira's own setting is read here.)
    const swept = !!button && !reducedMotion() && !document.documentElement.dataset['vt'] && !terminalOnScreen() && sweepPage({ ...sweepFrom(button), colors: TEAL, work, change })
    if (swept) setTurning(true)
    else work.then(change, () => {})
  }
  return (
    <Dialog
      open={(open && vault.locked) || turning}
      onOpenChange={(o) => !o && close()}
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        focusField()
      }}
      uninvited={forConnection.current}
      title="Unlock Netaira"
      // The glass field draws its shadow, and its message pill, past its own box.
      bodyClassName="overflow-visible px-4 py-3.5"
      description={requested ? 'A connection needs a stored password or key.' : 'Your saved passwords and keys are protected by your master password.'}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {requested ? 'Continue without' : 'Not now'}
          </Button>
          <Button ref={unlockButton} variant="primary" disabled={!pw || busy} onClick={submit}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        {glass ? (
          <Field className="relative flex flex-col gap-1.5" invalid={!!error || undefined}>
            <FieldLabel className="text-xs font-medium text-fg-muted">Master password</FieldLabel>
            <GlassInput
              controller={field}
              type={shown ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={pw}
              onValueChange={(v) => {
                setPw(v)
                setError(null)
              }}
              clearable={false}
              shake={!reducedMotion()}
              material="tinted"
              className="w-full bg-surface text-fg"
              end={
                <button
                  type="button"
                  aria-label={shown ? 'Hide password' : 'Show password'}
                  aria-pressed={shown}
                  onClick={() => setShown(!shown)}
                  className="-mr-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full outline-none hover:text-fg focus-visible:ring-2 focus-visible:ring-accent [&_svg]:size-3.5"
                >
                  {shown ? <EyeOff /> : <Eye />}
                </button>
              }
            />
            <GlassInputError match="valueMissing">Enter your master password.</GlassInputError>
            {error && (
              <p role="alert" className="pt-0.5 text-xs text-danger">
                {error}
              </p>
            )}
          </Field>
        ) : (
          <div className="space-y-1">
            <Label htmlFor="vault-unlock">Master password</Label>
            <PasswordInput
              id="vault-unlock"
              ref={input}
              autoComplete="current-password"
              value={pw}
              onChange={(e) => {
                setPw(e.target.value)
                setError(null)
              }}
              aria-invalid={!!error}
            />
            {error && (
              <p role="alert" className="pt-1 text-xs text-danger">
                {error}
              </p>
            )}
          </div>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

/**
 * First run without an OS keyring (Linux without gnome-keyring/kwallet): choose a master password
 * or keep secrets for this session only.
 */
export function VaultSetupDialog(): React.JSX.Element | null {
  const vault = useUi((s) => s.vault)
  const [dismissed, setDismissed] = useState(false)
  if (!vault || vault.chosen || dismissed) return null
  return <MasterPasswordForm open onDone={() => setDismissed(true)} title="Protect your saved passwords" intro />
}

/** Set (or, with `change`, change) the master password. Shared by first-run setup and Settings → Security. */
export function MasterPasswordForm({ open, onDone, title, intro, change }: { open: boolean; onDone: () => void; title: string; intro?: boolean; change?: boolean }): React.JSX.Element {
  const vault = useUi((s) => s.vault)
  const [current, setCurrent] = useState('')
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reset = () => {
    setCurrent('')
    setPw('')
    setAgain('')
    setError(null)
  }
  const done = (info?: VaultInfo) => {
    if (info) useUi.getState().set({ vault: info })
    reset()
    onDone()
  }
  const short = pw.length > 0 && pw.length < 8
  const mismatch = again.length > 0 && pw !== again
  const ok = pw.length >= 8 && pw === again && (!change || current.length > 0)
  const submit = async () => {
    if (!ok || busy) return
    setBusy(true)
    setError(null)
    try {
      const info = change
        ? await window.netaira.vault.changePassword(current, pw)
        : await window.netaira.vault.setMode({ mode: 'master', password: pw, ...(vault?.mode === 'master' ? { current } : {}) })
      toast.success(change ? 'Master password changed' : 'Master password set', { description: 'Saved passwords and keys are now protected by it.' })
      done(info)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const sessionOnly = async () => {
    try {
      done(await window.netaira.vault.setMode({ mode: 'session' }))
      toast('Session-only', { description: 'Passwords you save are kept in memory and forgotten when Netaira quits.' })
    } catch (e) {
      notifyError('Could not change the vault', e)
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && done()}
      title={title}
      className="w-[min(520px,94vw)]"
      footer={
        <>
          {intro ? (
            <Button variant="ghost" onClick={() => void sessionOnly()}>
              Session only
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => done()}>
              Cancel
            </Button>
          )}
          <Button variant="primary" disabled={!ok || busy} onClick={() => void submit()}>
            {busy ? 'Saving…' : change ? 'Change password' : 'Set master password'}
          </Button>
        </>
      }
    >
      {intro && (
        <div className="mb-4 flex gap-3 rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <p>
            This system has no secure keychain ({vault?.backend || 'none'}). Set a master password to keep saved passwords and keys encrypted on disk, or choose
            session only to keep them in memory until Netaira quits.
          </p>
        </div>
      )}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {(change || vault?.mode === 'master') && (
          <div className="space-y-1">
            <Label htmlFor="mp-current">Current master password</Label>
            <PasswordInput id="mp-current" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="mp-new">{change ? 'New master password' : 'Master password'}</Label>
          <PasswordInput id="mp-new" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus={!change && vault?.mode !== 'master'} />
          {short && <p className="text-2xs text-fg-subtle">At least 8 characters.</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="mp-again">Repeat it</Label>
          <PasswordInput id="mp-again" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          {mismatch && <p className="text-2xs text-danger">The passwords don't match.</p>}
        </div>
        <p className="flex items-start gap-1.5 text-xs text-fg-subtle">
          <KeyRound className="mt-0.5 size-3 shrink-0" aria-hidden />
          There is no recovery: if you forget it, saved secrets are lost (sessions and settings are not).
        </p>
        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

/** Keep the renderer's vault state current, and report activity for auto-lock (throttled). */
export function wireVault(): () => void {
  const offChange = window.netaira.vault.onChange((info) => useUi.getState().set({ vault: info }))
  let last = 0
  const activity = () => {
    const now = Date.now()
    if (now - last < 15_000) return
    last = now
    window.netaira.vault.touch()
  }
  const opts = { capture: true, passive: true } as const
  window.addEventListener('keydown', activity, opts)
  window.addEventListener('pointerdown', activity, opts)
  return () => {
    offChange()
    window.removeEventListener('keydown', activity, opts)
    window.removeEventListener('pointerdown', activity, opts)
  }
}
