import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  allSets,
  checkPattern,
  LIMITS,
  NETWORK_SET_ID,
  PALETTE_SLOTS,
  withinBudget,
  type HighlightRule,
  type HighlightRuleSet,
  type PaletteSlot,
  type RuleMatch
} from '@shared/highlight-rules'
import type { Settings } from '@shared/types'
import { Badge, Button, cn, Input, Select } from '../../design'
import { askConfirm } from '../../lib/confirm'
import { notifyError } from '../../lib/connect'
import { compileRules, highlightLine, sgrRuns } from '../../lib/highlight'
import { toast } from '../../lib/notify'
import { Row, Section, Toggle } from '../settings/parts'
import { terminalTheme } from '../terminal/theme'
import { useAppTheme } from '../themes/use-app-theme'
import { useHighlightRules } from './store'

type Up = <K extends keyof Settings>(k: K, v: Settings[K]) => void

const newId = (prefix = '') => prefix + crypto.randomUUID().replace(/-/g, '').slice(0, 8)
const slotLabel = (s: PaletteSlot) => s.replace(/^bright([A-Z])/, (_, c: string) => `Bright ${c.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase())
const MATCH_LABEL: Record<RuleMatch, string> = { word: 'Whole word', text: 'Text', regex: 'Regex' }
const SAMPLE = '*Nov 24 03:02:11: %LINK-3-UPDOWN: Interface Gi1/0/2, changed state to down'

const blankRule = (): HighlightRule => ({ id: newId('r-'), pattern: '', match: 'word', caseSensitive: false, fg: 'yellow', bg: null, bold: false, underline: false, enabled: true })

/**
 * Settings › Terminal › Highlight rules. Which sets are in use is a setting (it applies at once,
 * and a host or folder can override it); the sets themselves save as they are edited,
 * like custom themes, once every pattern is valid.
 */
export function HighlightRulesSection({ form, up }: { form: Settings; up: Up }): React.JSX.Element {
  const list = useHighlightRules((s) => s.list)
  const sets = allSets(list)
  const [editing, setEditing] = useState<string>(list[0]?.id ?? NETWORK_SET_ID)
  const current = sets.find((s) => s.id === editing) ?? sets[0]!
  const inUse = (id: string) => form.termHighlightSets.includes(id)
  const use = (id: string, on: boolean) => up('termHighlightSets', on ? [...form.termHighlightSets.filter((x) => x !== id), id] : form.termHighlightSets.filter((x) => x !== id))

  const save = async (next: HighlightRuleSet[]) => {
    try {
      await useHighlightRules.getState().save(next)
      return true
    } catch (e) {
      notifyError('Could not save the highlight rules', e)
      return false
    }
  }
  // Always from the store at the moment of saving: an edit may have saved while a dialog was open.
  const latest = () => useHighlightRules.getState().list
  const addSet = async (set: HighlightRuleSet) => {
    if (latest().length >= LIMITS.sets) return void toast.error(`You can keep up to ${LIMITS.sets} rule sets.`)
    if (await save([...latest(), set])) setEditing(set.id)
  }
  const importFile = async () => {
    try {
      const got = await window.netaira.ux.rules.import()
      if (!got) return
      const room = LIMITS.sets - latest().length
      if (got.length > room) return void toast.error(`That file has ${got.length} sets; there is room for ${room} more.`)
      if (await save([...latest(), ...got])) {
        setEditing(got[0]!.id)
        toast.success(got.length === 1 ? `Imported ${got[0]!.name}. Turn it on to use it.` : `Imported ${got.length} rule sets. Turn them on to use them.`)
      }
    } catch (e) {
      notifyError('Could not import the highlight rules', e)
    }
  }
  const exportSet = async (s: HighlightRuleSet) => {
    try {
      if (await window.netaira.ux.rules.export([s])) toast.success(`Exported ${s.name}`)
    } catch (e) {
      notifyError('Could not export the highlight rules', e)
    }
  }
  const removeSet = async (s: HighlightRuleSet) => {
    if (!(await askConfirm(`Delete ${s.name}?`, 'Hosts and folders that use it stop using it. Export it first to keep a copy.', 'Delete'))) return
    if (inUse(s.id)) use(s.id, false)
    const rest = latest().filter((x) => x.id !== s.id)
    if (await save(rest)) setEditing(rest[0]?.id ?? NETWORK_SET_ID)
  }

  return (
    <Section id="highlight-rules" title="Highlight rules">
      <Row
        k="termHighlightSets"
        label="Rule sets"
        hint="Your own patterns, painted over the built-in colors while output highlighting is on. Sets turned on here apply everywhere; a host or folder can choose its own under Overrides."
      >
        <div className="space-y-1.5">
          <ul className="divide-y divide-line" aria-label="Highlight rule sets">
            {sets.map((s) => (
              <li key={s.id} data-rule-set={s.id} className="flex h-8 items-center gap-2">
                <Toggle label={`Use ${s.name}`} checked={inUse(s.id)} onChange={(v) => use(s.id, v)} />
                <span className={cn('min-w-0 flex-1 truncate text-sm', editing === s.id ? 'text-fg' : 'text-fg-muted')}>{s.name}</span>
                {s.id === NETWORK_SET_ID && <Badge>built-in</Badge>}
                <span className="text-2xs text-fg-subtle">{s.rules.length === 1 ? '1 rule' : `${s.rules.length} rules`}</span>
                <Button size="sm" variant="ghost" aria-pressed={editing === s.id} disabled={editing === s.id} onClick={() => setEditing(s.id)} aria-label={`${s.id === NETWORK_SET_ID ? 'View' : 'Edit'} ${s.name}`}>
                  {s.id === NETWORK_SET_ID ? 'View' : 'Edit'}
                </Button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void addSet({ id: newId('set-'), name: 'New rules', rules: [blankRule()] })}>
              New set
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void importFile()}>
              Import…
            </Button>
          </div>
        </div>
      </Row>
      {current.id === NETWORK_SET_ID ? (
        <BuiltinSet set={current} form={form} onCopy={() => void addSet({ id: newId('set-'), name: 'Network (copy)', rules: current.rules.map((r) => ({ ...r, id: newId('r-') })) })} onExport={() => void exportSet(current)} />
      ) : (
        <SetEditor key={current.id} set={current} form={form} onExport={exportSet} onDelete={() => void removeSet(current)} />
      )}
    </Section>
  )
}

function BuiltinSet({ set, form, onCopy, onExport }: { set: HighlightRuleSet; form: Settings; onCopy: () => void; onExport: () => void }): React.JSX.Element {
  return (
    <>
      <Row label={set.name} hint="Examples that add emphasis the built-in colors do not. Copy them to your own sets to change them.">
        <div className="space-y-1.5">
          <ul className="space-y-0.5 text-xs" aria-label={`${set.name} rules`}>
            {set.rules.map((r) => (
              <li key={r.id} className="flex items-baseline gap-2">
                <code className="text-fg">{r.pattern}</code>
                <span className="text-fg-subtle">{MATCH_LABEL[r.match].toLowerCase()}</span>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button size="sm" onClick={onCopy}>Copy to my sets</Button>
            <Button size="sm" variant="ghost" onClick={onExport}>Export…</Button>
          </div>
        </div>
      </Row>
      <PreviewRow rules={set.rules} form={form} />
    </>
  )
}

/**
 * One editable set. Changes save after a short pause once the name and every pattern are valid;
 * until then the stored set stays as it was and the editor says why.
 */
function SetEditor({ set, form, onExport, onDelete }: { set: HighlightRuleSet; form: Settings; onExport: (s: HighlightRuleSet) => void; onDelete: () => void }): React.JSX.Element {
  const [draft, setDraft] = useState(set)
  const pending = useRef<HighlightRuleSet | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const errors = useMemo(() => draft.rules.map((r) => checkPattern(r.pattern, r.match)), [draft.rules])
  const valid = !!draft.name.trim() && errors.every((e) => !e)

  const flush = async () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const next = pending.current
    pending.current = null
    if (!next) return
    const { list, save } = useHighlightRules.getState()
    try {
      await save(list.map((s) => (s.id === next.id ? { ...next, name: next.name.trim() } : s)))
    } catch (e) {
      notifyError('Could not save the highlight rules', e)
    }
  }
  // Leaving the set (another set, another tab, closing Settings) saves what is waiting.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => void flush(), [])

  const change = (next: HighlightRuleSet) => {
    setDraft(next)
    const ok = !!next.name.trim() && next.rules.every((r) => !checkPattern(r.pattern, r.match))
    pending.current = ok ? next : null
    if (timer.current) clearTimeout(timer.current)
    timer.current = ok ? setTimeout(() => void flush(), 400) : null
  }
  const setRule = (i: number, patch: Partial<HighlightRule>) => change({ ...draft, rules: draft.rules.map((r, k) => (k === i ? { ...r, ...patch } : r)) })
  const move = (i: number, by: -1 | 1) => {
    const rules = [...draft.rules]
    const [r] = rules.splice(i, 1)
    rules.splice(i + by, 0, r!)
    change({ ...draft, rules })
    // Keep the keyboard on the moved rule: the same arrow if it can go further, else the other one.
    requestAnimationFrame(() => {
      const li = document.querySelector(`[data-rule="${r!.id}"]`)
      ;(li?.querySelector<HTMLButtonElement>(`[data-move="${by}"]:not(:disabled)`) ?? li?.querySelector<HTMLButtonElement>('[data-move]:not(:disabled)'))?.focus()
    })
  }

  return (
    <>
      <Row label="Name">
        <div className="flex flex-wrap items-center gap-2">
          <Input aria-label="Rule set name" value={draft.name} maxLength={60} onChange={(e) => change({ ...draft, name: e.target.value })} className="w-56" aria-invalid={!draft.name.trim() || undefined} />
          <Button size="sm" variant="ghost" disabled={!valid} onClick={() => void flush().then(() => onExport(draft))}>
            Export…
          </Button>
          <Button size="sm" variant="ghost" className="hover:text-danger" onClick={onDelete}>
            Delete set
          </Button>
        </div>
      </Row>
      <Row
        label="Rules"
        hint="Rules higher in the list win where matches overlap. Regex is a safe subset: no repeated groups, back-references or lookarounds, and at most one open-ended repeat. Changes save as you type."
      >
        <div className="space-y-1.5" data-rule-editor>
          {draft.rules.length === 0 && <p className="py-1 text-xs text-fg-subtle">No rules yet.</p>}
          <ol className="space-y-1.5">
            {draft.rules.map((r, i) => (
              <RuleRow key={r.id} rule={r} index={i} count={draft.rules.length} error={errors[i] ?? null} onChange={(p) => setRule(i, p)} onMove={(by) => move(i, by)} onRemove={() => change({ ...draft, rules: draft.rules.filter((_, k) => k !== i) })} />
            ))}
          </ol>
          <div className="flex items-center gap-3">
            <Button size="sm" disabled={draft.rules.length >= LIMITS.rules} onClick={() => change({ ...draft, rules: [...draft.rules, blankRule()] })}>
              <Plus aria-hidden />
              Add rule
            </Button>
            {!valid && <span className="text-2xs text-fg-subtle">Not saved until every rule is valid.</span>}
          </div>
        </div>
      </Row>
      <PreviewRow rules={draft.rules.filter((_, i) => !errors[i])} form={form} />
    </>
  )
}

function RuleRow({ rule: r, index, count, error, onChange, onMove, onRemove }: {
  rule: HighlightRule
  index: number
  count: number
  error: string | null
  onChange: (p: Partial<HighlightRule>) => void
  onMove: (by: -1 | 1) => void
  onRemove: () => void
}): React.JSX.Element {
  const errId = useId()
  const n = index + 1
  // An empty new rule is not an error yet: it only reads as one once something is typed.
  const shown = error && r.pattern ? error : null
  return (
    <li data-rule={r.id} aria-label={`Rule ${n}`} className="space-y-1 rounded-md border border-line px-2 py-1.5">
      <div className="flex items-center gap-2">
        <Toggle label={`Rule ${n} on`} checked={r.enabled} onChange={(v) => onChange({ enabled: v })} />
        <Input
          aria-label={`Rule ${n} pattern`}
          value={r.pattern}
          maxLength={LIMITS.pattern}
          placeholder={r.match === 'regex' ? '%[\\w-]+-[0-2]-' : 'err-disabled'}
          onChange={(e) => onChange({ pattern: e.target.value })}
          aria-invalid={!!shown || undefined}
          aria-describedby={shown ? errId : undefined}
          className="min-w-0 flex-1 font-mono text-xs"
        />
        <Select aria-label={`Rule ${n} match`} value={r.match} onChange={(e) => onChange({ match: e.target.value as RuleMatch })} className="w-32">
          {(['word', 'text', 'regex'] as const).map((m) => (
            <option key={m} value={m}>{MATCH_LABEL[m]}</option>
          ))}
        </Select>
      </div>
      {shown && (
        <p id={errId} data-rule-error className="text-2xs text-danger">
          {shown}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <SlotSelect label={`Rule ${n} color`} value={r.fg} none="Default color" onChange={(fg) => onChange({ fg })} />
        <SlotSelect label={`Rule ${n} background`} value={r.bg} none="No background" onChange={(bg) => onChange({ bg })} />
        <Toggle inline label="Bold" checked={r.bold} onChange={(v) => onChange({ bold: v })} />
        <Toggle inline label="Underline" checked={r.underline} onChange={(v) => onChange({ underline: v })} />
        <Toggle inline label="Match case" checked={r.caseSensitive} onChange={(v) => onChange({ caseSensitive: v })} />
        <span className="ml-auto flex items-center">
          <Button size="icon-sm" variant="ghost" data-move="-1" disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move rule ${n} up`}>
            <ArrowUp aria-hidden />
          </Button>
          <Button size="icon-sm" variant="ghost" data-move="1" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Move rule ${n} down`}>
            <ArrowDown aria-hidden />
          </Button>
          <Button size="icon-sm" variant="ghost" className="hover:text-danger" onClick={onRemove} aria-label={`Delete rule ${n}`}>
            <Trash2 aria-hidden />
          </Button>
        </span>
      </div>
    </li>
  )
}

function SlotSelect({ label, value, none, onChange }: { label: string; value: PaletteSlot | null; none: string; onChange: (v: PaletteSlot | null) => void }): React.JSX.Element {
  return (
    <Select aria-label={label} value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as PaletteSlot | null)} className="w-36">
      <option value="">{none}</option>
      {PALETTE_SLOTS.map((s) => (
        <option key={s} value={s}>{slotLabel(s)}</option>
      ))}
    </Select>
  )
}

/** A line of sample text, highlighted exactly as the terminal would (built-in colors, then these rules). */
function PreviewRow({ rules, form }: { rules: HighlightRule[]; form: Settings }): React.JSX.Element {
  const [sample, setSample] = useState(SAMPLE)
  useAppTheme()
  const t = terminalTheme(form.termTheme)
  const runs = useMemo(() => sgrRuns(highlightLine(sample, true, compileRules(withinBudget(rules)))), [sample, rules])
  const font = [form.termFontFamily.trim(), '"JetBrains Mono Variable"', 'monospace'].filter(Boolean).join(', ')
  return (
    <Row label="Preview" hint="Type a line from your devices to try the rules.">
      <div className="space-y-1.5">
        <Input aria-label="Preview text" value={sample} onChange={(e) => setSample(e.target.value)} className="font-mono text-xs" />
        <output data-rule-preview aria-label="Highlighted preview" tabIndex={0} className="block overflow-x-auto whitespace-pre rounded-md border border-line px-3 py-2" style={{ background: t.background, color: t.foreground, fontFamily: font, fontSize: form.termFontSize }}>
          {runs.map((x, i) => (
            <span key={i} style={{ color: x.fg ? t[x.fg] : undefined, background: x.bg ? t[x.bg] : undefined, fontWeight: x.bold ? 700 : undefined, textDecoration: x.underline ? 'underline' : undefined }}>
              {x.text}
            </span>
          ))}
        </output>
      </div>
    </Row>
  )
}
