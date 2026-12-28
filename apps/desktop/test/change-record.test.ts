import { describe, expect, it } from 'vitest'
import type { AgentEvent, ChangeRecordFacts, Session } from '@shared/types'
import type { ExecResultMsg, PromptInfo } from '@shared/host-protocol'
import { Agent } from '../src/main/agent/agent'
import { AuditLog } from '../src/main/db/audit'
import { openDb } from '../src/main/db'
import type { AgentTab, ExecKind, TabControl } from '../src/main/host/client'
import type { LlmProvider } from '../src/main/llm/types'
import type { SettingsService } from '../src/main/settings'
import { SaveChangeRecord } from '../src/main/ipc/menu'
import { changeRecordFileName, changeRecordMarkdown, type ChangeRecordInput } from '../src/renderer/src/lib/change-record'
import { decideBy, rollbackMinutes, windowEnd, windowTone, WARN_BEFORE_MS } from '../src/renderer/src/lib/change-window'

/** E6: the change record (facts from main, Markdown in the renderer) and the change window clock. */

const T0 = Date.UTC(2026, 11, 8, 20, 0, 0)

const facts = (over: Partial<ChangeRecordFacts> = {}): ChangeRecordFacts => ({
  device: 'core-sw1',
  session: 'core-sw1',
  platform: 'iosxe',
  environment: 'production',
  source: 'plan',
  approver: 'manuel',
  approvedAt: T0,
  approved: ['interface Gi1/0/2', 'description uplink'],
  skipped: [],
  applied: 'all',
  appliedLines: ['interface Gi1/0/2', 'description uplink'],
  snapshot: 'flash:archive-1',
  decidedAt: T0 + 5 * 60_000,
  decidedBy: 'manuel',
  auditIds: [41, 42, 43],
  ...over
})

const input = (over: Partial<ChangeRecordInput> = {}): ChangeRecordInput => ({
  facts: facts(),
  phase: 'confirmed',
  message: 'Confirmed by manuel: the change is kept.',
  rationale: 'CHG-1042: label the uplink',
  rollback: ['interface Gi1/0/2', 'no description'],
  net: { kind: 'archive', label: 'Archive snapshot', detail: 'Roll back replaces the running config with the archive.' },
  verify: [{ command: 'show interfaces description', expect: 'Gi1/0/2 uplink', status: 'ok', output: 'Gi1/0/2  up  up  uplink' }],
  exportedAt: T0 + 6 * 60_000,
  ...over
})

describe('change record Markdown', () => {
  it('rolled back by hand says so, and that nothing was checked, in the line people paste', () => {
    expect(changeRecordMarkdown(input({ phase: 'rolled-back', facts: facts({ byHand: true }) }))).toContain('Outcome: Rolled back by hand (not checked by Netaira)')
    expect(changeRecordMarkdown(input({ phase: 'rolled-back' }))).toContain('Outcome: Rolled back\n')
  })
  it('names the assistant as the engineer has it: the active persona, Aira by default', () => {
    expect(changeRecordMarkdown(input({ facts: facts({ source: 'agent' }) }))).toContain('    Proposed by: Aira\n')
    expect(changeRecordMarkdown(input({ facts: facts({ source: 'agent' }), assistant: 'Nova' }))).toContain('    Proposed by: Nova\n')
    expect(changeRecordMarkdown(input({ facts: facts({ source: 'suggest' }), assistant: 'Nova' }))).toContain('    Proposed by: Nova (suggest mode)\n')
    expect(changeRecordMarkdown(input({ facts: facts({ source: 'agent' }), assistant: '  ' }))).toContain('    Proposed by: Aira\n')
    // Not the assistant's change: the persona does not matter.
    expect(changeRecordMarkdown(input({ assistant: 'Nova' }))).toContain('    Proposed by: Engineer (Plan a change)')
    // A persona name is the user's text: it stays inside the literal block, never Markdown.
    expect(changeRecordMarkdown(input({ facts: facts({ source: 'agent' }), assistant: '# Nova\n**x**' }))).not.toMatch(/^# Nova/m)
  })

  it('holds the device, environment, who proposed and approved it, the lines, the net, the checks, the outcome and the audit ids', () => {
    const md = changeRecordMarkdown(input())
    expect(md.startsWith('# Change record: core-sw1\n')).toBe(true)
    expect(md).toContain('    Device: core-sw1')
    expect(md).toContain('    Platform: iosxe')
    expect(md).toContain('    Environment: Production')
    expect(md).toContain('    Proposed by: Engineer (Plan a change)')
    expect(md).toContain('    Approved by: manuel')
    expect(md).toContain('    Approved: 2026-12-08T20:00:00.000Z')
    expect(md).toContain('    Outcome: Confirmed')
    expect(md).toContain('    Decided: 2026-12-08T20:05:00.000Z by manuel')
    expect(md).toContain('**Reason**\n\n    CHG-1042: label the uplink')
    expect(md).toContain('**Approved lines**\n\n    interface Gi1/0/2\n    description uplink')
    expect(md).toContain('    Archive snapshot: Roll back replaces')
    expect(md).toContain('    Snapshot: flash:archive-1')
    expect(md).toContain('All approved lines were applied.')
    expect(md).toContain('    $ show interfaces description\n    Expected: Gi1/0/2 uplink')
    expect(md).toContain('**Undo by hand**')
    expect(md).toContain('**Outcome**\n\n    Confirmed by manuel: the change is kept.')
    expect(md).toContain('**Audit log rows**\n\n    41, 42, 43')
    // No session line when it is the device's own name; no window unless one was set.
    expect(md).not.toContain('Session:')
    expect(md).not.toContain('Decide by')
  })

  it('masks secrets everywhere, as Copy for ticket does, and keeps device text literal', () => {
    const md = changeRecordMarkdown(
      input({
        facts: facts({ approved: ['snmp-server community TESTcommunity RO'], appliedLines: [], applied: 'partial', stoppedAt: 'username admin secret 0 TESTpassword', skipped: ['enable secret 0 TESTskipped'] }),
        rationale: 'rotate snmp-server community TESTreason RO',
        rollback: ['no snmp-server community TESTrollback RO'],
        message: 'Rollback stopped: "snmp-server community TESTmessage RO" failed.',
        verify: [{ command: 'show run | i community', expect: 'no community', status: 'ok', output: '```\n# heading\nsnmp-server community TESToutput RO\x1b[31m' }],
        judgement: { verified: false, summary: 'saw snmp-server community TESTjudge RO' }
      })
    )
    expect(md).not.toMatch(/TESTcommunity|TESTpassword|TESTskipped|TESTreason|TESTrollback|TESTmessage|TESToutput|TESTjudge|\x1b/)
    expect(md).toContain('<redacted>')
    // Fences and headings from the device stay inside the indented block.
    expect(md).toContain('    ```\n    # heading')
    expect(md).toContain('**Rejected by the device**')
    expect(md).toContain('**Left unticked (not approved)**')
    expect(md).toContain("**Aira's judgement: not verified**")
  })

  it('says what reached the device in each case, never more', () => {
    const one = (applied: ChangeRecordFacts['applied'], appliedLines: string[] = []) => changeRecordMarkdown(input({ facts: facts({ applied, appliedLines }) }))
    expect(one('partial', ['interface Gi1/0/2'])).toContain('The device took the first 1 line, then rejected one.')
    expect(one('discarded')).toContain('What was typed was discarded.')
    expect(one('uncertain')).toContain('The change may be live.')
    expect(one('none')).toContain('Nothing of the change was sent.')
    expect(changeRecordMarkdown(input({ phase: 'unknown' }))).toContain('    Outcome: State unknown — check the device')
    expect(changeRecordMarkdown(input({ phase: 'expired' }))).toContain('    Outcome: Rolled back by the device (timer expired)')
  })

  it('includes the change window when one is set, and says when check output was cut', () => {
    const md = changeRecordMarkdown(input({ window: { end: T0 + 60 * 60_000, rollbackMin: 15 }, verify: [{ command: 'show run', expect: 'x', status: 'ok', output: 'a'.repeat(3000) + '\n…' }] }))
    expect(md).toContain('    Change window ends: 2026-12-08T21:00:00.000Z\n    Rollback takes: 15 min\n    Decide by: 2026-12-08T20:45:00.000Z')
    expect(md).toContain('Output cut to the first 3,000 characters, as on the card.')
  })

  it('names the file after the device and the local time, safe for the save dialog', () => {
    const at = new Date(2026, 11, 8, 21, 5).getTime()
    expect(changeRecordFileName('core-sw1', at)).toBe('change-core-sw1-20261208-2105.md')
    expect(changeRecordFileName('../evil/name:x', at)).toBe('change-evil-name-x-20261208-2105.md')
    expect(SaveChangeRecord.safeParse({ name: changeRecordFileName('a/b\\c', at), text: '# x' }).success).toBe(true)
    expect(SaveChangeRecord.safeParse({ name: '../x.md', text: '' }).success).toBe(false)
    expect(SaveChangeRecord.safeParse({ name: 'x.txt', text: '' }).success).toBe(false)
  })
})

describe('change window clock', () => {
  it('reads HH:MM as the next time the clock shows it (a window that crosses midnight is tomorrow)', () => {
    const now = new Date(2026, 11, 8, 22, 30).getTime()
    expect(windowEnd('23:15', now)).toBe(new Date(2026, 11, 8, 23, 15).getTime())
    expect(windowEnd('01:00', now)).toBe(new Date(2026, 11, 9, 1, 0).getTime())
    expect(windowEnd('22:30', now)).toBe(new Date(2026, 11, 9, 22, 30).getTime())
    expect(windowEnd('24:00', now)).toBeNull()
    expect(windowEnd('9pm', now)).toBeNull()
    expect(rollbackMinutes('15')).toBe(15)
    expect(rollbackMinutes('0')).toBe(0)
    expect(rollbackMinutes('-5')).toBeNull()
    expect(rollbackMinutes('2000')).toBeNull()
  })

  it('decide by is the end minus the rollback; warn 10 minutes before, danger once passed', () => {
    const w = { end: T0 + 60 * 60_000, rollbackMin: 20 }
    const at = decideBy(w)
    expect(at).toBe(T0 + 40 * 60_000)
    expect(windowTone(w, at - WARN_BEFORE_MS - 1)).toBe('neutral')
    expect(windowTone(w, at - WARN_BEFORE_MS)).toBe('warn')
    expect(windowTone(w, at - 1)).toBe('warn')
    expect(windowTone(w, at)).toBe('danger')
    expect(windowTone(w, w.end + 60_000)).toBe('danger')
  })
})

// ---------------------------------------------------------------- main: the facts on the final change event

const noModel: LlmProvider = {
  id: 'none',
  turn: () => {
    throw new Error('the model was called')
  }
}

function control(options: Session['options'] = {}, fail?: string) {
  const session = { id: 's1', name: 'edge', host: '10.0.0.1', platform: 'ios', options } as unknown as Session
  const sent: { command: string; kind: ExecKind }[] = []
  let inConfig = false
  const current = (): PromptInfo => ({ mode: inConfig ? 'config' : 'exec', prompt: inConfig ? 'r1(config)#' : 'r1#', hostname: 'r1' })
  const ctl: TabControl = {
    get: (id) => (id === 't1' ? ({ tabId: 't1', session } as AgentTab) : undefined),
    exec: async (_t, command, kind): Promise<ExecResultMsg> => {
      sent.push({ command, kind })
      if (command === fail) return { status: 'error', output: '% Invalid input detected', durationMs: 1, bytes: 0, error: '% Invalid input detected' }
      if (command === 'configure terminal') inConfig = true
      else if (command === 'end') inConfig = false
      const out = command === 'show interfaces description' ? 'Gi0/1  up  up  uplink-to-core' : ''
      return { status: 'ok', output: out, durationMs: 1, bytes: out.length }
    },
    mode: async () => current().mode,
    prompt: async () => current(),
    ...{}
  }
  return { ctl, sent }
}

function setup(ctl: TabControl, lines?: number[]) {
  const audit = new AuditLog(openDb(':memory:'))
  const events: AgentEvent[] = []
  const settings = { get: () => ({ aiReadOnly: false, commandTimeoutMs: 5000, outputCapBytes: 512 * 1024 }) } as unknown as SettingsService
  let resolveDone!: () => void
  const done = new Promise<void>((r) => (resolveDone = r))
  const agent: Agent = new Agent({
    term: ctl,
    settings,
    audit,
    provider: async () => noModel,
    emit: (e) => {
      events.push(e)
      if (e.type === 'proposal') setTimeout(() => agent.decide(e.proposalId, true, 'user', undefined, lines), 5)
      if (e.type === 'done') resolveDone()
    }
  })
  return { agent, events, audit, done }
}

const changes = (events: AgentEvent[]) => events.filter((e): e is Extract<AgentEvent, { type: 'change' }> => e.type === 'change')
const proposalId = (events: AgentEvent[]) => events.find((e): e is Extract<AgentEvent, { type: 'proposal' }> => e.type === 'proposal')!.proposalId

describe('main sends the record facts once the change is final', () => {
  it('a confirmed plan: approval time, lines, environment, who decided, and exactly its audit rows', async () => {
    const { ctl } = control({ environment: 'staging' })
    const r = setup(ctl)
    const before = Date.now()
    r.agent.runPlan('t1', { commands: ['interface Gi0/1', 'description uplink-to-core'], rollback: ['interface Gi0/1', 'no description'], verify: [{ command: 'show interfaces description', expect: 'uplink' }], rationale: 'CHG-1' })
    await r.done
    // While the change waits for a decision there is no record yet.
    expect(changes(r.events).some((c) => c.record)).toBe(false)
    // An unrelated row in between (another feature) must not be listed.
    r.audit.append({ sessionId: 's9', sessionName: 'other', host: 'x', source: 'user', command: 'show clock', kind: 'read', decision: 'executed', reason: '', approver: null, durationMs: null, bytes: null, redactions: null })
    await r.agent.changeAction(proposalId(r.events), 'confirm')
    const last = changes(r.events).at(-1)!
    expect(last.phase).toBe('confirmed')
    const rec = last.record!
    expect(rec).toMatchObject({ device: 'r1', session: 'edge', platform: 'ios', environment: 'staging', source: 'plan', approved: ['interface Gi0/1', 'description uplink-to-core'], skipped: [], applied: 'all', appliedLines: ['interface Gi0/1', 'description uplink-to-core'] })
    expect(rec.approvedAt).toBeGreaterThanOrEqual(before)
    expect(rec.decidedAt).toBeGreaterThanOrEqual(rec.approvedAt)
    expect(rec.decidedBy).toBeTruthy()
    const rows = r.audit.list().filter((a) => rec.auditIds.includes(a.id))
    expect(rows.length).toBe(rec.auditIds.length)
    expect(rows.map((a) => a.command)).toEqual(expect.arrayContaining(['configure terminal', 'description uplink-to-core', 'end', 'show interfaces description']))
    expect(rows.some((a) => a.decision === 'confirmed')).toBe(true)
    expect(rows.some((a) => a.sessionName === 'other')).toBe(false)
  })

  it('a line the device rejects: the lines it took, the one it rejected; unticked lines listed and their rows kept', async () => {
    const { ctl } = control({}, 'description b')
    const r = setup(ctl, [0, 1, 2, 3])
    r.agent.runPlan('t1', { commands: ['interface Gi0/1', 'description a', 'interface Gi0/2', 'description b', 'interface Gi0/3', 'description c'], rollback: ['interface Gi0/1', 'no description', 'interface Gi0/2', 'no description'], verify: [], rationale: '' })
    await r.done
    await r.agent.changeAction(proposalId(r.events), 'rollback')
    const rec = changes(r.events).at(-1)!.record!
    expect(rec).toMatchObject({ applied: 'partial', appliedLines: ['interface Gi0/1', 'description a', 'interface Gi0/2'], stoppedAt: 'description b', skipped: ['interface Gi0/3', 'description c'] })
    const rows = r.audit.list().filter((a) => rec.auditIds.includes(a.id))
    expect(rows.filter((a) => a.decision === 'rejected').map((a) => a.command).sort()).toEqual(['description c', 'interface Gi0/3'])
    expect(rows.some((a) => a.decision === 'rolled-back')).toBe(true)
  })
})
