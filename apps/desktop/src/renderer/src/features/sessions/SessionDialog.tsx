import { environmentOf, type SessionEnvironment } from '@shared/environment'
import { useFieldLabel } from '../../design/useFieldLabel'
import { useInnerDrafts, useUnsaved } from '../../lib/unsaved'
import { useEffect, useRef, useState } from 'react'
import { Folder, RefreshCw } from 'lucide-react'
import { SERIAL_DEFAULTS, SESSION_COLORS, type SerialPortInfo, type SerialSettings, type SessionInput } from '@shared/types'
import { Button, cn, Dialog, Input, Label, Select, Toggle, Tooltip, Checkbox } from '../../design'
import { Disclosure } from '../../design/Disclosure'
import { SelectMenu } from '../../design/SelectMenu'
import { platformGroups } from '../../lib/platforms'
import { COLOR_CLASS } from './colors'
import { notifyError } from '../../lib/connect'
import { hostParts } from '../../lib/quickconnect'
import { useUi } from '../../store'
import { folderOptions } from '../../lib/places'
import { KIND_LABEL } from '../credentials/CredentialDialog'
import { ForwardsEditor, forwardsProblem } from '../forwards/ForwardsEditor'
import { FortiApiSection } from './FortiApiSection'

const empty: SessionInput = {
  name: '',
  folderId: null,
  host: '',
  port: 22,
  protocol: 'ssh',
  platform: 'auto',
  username: '',
  credentialId: null,
  logToFile: false,
  notes: '',
  // F23: a new session starts with legacy SSH algorithms off. Sessions saved before this have no
  // value and keep offering them (`!== false` here, `?? true` in the session host).
  options: { ssh: { legacyAlgorithms: false } }
}

const DEFAULT_PORT: Record<SessionInput['protocol'], number> = { ssh: 22, telnet: 23, raw: 23, serial: 0 }
/** Vendor groups for the Platform menu, each with a neutral monogram (never a vendor logo). */
const PLATFORM_GROUPS = platformGroups(true)

const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600]

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }): React.JSX.Element {
  const { ref, labelId } = useFieldLabel<HTMLDivElement>()
  return (
    <div ref={ref} className={className}>
      <Label id={labelId} className="mb-1 block">{label}</Label>
      {children}
    </div>
  )
}

/** An address typed whole (`admin@10.0.0.1:2222`) goes to the fields it belongs to. */
function readHost(f: SessionInput, nameTouched: boolean): SessionInput {
  const p = f.protocol === 'serial' ? null : hostParts(f.host)
  if (!p?.ok) return f
  // SSH is only the default of `admin@host`; `ssh …` and `ssh://…` say it.
  const protocol = p.protocol === 'ssh' && !/^ssh(\s|:\/\/)/i.test(f.host.trim()) ? f.protocol : p.protocol
  return { ...f, protocol, host: p.host, port: p.port ?? (protocol === f.protocol ? f.port : DEFAULT_PORT[protocol]), username: p.username ?? f.username, name: nameTouched ? f.name : p.host }
}

export function SessionDialog(): React.JSX.Element {
  /** The session just added: its row takes the focus as the dialog closes, one Enter from connected. */
  const added = useRef<string | null>(null)
  const { editing, folders, credentials, vault } = useUi()
  const [form, setForm] = useState<SessionInput>(empty)
  const [newCred, setNewCred] = useState<{ name: string; username: string; password: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [tagText, setTagText] = useState('')
  /** What the form opened with: anything else is an unsaved edit. */
  const opened = useRef('')
  /** The name follows the host until it is typed in (F23). */
  const [nameTouched, setNameTouched] = useState(false)
  /** Tags, colour, SSH options, forwards, logging and notes: collapsed unless the session uses them. */
  const [advanced, setAdvanced] = useState(false)

  useEffect(() => {
    if (editing.open) {
      added.current = null
      const s = editing.session
      setForm({ ...empty, ...s } as SessionInput)
      opened.current = JSON.stringify([{ ...empty, ...s }, null, (s?.tags ?? []).join(', ')])
      setNewCred(null)
      setTagText((s?.tags ?? []).join(', '))
      setNameTouched(!!s?.name)
      const o = s?.options?.ssh
      setAdvanced(!!(s?.tags?.length || s?.color || s?.logToFile || s?.notes || o?.jump?.length || o?.useAgent || o?.agentForward || o?.forwards?.length))
    }
  }, [editing])

  const up = <K extends keyof SessionInput>(k: K, v: SessionInput[K]) => setForm((f) => ({ ...f, [k]: v }))
  const serial: SerialSettings = { ...SERIAL_DEFAULTS, ...form.options.serial }
  const upSerial = <K extends keyof SerialSettings>(k: K, v: SerialSettings[K]) =>
    setForm((f) => ({ ...f, options: { ...f.options, serial: { ...SERIAL_DEFAULTS, ...f.options.serial, [k]: v } } }))
  const isSerial = form.protocol === 'serial'
  const ssh = form.options.ssh ?? {}
  const upSsh = <K extends keyof NonNullable<SessionInput['options']['ssh']>>(k: K, v: NonNullable<SessionInput['options']['ssh']>[K]) =>
    setForm((f) => ({ ...f, options: { ...f.options, ssh: { ...f.options.ssh, [k]: v } } }))
  const jumpCandidates = useUi((s) => s.sessions).filter((x) => x.protocol === 'ssh' && x.id !== form.id)
  const [ports, setPorts] = useState<SerialPortInfo[] | null>(null)
  const scan = () => {
    setPorts(null)
    window.netaira.serial.list().then(setPorts, (e) => {
      setPorts([])
      notifyError('Could not list serial ports', e)
    })
  }
  useEffect(() => {
    if (editing.open && isSerial && ports === null) scan()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing.open, isSerial])
  const setProtocol = (p: SessionInput['protocol']) =>
    setForm((f) => ({
      ...f,
      protocol: p,
      // Keep a custom port; swap only the well-known defaults.
      port: Object.values(DEFAULT_PORT).includes(f.port) ? DEFAULT_PORT[p] : f.port,
      host: f.protocol === 'serial' || p === 'serial' ? '' : f.host,
      name: (f.protocol === 'serial' || p === 'serial') && !nameTouched ? '' : f.name,
      options: p === 'serial' ? { ...f.options, serial: { ...SERIAL_DEFAULTS, ...f.options.serial } } : f.options
    }))
  const close = () => useUi.getState().set({ editing: { open: false } })
  const inner = useInnerDrafts()
  const leave = useUnsaved(!!inner || (editing.open && JSON.stringify([form, newCred, tagText]) !== opened.current), form.id ? form.name : 'the new session', saving)
  // Save saves the session, not the API token still typed in its own form.
  const leaveInner = useUnsaved(!!inner, inner ?? '', saving)
  const [fwdStrict, setFwdStrict] = useState(false)

  const save = async () => {
    const input = readHost(form, nameTouched)
    const fwdProblem = form.protocol === 'ssh' ? forwardsProblem(form.options.ssh?.forwards) : null
    if (fwdProblem) {
      // Inline, not a toast: every forward field shows its problem and the first one gets focus.
      setFwdStrict(true)
      setAdvanced(true)
      requestAnimationFrame(() => {
        const bad = document.querySelector<HTMLElement>('[aria-label="Saved port forwards"] [aria-invalid="true"]')
        bad?.scrollIntoView({ block: 'center' })
        bad?.focus()
      })
      return
    }
    setSaving(true)
    try {
      let credentialId = form.credentialId
      if (newCred) {
        const c = await window.netaira.credentials.save({
          name: newCred.name || `${newCred.username}@${input.host}`,
          username: newCred.username,
          kind: 'password',
          secret: newCred.password
        })
        credentialId = c.id
      }
      // Notes not touched here: the ones stored now, which may have been edited in the device panel or another window since.
      const current = useUi.getState().sessions.find((s) => s.id === input.id)
      const notes = current && editing.open && input.notes === (editing.session?.notes ?? '') ? current.notes : input.notes
      const saved = await window.netaira.sessions.save({ ...input, notes, name: input.name || input.host, credentialId })
      if (!form.id) added.current = saved.id
      await useUi.getState().load()
      close()
    } catch (e) {
      notifyError('Could not save session', e)
    } finally {
      setSaving(false)
    }
  }

  const address = isSerial ? null : hostParts(form.host)
  const valid = form.host.trim() && address?.ok !== false && (isSerial || (form.port > 0 && form.port < 65536))
  // F02: the disabled primary says why (the Button's disabledReason).
  const why = saving ? undefined : !form.host.trim() ? (isSerial ? 'Pick a serial port' : 'Enter a host') : address?.ok === false ? address.error : !valid ? 'Enter a port from 1 to 65535' : undefined
  const setHost = (host: string) => setForm((f) => ({ ...f, host, ...(nameTouched ? {} : { name: host }) }))

  return (
    <Dialog
      open={editing.open}
      onOpenChange={(o) => !o && leave(close)}
      title={form.id ? `Edit ${form.name}` : 'New session'}
      onCloseAutoFocus={(e) => {
        // Not shown (the sidebar is hidden, its folder collapsed): the focus goes back as usual.
        if (added.current && !window.dispatchEvent(new CustomEvent('netaira:show-session', { detail: added.current, cancelable: true }))) e.preventDefault()
      }}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!valid || saving} disabledReason={why ?? ''} onClick={() => leaveInner(() => void save())}>
            {form.id ? 'Save' : 'Add session'}
          </Button>
        </>
      }
    >
      <form
        className="grid grid-cols-6 gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) leaveInner(() => void save())
        }}
      >
        {isSerial ? (
          <Field label="Serial port" className="col-span-4">
            <div className="flex gap-1.5">
              <Input
                autoFocus
                list="serial-ports"
                value={form.host}
                onChange={(e) => setHost(e.target.value)}
                placeholder={ports === null ? 'Scanning…' : ports.length ? 'Pick a port' : 'No ports found: type a path (COM3, /dev/ttyUSB0)'}
                className="font-mono"
              />
              <datalist id="serial-ports">
                {ports?.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.label}
                  </option>
                ))}
              </datalist>
              <Button size="icon" aria-label="Rescan serial ports" onClick={scan}>
                <RefreshCw className="size-3.5" />
              </Button>
            </div>
            {ports && ports.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {ports.map((p) => (
                  <button
                    key={p.path}
                    type="button"
                    onClick={() => setHost(p.path)}
                    className={`rounded-md border px-1.5 py-0.5 text-2xs ${form.host === p.path ? 'border-accent text-fg' : 'border-line text-fg-muted hover:text-fg'}`}
                  >
                    <span className="font-mono">{p.path}</span> · {p.label}
                  </button>
                ))}
              </div>
            )}
          </Field>
        ) : (
          <>
            <Field label="Host" className="col-span-3">
              <Input autoFocus value={form.host} onChange={(e) => setHost(e.target.value)} onBlur={() => setForm((f) => readHost(f, nameTouched))} aria-invalid={address?.ok === false || undefined} placeholder="10.0.0.1 or hostname" />
            </Field>
            <Field label="Port" className="col-span-1">
              <Input type="number" value={form.port} onChange={(e) => up('port', Number(e.target.value))} />
            </Field>
          </>
        )}
        <Field label="Protocol" className="col-span-2">
          <SelectMenu
            aria-label="Protocol"
            value={form.protocol}
            onValueChange={setProtocol}
            options={[
              { value: 'ssh', label: 'SSH' },
              { value: 'telnet', label: 'Telnet' },
              { value: 'raw', label: 'Raw TCP' },
              { value: 'serial', label: 'Serial console' }
            ]}
          />
        </Field>
        <Field label="Name" className="col-span-3">
          <Input value={form.name} onChange={(e) => (setNameTouched(true), up('name', e.target.value))} placeholder="e.g. core-sw1" />
        </Field>
        <Field label="Platform" className="col-span-3">
          {/* Auto-detect on top (identified on first connect), then each vendor. */}
          <SelectMenu
            aria-label="Platform"
            value={form.platform}
            onValueChange={(v) => up('platform', v as SessionInput['platform'])}
            groups={PLATFORM_GROUPS}
          />
        </Field>
        <Field label="Folder" className="col-span-3">
          <SelectMenu
            aria-label="Folder"
            value={form.folderId ?? ''}
            onValueChange={(v) => up('folderId', v || null)}
            options={[
              { value: '', label: 'None', icon: <Folder className="size-3.5 text-fg-subtle" /> },
              ...folderOptions(folders).map((f) => ({ value: f.id, label: f.label, icon: <Folder className="size-3.5 text-fg-subtle" /> }))
            ]}
          />
        </Field>

        <Field label="Environment" className="col-span-3">
          {/* Production makes every automated send to this session read-only; tags never loosen a setting. */}
          <SelectMenu<'' | SessionEnvironment>
            aria-label="Environment"
            value={environmentOf(form) ?? ''}
            onValueChange={(v) =>
              setForm((f) => {
                const { environment: _e, ...rest } = f.options
                return { ...f, options: v ? { ...rest, environment: v } : rest }
              })
            }
            options={[
              { value: '', label: 'None' },
              { value: 'production', label: 'Production', hint: 'Aira only reads' },
              { value: 'staging', label: 'Staging' },
              { value: 'lab', label: 'Lab' }
            ]}
          />
        </Field>

        {!isSerial && (
        <Field label="Credentials" className="col-span-6">
          {/* The design select: the field shows the profile's name (cut with an ellipsis); the user and
              kind are the hint in the menu. A native <select> clipped the long label mid-word. */}
          <SelectMenu
            aria-label="Credentials"
            value={newCred ? '__new' : (form.credentialId ?? '')}
            onValueChange={(v) => {
              if (v === '__new') setNewCred({ name: '', username: form.username, password: '' })
              else {
                setNewCred(null)
                up('credentialId', v || null)
              }
            }}
            options={[
              { value: '', label: 'Ask for password on connect' },
              ...credentials.map((c) => ({
                value: c.id,
                label: c.name,
                text: `${c.name} (${c.username || 'no user'} · ${c.from1Password ? '1Password' : KIND_LABEL[c.kind].toLowerCase()})`,
                hint: `${c.username || 'no user'} · ${c.from1Password ? '1Password' : KIND_LABEL[c.kind].toLowerCase()}`
              })),
              { value: '__new', label: '+ New credential profile…', disabled: !!vault?.locked }
            ]}
          />
        </Field>
        )}
        {!isSerial && !form.credentialId && !newCred && (
          <Field label="Username" className="col-span-6">
            <Input value={form.username} onChange={(e) => up('username', e.target.value)} placeholder="e.g. admin" />
          </Field>
        )}
        {!isSerial && newCred && (
          <div className="col-span-6 grid grid-cols-6 gap-3 border-t border-line pt-3">
            <Field label="Profile name" className="col-span-6">
              <Input value={newCred.name} onChange={(e) => setNewCred({ ...newCred, name: e.target.value })} placeholder="e.g. Lab admin" />
            </Field>
            <Field label="Username" className="col-span-3">
              <Input value={newCred.username} onChange={(e) => setNewCred({ ...newCred, username: e.target.value })} />
            </Field>
            <Field label="Password" className="col-span-3">
              <Input type="password" value={newCred.password} onChange={(e) => setNewCred({ ...newCred, password: e.target.value })} />
            </Field>
            <p className="col-span-6 text-xs text-fg-subtle">
              {vault?.mode === 'session' ? 'Kept in memory until Netaira quits (session-only vault).' : 'Encrypted in your vault.'} It never leaves the main process.
            </p>
          </div>
        )}

        {isSerial && (
          <div className="col-span-6 grid grid-cols-6 gap-3 border-t border-line pt-3">
            <Field label="Baud rate" className="col-span-3">
              <SelectMenu
                aria-label="Baud rate"
                value={String(serial.baudRate)}
                onValueChange={(v) => upSerial('baudRate', Number(v))}
                options={BAUDS.map((b) => ({ value: String(b), label: String(b) }))}
                className="tabular-nums"
              />
            </Field>
            <Field label="Data bits" className="col-span-3">
              <SelectMenu
                aria-label="Data bits"
                value={String(serial.dataBits)}
                onValueChange={(v) => upSerial('dataBits', Number(v) as SerialSettings['dataBits'])}
                options={['8', '7', '6', '5'].map((b) => ({ value: b, label: b }))}
              />
            </Field>
            <Field label="Parity" className="col-span-2">
              <SelectMenu
                aria-label="Parity"
                value={serial.parity}
                onValueChange={(v) => upSerial('parity', v)}
                options={(['none', 'even', 'odd', 'mark', 'space'] as const).map((b) => ({ value: b, label: b[0]!.toUpperCase() + b.slice(1) }))}
              />
            </Field>
            <Field label="Stop bits" className="col-span-2">
              <SelectMenu
                aria-label="Stop bits"
                value={String(serial.stopBits)}
                onValueChange={(v) => upSerial('stopBits', Number(v) as SerialSettings['stopBits'])}
                options={['1', '1.5', '2'].map((b) => ({ value: b, label: b }))}
              />
            </Field>
            <Field label="Flow" className="col-span-2">
              <SelectMenu
                aria-label="Flow control"
                value={serial.flow}
                onValueChange={(v) => upSerial('flow', v)}
                options={[
                  { value: 'none', label: 'None' },
                  { value: 'rtscts', label: 'RTS/CTS' },
                  { value: 'xonxoff', label: 'XON/XOFF' }
                ]}
              />
            </Field>
            <p className="col-span-6 text-xs text-fg-subtle">Cisco, Arista and Juniper consoles use 9600 8N1, no flow control.</p>
          </div>
        )}
        <Disclosure
          className="col-span-6 border-t border-line pt-2"
          open={advanced}
          onOpenChange={setAdvanced}
          summary="Advanced"
          summaryClassName="text-sm text-fg-muted"
          bodyClassName="-mx-1 px-1"
        >
          <div className="grid grid-cols-6 gap-3 pb-1 pt-2">
        <Field label="Tags" className="col-span-3">
          <Input
            value={tagText}
            onChange={(e) => {
              setTagText(e.target.value)
              up('tags', e.target.value.split(/[\s,]+/).map((t) => t.trim().toLowerCase()).filter(Boolean))
            }}
            placeholder="e.g. core, prod, dc1"
          />
        </Field>
        <Field label="Color" className="col-span-3">
          <div role="radiogroup" aria-label="Color" className="flex h-7 flex-nowrap items-center">
            {[null, ...SESSION_COLORS].map((c) => (
              <button
                key={c ?? 'none'}
                type="button"
                role="radio"
                aria-checked={(form.color ?? null) === c}
                aria-label={c ? COLOR_CLASS[c].label : 'No color'}
                onClick={() => up('color', c)}
                // 24 px target (WCAG 2.5.8), a 16 px swatch drawn inside it.
                className="group flex size-6 shrink-0 items-center justify-center rounded-full"
              >
                <span
                  aria-hidden
                  className={cn(
                    'size-4 rounded-full ring-offset-2 ring-offset-overlay',
                    c ? COLOR_CLASS[c].bar : 'border border-dashed border-line-strong',
                    (form.color ?? null) === c && 'ring-2 ring-fg-muted'
                  )}
                />
              </button>
            ))}
          </div>
        </Field>
        {form.protocol === 'ssh' && (
          <div className="col-span-6 grid grid-cols-6 gap-3">
            <Field label="Jump host" className="col-span-6">
              <Select value={ssh.jump?.[0] ?? ''} onChange={(e) => upSsh('jump', e.target.value ? [e.target.value] : undefined)}>
                <option value="">None: connect directly</option>
                {jumpCandidates.map((j) => (
                  <option key={j.id} value={j.id}>
                    via {j.name} ({j.host}:{j.port})
                  </option>
                ))}
              </Select>
            </Field>
            {(
              [
                ['useAgent', 'Use my SSH agent', 'Tried before passwords.'],
                ['agentForward', 'Forward my agent to this device', 'Only to the target, never to jump hosts.'],
                ['legacyAlgorithms', 'Allow legacy algorithms', 'For old IOS images: group1 key exchange, ssh-dss, CBC ciphers.']
              ] as const
            ).map(([k, label, hint]) => (
              // Options you tick in a form are checkboxes (switches are for settings that apply at once).
              <Checkbox
                key={k}
                className="col-span-6"
                label={label}
                description={hint}
                checked={k === 'legacyAlgorithms' ? ssh.legacyAlgorithms !== false : !!ssh[k]}
                onChange={(e) => upSsh(k, e.target.checked)}
              />
            ))}
            <ForwardsEditor strict={fwdStrict} value={ssh.forwards ?? []} onChange={(v) => upSsh('forwards', v.length ? v : undefined)} />
          </div>
        )}
        {/* FortiOS API access belongs to the saved session: main reads its host and platform. */}
        {form.id && editing.session?.platform === 'fortios' && form.platform === 'fortios' && <FortiApiSection sessionId={form.id} />}
        {form.id && editing.session?.platform === 'panos' && form.platform === 'panos' && <FortiApiSection sessionId={form.id} vendor="panos" />}
        <div className="col-span-6 flex items-center justify-between gap-3">
          <span className="text-sm text-fg">Log output to a file</span>
          <Toggle label="Log output to a file" checked={form.logToFile} onChange={(v) => up('logToFile', v)} />
        </div>
        <Field label="Notes" className="col-span-6">
          <textarea
            value={form.notes}
            onChange={(e) => up('notes', e.target.value)}
            rows={2}
            className="w-full resize-none rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-sm text-fg focus:border-accent/60 focus:outline-none"
          />
        </Field>
          </div>
        </Disclosure>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
