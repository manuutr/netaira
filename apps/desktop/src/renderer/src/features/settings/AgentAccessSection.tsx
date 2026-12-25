import { useEffect, useState } from 'react'
import type { McpStatus } from '@shared/types'
import { Badge, Button, Input, Toggle } from '../../design'
import { askConfirm } from '../../lib/confirm'
import { notifyError } from '../../lib/connect'
import { toast } from '../../lib/notify'
import { useUi } from '../../store'
import { RowEnd, Row } from './parts'
import { orSay } from '../../lib/report'

/** The local MCP server's state, kept fresh from main's pushes (status bar and this section). */
export function useMcpStatus(): McpStatus | null {
  const [s, setS] = useState<McpStatus | null>(null)
  useEffect(() => {
    let live = true
    void window.netaira.mcp.status().then((x) => live && setS(x), () => undefined)
    const off = window.netaira.mcp.onStatus((x) => setS(x))
    return () => {
      live = false
      off()
    }
  }, [])
  return s
}

/**
 * Settings › Assistant › Agent access (competitor gap G3): outside agents (Claude Code, Codex …)
 * use the open sessions through Netaira's guard, cards and audit. Off by default; turning it on is
 * confirmed. The token is shown once, inside the setup line main copies to the clipboard.
 */
export function AgentAccessSection(): React.JSX.Element {
  const st = useMcpStatus()
  const [port, setPort] = useState('')
  useEffect(() => setPort(st ? String(st.port) : ''), [st?.port])

  const update = async (patch: { mcpServer?: boolean; mcpPort?: number }) => {
    try {
      useUi.getState().setSettings(await window.netaira.settings.update(patch))
    } catch (e) {
      notifyError('Could not change agent access', e)
    }
  }

  const turn = async (on: boolean) => {
    if (on) {
      const ok = await askConfirm(
        'Let outside agents use your open sessions?',
        'An agent such as Claude Code can then list the sessions you have open, run show commands on them and propose changes, which you approve here. It reads device output and sends it to its own model, outside Netaira’s provider settings and its log of what left this machine. Only programs on this computer that have the token can connect.',
        'Turn on'
      )
      if (!ok) return
    }
    await update({ mcpServer: on })
  }

  const token = async (client: 'claude' | 'json') => {
    try {
      await window.netaira.mcp.newToken(client)
      toast.success(client === 'claude' ? 'Claude Code command copied' : 'MCP client configuration copied', { description: 'It holds a new token; any older one stopped working.' })
    } catch (e) {
      notifyError('Could not make a token', e)
    }
  }

  if (!st) return <></>
  const blocked = !!st.blocked
  return (
    <>
      <Row k="mcpServer" label="Agent access" hint="Outside agents (Claude Code, Codex and other MCP clients) use your open sessions through Netaira: reads pass the guard, changes become cards you approve, and everything is in the audit log.">
        <RowEnd>
          {blocked ? (
            <span className="text-xs text-fg-muted">{st.blocked}</span>
          ) : st.listening ? (
            <Badge tone="warn">listening on 127.0.0.1:{st.port}</Badge>
          ) : st.enabled && !st.hasToken ? (
            <span className="text-xs text-fg-muted">Make a token to start.</span>
          ) : null}
          <Toggle label="Agent access" checked={st.enabled && !blocked} disabled={blocked} onChange={(v) => void turn(v)} />
        </RowEnd>
        {st.error && <p className="mt-1 text-xs text-danger">{st.error}</p>}
      </Row>
      {st.enabled && !blocked && (
        <>
          <Row k="mcpToken" label="Connect an agent" hint="Copies a setup line with a new token. Netaira keeps only a fingerprint of it, so copy it again to connect another agent; older tokens stop working.">
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => void token('claude')}>
                Copy Claude Code command
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void token('json')}>
                Copy MCP JSON
              </Button>
              {st.hasToken && (
                <Button size="sm" variant="ghost" onClick={() => void orSay('Could not revoke the token', window.netaira.mcp.revoke().then(() => toast('Token revoked; connected agents are cut off')))}>
                  Revoke token
                </Button>
              )}
            </div>
          </Row>
          <Row k="mcpPort" label="Port" hint="On 127.0.0.1 only. Change it if another program uses it.">
            <Input
              aria-label="Agent access port"
              className="w-28"
              inputMode="numeric"
              value={port}
              onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))}
              onBlur={() => {
                const n = Number(port)
                if (n >= 1024 && n <= 65535 && n !== st.port) void update({ mcpPort: n })
                else setPort(String(st.port))
              }}
            />
          </Row>
        </>
      )}
    </>
  )
}
