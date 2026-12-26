import { useEffect, useState } from 'react'
import { CONTROLLER_LABEL, MERAKI_REGION_LABEL, type ControllerCert, type ControllerInfo, type ControllerKind, type MerakiChoice, type MerakiRegion } from '@shared/controllers'
import { Button, Input, Label, SelectMenu } from '../../design'
import { notifyError } from '../../lib/connect'
import { useInnerDraft } from '../../lib/unsaved'
import { askConfirm } from '../../lib/confirm'
import { useUi } from '../../store'
import type { CredentialInfo } from '@shared/types'
import { errorText, Row } from './parts'

/**
 * Settings › Assistant › Controllers: Catalyst Center and APIC that Aira may ask read-only point
 * questions (path trace, client and endpoint lookup, faults). Trusting a certificate is a decision,
 * like an SSH host key: Show certificate (sends nothing) → compare → Trust and save (main logs in
 * once with the credential profile first). The password stays in the credential profile.
 *
 * Meraki is a public cloud: no address and no certificate to compare (the public CA chain checks
 * it). The user picks the region, the profile whose password is the API key, then one organization
 * and one network; Aira's questions stay inside that network.
 */
export function ControllersSection(): React.JSX.Element {
  const [list, setList] = useState<ControllerInfo[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const reload = () =>
    window.netaira.controllers.list().then(
      (l) => {
        setList(l)
        setError('')
      },
      (e: unknown) => setError(errorText(e))
    )
  useEffect(() => void reload(), [])

  const remove = async (c: ControllerInfo) => {
    if (!(await askConfirm(`Remove ${c.name}?`, 'Aira stops asking it. Its settings are deleted; the credential profile stays.', 'Remove', { keepFocus: true }))) return
    try {
      await window.netaira.controllers.remove(c.id)
      await reload()
    } catch (e) {
      notifyError('Could not remove the controller', e)
    }
  }

  return (
    <Row k="controllers" label="Controllers" hint="Aira asks them read-only questions during an investigation: path trace, where a client or endpoint is attached, faults, a Meraki device or client. Nothing is polled or synced.">
      <div className="space-y-2">
        {error && (
          <div role="alert" className="flex items-center justify-between gap-3 text-sm text-danger">
            <span>Could not read the controllers: {error}</span>
            <Button size="sm" variant="secondary" onClick={() => void reload()}>
              Try again
            </Button>
          </div>
        )}
        {list?.map((c) => (
          <div key={c.id} data-controller={c.name} className="flex items-center justify-between gap-3 rounded-md border border-line px-2.5 py-1.5 text-sm">
            <div className="min-w-0">
              <div className="truncate text-fg">{c.name}</div>
              {c.kind === 'meraki' ? (
                <div className="truncate text-xs text-fg-muted" title={`${c.host}, checked by the public certificate chain`}>
                  {CONTROLLER_LABEL[c.kind]} · {c.meraki?.orgName} / {c.meraki?.networkName}
                </div>
              ) : (
                <div className="truncate text-xs text-fg-muted" title={`Trusted certificate key ${c.pin}`}>
                  {CONTROLLER_LABEL[c.kind]} · {c.host}
                  {c.port !== 443 ? `:${c.port}` : ''}
                </div>
              )}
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
  const [busy, setBusy] = useState<'probe' | 'save' | 'orgs' | null>(null)
  const meraki = kind === 'meraki'
  const [region, setRegion] = useState<MerakiRegion>('global')
  const [orgs, setOrgs] = useState<MerakiChoice[] | null>(null)
  const [orgId, setOrgId] = useState('')
  const [networks, setNetworks] = useState<MerakiChoice[] | null>(null)
  const [networkId, setNetworkId] = useState('')
  const resetScope = () => {
    setOrgs(null)
    setOrgId('')
    setNetworks(null)
    setNetworkId('')
  }

  const loadOrgs = async () => {
    setBusy('orgs')
    resetScope()
    try {
      setOrgs(await window.netaira.controllers.merakiOrgs(region, credentialId))
    } catch (e) {
      notifyError('Could not read the organizations', e)
    } finally {
      setBusy(null)
    }
  }

  const pickOrg = async (id: string) => {
    setOrgId(id)
    setNetworks(null)
    setNetworkId('')
    try {
      setNetworks(await window.netaira.controllers.merakiNetworks(region, credentialId, id))
    } catch (e) {
      notifyError('Could not read the networks', e)
    }
  }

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
    if (!cert && !meraki) return
    setBusy('save')
    try {
      if (meraki) {
        const org = orgs?.find((o) => o.id === orgId)
        const net = networks?.find((n) => n.id === networkId)
        await window.netaira.controllers.save({ kind, name: name.trim(), host: 'meraki', port: 443, credentialId, pin: '', meraki: { region, orgId, orgName: org?.name ?? orgId, networkId, networkName: net?.name ?? networkId } })
      } else await window.netaira.controllers.save({ kind, name: name.trim(), host: host.trim(), port: 443, credentialId, pin: cert!.pin })
      onDone(true)
    } catch (e) {
      notifyError('Could not save the controller', e)
    } finally {
      setBusy(null)
    }
  }

  useInnerDraft(!!(name.trim() || host.trim()), 'the new controller')

  const missing = meraki
    ? !name.trim() ? 'Name the controller' : !credentialId ? 'Choose the API key profile' : !orgId ? 'Choose the organization' : !networkId ? 'Choose the network' : ''
    : !name.trim() ? 'Name the controller' : !host.trim() ? 'Enter its address' : !credentialId ? 'Choose a credential profile' : !cert ? 'Show the certificate first' : ''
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
          onValueChange={(k) => {
            setKind(k)
            setCert(null)
            resetScope()
          }}
          options={(Object.keys(CONTROLLER_LABEL) as ControllerKind[]).map((k) => ({ value: k, label: CONTROLLER_LABEL[k] }))}
        />
      </div>
      <div className="col-span-3">
        <Label htmlFor="ctl-name" className="mb-1 block">
          Name
        </Label>
        <Input id="ctl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'apic' ? 'apic-dc1' : meraki ? 'meraki-branches' : 'dnac-campus'} />
      </div>
      {meraki && (
        <div className="col-span-6">
          <Label htmlFor="ctl-region" className="mb-1 block">
            Dashboard
          </Label>
          <SelectMenu<MerakiRegion>
            id="ctl-region"
            aria-label="Meraki dashboard region"
            value={region}
            onValueChange={(r) => {
              setRegion(r)
              resetScope()
            }}
            options={(Object.keys(MERAKI_REGION_LABEL) as MerakiRegion[]).map((r) => ({ value: r, label: MERAKI_REGION_LABEL[r] }))}
          />
        </div>
      )}
      {!meraki && (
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
      )}
      {cert && !meraki && (
        <div className="col-span-6 space-y-1 rounded-md border border-line bg-surface px-2.5 py-2 text-xs">
          <div className="text-fg">{cert.subject || 'No subject'}</div>
          <code className="block break-all text-fg">{cert.fingerprint256}</code>
          <div className="text-fg-muted">Compare it with the SHA-256 fingerprint your browser shows for the controller. Valid until {cert.validTo}.</div>
        </div>
      )}
      <div className="col-span-6">
        <Label htmlFor="ctl-cred" className="mb-1 block">
          {meraki ? 'API key profile' : 'Credential profile'}
        </Label>
        <SelectMenu<string>
          id="ctl-cred"
          aria-label="Credential profile"
          value={credentialId}
          onValueChange={(v) => {
            setCredentialId(v)
            resetScope()
          }}
          placeholder={profiles.length ? 'Choose a password profile' : 'Add a password profile under Credentials first'}
          disabled={!profiles.length}
          options={profiles.map((p) => ({ value: p.id, label: p.name, hint: p.username }))}
        />
        <p className="mt-1 text-xs text-fg-muted">
          {meraki
            ? 'A password profile whose password is the API key of a read-only dashboard admin. Netaira only reads, but the admin\'s role is the key\'s own limit.'
            : 'Use an account with a read-only role (Observer, read-all). Netaira only asks questions, but the role is the controller\'s own limit.'}
        </p>
      </div>
      {meraki && (
        <div className="col-span-6 grid grid-cols-6 gap-3">
          <div className="col-span-6">
            <Button size="sm" variant="secondary" disabled={!credentialId || busy !== null} disabledReason={busy ? '' : 'Choose the API key profile'} onClick={() => void loadOrgs()}>
              {busy === 'orgs' ? 'Reading…' : orgs ? 'Read organizations again' : 'Read organizations'}
            </Button>
          </div>
          {orgs && (
            <div className="col-span-3">
              <Label htmlFor="ctl-org" className="mb-1 block">
                Organization
              </Label>
              <SelectMenu<string>
                id="ctl-org"
                aria-label="Meraki organization"
                value={orgId}
                onValueChange={(v) => void pickOrg(v)}
                placeholder={orgs.length ? 'Choose' : 'The key reads no organization'}
                disabled={!orgs.length}
                options={orgs.map((o) => ({ value: o.id, label: o.name || o.id }))}
              />
            </div>
          )}
          {networks && (
            <div className="col-span-3">
              <Label htmlFor="ctl-net" className="mb-1 block">
                Network
              </Label>
              <SelectMenu<string>
                id="ctl-net"
                aria-label="Meraki network"
                value={networkId}
                onValueChange={setNetworkId}
                placeholder={networks.length ? 'Choose' : 'No networks'}
                disabled={!networks.length}
                options={networks.map((n) => ({ value: n.id, label: n.name || n.id }))}
              />
            </div>
          )}
          <p className="col-span-6 text-xs text-fg-muted">Aira asks only about devices and clients in this network, by serial, MAC or IP. It cannot list the organization.</p>
        </div>
      )}
      <div className="col-span-6 flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => onDone(false)}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!!missing || busy !== null} disabledReason={busy ? '' : missing} onClick={() => void save()}>
          {busy === 'save' ? (meraki ? 'Checking…' : 'Signing in…') : meraki ? 'Save' : 'Trust and save'}
        </Button>
      </div>
    </section>
  )
}
