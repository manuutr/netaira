import { Bell, CircleSlash, CircleX, Hand, KeyRound, Loader2, MessageSquareDot, MessageSquareMore, RefreshCw, ShieldOff } from 'lucide-react'
import { SessionSignal } from '../terminal/ConnectionStrip'
import { cn, Tooltip } from '../../design'
import { findPane, panes, topGlyph, type Glyph, type GlyphInput } from '../../lib/layout'
import { useUi, type Tab, type Workspace } from '../../store'
import { splitTitle } from '../../lib/tab-title'
import { useAi } from '../ai/store'
import { useUnknownPlatform } from '../sessions/PlatformDetect'
import { useActivity } from '../activity/store'
import { useAiraActivity } from '../ai/useAiraState'
import { AiraMark } from '../ai/AiraMark'
import type { AiraActivity } from '../ai/aira-state'

export const GLYPH_LABEL: Record<Glyph, string> = {
  approval: 'Aira needs your approval',
  signin: 'Waiting for your password',
  auth: 'Authentication failed',
  down: 'Disconnected',
  reconnecting: 'Reconnecting…',
  config: 'Configuration mode',
  unknown: 'Platform unknown — Aira can’t run commands',
  answered: 'Aira answered',
  working: 'Aira is working…',
  bell: 'Bell',
  watch: 'Watch output changed',
  unread: 'New output',
  connecting: 'Connecting…'
}

/**
 * One 16 px status glyph. Every state has its own shape (never colour alone) plus a tooltip and
 * an accessible label.
 */
export function StatusGlyph({ glyph, className, tooltip = true }: { glyph: Glyph; className?: string; tooltip?: boolean }): React.JSX.Element {
  const label = GLYPH_LABEL[glyph]
  const body = (() => {
    switch (glyph) {
      case 'approval':
        return (
          <span className="flex size-3.5 animate-attention items-center justify-center rounded-full bg-accent text-accent-fg">
            <Hand className="icon-micro size-2.5" />
          </span>
        )
      case 'signin':
        return <KeyRound className="size-3.5 text-warn" />
      case 'auth':
        return <CircleX className="size-3.5 text-danger" />
      case 'down':
        return <CircleSlash className="size-3.5 text-fg-subtle" />
      case 'reconnecting':
        return <RefreshCw className="size-3.5 animate-spin text-warn [animation-duration:1.6s] motion-reduce:animate-none" />
      case 'config':
        // Review F06: the status-bar size, no extra tracking; it fades in as the mode starts.
        return <span className="animate-fade-in rounded-sm bg-warn-soft px-1 text-2xs font-semibold leading-[14px] text-warn-ink">CFG</span>
      case 'unknown':
        return <ShieldOff className="size-3.5 text-warn" />
      case 'bell':
        return <Bell className="size-3.5 text-fg" />
      case 'answered':
        return <MessageSquareDot className="size-3.5 text-accent" />
      case 'working':
        return <MessageSquareMore className="size-3.5 text-fg-subtle" />
      case 'unread':
      case 'watch':
        return <span className="size-1.5 rounded-full bg-accent" />
      case 'connecting':
        return <Loader2 className="size-3.5 animate-spin text-fg-subtle motion-reduce:animate-none" />
    }
  })()
  const el = (
    <span role="img" aria-label={label} data-glyph={glyph} className={cn('flex h-4 min-w-4 shrink-0 items-center justify-center', className)}>
      {body}
    </span>
  )
  return tooltip ? <Tooltip label={label}>{el}</Tooltip> : el
}

const pendingApproval = (byTab: ReturnType<typeof useAi.getState>['byTab'], tabId: string) =>
  !!byTab[tabId]?.entries.some((e) => e.kind === 'proposal' && e.state === 'pending')

type Flags = Pick<GlyphInput, 'needsApproval' | 'assistantWorking' | 'answered' | 'watchChanged'>

/**
 * The assistant and activity flags of each tab, for its glyph: an approval, a run in progress, an
 * unseen answer, an unseen watch change. One selector per store, returning a string, so a streamed
 * token re-renders nothing.
 */
function useFlags(tabIds: string[]): (tabId: string) => Flags {
  const key = tabIds.join(' ')
  const ai = useAi((s) => tabIds.map((id) => (pendingApproval(s.byTab, id) ? 'a' : '') + (s.byTab[id]?.runId ? 'w' : '')).join(' '))
  const seen = useActivity((s) => tabIds.map((id) => (s.finished.some((e) => e.kind === 'answer' && e.tabId === id && !e.failed) ? 'r' : '') + (s.finished.some((e) => e.kind === 'watch' && e.tabId === id) ? 'c' : '')).join(' '))
  const a = ai.split(' ')
  const f = seen.split(' ')
  const ids = key.split(' ')
  return (tabId) => {
    const i = ids.indexOf(tabId)
    const x = (a[i] ?? '') + (f[i] ?? '')
    return { needsApproval: x.includes('a') || undefined, assistantWorking: x.includes('w') || undefined, answered: x.includes('r') || undefined, watchChanged: x.includes('c') || undefined }
  }
}

/**
 * The tab-bar view of a workspace: its title and its most urgent glyph. A split is titled from all
 * its panes in reading order ("core-sw1 + dist-eos1"), so it never reads like a second copy of the
 * focused pane's device.
 */
export function useWorkspaceSummary(ws: Workspace): { title: string; glyph: Glyph | undefined; tabs: Tab[]; focused: Tab | undefined; activity: AiraActivity | null } {
  const allTabs = useUi((s) => s.tabs)
  const ids = panes(ws.root).flatMap((p) => (p.tabId ? [p.tabId] : []))
  const flags = useFlags(ids)
  const tabs = ids.map((id) => allTabs.find((t) => t.tabId === id)).filter((t): t is Tab => !!t)
  const focusedId = findPane(ws.root, ws.focusedPaneId)?.tabId
  const focused = tabs.find((t) => t.tabId === focusedId)
  const title = splitTitle(tabs.map((t) => t.title)) || 'Connect to…'
  const unknown = useUnknownPlatform()
  const glyph = topGlyph(tabs.map((t) => ({ ...t, ...flags(t.tabId), platformUnknown: unknown(t) })))
  const activity = useAiraActivity(ids)
  return { title, glyph, tabs, focused, activity }
}

/**
 * The states that outrank Aira's mark on a row: the connection gone or
 * failing, and the device in configuration mode (ENGINEER-NATIVE P1-2: safety state is the loudest;
 * Aira's halo still runs along the row while she works).
 */
const OUTRANKS_AIRA: readonly Glyph[] = ['signin', 'auth', 'down', 'reconnecting', 'config']

/** Aira's mark wins the row's status slot while she acts on it, unless a safety or connection state holds it. */
export const airaMarkWins = (activity: AiraActivity | null, glyph: Glyph | undefined): activity is AiraActivity => !!activity && !(glyph && OUTRANKS_AIRA.includes(glyph))

/**
 * A saved session's live state in lists (tree, switcher): the same glyph its tab shows, or a small
 * green dot for a quiet, connected session (tabs need no mark for that; lists do). Nothing when it
 * has no open tab.
 */
/** Running ≠ startup on a connected session: one marker, the same in Open connections and the tree. */
export const UNSAVED_LABEL = 'Unsaved: running config differs from startup'
export function UnsavedMark({ className, tip = true }: { className?: string; tip?: boolean }): React.JSX.Element {
  const mark = <span role="img" aria-label={UNSAVED_LABEL} data-unsaved className={cn('size-1.5 shrink-0 rounded-full ring-1 ring-warn', className)} />
  // Where the row has its own tooltip (Open connections), the fact is said there, once.
  return tip ? <Tooltip label={UNSAVED_LABEL}>{mark}</Tooltip> : mark
}

/** SessionStatus plus the unsaved marker when one of its tabs has configuration not saved (tree rows). */
export function SessionStatusWithUnsaved({ tabs, className }: { tabs: Tab[]; className?: string }): React.JSX.Element | null {
  const unsaved = tabs.some((t) => t.unsaved && t.state === 'connected')
  if (!unsaved) return <SessionStatus tabs={tabs} className={className} />
  return <span className="inline-flex items-center gap-1.5"><SessionStatus tabs={tabs} className={className} /><UnsavedMark /></span>
}

export function SessionStatus({ tabs, className }: { tabs: Tab[]; className?: string }): React.JSX.Element | null {
  const flags = useFlags(tabs.map((t) => t.tabId))
  const unknown = useUnknownPlatform()
  const activity = useAiraActivity(tabs.map((t) => t.tabId))
  if (!tabs.length) return <SessionSignal />
  const glyph = topGlyph(tabs.map((t) => ({ ...t, ...flags(t.tabId), platformUnknown: unknown(t) })))
  if (airaMarkWins(activity, glyph)) return <AiraMark activity={activity} className={className} />
  const tab = tabs.find((t) => t.state === 'connected') ?? tabs[0]
  if (glyph && !['connecting', 'down', 'reconnecting', 'unread', 'watch'].includes(glyph)) return <StatusGlyph glyph={glyph} className={className} />
  return <SessionSignal tab={tab} />
}

export function useTabGlyph(tab: Tab): Glyph | undefined {
  const flags = useFlags([tab.tabId])
  return topGlyph([{ ...tab, ...flags(tab.tabId) }])
}
