import {
  AudioWaveform,
  FileDiff,
  FileUp,
  GitCompareArrows,
  GraduationCap,
  LayoutGrid,
  Network,
  NotebookText,
  Plus,
  ScanText,
  Search,
  ShieldCheck,
  Speech,
  SquareTerminal,
  Stethoscope,
  Waypoints,
  type LucideIcon
} from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  builtinPersona,
  categoryLabel,
  PERSONA_CAPABILITIES,
  PERSONA_CATEGORIES,
  personaTemplate,
  searchTemplates,
  templateUse,
  type PersonaCapability,
  type PersonaCategory,
  type PersonaTemplate,
  type TemplateUse,
  PERSONAS_POLICY_BUILTIN
} from '@shared/persona'
import { Badge, Button, cn, Dialog, Kbd } from '../../design'
import { isMac } from '../../lib/keys'
import { activeTab, useUi } from '../../store'
import { usePackets } from '../packets/store'
import { useLocks } from '../trust/store'
import { Markdown } from './Markdown'
import { PersonaAvatar } from './PersonaDialog'
import { applyTemplate, blankPersona, importPersonaFile, usePersonaGallery, usePersonas } from './personas'

export const CATEGORY_ICONS: Record<PersonaCategory | 'all', LucideIcon> = {
  all: LayoutGrid,
  troubleshooting: Stethoscope,
  changes: GitCompareArrows,
  security: ShieldCheck,
  docs: NotebookText,
  learning: GraduationCap,
  style: Speech
}

const CAPABILITY_ICONS: Record<PersonaCapability, LucideIcon> = {
  show: SquareTerminal,
  change: FileDiff,
  explain: ScanText,
  capture: AudioWaveform,
  workspace: Network,
  fleet: Waypoints
}

/**
 * Persona templates: a gallery of ready-made personas (shared/persona.ts PERSONA_TEMPLATES). Mounted
 * once (AppShell); opened from the assistant header menu, Settings › Assistant › Persona, the
 * palette and the persona dialog's Template button. Nothing here saves: "Use template…" opens New
 * persona prefilled, and Create saves it.
 */
export function PersonaGallery(): React.JSX.Element {
  const open = usePersonaGallery((s) => s.open)
  const seq = usePersonaGallery((s) => s.seq)
  const picking = usePersonaGallery((s) => !!s.pick)
  const builtinOnly = !!useLocks().builtinPersonasOnly
  const search = useRef<HTMLInputElement>(null)
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && usePersonaGallery.getState().close()}
      title="Persona templates"
      description="Start from a persona made for one job. You can change everything before you create it."
      fill
      offset="tall"
      className="h-[min(800px,88vh)] w-[min(1100px,94vw)]"
      bodyClassName="p-0"
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        search.current?.focus()
      }}
      actions={
        <>
          {/* The team policy's `personas: "builtin"`: built-ins can be switched to; nothing new is made. */}
          {!builtinOnly && <Button size="sm" variant="ghost" data-testid="persona-gallery-file" onClick={() => void importPersonaFile()}>
            <FileUp /> From a file
          </Button>}
          {!picking && !builtinOnly && (
            <Button size="sm" variant="ghost" data-testid="persona-gallery-blank" onClick={blankPersona}>
              <Plus /> Blank persona
            </Button>
          )}
        </>
      }
    >
      <Gallery key={seq} searchRef={search} picking={picking} />
    </Dialog>
  )
}

function Gallery({ searchRef, picking }: { searchRef: React.RefObject<HTMLInputElement | null>; picking: boolean }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<PersonaCategory | 'all'>('all')
  const groups = useMemo(() => searchTemplates(query, category), [query, category])
  const visible = useMemo(() => groups.flatMap((g) => g.templates), [groups])
  const { all, active } = usePersonas()
  // Opens on the active persona's template when it has one, else the first.
  const [selectedId, setSelectedId] = useState<string>(() => (personaTemplate(active.templateId ?? active.id) ?? visible[0])?.id ?? '')
  const selected = visible.find((t) => t.id === selectedId) ?? visible[0]
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  const optionId = (id: string) => `${listId}-${id.replace(':', '-')}`

  // Keep the selection visible as it moves (keys or a narrower filter).
  useEffect(() => {
    if (!selected) return
    list.current?.querySelector(`[data-template="${selected.id}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const move = (by: number) => {
    if (!visible.length) return
    const i = selected ? visible.indexOf(selected) : -1
    const next = visible[Math.min(visible.length - 1, Math.max(0, i + by))]
    if (next) setSelectedId(next.id)
  }

  // Keys for the whole dialog (Radix's content element): ↑/↓ move, Enter uses, / and Ctrl/⌘+F search.
  useEffect(() => {
    const dialog = root.current?.closest<HTMLElement>('[role=dialog]')
    if (!dialog) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      const t = e.target as HTMLElement
      const inSearch = t === searchRef.current
      const inField = inSearch || t.closest('input, textarea, select, [contenteditable="true"]')
      const control = !inSearch && t.closest('button, a[href]')
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (inField && !inSearch) return
        e.preventDefault()
        move(e.key === 'ArrowDown' ? 1 : -1)
      } else if (e.key === 'Home' || e.key === 'End') {
        if (inField) return
        e.preventDefault()
        move(e.key === 'Home' ? -visible.length : visible.length)
      } else if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !(isMac ? e.metaKey : e.ctrlKey)) {
        // Enter on a button or chip is that control's own; elsewhere it uses the selected template.
        if (control || (inField && !inSearch) || !selected) return
        e.preventDefault()
        applyTemplate(selected)
      } else if ((e.key === '/' && !inField) || (e.key.toLowerCase() === 'f' && (isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey)) {
        // Never reaches the app's own shortcuts (find in terminal) behind the dialog.
        e.preventDefault()
        e.stopPropagation()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    dialog.addEventListener('keydown', onKey)
    return () => dialog.removeEventListener('keydown', onKey)
  })

  return (
    <div ref={root} className="grid min-h-0 flex-1 grid-cols-[minmax(22.5rem,45%)_minmax(0,1fr)]">
      {/* ---------------------------------------------------------------- list */}
      <div className="flex min-h-0 flex-col border-r border-line">
        <div className="space-y-2 px-3 pb-2 pt-3">
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-fg-subtle" />
            <input
              ref={searchRef}
              type="search"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={selected ? optionId(selected.id) : undefined}
              aria-label="Search templates"
              data-testid="persona-gallery-search"
              value={query}
              placeholder="Search templates"
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              className="h-7 w-full rounded-md border border-line-input bg-surface pl-7 pr-8 text-sm text-fg placeholder:text-fg-subtle transition-colors duration-[var(--dur-fast)] focus:border-accent/60 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {!query && <Kbd keys="/" className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2" />}
          </div>
          <CategoryChips value={category} onChange={setCategory} />
        </div>
        <div ref={list} id={listId} role="listbox" aria-label="Templates" data-testid="persona-gallery-list" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {groups.length === 0 && <p className="px-2 py-6 text-center text-sm text-fg-muted">No template matches “{query.trim()}”.</p>}
          {groups.map((g) => {
            const Icon = CATEGORY_ICONS[g.category]
            const headId = `${listId}-h-${g.category}`
            return (
              <div key={g.category} role="group" aria-labelledby={headId} className="pt-2 first:pt-1">
                <div id={headId} className="flex items-center gap-1.5 px-2 pb-1 pt-1 text-2xs font-medium text-fg-subtle">
                  <Icon aria-hidden className="size-3" />
                  {categoryLabel(g.category)}
                </div>
                {g.templates.map((t) => (
                  <TemplateRow key={t.id} t={t} id={optionId(t.id)} selected={t.id === selected?.id} use={templateUse(t, all, active.id)} picking={picking} onSelect={() => setSelectedId(t.id)} />
                ))}
              </div>
            )
          })}
        </div>
        <div aria-hidden className="flex shrink-0 items-center gap-3 border-t border-line px-3 py-1.5 text-2xs text-fg-subtle">
          <span className="flex items-center gap-1"><Kbd keys="ArrowUp" /><Kbd keys="ArrowDown" /> move</span>
          <span className="flex items-center gap-1"><Kbd keys="Enter" /> use</span>
          <span className="flex items-center gap-1"><Kbd keys="Escape" /> close</span>
        </div>
      </div>

      {/* ---------------------------------------------------------------- detail */}
      <div className="min-h-0 overflow-y-auto" data-testid="persona-gallery-detail">
        {selected ? <Detail key={selected.id} t={selected} use={templateUse(selected, all, active.id)} picking={picking} /> : null}
      </div>
    </div>
  )
}

/**
 * The category filter: one row that scrolls sideways when it does not fit (a mouse wheel scrolls it
 * too). The edge that hides chips fades out, so the row reads as "more this way".
 */
function CategoryChips({ value, onChange }: { value: PersonaCategory | 'all'; onChange: (c: PersonaCategory | 'all') => void }): React.JSX.Element {
  return (
    // Wraps: a row that scrolled hid the last categories, at some widths with nothing to say so.
    <div role="group" aria-label="Category" className="flex flex-wrap gap-1">
      {(['all', ...PERSONA_CATEGORIES.map((c) => c.id)] as const).map((c) => {
        const Icon = CATEGORY_ICONS[c]
        const on = value === c
        return (
          <button
            key={c}
            type="button"
            aria-pressed={on}
            data-category={c}
            onClick={() => onChange(c)}
            className={cn(
              'flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-xs transition-colors duration-[var(--dur-fast)] active:scale-[0.97]',
              on ? 'border-accent/40 bg-accent/10 text-fg' : 'border-line text-fg-muted hover:bg-hover hover:text-fg'
            )}
          >
            <Icon aria-hidden className={cn('size-3.5', on ? 'text-accent' : 'text-fg-subtle')} />
            {c === 'all' ? 'All' : categoryLabel(c)}
          </button>
        )
      })}
    </div>
  )
}

function TemplateRow({ t, id, selected, use, picking, onSelect }: { t: PersonaTemplate; id: string; selected: boolean; use: TemplateUse; picking: boolean; onSelect: () => void }): React.JSX.Element {
  const readOnly = !t.comesWith.includes('change')
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      data-template={t.id}
      // The search field keeps the keyboard: a click selects without taking focus.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onSelect}
      onDoubleClick={() => applyTemplate(t)}
      className={cn(
        'group/row flex min-h-12 cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-[var(--dur-fast)]',
        selected ? 'bg-active' : 'hover:bg-hover'
      )}
    >
      <PersonaAvatar avatar={t.avatar} size={32} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-sm font-semibold text-fg">{t.name}</span>
          {!picking && use.kind === 'active' && <Badge tone="accent">active</Badge>}
          {/* The four built-ins are always in the menu: "added" only marks a persona you made from a template. */}
          {!picking && use.kind === 'switch' && !builtinPersona(t.id) && <Badge>added</Badge>}
          {readOnly && <Badge>Read-only</Badge>}
        </div>
        <div className="line-clamp-2 text-xs leading-snug text-fg-muted">{t.description}</div>
      </div>
      {/* Pointer only: the keyboard has Enter, and the detail pane's button is the accessible one. The active persona has its badge and no button. */}
      {(picking || use.kind !== 'active') && <span
        aria-hidden
        onClick={(e) => {
          e.stopPropagation()
          applyTemplate(t)
        }}
        className={cn(
          'h-6 shrink-0 items-center rounded-md border border-line-strong bg-raised px-2 text-xs font-medium text-fg hover:bg-hover',
          selected ? 'inline-flex' : 'hidden group-hover/row:inline-flex'
        )}
      >
        {picking || use.kind === 'create' ? 'Use' : 'Switch'}
      </span>}
    </div>
  )
}

/** Live state for "Comes with": whether each capability can be used right now. */
function useCapabilityStatus(): (c: PersonaCapability) => { label: string; tone: 'ok' | 'muted' | 'accent' } {
  const tab = useUi(activeTab)
  const settings = useUi((s) => s.settings)
  const saved = useUi((s) => s.sessions.length)
  const capture = usePackets((s) => !!s.view)
  const locks = useLocks()
  const connected = tab?.state === 'connected'
  const readOnly = !!settings?.aiReadOnly || !!locks.readOnly
  return (c) => {
    switch (c) {
      case 'show':
      case 'explain':
        return connected ? { label: 'Connected device', tone: 'ok' } : { label: 'Needs a device', tone: 'muted' }
      case 'change':
        if (readOnly) return { label: 'Read-only on', tone: 'accent' }
        return connected ? { label: 'Connected device', tone: 'ok' } : { label: 'Needs a device', tone: 'muted' }
      case 'capture':
        return capture ? { label: 'Capture open', tone: 'ok' } : { label: 'Attach a capture', tone: 'muted' }
      case 'workspace':
        return saved ? { label: 'Available', tone: 'ok' } : { label: 'No saved sessions', tone: 'muted' }
      case 'fleet':
        return saved ? { label: 'Available', tone: 'ok' } : { label: 'Needs saved sessions', tone: 'muted' }
    }
  }
}

function Detail({ t, use, picking }: { t: PersonaTemplate; use: TemplateUse; picking: boolean }): React.JSX.Element {
  const status = useCapabilityStatus()
  const locks = useLocks()
  const deviceStatus = status('show')
  const label = picking ? 'Use this template' : use.kind === 'create' ? 'Use template…' : use.kind === 'switch' ? 'Switch to it' : 'Active now'
  return (
    <article aria-label={t.name} className="mx-auto max-w-[42rem] space-y-5 px-6 pb-6 pt-5 animate-fade-in">
      <header className="flex items-center gap-3.5">
        <PersonaAvatar avatar={t.avatar} size={56} animate />
        <div className="min-w-0">
          {/* F06: the page-heading step (text-title, 17/22 semibold), not an off-scale 18 px. */}
          <h3 data-testid="persona-gallery-name" className="truncate text-title text-fg">{t.name}</h3>
          <p className="mt-0.5 text-xs text-fg-muted">{categoryLabel(t.category)} · Built in</p>
        </div>
      </header>
      <div className="space-y-2">
        <p className="text-sm leading-relaxed text-fg">{t.description}</p>
        {(t.needsDevice || !t.comesWith.includes('change')) && (
          <div className="flex flex-wrap gap-1.5">
            {t.needsDevice && <Badge tone={deviceStatus.tone === 'ok' ? 'ok' : 'neutral'}>{deviceStatus.tone === 'ok' ? 'Device connected' : 'Needs a device'}</Badge>}
            {!t.comesWith.includes('change') && <Badge>Read-only: never proposes changes</Badge>}
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <Button variant="primary" size="lg" className="w-full" data-testid="persona-gallery-use" disabled={(!picking && use.kind === 'active') || (locks.builtinPersonasOnly && use.kind === 'create')} disabledReason={locks.builtinPersonasOnly && use.kind === 'create' ? PERSONAS_POLICY_BUILTIN : undefined} onClick={() => applyTemplate(t)}>
          {label}
        </Button>
        {/* "Active now" on the button says it already: no line under it for the active persona. */}
        {!picking && use.kind !== 'create' && use.kind !== 'active' && (
          <p className="text-center text-xs text-fg-muted">
            {builtinPersona(t.id)
                ? <>“{use.persona.name}” is built in: it is always in the persona menu.</>
                : <>You already have “{use.persona.name}” from this template.</>}
          </p>
        )}
      </div>

      <section aria-labelledby={`${t.id}-chat`} className="space-y-2">
        <h4 id={`${t.id}-chat`} className="text-xs font-semibold text-fg-muted">In the chat</h4>
        <div data-testid="persona-gallery-example" className="space-y-3 rounded-lg border border-line bg-canvas/40 px-4 py-3">
          <div className="text-sm text-fg">
            <div className="mb-0.5 text-2xs font-medium text-fg-subtle">You</div>
            {t.example.ask}
          </div>
          <div className="space-y-0.5 border-t border-line pt-3">
            {/* As the real transcript: the persona's name, no avatar (VISUAL-DIRECTION). */}
            <div className="text-2xs font-medium text-fg-subtle">{t.name}</div>
            <Markdown text={t.example.answer} />
          </div>
        </div>
      </section>

      <section aria-labelledby={`${t.id}-first`} className="space-y-2">
        <h4 id={`${t.id}-first`} className="text-xs font-semibold text-fg-muted">What it does first</h4>
        <p className="text-sm leading-relaxed text-fg">{t.firstSteps}</p>
        {t.starter && (
          <div className="rounded-md border border-line px-3 py-2">
            <div className="text-2xs font-medium text-fg-subtle">Starter question, offered in an empty device chat</div>
            <p className="mt-0.5 text-sm text-fg">{t.starter}</p>
          </div>
        )}
      </section>

      <section aria-labelledby={`${t.id}-with`} className="space-y-2">
        <h4 id={`${t.id}-with`} className="text-xs font-semibold text-fg-muted">Comes with</h4>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {t.comesWith.map((c) => {
            const Icon = CAPABILITY_ICONS[c]
            const s = status(c)
            return (
              <li key={c} data-capability={c} className="flex items-center gap-3 px-3 py-2.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-md bg-hover text-fg-muted">
                  <Icon aria-hidden className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-fg">{PERSONA_CAPABILITIES[c].title}</div>
                  <div className="text-xs text-fg-muted">{PERSONA_CAPABILITIES[c].detail}</div>
                </div>
                <span className={cn('flex shrink-0 items-center gap-1.5 whitespace-nowrap text-2xs', s.tone === 'ok' ? 'text-ok' : s.tone === 'accent' ? 'text-accent' : 'text-fg-subtle')}>
                  <span aria-hidden className={cn('size-1.5 rounded-full', s.tone === 'ok' ? 'bg-ok' : s.tone === 'accent' ? 'bg-accent' : 'border border-fg-subtle')} />
                  {s.label}
                </span>
              </li>
            )
          })}
        </ul>
        <p className="text-xs text-fg-muted">A persona changes tone and focus only. Read-only mode, approvals, the command guard and redaction always apply.</p>
      </section>
    </article>
  )
}
