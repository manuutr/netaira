import { addressNote, hostPath, partitionFindings, type ChangeReport, type CheckDiff, type FindHostView, type MultiCheckState, type NeighborView } from '@shared/device-reads'
import type { WatchState } from '../features/device/store'
import { field, literal, outputExcerpt, scrubTerminalText } from './command-evidence'
import { ratesText } from '@shared/interface-rates'

/**
 * Markdown for a ticket from the device panel: the change check, the neighbor list, a watch, a host found.
 * Same rules as "Copy for ticket" on a command block: metadata and device text sit in indented
 * code blocks (literal, so device-provided strings never become Markdown), secrets are masked again.
 */

const iso = (t: number) => new Date(t).toISOString()
const head = (title: string, meta: string[]) => [title, 'Exported ' + iso(Date.now()), '---', literal(meta.map(field).join('\n'))]

const OUTCOME_TEXT: Record<CheckDiff['outcome'], string> = { same: 'no change', changed: 'changed', unreadable: 'could not compare', unavailable: 'not available' }

/** One check of a comparison as plain lines: its outcome, the command, then what went, changed and came. */
function checkLines(c: CheckDiff): string[] {
  const lines = [`${c.label}: ${OUTCOME_TEXT[c.outcome]}`, `Command: ${c.command}${c.mode === 'text' && c.outcome !== 'unavailable' ? ' (compared as text)' : c.mode === 'counts' ? ' (route counts per protocol)' : ''}`]
  if (c.reason) lines.push(`Detail: ${c.reason}`)
  for (const row of c.removed) lines.push(`- ${row.filter((x) => x.trim()).join('  ')}`)
  for (const x of c.changed) lines.push(`~ ${x.key}: ${x.changes.map((ch) => `${ch.column.toLowerCase().replace(/_/g, ' ')} ${ch.before || '(empty)'} -> ${ch.after || '(empty)'}`).join(', ')}`)
  for (const row of c.added) lines.push(`+ ${row.filter((x) => x.trim()).join('  ')}`)
  for (const l of c.lines ?? []) lines.push(`${l.op === 'add' ? '+' : '-'} ${l.text}`)
  return lines
}

/** `forAi`: the text Explain report asks about, without the addresses the two reads went to. */
export function changeReportTicket(r: ChangeReport, session: string, forAi = false): string {
  const out = head('# Change check', [`Device: ${r.after.device || session}`, `Session: ${session}`, `Platform: ${r.after.platform}`, `Before: ${iso(r.before.at)}`, `After: ${iso(r.after.at)}`])
  const moved = addressNote(r, !forAi)
  if (moved) out.push('**Different addresses**', literal(scrubTerminalText(moved)))
  out.push('**Findings**', r.headline.length ? literal(r.headline.map(scrubTerminalText).join('\n')) : 'No change in the checks since the before snapshot.')
  for (const c of r.checks) out.push(literal(scrubTerminalText(checkLines(c).join('\n'))))
  return out.join('\n\n') + '\n'
}

export function neighborsTicket(v: NeighborView, session: string): string {
  const out = head('# CDP/LLDP neighbors', [`Device: ${v.device || session}`, `Session: ${session}`, `Platform: ${v.platform}`, `Read: ${iso(v.at)}`])
  const rows = v.links.map((l) => [l.localPort ?? '-', l.name, l.remotePort ?? '-', l.platform ?? '', l.ip ?? '', l.via.join('+')])
  const width = (i: number) => Math.max(...rows.map((r) => r[i]!.length), ['Local port', 'Neighbor', 'Remote port', 'Platform', 'Address', 'Via'][i]!.length)
  const fmt = (r: string[]) => r.map((c, i) => c.padEnd(width(i))).join('  ').trimEnd()
  out.push('**Links**', rows.length ? literal(scrubTerminalText([fmt(['Local port', 'Neighbor', 'Remote port', 'Platform', 'Address', 'Via']), ...rows.map(fmt)].join('\n'))) : 'No CDP or LLDP neighbors.')
  const failed = v.steps.filter((s) => s.status !== 'ok')
  if (failed.length) out.push('**Not read**', literal(scrubTerminalText(failed.map((s) => `${s.command}: ${s.reason || s.status}`).join('\n'))))
  return out.join('\n\n') + '\n'
}

export function watchTicket(w: WatchState, session: string): string {
  const last = [...w.reads].reverse().find((r) => r.status === 'ok')
  const out = head('# Watched command', [`Session: ${session}`, `Command: ${w.info.command}`, `Every: ${w.info.intervalSec} s`, `Started: ${iso(w.info.startedAt)}`, `Reads: ${w.info.runs}`])
  const changes = w.reads.filter((r) => r.changedCount || r.status !== 'ok')
  out.push('**Changes**', changes.length ? literal(scrubTerminalText(changes.map((r) => r.status !== 'ok' ? `${iso(r.at)}  ${r.status}: ${r.reason ?? ''}` : `${iso(r.at)}  ${r.changedCount} line(s) changed\n${(r.changed ?? []).map((c) => `  ${c.op === 'add' ? '+' : '-'} ${c.text}`).join('\n')}`).join('\n'))) : 'No change between reads.')
  const rates = last?.rates ? ratesText(last.rates) : ''
  if (rates) out.push('**Rates**', literal(rates))
  out.push('**Last output**', last?.output ? literal(outputExcerpt(last.output)) : 'No output captured.')
  return out.join('\n\n') + '\n'
}

/**
 * A check across devices: findings by device, worst first, then the devices to retry, the ones
 * with no change and the ones left out. Session names and device text stay in literal blocks.
 */
export function multiCheckTicket(st: MultiCheckState, platformName: (p: string) => string = (p) => p): string {
  const read = st.devices.filter((d) => !d.excluded)
  const labels = new Map(st.devices.flatMap((d) => (d.before?.checks ?? []).map((c) => [c.id, c.label] as const)))
  const meta = [`Devices: ${read.length}`, `Checks: ${st.checks.map((c) => labels.get(c) ?? c).join(', ')}`]
  if (st.beforeAt) meta.push(`Before: ${iso(st.beforeAt)}`)
  if (st.comparedAt) meta.push(`Compared: ${iso(st.comparedAt)}`)
  const out = head('# Check across devices', meta)
  const { findings: changed, same } = partitionFindings(st.devices)
  const who = (d: (typeof st.devices)[number]) => [`Session: ${d.name}`, ...(d.report?.after.device || d.before?.device ? [`Device: ${d.report?.after.device || d.before?.device}`] : []), `Platform: ${platformName(d.platform)}`]
  out.push('**Findings**')
  if (!st.comparedAt) out.push('Not compared yet.')
  else if (!changed.length) out.push('No change in the checks on the compared devices.')
  for (const d of changed) {
    const moved = addressNote(d.report!)
    const lines = [...who(d), ...(moved ? [moved] : []), '', ...d.report!.headline]
    for (const c of d.report!.checks) lines.push('', ...checkLines(c))
    out.push(literal(scrubTerminalText(lines.join('\n'))))
  }
  // Devices with no comparison: their could-not-compare checks are under Findings already.
  const lost = st.devices.filter((d) => !d.excluded && (d.status === 'failed' || d.status === 'stopped'))
  if (lost.length) out.push('**Not read or not compared**', literal(scrubTerminalText(lost.map((d) => `${d.name}: ${d.reason || d.status}`).join('\n'))))
  if (same.length) out.push('**No change**', literal(scrubTerminalText(same.map((d) => `${d.name}: ${d.report!.checks.map((c) => `${c.label} ${OUTCOME_TEXT[c.outcome]}`).join(', ')}${addressNote(d.report!) ? `. ${addressNote(d.report!)}` : ''}`).join('\n'))))
  const left = st.devices.filter((d) => d.excluded)
  if (left.length) out.push('**Left out**', literal(scrubTerminalText(left.map((d) => `${d.name}: ${d.excluded}`).join('\n'))))
  return out.join('\n\n') + '\n'
}

/** The path to a host, the result, and per device the commands that answered with their lines. */
export function findHostTicket(v: FindHostView, session: string): string {
  const out = head('# Find host', [`Looked up: ${v.query}`, ...(v.ip && v.mac ? [`MAC: ${v.mac}`] : []), ...(v.vrf ? [`VRF: ${v.vrf}`] : []), `From: ${v.hops[0]?.device ?? session}`, `Read: ${iso(v.at)}`])
  const path = hostPath(v)
  out.push('**Path**', path ? literal(scrubTerminalText(path)) : 'No port found.')
  out.push('**Result**', literal(scrubTerminalText(v.reason)))
  for (const h of v.hops) {
    const where = [h.port && `port ${h.port}${h.members?.length ? ` (${h.members.join(', ')})` : ''}`, h.vlan && `VLAN ${h.vlan}`, h.neighbor && `neighbor ${h.neighbor.name}${h.neighbor.port ? ` ${h.neighbor.port}` : ''}`].filter(Boolean).join(', ')
    const lines = [`${h.device} (${h.platform})${where ? `: ${where}` : ''}`]
    for (const e of h.evidence) {
      lines.push(`$ ${e.command}${e.status === 'ok' ? '' : `  [${e.status}${e.reason ? `: ${e.reason}` : ''}]`}`)
      if (e.line) lines.push(`  ${e.line}`)
    }
    out.push(literal(scrubTerminalText(lines.join('\n'))))
  }
  return out.join('\n\n') + '\n'
}
