import { Braces, Server, SquareTerminal, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef } from 'react'
import type { Session } from '@shared/types'
import { EmptyState } from '../../design'
import { GlassSearch, type GlassSearchItem, type GlassSearchLayer } from '../../components/liquid-glass/glass-search'
import { allActions, inPalette, runAction, titleOf, useActionsVersion } from '../../lib/actions'
import { createQuickSession, folderPath } from '../../lib/connect'
import { parseQuickConnect } from '../../lib/quickconnect'
import { describeTarget } from '../palette/QuickConnect'
import { useSnippets } from '../snippets/store'
import { useUi } from '../../store'

export function endpoint(s: Session): string {
  if (s.protocol === 'serial') return s.host
  const host = s.host.includes(':') && !s.host.startsWith('[') ? `[${s.host}]` : s.host
  return `${s.username ? s.username + '@' : ''}${host}:${s.port}`
}

/**
 * The empty workspace's one field (Liquid Glass: Find): saved sessions, a typed user@host, snippets
 * and commands. The glass ranks and lists; picking does what the palette does with the same item
 * (a snippet opens in its editor: with no session open there is nothing to run it on).
 */
export function LauncherSearch({ onPick, focused, onQuery }: { onPick: (s: Session) => void; focused: boolean; onQuery: (q: string) => void }): React.JSX.Element {
  useActionsVersion()
  const sessions = useUi((s) => s.sessions)
  const folders = useUi((s) => s.folders)
  const snippets = useSnippets((s) => s.list)
  const loaded = useSnippets((s) => s.loaded)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!loaded) void useSnippets.getState().load().catch(() => {})
  }, [loaded])
  useEffect(() => {
    if (focused) requestAnimationFrame(() => box.current?.querySelector('input')?.focus())
  }, [focused])

  const actions = allActions().filter(inPalette)
  const layers = useMemo<GlassSearchLayer[]>(
    () => [
      {
        value: 'sessions',
        label: 'Sessions',
        icon: <Server />,
        items: sessions.map((s) => {
          const path = folderPath(folders, s.folderId)
          return { value: s.id, label: s.name, description: endpoint(s), keywords: [endpoint(s), s.platform ?? '', s.protocol, path, ...(s.tags ?? [])].filter(Boolean) }
        })
      },
      {
        // A typed target answers on its own: connect now, or save it first.
        value: 'connect',
        label: 'Connect',
        icon: <Zap />,
        search: async (q) => {
          const parsed = parseQuickConnect(q)
          if (!parsed?.ok || parsed.target.bare) return []
          return [
            { value: 'quick', label: `Connect to ${describeTarget(parsed.target)}` },
            { value: 'add', label: `Add host ${q.trim()}…` }
          ]
        }
      },
      { value: 'snippets', label: 'Snippets', icon: <Braces />, items: snippets.map((s) => ({ value: s.id, label: s.name, description: s.body.split('\n')[0] })) },
      { value: 'commands', label: 'Commands', icon: <SquareTerminal />, items: actions.map((a) => ({ value: a.id, label: titleOf(a), keywords: a.keywords ? [a.keywords] : undefined })) }
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, folders, snippets, actions.length]
  )

  const act = async (item: GlassSearchItem, layer: GlassSearchLayer, query: string): Promise<void> => {
    if (layer.value === 'sessions') {
      const s = useUi.getState().sessions.find((x) => x.id === item.value)
      if (s) onPick(s)
    } else if (layer.value === 'connect') {
      const parsed = parseQuickConnect(query)
      if (!parsed?.ok) return
      const t = parsed.target
      if (item.value === 'quick') {
        const s = await createQuickSession(t)
        if (s) onPick(s)
      } else {
        useUi.getState().set({
          editing: { open: true, session: { name: t.host, host: t.host, username: t.username, port: t.port, protocol: t.protocol, platform: t.platform, options: t.serial ? { serial: t.serial } : {} } }
        })
      }
    } else if (layer.value === 'snippets') {
      useSnippets.setState({ editor: { open: true, id: item.value } })
    } else runAction(item.value)
  }
  const query = useRef('')

  return (
    <div ref={box} className="relative h-12">
      <GlassSearch
        label="Connect to session"
        placeholder="Search sessions or enter user@host"
        material="tinted"
        className="w-full! text-fg [&>[data-glass-host]]:bg-raised"
        layers={layers}
        onQueryChange={(q) => {
          query.current = q
          onQuery(q)
        }}
        onAction={(item, layer) => act(item, layer, query.current)}
        empty={<EmptyState title="No saved session matches." hint="Type user@host to connect, or add a host" shortcut="session.new" />}
      />
    </div>
  )
}
