import { ENVIRONMENT_LABEL } from '@shared/environment'
import type { ChangeNet, ChangePhase, ChangeRecordFacts, ChangeUpdate } from '@shared/types'
import { decideBy, type ChangeWindow } from './change-window'
import { field, literal, scrubTerminalText } from './command-evidence'

/**
 * The change record (E6): a finished change as Markdown for the change ticket. The same rules as
 * "Copy for ticket": metadata and every line, reason and output sit in indented code blocks
 * (literal, so device or model text never becomes Markdown), and secrets are masked again with
 * the guard's redaction, whatever main already did.
 */

/** A change's state in words, never the raw enum: the card's header line and the record's outcome. */
const PHASE_TEXT: Record<ChangePhase, string> = {
  applying: 'Applying',
  awaiting: 'Applied, waiting for your decision',
  confirming: 'Confirming',
  'rolling-back': 'Rolling back',
  confirmed: 'Confirmed',
  'rolled-back': 'Rolled back',
  expired: 'Rolled back by the device (timer expired)',
  failed: 'Not applied',
  unknown: 'State unknown — check the device'
}

/** As PHASE_TEXT, and who undid it when Netaira did not. */
export const phaseText = (phase: ChangePhase, facts?: Pick<ChangeRecordFacts, 'byHand'>): string => (facts?.byHand ? 'Rolled back by hand' : PHASE_TEXT[phase])

export interface ChangeRecordInput {
  facts: ChangeRecordFacts
  phase: ChangePhase
  /** Main's last line for the card: what happened, in the words the card showed. */
  message?: string
  rationale: string
  rollback?: string[]
  net?: ChangeNet
  verify?: ChangeUpdate['verify']
  judgement?: ChangeUpdate['judgement']
  /** The session's change window, when the engineer set one. */
  window?: ChangeWindow
  /** The assistant's name as the engineer has it (the active persona); Aira when not given. */
  assistant?: string
  exportedAt: number
}

const SOURCE: Record<ChangeRecordFacts['source'], (assistant: string) => string> = {
  agent: (a) => a,
  suggest: (a) => `${a} (suggest mode)`,
  plan: () => 'Engineer (Plan a change)',
  mcp: () => 'Outside agent (MCP)'
}

/** Verify output on the card is cut at this length (main's CARD_OUTPUT_CHARS). */
const CUT_MARK = '\n…'

const iso = (t: number) => new Date(t).toISOString()
const block = (lines: readonly string[]) => literal(scrubTerminalText(lines.join('\n')))

function appliedText(f: ChangeRecordFacts): string {
  const n = f.appliedLines.length
  switch (f.applied) {
    case 'all':
      return 'All approved lines were applied.'
    case 'partial':
      return `The device took the first ${n} line${n === 1 ? '' : 's'}, then rejected one. Those ${n === 1 ? 'one is' : 'are'} live until rolled back.`
    case 'discarded':
      return 'The device rejected a line before the commit. What was typed was discarded.'
    case 'uncertain':
      return 'A commit was sent and did not report back. The change may be live.'
    default:
      return 'Nothing of the change was sent.'
  }
}

export function changeRecordMarkdown(r: ChangeRecordInput): string {
  const f = r.facts
  const meta = [`Device: ${f.device}`]
  if (f.session !== f.device) meta.push(`Session: ${f.session}`)
  meta.push(`Platform: ${f.platform}`)
  if (f.environment) meta.push(`Environment: ${ENVIRONMENT_LABEL[f.environment]}`)
  meta.push(`Proposed by: ${SOURCE[f.source](r.assistant?.trim() || 'Aira')}`, `Approved by: ${f.approver}`, `Approved: ${iso(f.approvedAt)}`, `Outcome: ${phaseText(r.phase, f)}${f.byHand ? ' (not checked by Netaira)' : ''}`)
  meta.push(`Decided: ${iso(f.decidedAt)}${f.decidedBy ? ` by ${f.decidedBy}` : ''}`)
  if (r.window) {
    meta.push(`Change window ends: ${iso(r.window.end)}`, `Rollback takes: ${r.window.rollbackMin} min`, `Decide by: ${iso(decideBy(r.window))}`)
  }
  const out = [`# Change record: ${field(f.device)}`, 'Exported ' + iso(r.exportedAt), '---', literal(meta.map(field).join('\n'))]

  if (r.rationale.trim()) out.push('**Reason**', block([r.rationale.trim()]))
  out.push('**Approved lines**', block(f.approved))
  if (f.skipped.length) out.push('**Left unticked (not approved)**', block(f.skipped))
  if (r.net) {
    const net = [`${r.net.label}: ${r.net.detail}`]
    if (f.snapshot) net.push(`Snapshot: ${f.snapshot}`)
    out.push('**Safety net**', block(net))
  }

  out.push('**Applied**', appliedText(f))
  if (f.appliedLines.length && f.applied !== 'all') out.push(block(f.appliedLines))
  if (f.stoppedAt !== undefined) out.push('**Rejected by the device**', block([f.stoppedAt]))

  if (r.verify?.length) {
    out.push('**Checks**')
    for (const v of r.verify) {
      const cut = v.output.endsWith(CUT_MARK)
      const lines = [`$ ${v.command}`, `Expected: ${v.expect}`, ...(v.status !== 'ok' ? [`Status: ${v.status}`] : []), '', v.output || '(no output)']
      out.push(block(lines))
      if (cut) out.push('Output cut to the first 3,000 characters, as on the card.')
    }
  }
  if (r.judgement) out.push(`**Aira's judgement: ${r.judgement.verified ? 'verified' : 'not verified'}**`, block([r.judgement.summary]))
  if (r.rollback?.length) out.push(r.net && r.net.kind !== 'rollback-lines' ? '**Undo by hand**' : '**Rollback lines**', block(r.rollback))

  // The outcome itself is in the metadata; main's last line says how it was reached.
  if (r.message) out.push('**Outcome**', block([r.message]))
  out.push('**Audit log rows**', f.auditIds.length ? literal(f.auditIds.join(', ')) : 'None recorded.')
  return out.join('\n\n') + '\n'
}

/** A file name for the save dialog: `change-core-sw1-20261208-2115.md` (local time). */
export function changeRecordFileName(device: string, at: number): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  const name = device.replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60) || 'device'
  return `change-${name}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.md`
}
