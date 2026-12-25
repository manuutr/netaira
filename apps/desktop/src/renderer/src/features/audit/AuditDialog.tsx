import { ChevronDown, Copy, Download, Loader2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import { DropdownMenu as DM } from 'radix-ui'
import { writeClipboard } from '../../lib/clipboard'
import { useEffect, useMemo, useState } from 'react'
import { toast } from '../../lib/notify'
import type { AuditExportFormat, AuditRow, AuditVerifyResult } from '@shared/types'
import { Badge, Button, Dialog, EmptyState, errorText, Input, LoadError, Loading, MenuText, menuContent, menuItem, menuSurface, useLoad } from '../../design'
import { useUi } from '../../store'
import { fmtWhen } from '../../lib/time'

const TONE: Record<AuditRow['decision'], 'ok' | 'warn' | 'danger' | 'neutral'> = {
  executed: 'ok',
  blocked: 'danger',
  refused: 'warn',
  rejected: 'neutral',
  timeout: 'warn',
  capped: 'warn',
  error: 'danger',
  cancelled: 'neutral',
  inserted: 'neutral',
  verified: 'ok',
  'not-verified': 'warn',
  confirmed: 'ok',
  'rolled-back': 'warn',
  expired: 'warn',
  unknown: 'danger'
}

/** The neutral badge naming where a row came from, when it was not Aira. */
function SOURCE_BADGE(r: AuditRow): string | null {
  switch (r.source) {
    case 'app': return 'auto-detect'
    case 'snippet': return 'snippet'
    case 'multi': return 'multi-device'
    case 'transfer': case 'forward': return r.kind
    case 'tftp': return 'TFTP'
    case 'outside-tool': return 'outside tool'
    case 'capture': return 'packet capture'
    case 'backup': return 'backup'
    case 'fleet': return r.lane ? `fleet · ${r.lane}` : 'fleet'
    case 'safety-net': return 'safety net'
    case 'neighbors': return 'neighbors'
    case 'change-check': return 'change check'
    case 'plan': return 'your plan'
    case 'watch': return 'watch'
    case 'find-host': return 'find host'
    default: return null
  }
}

/** Approver, duration and redactions in one cell; empty when a row has none of them. */
const detailsOf = (r: AuditRow): string =>
  [r.approver ? `by ${r.approver}` : '', r.durationMs !== null ? `${(r.durationMs / 1000).toFixed(1)}s` : '', r.redactions ? `${r.redactions} redacted` : ''].filter(Boolean).join(' · ')

/** The local date and time as YYYY-MM-DD HH:MM:SS: the date filter compares its first ten characters. */
const isoStamp = (ts: number) => {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function toCsv(rows: AuditRow[]): string {
  const cols = ['ts', 'sessionName', 'host', 'source', 'command', 'kind', 'decision', 'reason', 'approver', 'durationMs', 'bytes', 'redactions'] as const
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(c === 'ts' ? new Date(r.ts).toISOString() : r[c])).join(','))].join('\n')
}

const dateOf = (ts: number) => isoStamp(ts).slice(0, 10)

/** The result of "Verify integrity", in one quiet line under the filter. */
function VerifyLine({ state }: { state: { busy: true } | { busy: false; result: AuditVerifyResult } }): React.JSX.Element {
  if (state.busy)
    return (
      <span className="flex items-center gap-1.5 text-fg-subtle">
        <Loader2 className="size-3.5 animate-spin" /> Verifying the chain…
      </span>
    )
  const r = state.result
  const upgraded = r.genesis ? ` Rows up to ${r.genesis.lastId} were written before the chain and were chained at the upgrade on ${dateOf(r.genesis.at)}.` : ''
  if (!r.ok)
    return (
      <span className="flex items-start gap-1.5 text-danger">
        <ShieldAlert className="mt-px size-3.5 shrink-0" />
        <span>
          Chain broken at row {r.brokenId}: {r.problem}. {r.rows.toLocaleString('en-US')} row{r.rows === 1 ? '' : 's'} before it check out.{upgraded}
        </span>
      </span>
    )
  return (
    <span className="flex min-w-0 items-start gap-1.5 text-fg-muted">
      <ShieldCheck className="mt-px size-3.5 shrink-0 text-accent" />
      <span className="min-w-0">
        {/* P1-10: what the chain proves, said where it is checked (not in the subtitle). */}
        Chain intact. {r.rows.toLocaleString('en-US')} row{r.rows === 1 ? '' : 's'}, each holding the hash of the one before it, so none was changed or removed. Head hash{' '}
        <span className="selectable break-all font-mono text-fg" data-testid="audit-head">
          {r.head}
        </span>
        .{upgraded}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="h-5 shrink-0 px-1.5"
        onClick={() => void writeClipboard(r.head).then(() => toast.success('Head hash copied', { description: 'Keep it outside this machine, for example in a ticket.' }))}
      >
        <Copy /> Copy
      </Button>
    </span>
  )
}

export function AuditDialog(): React.JSX.Element {
  const open = useUi((s) => s.auditOpen)
  const [q, setQ] = useState('')
  const [verify, setVerify] = useState<{ busy: true } | { busy: false; result: AuditVerifyResult } | null>(null)
  const [exporting, setExporting] = useState(false)
  useEffect(() => {
    if (!open) setVerify(null)
  }, [open])

  const runVerify = async () => {
    setVerify({ busy: true })
    try {
      setVerify({ busy: false, result: await window.netaira.audit.verify() })
    } catch (e) {
      setVerify(null)
      toast.error('Could not verify the audit log', { description: errorText(e) })
    }
  }

  const exportLog = async (format: AuditExportFormat) => {
    setExporting(true)
    try {
      const r = await window.netaira.audit.exportTo(format)
      if (r.file) {
        toast.success(`Exported ${r.rows.toLocaleString('en-US')} row${r.rows === 1 ? '' : 's'}`, { description: r.verified ? `${r.file}. Head hash ${r.head?.slice(0, 16)}…` : `${r.file}. The chain is broken: the file says where.` })
        void list.reload()
      }
    } catch (e) {
      toast.error('Could not export the audit log', { description: errorText(e) })
    } finally {
      setExporting(false)
    }
  }
  const list = useLoad(() => window.netaira.audit.list(2000), [], open)
  const rows: AuditRow[] = list.data ?? []
  const load = list.reload

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter((r) => [r.command, r.sessionName, r.host, r.decision, r.reason, r.approver ?? ''].some((v) => v.toLowerCase().includes(needle)))
  }, [rows, q])

  // P1-10: no column that is empty for every row.
  const details = shown.some((r) => detailsOf(r))
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && useUi.getState().set({ auditOpen: false })}
      title="Audit log"
      description="Every command Netaira sent or tried to send to a device, blocked and rejected ones included."
      className="w-[min(1100px,96vw)]"
      footer={
        <>
          <span className="mr-auto text-2xs text-fg-subtle">
            {shown.length} of {rows.length} entries
          </span>
          <Button variant="secondary" disabled={!rows.length || (verify?.busy ?? false)} onClick={() => void runVerify()}>
            <ShieldCheck /> Verify integrity
          </Button>
          <DM.Root>
            <DM.Trigger asChild>
              <Button variant="secondary" disabled={!rows.length || exporting}>
                <Download /> Export <ChevronDown />
              </Button>
            </DM.Trigger>
            <DM.Portal>
              <DM.Content {...menuSurface} align="end" sideOffset={4} className={menuContent}>
                <DM.Item className={menuItem} onSelect={() => void exportLog('jsonl')}>
                  <MenuText label="JSON Lines, with hashes…" />
                </DM.Item>
                <DM.Item className={menuItem} onSelect={() => void exportLog('md')}>
                  <MenuText label="Markdown…" />
                </DM.Item>
              </DM.Content>
            </DM.Portal>
          </DM.Root>
          <Button
            variant="secondary"
            disabled={!shown.length}
            onClick={() => void writeClipboard(toCsv(shown)).then(() => toast.success('Copied as CSV'))}
          >
            <Copy /> Copy CSV
          </Button>
          <Button variant="secondary" onClick={() => useUi.getState().set({ auditOpen: false })}>
            Close
          </Button>
        </>
      }
    >
      <div className="mb-3 flex gap-2">
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by command, device, decision, approver…" />
        <Button variant="ghost" size="icon" aria-label="Refresh" onClick={() => void load()}>
          <RefreshCw />
        </Button>
      </div>
      {verify && (
        <div className="mb-3 text-xs" data-testid="audit-verify" role="status">
          <VerifyLine state={verify} />
        </div>
      )}
      {list.error ? (
        <LoadError what="the audit log" error={list.error} onRetry={() => void load()} />
      ) : list.loading && !list.data ? (
        <Loading what="the audit log" />
      ) : shown.length === 0 ? (
        rows.length ? <EmptyState title={`No entry matches “${q.trim()}”.`} /> : <EmptyState title="Nothing sent yet." hint="Commands Aira, runs and backups send appear here. Ask Aira" shortcut="ai.summon" />
      ) : (
        <div className="max-h-[60vh] overflow-y-auto overflow-x-hidden rounded-md border border-line">
          {/* P1-10: fixed columns, so nothing scrolls sideways at 1440; Command gets the room. Approver,
              duration and redactions fold into one Details cell, shown only when a row has any. */}
          <table className="w-full table-fixed text-left text-xs">
            <colgroup>
              <col className="w-32" />
              <col className="w-32" />
              <col />
              <col className="w-40" />
              {details && <col className="w-28" />}
              <col className="w-[22%]" />
            </colgroup>
            <thead className="sticky top-0 bg-raised text-2xs text-fg-subtle">
              <tr>
                {['Time', 'Device', 'Command', 'Decision', ...(details ? ['Details'] : []), 'Reason'].map((h) => (
                  <th key={h} className="whitespace-nowrap px-2.5 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="selectable">
              {shown.map((r) => (
                <tr key={r.id} className="border-t border-line align-top hover:bg-hover">
                  <td className="whitespace-nowrap px-2.5 py-1.5 tabular-nums text-fg-subtle">{fmtWhen(r.ts, { seconds: true })}</td>
                  <td className="truncate px-2.5 py-1.5 text-fg-muted" title={`${r.sessionName} · ${r.host}`}>
                    {r.sessionName}
                    <div className="truncate font-mono text-2xs text-fg-subtle">{r.host}</div>
                  </td>
                  <td className="break-words px-2.5 py-1.5 font-mono text-fg">{r.command}</td>
                  <td className="px-2.5 py-1.5">
                    <div className="flex flex-wrap gap-1">
                      <Badge tone={TONE[r.decision]}>{r.decision.replace(/-/g, ' ')}</Badge>
                      {r.kind === 'config' && <Badge tone="warn">config</Badge>}
                      {r.kind === 'disruptive' && <Badge tone="danger">disruptive</Badge>}
                      {SOURCE_BADGE(r) && <Badge tone="neutral">{SOURCE_BADGE(r)}</Badge>}
                    </div>
                  </td>
                  {details && <td className="px-2.5 py-1.5 text-fg-subtle" data-audit-details>{detailsOf(r)}</td>}
                  {/* The whole reason on hover; two lines in the table (a host-key SHA256 is one long word). */}
                  <td className="px-2.5 py-1.5 text-fg-subtle" title={r.reason}>
                    <span className="line-clamp-2 [overflow-wrap:anywhere]">{r.reason}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  )
}
