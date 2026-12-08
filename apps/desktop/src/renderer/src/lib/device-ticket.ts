import { hostPath, type ChangeReport, type FindHostView, type NeighborView } from '@shared/device-reads'
import type { WatchState } from '../features/device/store'
import { field, literal, outputExcerpt, scrubTerminalText } from './command-evidence'

/**
 * Markdown for a ticket from the device panel: the change check, the neighbor list, a watch, a host found.
 * Same rules as "Copy for ticket" on a command block: metadata and device text sit in indented
 * code blocks (literal, so device-provided strings never become Markdown), secrets are masked again.
 */

const iso = (t: number) => new Date(t).toISOString()
const head = (title: string, meta: string[]) => [title, 'Exported ' + iso(Date.now()), '---', literal(meta.map(field).join('\n'))]

export function changeReportTicket(r: ChangeReport, session: string): string {
  const out = head('# Change check', [`Device: ${r.after.device || session}`, `Session: ${session}`, `Platform: ${r.after.platform}`, `Before: ${iso(r.before.at)}`, `After: ${iso(r.after.at)}`])
  out.push('**Findings**', r.headline.length ? literal(r.headline.map(scrubTerminalText).join('\n')) : 'No change in the checks since the before snapshot.')
  for (const c of r.checks) {
    const lines = [`${c.label}: ${c.outcome === 'same' ? 'no change' : c.outcome === 'changed' ? 'changed' : c.outcome === 'unreadable' ? 'could not compare' : 'not available'}`, `Command: ${c.command}${c.mode === 'text' && c.outcome !== 'unavailable' ? ' (compared as text)' : c.mode === 'counts' ? ' (route counts per protocol)' : ''}`]
    if (c.reason) lines.push(`Detail: ${c.reason}`)
    for (const row of c.removed) lines.push(`- ${row.filter((x) => x.trim()).join('  ')}`)
    for (const x of c.changed) lines.push(`~ ${x.key}: ${x.changes.map((ch) => `${ch.column.toLowerCase().replace(/_/g, ' ')} ${ch.before || '(empty)'} -> ${ch.after || '(empty)'}`).join(', ')}`)
    for (const row of c.added) lines.push(`+ ${row.filter((x) => x.trim()).join('  ')}`)
    for (const l of c.lines ?? []) lines.push(`${l.op === 'add' ? '+' : '-'} ${l.text}`)
    out.push(literal(scrubTerminalText(lines.join('\n'))))
  }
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
  out.push('**Last output**', last?.output ? literal(outputExcerpt(last.output)) : 'No output captured.')
  return out.join('\n\n') + '\n'
}

/** The path to a host, the result, and per device the commands that answered with their lines. */
export function findHostTicket(v: FindHostView, session: string): string {
  const out = head('# Find host', [`Looked up: ${v.query}`, ...(v.ip && v.mac ? [`MAC: ${v.mac}`] : []), `From: ${v.hops[0]?.device ?? session}`, `Read: ${iso(v.at)}`])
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
