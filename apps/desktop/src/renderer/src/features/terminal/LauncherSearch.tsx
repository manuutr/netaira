import { Braces, Server, SquareTerminal, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '@shared/types'
import { EmptyState } from '../../design'
import { GlassSearch, type GlassSearchItem, type GlassSearchLayer } from '../../components/liquid-glass/glass-search'
import { allActions, inPalette, runAction, titleOf, useActionsVersion } from '../../lib/actions'
import { createQuickSession, folderPath } from '../../lib/connect'
import { asAddress, endpoint, parseQuickConnect } from '../../lib/quickconnect'
import { viaJump } from '../../lib/endpoint'
import { findable, sessionsForWords } from '../../lib/session-rank'
import { describeTarget } from '../palette/QuickConnect'
import { useSnippets } from '../snippets/store'
import { useUi } from '../../store'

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
  const [typed, setTyped] = useState('')

  useEffect(() => {
    if (!loaded) void useSnippets.getState().load().catch(() => {})
  }, [loaded])
  useEffect(() => {
    if (!focused) return
    const frame = requestAnimationFrame(() => box.current?.querySelector('input')?.focus())
    return () => cancelAnimationFrame(frame)
  }, [focused])

  const actions = allActions().filter(inPalette)
  const layers = useMemo<GlassSearchLayer[]>(() => {
    const rest = (s: Session): string[] => [s.platform ?? '', s.protocol, folderPath(folders, s.folderId), ...(s.tags ?? [])].filter(Boolean)
    // The glass finds a phrase as typed. Several words are found here, in any order; the phrase itself as a keyword lets them through.
    const words = sessionsForWords(typed, sessions, (s) => ({ ...findable(s), rest: rest(s) }))
    return [
      {
        value: 'sessions',
        label: 'Sessions',
        icon: <Server />,
        // Equal matches keep this order: the shorter name is the closer one, so "sw1" comes before "sw10".
        items: (words ?? [...sessions].sort((a, b) => a.name.length - b.name.length)).map((s) => {
          const address = endpoint(s)
          return { value: s.id, label: s.name, description: address + viaJump(s, sessions), keywords: [address, ...rest(s), ...(words ? [typed.trim()] : [])] }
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
            // The address, not the command around it: the glass would rank the row that repeats what was typed above Connect.
            { value: 'add', label: `Add host ${asAddress(q.trim())}…` }
          ]
        }
      },
      { value: 'snippets', label: 'Snippets', icon: <Braces />, items: snippets.map((s) => ({ value: s.id, label: s.name, description: s.body.split('\n')[0] })) },
      { value: 'commands', label: 'Commands', icon: <SquareTerminal />, items: actions.map((a) => ({ value: a.id, label: titleOf(a), keywords: a.keywords ? [a.keywords] : undefined })) }
    ]
    // One word leaves the list as it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, folders, snippets, actions.length, /\S\s+\S/.test(typed) ? typed : ''])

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
          setTyped(q)
          onQuery(q)
        }}
        onAction={(item, layer) => act(item, layer, query.current)}
        empty={<EmptyState title="No saved session matches." hint="Type user@host to connect, or add a session" shortcut="session.new" />}
      />
    </div>
  )
}
