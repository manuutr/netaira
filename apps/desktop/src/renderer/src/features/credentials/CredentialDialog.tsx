import { useEffect, useRef, useState } from 'react'
import { FileKey2 } from 'lucide-react'
import type { CredentialInfo, CredentialInput, CredentialKind, KeyImportInfo } from '@shared/types'
import { isOpReference } from '@shared/onepassword'
import { Checkbox, Badge, Button, Dialog, Input, Label, PasswordInput, Segmented, Select } from '../../design'
import { useUnsaved } from '../../lib/unsaved'
import { useUi } from '../../store'
import { errorText } from '../settings/parts'

export const KIND_LABEL: Record<CredentialKind, string> = {
  password: 'Password',
  key: 'Private key',
  agent: 'SSH agent',
  prompt: 'Ask every time'
}

const KIND_HINT: Record<CredentialKind, string> = {
  password: 'Saved encrypted. Leave it empty to be asked on connect.',
  key: 'OpenSSH, PEM or PuTTY (.ppk v2/v3). Netaira reads the file itself; it is stored encrypted.',
  agent: 'Keys stay in your SSH agent (OpenSSH, Pageant, 1Password). Nothing is stored here.',
  prompt: 'Only the username is saved. The password is asked for on every connection.'
}

function Field({ label, children, htmlFor }: { label: string; children: React.ReactNode; htmlFor?: string }): React.JSX.Element {
  return (
    <div className="space-y-1">
      <Label className="block" htmlFor={htmlFor}>
        {label}
      </Label>
      {children}
    </div>
  )
}

/** Add or edit a credential profile. Secrets are write-only: the dialog never shows a stored one. */
export function CredentialDialog({ open, editing, onClose }: { open: boolean; editing: CredentialInfo | null; onClose: (saved?: CredentialInfo) => void }): React.JSX.Element {
  const vault = useUi((s) => s.vault)
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [kind, setKind] = useState<CredentialKind>('password')
  const [secret, setSecret] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [clear, setClear] = useState(false)
  const [picked, setPicked] = useState<KeyImportInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** Password profiles: saved here, or read from 1Password on connect. */
  const [source, setSource] = useState<'vault' | '1password'>('vault')
  const [reference, setReference] = useState('')
  const savedRef = useRef('')
  const [test, setTest] = useState<{ state: 'idle' | 'busy' } | { state: 'ok' } | { state: 'error'; message: string }>({ state: 'idle' })

  useEffect(() => {
    if (!open) return
    setName(editing?.name ?? '')
    setUsername(editing?.username ?? '')
    setKind(editing?.kind ?? 'password')
    setSecret('')
    setPassphrase('')
    setClear(false)
    setPicked(null)
    setError(null)
    setSource(editing?.kind === 'password' && editing.from1Password ? '1password' : 'vault')
    setReference('')
    savedRef.current = ''
    setTest({ state: 'idle' })
    if (!editing?.from1Password) return
    // The reference is not a secret; main reads it from the vault (unlocked) for editing.
    let live = true
    window.netaira.credentials
      .reference(editing.id)
      .then((r) => {
        if (!live) return
        setReference(r ?? '')
        savedRef.current = r ?? ''
      })
      .catch((e) => live && setError(errorText(e)))
    return () => {
      live = false
    }
  }, [open, editing])

  const ref = reference.trim()
  const refValid = isOpReference(ref)
  const runTest = async () => {
    setTest({ state: 'busy' })
    try {
      const r = await window.netaira.credentials.test1Password(ref)
      setTest(r.ok ? { state: 'ok' } : { state: 'error', message: r.message })
    } catch (e) {
      setTest({ state: 'error', message: errorText(e) })
    }
  }

  const sameKind = editing?.kind === kind
  const storedKey = sameKind && kind === 'key' && editing?.hasSecret
  const pick = async () => {
    setError(null)
    try {
      const k = await window.netaira.credentials.importKey()
      if (k) {
        setPicked(k)
        if (!name) setName(k.comment || k.file)
      }
    } catch (e) {
      setError(errorText(e))
    }
  }

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const input: CredentialInput = { id: editing?.id, name: name.trim(), username: username.trim(), kind }
      if (kind === 'password' && source === '1password') input.secretRef = ref
      else if (kind === 'password') {
        if (secret) input.secret = secret
        // Leaving 1Password without typing a password: forget the reference (asked on connect).
        else if (clear || (sameKind && editing?.from1Password)) input.secret = ''
      }
      if (kind === 'key') {
        if (picked) input.keyToken = picked.token
        if (passphrase) input.passphrase = passphrase
        else if (clear) input.passphrase = ''
      }
      const saved = await window.netaira.credentials.save(input)
      setSecret('')
      setPassphrase('')
      onClose(saved)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const keyInfo = picked ?? (storedKey ? { keyType: editing!.keyType ?? '', fingerprint: editing!.keyFingerprint, encrypted: editing!.keyEncrypted, file: '' } : null)
  const needsKey = kind === 'key' && !picked && !storedKey
  const valid = name.trim().length > 0 && !needsKey && (kind !== 'password' || source !== '1password' || refValid)
  const locked = vault?.locked && (kind === 'password' || kind === 'key')

  const dirty = open && !busy && (name !== (editing?.name ?? '') || username !== (editing?.username ?? '') || !!secret || !!passphrase || !!picked || reference !== savedRef.current)
  const leave = useUnsaved(dirty, editing ? editing.name : 'the new profile')

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && leave(() => onClose())}
      title={editing ? `Edit ${editing.name}` : 'New credential profile'}
      className="w-[min(560px,94vw)]"
      footer={
        <>
          <Button variant="secondary" onClick={() => onClose()}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid || busy || !!locked} onClick={() => void save()}>
            {editing ? 'Save' : 'Add profile'}
          </Button>
        </>
      }
    >
      <form
        className="grid grid-cols-2 gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) void save()
        }}
      >
        <div className="col-span-2">
          <Field label="Profile name" htmlFor="cred-name">
            <Input id="cred-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Lab admin" />
          </Field>
        </div>
        <Field label="Username" htmlFor="cred-user">
          <Input id="cred-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" />
        </Field>
        <Field label="Authentication" htmlFor="cred-kind">
          <Select id="cred-kind" value={kind} onChange={(e) => setKind(e.target.value as CredentialKind)}>
            {(Object.keys(KIND_LABEL) as CredentialKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
        {kind !== 'password' && <p className="col-span-2 -mt-1 text-xs text-fg-subtle">{KIND_HINT[kind]}</p>}

        {kind === 'password' && (
          <div className="col-span-2 flex items-center justify-between gap-3">
            <span className="text-xs text-fg-muted">Password</span>
            <Segmented
              label="Password source"
              size="sm"
              value={source}
              onChange={(v) => {
                setSource(v)
                setTest({ state: 'idle' })
              }}
              items={[
                { value: 'vault', label: 'Saved here' },
                { value: '1password', label: 'From 1Password' }
              ]}
            />
          </div>
        )}

        {kind === 'password' && source === '1password' && (
          <div className="col-span-2">
            <Field label="1Password reference" htmlFor="cred-ref">
              <div className="flex gap-2">
                <Input
                  id="cred-ref"
                  className="font-mono"
                  aria-describedby="cred-ref-hint"
                  aria-invalid={(!!ref && !refValid) || undefined}
                  spellCheck={false}
                  autoComplete="off"
                  value={reference}
                  maxLength={512}
                  onChange={(e) => {
                    setReference(e.target.value)
                    setTest({ state: 'idle' })
                  }}
                  placeholder="op://Vault/Item/password"
                />
                <Button disabled={!refValid || test.state === 'busy'} onClick={() => void runTest()}>
                  {test.state === 'busy' ? 'Testing…' : 'Test'}
                </Button>
              </div>
            </Field>
            <p id="cred-ref-hint" className="mt-1 text-xs text-fg-subtle">
              {ref && !refValid
                ? 'Use op://Vault/Item/field. Names may hold letters, digits, spaces, "-", "_" and "."; use the ID for anything else.'
                : 'Read with 1Password CLI (op) each time a session connects. Only the reference is saved here; the password is never stored or shown.'}
            </p>
            {test.state === 'ok' && (
              <p role="status" className="mt-1 text-xs text-ok">
                Read from 1Password. The value was not kept.
              </p>
            )}
            {test.state === 'error' && (
              <p role="alert" className="mt-1 text-xs text-danger">
                {test.message}
              </p>
            )}
          </div>
        )}

        {kind === 'password' && source === 'vault' && (
          <div className="col-span-2">
            <Field label="Password" htmlFor="cred-secret">
              <PasswordInput
                id="cred-secret"
                aria-describedby="cred-secret-hint"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={sameKind && editing?.hasSecret && !editing.from1Password ? 'Saved. Type to replace it.' : 'Empty: ask on connect'}
              />
            </Field>
            <p id="cred-secret-hint" className="mt-1 text-xs text-fg-subtle">
              {KIND_HINT.password}
            </p>
            {sameKind && editing?.hasSecret && !editing.from1Password && !secret && (
              <Checkbox className="mt-1.5 text-xs" checked={clear} onChange={(e) => setClear(e.target.checked)} label="Forget the saved password (ask on connect)" />
            )}
          </div>
        )}

        {kind === 'key' && (
          <div className="col-span-2 space-y-3 rounded-lg border border-line bg-surface p-3">
            <div className="flex items-center gap-2">
              <Button onClick={() => void pick()}>
                <FileKey2 /> {keyInfo ? 'Choose another key file…' : 'Choose key file…'}
              </Button>
              {picked && <span className="truncate font-mono text-xs text-fg-muted">{picked.file}</span>}
            </div>
            {keyInfo && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs" aria-label="Key details">
                <dt className="text-fg-subtle">Type</dt>
                <dd className="font-mono">
                  {keyInfo.keyType}
                  {'format' in keyInfo && <span className="ml-2 text-fg-subtle">{(keyInfo as KeyImportInfo).format.toUpperCase()}</span>}
                </dd>
                <dt className="text-fg-subtle">Fingerprint</dt>
                <dd className="break-all font-mono" data-testid="key-fingerprint">
                  {keyInfo.fingerprint ?? <span className="text-fg-subtle">shown once the passphrase is known</span>}
                </dd>
                <dt className="text-fg-subtle">Protection</dt>
                <dd>{keyInfo.encrypted ? <Badge tone="accent">passphrase-protected</Badge> : <Badge tone="warn">no passphrase on the file</Badge>}</dd>
              </dl>
            )}
            {keyInfo?.encrypted && (
              <Field label="Key passphrase" htmlFor="cred-pass">
                <PasswordInput
                  id="cred-pass"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder={sameKind && editing?.hasPassphrase && !picked ? 'Saved. Type to replace it.' : 'Empty: ask on connect'}
                />
                {sameKind && editing?.hasPassphrase && !picked && !passphrase && (
                  <Checkbox className="mt-1.5 text-xs" checked={clear} onChange={(e) => setClear(e.target.checked)} label="Forget the saved passphrase (ask on connect)" />
                )}
              </Field>
            )}
          </div>
        )}

        {locked && <p className="col-span-2 text-xs text-warn">Unlock the vault to save passwords or keys.</p>}
        {vault?.mode === 'session' && (kind === 'password' || kind === 'key') && (
          <p className="col-span-2 text-xs text-warn">Session-only vault: this {kind === 'password' && source === '1password' ? '1Password reference' : 'secret'} is forgotten when Netaira quits.</p>
        )}
        {error && (
          <p role="alert" className="col-span-2 text-xs text-danger">
            {error}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
