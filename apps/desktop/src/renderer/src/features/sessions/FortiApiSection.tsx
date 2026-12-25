import { useEffect, useState } from 'react'
import { FORTI_API_DEFAULT_PORT, type FortiApiCert, type FortiApiInfo } from '@shared/vendor-api'
import { Button, Input, Label } from '../../design'
import { GlassBadge } from '../../components/liquid-glass'
import { notifyError } from '../../lib/connect'
import { askConfirm } from '../../lib/confirm'
import { useInnerDraft } from '../../lib/unsaved'

/**
 * FortiOS API access for one saved FortiGate session: Aira may then ask it read-only questions
 * (policy lookup, routes, IPsec, SD-WAN health, logs) over HTTPS. Its own actions, apart from the
 * dialog's Save: trusting a certificate is a decision, like an SSH host key.
 *
 * Steps: Show certificate (main connects and reads it, sends nothing) → compare → paste the token →
 * Trust and save (main checks the token first). The token never comes back to the renderer.
 *
 * The same section serves PAN-OS (XML API key, `show system info` check): `vendor="panos"`.
 */
const COPY = {
  fortios: {
    title: 'FortiOS API',
    device: 'FortiGate',
    pitch: 'Lets Aira ask read-only questions over HTTPS: policy lookup, routes, IPsec, SD-WAN health and logs.',
    secret: 'API token',
    from: 'From execute api-user generate-key',
    role: "Use an API user with a read-only profile. Netaira only sends reads, but the profile is the device's own limit.",
    admin: "the FortiGate's admin page"
  },
  panos: {
    title: 'PAN-OS API',
    device: 'firewall',
    pitch: 'Lets Aira ask read-only questions over HTTPS: security policy match, routes, sessions, VPN, HA and drop counters.',
    secret: 'API key',
    from: 'From the XML API keygen request',
    role: "Generate the key for an admin whose role allows only XML API operational requests. Netaira only sends reads, but the role is the firewall's own limit.",
    admin: "the firewall's web interface"
  }
} as const

export function FortiApiSection({ sessionId, vendor = 'fortios' }: { sessionId: string; vendor?: 'fortios' | 'panos' }): React.JSX.Element {
  const api = vendor === 'panos' ? window.netaira.panosApi : window.netaira.fortiApi
  const t = COPY[vendor]
  const [info, setInfo] = useState<FortiApiInfo | null | undefined>(undefined)
  const [editing, setEditing] = useState(false)
  const [port, setPort] = useState(FORTI_API_DEFAULT_PORT)
  const [cert, setCert] = useState<FortiApiCert | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState<'probe' | 'save' | null>(null)
  const [checked, setChecked] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api.info(sessionId).then(
      (i) => {
        if (!live) return
        setInfo(i)
        if (i) setPort(i.port)
      },
      () => live && setInfo(null)
    )
    return () => {
      live = false
    }
  }, [sessionId, api])

  const probe = async () => {
    setBusy('probe')
    setCert(null)
    try {
      setCert(await api.probe(sessionId, port))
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
      const r = await api.save({ sessionId, port, pin: cert.pin, ...(token.trim() ? { token: token.trim() } : {}) })
      setInfo(r.info)
      setChecked([r.check.hostname, r.check.model, r.check.version].filter(Boolean).join(' · ') || null)
      setEditing(false)
      setCert(null)
      setToken('')
    } catch (e) {
      notifyError('Could not save API access', e)
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    if (!(await askConfirm(`Remove API access to this ${t.device}?`, 'Its token and trusted certificate are deleted. The session stays.', 'Remove', { keepFocus: true }))) return
    try {
      await api.forget(sessionId)
      setInfo(null)
      setChecked(null)
      setEditing(false)
      setCert(null)
    } catch (e) {
      notifyError('Could not remove API access', e)
    }
  }

  useInnerDraft(editing && !busy && !!token.trim(), 'API access')

  if (info === undefined) return <div className="col-span-6" />

  const setUp = !!(info?.pin && info.hasToken)
  /** The shown certificate is not the trusted one: the saved token is not reused for it. */
  const repin = cert?.matchesSaved === false
  return (
    <section aria-label={t.title} className="col-span-6 grid grid-cols-6 gap-3 rounded-md border border-line p-3">
      <div className="col-span-6 flex items-start justify-between gap-3">
        <div className="min-w-0">
          {/* Neither API has met a live device yet (docs/BACKLOG.md): a preview (Liquid Glass: Flow). */}
          <div className="flex items-center gap-2 text-sm text-fg">{t.title}<GlassBadge className="bg-accent text-accent-fg">Preview</GlassBadge></div>
          <p className="text-xs text-fg-muted">
            {setUp ? (
              <>
                Aira can ask this {t.device} read-only questions over HTTPS port {info.port}.{checked ? ` Checked: ${checked}.` : ''}
              </>
            ) : (
              t.pitch
            )}
          </p>
        </div>
        {!editing && (
          <div className="flex shrink-0 gap-2">
            {info && (
              <Button size="sm" variant="ghost" onClick={() => void remove()}>
                Remove
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              {info ? 'Change…' : 'Set up…'}
            </Button>
          </div>
        )}
      </div>
      {setUp && !editing && <code className="col-span-6 truncate text-xs text-fg-muted" title="Trusted certificate key">{info.pin}</code>}
      {editing && (
        <>
          <div className="col-span-2">
            <Label htmlFor={`${vendor}-api-port`} className="mb-1 block">
              HTTPS port
            </Label>
            <Input
              id={`${vendor}-api-port`}
              inputMode="numeric"
              value={String(port)}
              onChange={(e) => {
                setPort(Number(e.target.value.replace(/\D/g, '')) || 0)
                setCert(null)
              }}
            />
          </div>
          <div className="col-span-4 flex items-end">
            <Button size="sm" variant="secondary" disabled={!(port > 0 && port < 65536) || busy !== null} disabledReason={busy ? '' : 'Enter a port from 1 to 65535'} onClick={() => void probe()}>
              {busy === 'probe' ? 'Connecting…' : 'Show certificate'}
            </Button>
          </div>
          {cert && (
            <div className="col-span-6 space-y-1 rounded-md border border-line bg-surface px-2.5 py-2 text-xs">
              <div className="text-fg">{cert.subject || 'No subject'}</div>
              <code className="block break-all text-fg">{cert.fingerprint256}</code>
              <div className="text-fg-muted">
                {cert.matchesSaved === false ? 'This is not the certificate you trusted before. ' : ''}
                Compare it with the SHA-256 fingerprint your browser shows for {t.admin}. Valid until {cert.validTo}.
              </div>
            </div>
          )}
          {cert && (
            <div className="col-span-6">
              <Label htmlFor={`${vendor}-api-token`} className="mb-1 block">
                {t.secret}
              </Label>
              <Input
                id={`${vendor}-api-token`}
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={info?.hasToken && !repin ? 'Saved; type to replace' : t.from}
              />
              <p className="mt-1 text-xs text-fg-muted">{t.role}</p>
            </div>
          )}
          <div className="col-span-6 flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditing(false)
                setCert(null)
                setToken('')
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!cert || (!token.trim() && (!info?.hasToken || repin)) || busy !== null}
              disabledReason={!cert ? 'Show the certificate first' : busy ? '' : repin ? `Enter the ${t.secret} again for the new certificate` : `Enter the ${t.secret}`}
              onClick={() => void save()}
            >
              {busy === 'save' ? 'Checking…' : 'Trust and save'}
            </Button>
          </div>
        </>
      )}
    </section>
  )
}
