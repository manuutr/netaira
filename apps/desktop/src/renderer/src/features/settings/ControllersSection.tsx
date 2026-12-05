import { useEffect, useState } from 'react'
import { CONTROLLER_LABEL, type ControllerCert, type ControllerInfo, type ControllerKind } from '@shared/controllers'
import { Button, Input, Label, SelectMenu } from '../../design'
import { notifyError } from '../../lib/connect'
import { useUi } from '../../store'
import type { CredentialInfo } from '@shared/types'
import { Row } from './parts'

/**
 * Settings › Assistant › Controllers: Catalyst Center and APIC that Aira may ask read-only point
 * questions (path trace, client and endpoint lookup, faults). Trusting a certificate is a decision,
 * like an SSH host key: Show certificate (sends nothing) → compare → Trust and save (main logs in
 * once with the credential profile first). The password stays in the credential profile.
 */
export function ControllersSection(): React.JSX.Element {
  const [list, setList] = useState<ControllerInfo[] | null>(null)
  const [adding, setAdding] = useState(false)
  const reload = () => window.netaira.controllers.list().then(setList, () => setList([]))
  useEffect(() => void reload(), [])

  const remove = async (c: ControllerInfo) => {
    try {
      await window.netaira.controllers.remove(c.id)
      await reload()
    } catch (e) {
      notifyError('Could not remove the controller', e)
    }
  }

  return (
    <Row k="controllers" label="Controllers" hint="Aira asks them read-only questions during an investigation: path trace, where a client or endpoint is attached, faults. Nothing is polled or synced.">
      <div className="space-y-2">
        {list?.map((c) => (
          <div key={c.id} data-controller={c.name} className="flex items-center justify-between gap-3 rounded-md border border-line px-2.5 py-1.5 text-sm">
            <div className="min-w-0">
              <div className="truncate text-fg">{c.name}</div>
              <div className="truncate text-xs text-fg-muted" title={`Trusted certificate key ${c.pin}`}>
                {CONTROLLER_LABEL[c.kind]} · {c.host}
                {c.port !== 443 ? `:${c.port}` : ''}
              </div>
            </div>
            <Button size="sm" variant="ghost" onClick={() => void remove(c)}>
              Remove
            </Button>
          </div>
        ))}
        {adding ? (
          <AddController
            onDone={(saved) => {
              setAdding(false)
              if (saved) void reload()
            }}
          />
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
            Add controller…
          </Button>
        )}
      </div>
    </Row>
  )
}

function AddController({ onDone }: { onDone: (saved: boolean) => void }): React.JSX.Element {
  // Read fresh: a profile added a moment ago (Credentials tab, import) belongs in the list.
  const known = useUi((s) => s.credentials)
  const [fresh, setFresh] = useState<CredentialInfo[] | null>(null)
  useEffect(() => void window.netaira.credentials.list().then(setFresh, () => setFresh(null)), [])
  const profiles = (fresh ?? known).filter((c) => c.kind === 'password')
  const [kind, setKind] = useState<ControllerKind>('catalyst-center')
  const [name, setName] = useState('')
  const [host, setHost] = useState('')
  const [credentialId, setCredentialId] = useState('')
  const [cert, setCert] = useState<ControllerCert | null>(null)
  const [busy, setBusy] = useState<'probe' | 'save' | null>(null)

  const probe = async () => {
    setBusy('probe')
    setCert(null)
    try {
      setCert(await window.netaira.controllers.probe(host.trim(), 443))
    } catch (e) {
      notifyError('Could not read the certificate', e)
    } finally {
      setBusy(null)
    }
  }

  const save = async () => {
    if (!cert) return
    setBusy('save')
    try {
      await window.netaira.controllers.save({ kind, name: name.trim(), host: host.trim(), port: 443, credentialId, pin: cert.pin })
      onDone(true)
    } catch (e) {
      notifyError('Controller not saved', e)
    } finally {
      setBusy(null)
    }
  }

  const missing = !name.trim() ? 'Name the controller' : !host.trim() ? 'Enter its address' : !credentialId ? 'Choose a credential profile' : !cert ? 'Show the certificate first' : ''
  return (
    <section aria-label="Add controller" className="grid grid-cols-6 gap-3 rounded-md border border-line p-3">
      <div className="col-span-3">
        <Label htmlFor="ctl-kind" className="mb-1 block">
          Type
        </Label>
        <SelectMenu<ControllerKind>
          id="ctl-kind"
          aria-label="Controller type"
          value={kind}
          onValueChange={setKind}
          options={(Object.keys(CONTROLLER_LABEL) as ControllerKind[]).map((k) => ({ value: k, label: CONTROLLER_LABEL[k] }))}
        />
      </div>
      <div className="col-span-3">
        <Label htmlFor="ctl-name" className="mb-1 block">
          Name
        </Label>
        <Input id="ctl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'apic' ? 'apic-dc1' : 'dnac-campus'} />
      </div>
      <div className="col-span-6">
        <Label htmlFor="ctl-host" className="mb-1 block">
          Address
        </Label>
        <div className="flex gap-2">
          <Input
            id="ctl-host"
            value={host}
            onChange={(e) => {
              setHost(e.target.value)
              setCert(null)
            }}
            placeholder="https://controller.example.net"
          />
          <Button size="sm" variant="secondary" disabled={!host.trim() || busy !== null} disabledReason={busy ? '' : 'Enter its address'} onClick={() => void probe()}>
            {busy === 'probe' ? 'Connecting…' : 'Show certificate'}
          </Button>
        </div>
      </div>
      {cert && (
        <div className="col-span-6 space-y-1 rounded-md border border-line bg-surface px-2.5 py-2 text-xs">
          <div className="text-fg">{cert.subject || 'No subject'}</div>
          <code className="block break-all text-fg">{cert.fingerprint256}</code>
          <div className="text-fg-muted">Compare it with the SHA-256 fingerprint your browser shows for the controller. Valid until {cert.validTo}.</div>
        </div>
      )}
      <div className="col-span-6">
        <Label htmlFor="ctl-cred" className="mb-1 block">
          Credential profile
        </Label>
        <SelectMenu<string>
          id="ctl-cred"
          aria-label="Credential profile"
          value={credentialId}
          onValueChange={setCredentialId}
          placeholder={profiles.length ? 'Choose a password profile' : 'Add a password profile under Credentials first'}
          disabled={!profiles.length}
          options={profiles.map((p) => ({ value: p.id, label: p.name, hint: p.username }))}
        />
        <p className="mt-1 text-xs text-fg-muted">Use an account with a read-only role (Observer, read-all). Netaira only asks questions, but the role is the controller&apos;s own limit.</p>
      </div>
      <div className="col-span-6 flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => onDone(false)}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!!missing || busy !== null} disabledReason={busy ? '' : missing} onClick={() => void save()}>
          {busy === 'save' ? 'Signing in…' : 'Trust and save'}
        </Button>
      </div>
    </section>
  )
}
