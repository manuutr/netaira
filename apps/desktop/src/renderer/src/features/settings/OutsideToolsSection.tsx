import { useEffect, useLayoutEffect, useState } from 'react'
import type { OutsideServerInfo, OutsideToolListing, OutsideTransport } from '@shared/mcp-client'
import { Badge, Button, cn, dataText, Disclosure, Input, Label, PasswordInput, Segmented, Toggle } from '../../design'
import { notifyError } from '../../lib/connect'
import { useInnerDraft, useUnsaved } from '../../lib/unsaved'
import { askConfirm } from '../../lib/confirm'
import { Row } from './parts'
import { useReadList } from './read-list'

/**
 * Settings › Assistant › Outside tools (competitor gap G4): MCP servers such as NetBox or IP Fabric
 * whose tools Aira may call. Every tool starts off; the engineer reviews what the server lists and
 * turns on each one. A server's read-only claim is shown, not trusted. A tool whose definition
 * changes on the server is off again until it is reviewed.
 */
export function OutsideToolsSection(): React.JSX.Element {
  const { list, reload, problem } = useReadList('servers', () => window.netaira.mcpClient.list())
  const [editing, setEditing] = useState<OutsideServerInfo | 'new' | null>(null)
  const [dirty, setDirty] = useState(false)
  const what = editing && editing !== 'new' ? editing.name : 'the new server'
  useInnerDraft(dirty, what)
  // Opening another server's form replaces this one.
  const leave = useUnsaved(dirty, what)
  useEffect(() => void reload(), [])

  return (
    <Row k="mcpClient" label="Outside tools" hint="MCP servers Aira may ask during an investigation, such as a source of truth or a monitoring system. Each tool starts off. Calls are logged under What left this machine, with the real names they send.">
      <div className="space-y-2">
        {problem}
        {list?.map((s) =>
          editing !== 'new' && editing?.id === s.id ? (
            <ServerForm key={s.id} server={s} onDirty={setDirty} onDone={(saved) => (setEditing(null), saved && void reload())} />
          ) : (
            <ServerCard key={s.id} s={s} onChange={reload} onEdit={() => leave(() => setEditing(s))} />
          )
        )}
        {editing === 'new' ? (
          <ServerForm onDirty={setDirty} onDone={(saved) => (setEditing(null), saved && void reload())} />
        ) : (
          <Button size="sm" variant="secondary" onClick={() => leave(() => setEditing('new'))}>
            Add server…
          </Button>
        )}
      </div>
    </Row>
  )
}

function ServerCard({ s, onChange, onEdit }: { s: OutsideServerInfo; onChange: () => void; onEdit: () => void }): React.JSX.Element {
  const [tools, setTools] = useState<OutsideToolListing[] | null>(null)
  const [busy, setBusy] = useState(false)
  const blocked = !!s.blocked
  const where = s.transport === 'http' ? s.url : [s.command, ...(s.args ?? [])].join(' ')
  const changed = s.tools.filter((t) => t.changed).length
  const on = s.tools.length - changed

  const act = async <T,>(what: string, f: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await f()
    } catch (e) {
      notifyError(what, e)
      return undefined
    }
  }
  // A local program is confirmed by main's own dialog (the exact program and arguments), not here.
  const connect = async () => {
    setBusy(true)
    const r = await act('Could not connect', () => window.netaira.mcpClient.connect(s.id))
    setBusy(false)
    if (r) setTools(r)
    onChange()
  }
  const setTool = async (name: string, v: boolean) => {
    const r = await act('Could not change the tool', () => window.netaira.mcpClient.setTool(s.id, name, v))
    if (r) setTools(r)
    onChange()
  }
  const setServer = async (patch: { enabled?: boolean; ask?: boolean }) => {
    await act('Could not change the server', () => window.netaira.mcpClient.setServer(s.id, patch))
    if (patch.enabled === false) setTools(null)
    onChange()
  }
  const remove = async () => {
    if (!(await askConfirm(`Remove ${s.name}?`, 'Its connection details, saved secrets and the tools you turned on are deleted.', 'Remove', { keepFocus: true }))) return
    await act('Could not remove the server', () => window.netaira.mcpClient.remove(s.id))
    onChange()
  }

  return (
    <section aria-label={`Outside tools: ${s.name}`} data-outside-server={s.name} className="rounded-md border border-line text-sm">
      <div className="flex items-center justify-between gap-3 px-2.5 py-1.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-fg">{s.name}</span>
            {s.local && <Badge>local</Badge>}
            {changed > 0 && <Badge tone="warn">changed, review</Badge>}
          </div>
          <div className={cn('truncate text-xs text-fg-muted', dataText)} title={where}>
            {where}
          </div>
          <div className="text-xs text-fg-muted">{blocked ? s.blocked : s.tools.length ? `${on} tool${on === 1 ? '' : 's'} on${s.ask ? ' · asks before each call' : ''}` : 'No tools on yet'}</div>
        </div>
        <Toggle label={`Offer ${s.name} tools to Aira`} checked={s.enabled && !blocked} disabled={blocked} onChange={(v) => void setServer({ enabled: v })} />
      </div>
      {s.enabled && !blocked && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-2.5 py-1.5">
          <Button size="sm" variant="secondary" disabled={busy} disabledReason="" onClick={() => void connect()}>
            {busy ? 'Connecting…' : tools ? 'Refresh tools' : 'Review tools'}
          </Button>
          <Toggle inline label="Ask before each call" checked={s.ask} onChange={(v) => void setServer({ ask: v })} />
          {!s.ask && <span className="text-xs text-fg-muted">Off: Aira sends real names without asking (each call is logged).</span>}
          <span className="flex-1" />
          <Button size="sm" variant="ghost" onClick={onEdit}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void remove()}>
            Remove
          </Button>
        </div>
      )}
      {(!s.enabled || blocked) && (
        <div className="flex justify-end gap-2 border-t border-line px-2.5 py-1.5">
          <Button size="sm" variant="ghost" onClick={onEdit}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void remove()}>
            Remove
          </Button>
        </div>
      )}
      {tools && s.enabled && !blocked && (
        <ul aria-label={`Tools on ${s.name}`} className="divide-y divide-line border-t border-line">
          {tools.length === 0 && <li className="px-2.5 py-2 text-xs text-fg-muted">The server lists no tools.</li>}
          {tools.map((t) => (
            <li key={t.name} data-outside-tool={t.name} className="flex items-start justify-between gap-3 px-2.5 py-1.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={cn('text-xs text-fg', dataText)}>{t.name}</span>
                  {t.readOnlyClaim === true && <Badge title="The server says this tool only reads. Netaira cannot check it.">says read-only</Badge>}
                  {t.readOnlyClaim === false && <Badge tone="warn">may change data</Badge>}
                  {t.changed && <Badge tone="warn">changed, review</Badge>}
                  {t.blocked && <Badge>not allowed by policy</Badge>}
                </div>
                {t.description && <p className="mt-0.5 line-clamp-2 text-xs text-fg-muted">{t.description}</p>}
                <Disclosure summary="What Aira reads" className="mt-0.5" summaryClassName="text-xs text-fg-muted">
                  <div data-outside-tool-offer className="space-y-1.5 pb-1 text-xs">
                    <p className="selectable whitespace-pre-wrap break-words text-fg">{t.description || 'No description.'}</p>
                    <pre className={cn('selectable max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-surface p-2 text-xs text-fg-muted', dataText)}>{t.schema}</pre>
                  </div>
                </Disclosure>
              </div>
              <Toggle label={`Let Aira call ${t.name}`} checked={t.approved} disabled={t.blocked} onChange={(v) => void setTool(t.name, v)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

type EnvRow = { key: string; value: string; saved: boolean }

function ServerForm({ server, onDirty, onDone }: { server?: OutsideServerInfo; onDirty: (dirty: boolean) => void; onDone: (saved: boolean) => void }): React.JSX.Element {
  const [transport, setTransport] = useState<OutsideTransport>(server?.transport ?? 'http')
  const [name, setName] = useState(server?.name ?? '')
  const [url, setUrl] = useState(server?.url ?? '')
  const [token, setToken] = useState('')
  const [command, setCommand] = useState(server?.command ?? '')
  const [args, setArgs] = useState((server?.args ?? []).join('\n'))
  const [env, setEnv] = useState<EnvRow[]>(() => (server?.envKeys ?? []).map((key) => ({ key, value: '', saved: true })))
  const [busy, setBusy] = useState(false)
  const typed = JSON.stringify([name, url, token, command, args, env])
  const [opened] = useState(typed)
  const dirty = typed !== opened
  useLayoutEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  const save = async () => {
    setBusy(true)
    try {
      await window.netaira.mcpClient.save({
        ...(server ? { id: server.id } : {}),
        name: name.trim(),
        transport,
        ...(transport === 'http'
          ? { url: url.trim(), ...(token ? { token } : {}) }
          : {
              command: command.trim(),
              args: args.split('\n').map((a) => a.trim()).filter(Boolean),
              env: env.filter((r) => r.key.trim()).map((r) => ({ key: r.key.trim(), ...(r.saved && !r.value ? {} : { value: r.value }) }))
            })
      })
      onDone(true)
    } catch (e) {
      notifyError('Could not save the server', e)
    } finally {
      setBusy(false)
    }
  }

  const missing = !name.trim() ? 'Name the server' : transport === 'http' ? (!url.trim() ? 'Enter its address' : '') : !command.trim() ? 'Enter the program' : ''
  return (
    <section aria-label={server ? `Edit ${server.name}` : 'Add server'} className="grid grid-cols-6 gap-3 rounded-md border border-line p-3">
      <div className="col-span-6">
        <Segmented<OutsideTransport>
          label="Connection"
          size="sm"
          value={transport}
          onChange={setTransport}
          items={[
            { value: 'http', label: 'Address (HTTP)' },
            { value: 'stdio', label: 'Program on this computer' }
          ]}
        />
      </div>
      <div className="col-span-6">
        <Label htmlFor="mcpc-name" className="mb-1 block">
          Name
        </Label>
        <Input id="mcpc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="netbox" maxLength={40} />
      </div>
      {transport === 'http' ? (
        <>
          <div className="col-span-6">
            <Label htmlFor="mcpc-url" className="mb-1 block">
              Address
            </Label>
            <Input id="mcpc-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mcp.example.net/mcp" />
          </div>
          <div className="col-span-6">
            <Label htmlFor="mcpc-token" className="mb-1 block">
              Token
            </Label>
            <PasswordInput id="mcpc-token" value={token} onChange={(e) => setToken(e.target.value)} placeholder={server?.hasToken ? 'Saved; type to replace' : 'Optional bearer token'} autoComplete="off" />
            <p className="mt-1 text-xs text-fg-muted">Sent as a bearer token to this address only. Use one with read-only rights.</p>
          </div>
        </>
      ) : (
        <>
          <div className="col-span-6">
            <Label htmlFor="mcpc-cmd" className="mb-1 block">
              Program
            </Label>
            <Input id="mcpc-cmd" className={dataText} value={command} onChange={(e) => setCommand(e.target.value)} placeholder="/usr/local/bin/netbox-mcp" />
          </div>
          <div className="col-span-6">
            <Label htmlFor="mcpc-args" className="mb-1 block">
              Arguments, one per line
            </Label>
            <textarea
              id="mcpc-args"
              value={args}
              rows={3}
              spellCheck={false}
              onChange={(e) => setArgs(e.target.value)}
              className={cn('block w-full resize-y rounded-md border border-line-input bg-surface px-2.5 py-1.5 text-xs leading-relaxed text-fg placeholder:text-fg-subtle focus:border-accent/60 focus:outline-none', dataText)}
            />
            <p className="mt-1 text-xs text-fg-muted">Started without a shell: each line is one argument, as written.</p>
          </div>
          <div className="col-span-6 space-y-1.5">
            <Label className="block">Environment</Label>
            {env.map((r, i) => (
              <div key={i} className="flex gap-2">
                <Input aria-label="Variable name" className={cn('w-40 [@media(max-width:820px)]:w-24', dataText)} value={r.key} disabled={r.saved} onChange={(e) => setEnv(env.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} placeholder="NETBOX_TOKEN" />
                <PasswordInput aria-label={`Value of ${r.key || 'the variable'}`} value={r.value} onChange={(e) => setEnv(env.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} placeholder={r.saved ? 'Saved; type to replace' : 'Value'} autoComplete="off" />
                <Button size="sm" variant="ghost" onClick={() => setEnv(env.filter((_, j) => j !== i))}>
                  Remove
                </Button>
              </div>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setEnv([...env, { key: '', value: '', saved: false }])}>
              Add variable
            </Button>
            <p className="text-xs text-fg-muted">Values are encrypted and never shown again. The program gets these and a minimal system environment, nothing else.</p>
          </div>
        </>
      )}
      {server && <p className="col-span-6 text-xs text-fg-muted">Changing the address, program, arguments or environment turns every tool off again.</p>}
      <div className="col-span-6 flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => onDone(false)}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!!missing || busy} disabledReason={busy ? '' : missing} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </section>
  )
}
