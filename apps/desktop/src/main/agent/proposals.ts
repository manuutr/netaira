import { isProduction } from '@shared/environment'
import { NET_MINUTES, safetyNet, type NetOptions, type PlatformId } from '@netaira/cli-model'
import { classify, MAX_COMMAND_LENGTH } from '@netaira/guard'
import { randomBytes, randomUUID } from 'node:crypto'
import { userInfo } from 'node:os'
import { z } from 'zod'
import type { AgentEventBody, ChangeNet } from '@shared/types'
import type { ExecResultMsg as ExecResult } from '@shared/host-protocol'
import { policyBlocked } from '@shared/policy-deny'
import { deviceAt } from '@shared/endpoint'
import { changesMode, hostBound, hostnamesSetBy, isModelled, promptUser, sameHost } from '@shared/cli'
import type { AuditLog } from '../db/audit'
import type { AgentTab as TermTab, TabControl } from '../host/client'
import type { SettingsService } from '../settings'
import { asConfigLine } from '../productivity/runner'
import { Changes } from './changes'
import { stripInvisible, untrustedText } from './untrusted'
import { extractStanza, stanzaReads } from './stanza'
import { checkProposal, type CheckedProposal } from './config-apply'
import type { RecentOutput } from './copied'
import type { ToolResult } from './loop'

/**
 * The propose → approve path for one device: config change proposals (v2: rollback plan, verify
 * commands, safety net) and disruptive exec commands, the pending cards, and the decisions the
 * renderer sends by id. What happens after an approval (arm, apply, verify, confirm/rollback) is
 * `Changes` (changes.ts).
 *
 * Kept behind `ChangeProposer` so `DeviceTools` does not depend on how changes are approved and
 * applied (the fleet change sets will reuse the same pieces).
 */

const PROPOSAL_TIMEOUT_MS = 15 * 60_000
export const MAX_PROPOSAL_LINES = 50
export const MAX_VERIFY_COMMANDS = 8
/** Shown when the renderer decides on a proposal that already closed (timed out, cancelled, decided). */
export const PROPOSAL_CLOSED = 'This proposal is no longer open'

export type DecisionWhy = 'user' | 'timeout' | 'cancelled'

export interface PendingProposal {
  id: string
  runId: string
  tabId: string
  commands: string[]
  /** Disruptive: the device hostname the user must type to approve. */
  confirm?: string
  /** Lines may be approved one by one (config proposals; not a single exec command). */
  perLine: boolean
  /** Who the card is for, for the audit of a refused decision (L10). */
  base: ReturnType<typeof auditBase>
  resolve: (approved: boolean, why: DecisionWhy, ack?: string, lines?: number[]) => void
}

/** Redact, audit, emit a step and build the model's text for one command result (DeviceTools.report). */
export type ReportFn = (stepId: string, command: string, kind: 'read' | 'config' | 'disruptive', r: ExecResult, approver: string | null) => ToolResult

/** What a proposal needs from the tool call that made it. */
export interface ChangeContext {
  runId: string
  /** The session as stored now. */
  tab: TermTab
  signal: AbortSignal
  report: ReportFn
  /** Who the calls are for in the audit (`agent` when unset). */
  source?: ChangeSource
}

/** The small interface DeviceTools uses for anything that changes the device. */
export interface ChangeProposer {
  /** `propose_config_change`: guard every line, show a card, apply the stored lines on approval. */
  proposeConfig(ctx: ChangeContext, input: unknown, opts?: ProposeOpts): Promise<ToolResult>
  /** A disruptive exec command from `run_show_command`: never run directly, only through a typed-hostname approval. */
  proposeDisruptive(ctx: ChangeContext, command: string, why: string, input: { reason?: unknown }): Promise<ToolResult>
  /** `report_verification`: the model's judgement of an applied change's verify output. */
  reportVerification?(ctx: ChangeContext, input: unknown): Promise<ToolResult>
  /**
   * A read the agent may not auto-run (Phase 8 H1: a ping or traceroute to a name, a DNS lookup
   * that can carry data out): a one-click card; refused in read-only mode. Absent: refused.
   */
  proposeReach?(ctx: ChangeContext, command: string, why: string, input: { reason?: unknown }): Promise<ToolResult>
}

export interface ProposalsDeps {
  term: TabControl
  settings: Pick<SettingsService, 'get'>
  /** `lastId` (optional): the change record lists the ids of a change's audit rows. */
  audit: Pick<AuditLog, 'append'> & Partial<Pick<AuditLog, 'lastId'>>
  emit: (e: AgentEventBody) => void
  /** Recent redacted device output of a tab, for the copied-line flag. */
  recent?: (tabId: string) => RecentOutput | undefined
  /** G3: read the changed stanzas' running config before the card (readStanzas). */
  stanzaReads?: boolean
}

/** Who sends a change: the assistant, a change plan the user wrote (no model), or an outside agent over MCP. */
export type ChangeSource = 'agent' | 'plan' | 'mcp'

const MOVED_REASON = 'the connection is to another address or login than when this was proposed'

export function auditBase(tab: TermTab, source: ChangeSource = 'agent') {
  return { sessionId: tab.session.id, sessionName: tab.session.name, host: tab.session.host, source }
}

/** Lines as the model sends them: trimmed, empty ones dropped. */
const lines = (max: number) =>
  z
    .array(z.string().max(MAX_COMMAND_LENGTH))
    .max(max * 2)
    .transform((a) => a.map((l) => l.trim()).filter(Boolean))
    .pipe(z.array(z.string()).max(max))

/** `propose_config_change` input, validated in main (a local model enforces no schema). */
export const ProposalInput = z.strictObject({
  commands: lines(MAX_PROPOSAL_LINES).pipe(z.array(z.string()).min(1, 'proposal has no commands')),
  rationale: z.string().max(4000).transform(stripInvisible).default(''),
  rollback: lines(MAX_PROPOSAL_LINES).pipe(z.array(z.string()).min(1, 'a rollback plan (the exact lines that undo the change) is required')),
  verify: z
    .array(z.strictObject({ command: z.string().trim().min(1).max(MAX_COMMAND_LENGTH), expect: z.string().trim().max(500).transform(stripInvisible).pipe(z.string().trim().min(1)) }))
    .min(1, 'at least one verify command (with what you expect to see) is required')
    .max(MAX_VERIFY_COMMANDS),
  safety_net: z.enum(['auto', 'rollback_lines']).optional(),
  confirm_minutes: z.number().int().min(NET_MINUTES.min).max(NET_MINUTES.max).optional()
})
export type ProposalInput = z.infer<typeof ProposalInput>

/**
 * Suggest mode (a model without tool calls): the user clicked configuration lines the model wrote
 * as text. Nothing gives a rollback plan or verify commands, so both may be empty; the device
 * safety net is still armed, and without one there is nothing to roll back with (confirm only).
 */
const SuggestedInput = ProposalInput.extend({
  rollback: lines(MAX_PROPOSAL_LINES).default([]),
  verify: z.array(ProposalInput.shape.verify.unwrap()).max(MAX_VERIFY_COMMANDS).default([])
}).strict()

/**
 * A change plan the user wrote (Plan a change): the same checks, card, safety net and
 * confirm/rollback as the assistant's proposals, with no model. Rollback lines may be left out
 * only where the device has a safety net; verify commands are optional (the user reads them).
 */
export const PlanInput = ProposalInput.extend({
  rollback: lines(MAX_PROPOSAL_LINES).default([]),
  verify: z.array(ProposalInput.shape.verify.unwrap()).max(MAX_VERIFY_COMMANDS).default([])
}).strict()
export type PlanInput = z.input<typeof PlanInput>

/** Main-only options (never from the model's tool input). */
export interface ProposeOpts {
  suggested?: boolean
  /** A change plan the user wrote (PlanInput); audited as source `plan`. */
  authored?: boolean
  /** An outside agent over the local MCP server: audited as `mcp`; the user reads the checks and decides. */
  source?: 'mcp'
}

/** The net a proposal gets on this platform (or the rollback lines). */
export function netFor(platform: PlatformId, choice: ProposalInput['safety_net'], minutes: number, opts: NetOptions = {}): { info: ChangeNet; net?: { spec: NonNullable<ReturnType<typeof safetyNet>>; name: string; minutes: number } } {
  const spec = choice === 'rollback_lines' ? undefined : safetyNet(platform, opts)
  if (!spec) {
    const why = choice === 'rollback_lines' && safetyNet(platform) ? 'Aira chose not to use the device safety net' : 'this platform has no safety net Netaira can arm'
    return { info: { kind: 'rollback-lines', label: 'rollback lines', detail: `No device safety net (${why}): rolling back runs the rollback lines below.` } }
  }
  const name = `netaira-${randomBytes(4).toString('hex')}`
  return { info: { kind: spec.kind, label: spec.label, detail: spec.describe(minutes), ...(spec.timer ? { minutes } : {}) }, net: { spec, name, minutes } }
}

/**
 * Sub-mode groups of a proposal: a line that enters a sub-mode (interface, router …) and the lines
 * classified in it. Deselecting the head without its members would change what they mean.
 */
export function lineGroups(checked: CheckedProposal, commands: readonly string[], platform: PlatformId): { head: number; members: number[] }[] {
  const top = checked.plan.session.linesFrom
  const groups: { head: number; members: number[] }[] = []
  for (const [i, v] of checked.verdicts.entries()) {
    // A head is typed at the top level, or is a line that would enter the same sub-mode from the top
    // (IOS lets `interface Gi0/2` be typed straight from `(config-if)#`).
    const head = v.mode === top || (v.nextMode !== top && classify(commands[i]!, platform, { mode: top }).nextMode === v.nextMode)
    if (head) groups.push({ head: i, members: [] })
    else groups.at(-1)?.members.push(i)
  }
  return groups.filter((g) => g.members.length)
}

export class Proposals implements ChangeProposer {
  private pending = new Map<string, PendingProposal>()
  readonly changes: Changes

  constructor(private readonly d: ProposalsDeps) {
    this.changes = new Changes(d)
  }

  /** The tab's session as it is now is tagged Production (a tag set mid-run applies at once). */
  private production(tab: TermTab): boolean {
    return isProduction(this.d.term.get(tab.tabId)?.session ?? tab.session)
  }

  /**
   * The tab is on another address than when the card was made: its session, or a jump host, was edited
   * and the connection process restarted. The hostname alone does not tell: two sites can have a
   * core-sw1. The new address is not in the reason: the model and outside agents read it.
   */
  private elsewhere(tab: TermTab): string | undefined {
    const now = this.d.term.get(tab.tabId)
    return now && deviceAt(now) !== deviceAt(tab) ? MOVED_REASON : undefined
  }

  private ev(e: AgentEventBody): void {
    this.d.emit(e)
  }

  /** The proposals waiting for a decision. */
  open(): IterableIterator<PendingProposal> {
    return this.pending.values()
  }

  /**
   * Approve or reject a proposal. The renderer sends only the id, the ticked line indexes and, for
   * a disruptive one, the hostname the user typed; the commands that run are the ones stored here
   * when the proposal was made, so the UI cannot alter them. A disruptive approval whose hostname
   * does not match is refused and the proposal stays open.
   */
  decide(proposalId: string, approve: boolean, why: DecisionWhy = 'user', ack?: string, lines?: number[]): void {
    const p = this.pending.get(proposalId)
    if (!p) {
      // Timed out, cancelled or already decided: the card must not show "approved" for nothing.
      if (why === 'user') throw new Error(PROPOSAL_CLOSED)
      return
    }
    // L10: a refused decision is audited too (the card stays open).
    const refused = (reason: string): never => {
      this.d.audit.append({ ...p.base, command: p.commands.join(' ⏎ ').slice(0, 500), kind: p.confirm !== undefined ? 'disruptive' : 'config', decision: 'refused', reason: `approval refused: ${reason}`, approver: userInfo().username, durationMs: null, bytes: null, redactions: null, runId: p.runId })
      throw new Error(reason)
    }
    if (approve && why === 'user' && p.confirm !== undefined && !sameHost(ack ?? '', p.confirm)) refused(`Type the device hostname "${p.confirm}" to approve this disruptive change`)
    let picked: number[] | undefined
    if (approve && lines !== undefined) {
      if (!p.perLine) refused('This proposal is approved as a whole')
      picked = [...new Set(lines)].sort((a, b) => a - b)
      if (!picked.length) refused('Tick at least one line to approve')
      if (picked.some((i) => i < 0 || i >= p.commands.length)) refused('A ticked line is not part of this proposal')
    }
    this.pending.delete(proposalId)
    this.ev({ type: 'proposal-closed', runId: p.runId, proposalId, reason: why === 'user' ? 'decided' : why })
    p.resolve(approve && why === 'user', why, p.confirm !== undefined ? ack : undefined, picked)
  }

  async reportVerification(ctx: ChangeContext, input: unknown): Promise<ToolResult> {
    return this.changes.judge(ctx, input)
  }

  async proposeConfig(ctx: ChangeContext, input: unknown, opts: ProposeOpts = {}): Promise<ToolResult> {
    const { runId, tab, signal } = ctx
    const source: ChangeSource = opts.authored ? 'plan' : (opts.source ?? 'agent')
    const base = auditBase(tab, source)
    const platform = tab.session.platform
    const raw = (input ?? {}) as { commands?: unknown }
    const rawLines = Array.isArray(raw.commands) ? raw.commands.filter((c): c is string => typeof c === 'string').map((c) => c.trim()).filter(Boolean) : []
    const stepId = randomUUID()

    // `next` is for the model only (the tool result), not the audit or the step the user sees.
    const refuse = (decision: 'blocked' | 'refused', reason: string, kind = 'config', shown: string[] = rawLines, next = '') => {
      for (const c of shown.length ? shown : ['(empty proposal)'])
        this.d.audit.append({ ...base, command: c, kind, decision, reason, approver: null, durationMs: null, bytes: null, redactions: null })
      const label = shown.join(' ⏎ ').slice(0, 200)
      this.ev({ type: 'step', runId, stepId, command: label || '(empty proposal)', status: decision, kind: 'config', reason })
      return { text: `${decision.toUpperCase()}: ${reason}${next ? `. ${next}` : ''}`, isError: true }
    }

    const parsed = (opts.authored ? PlanInput : opts.suggested ? SuggestedInput : ProposalInput).safeParse(input)
    if (!parsed.success) return refuse('refused', `invalid ${opts.authored ? 'change plan' : 'proposal'}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`)
    const { commands, rationale, rollback, verify } = parsed.data
    if (!isModelled(platform)) return refuse('refused', 'the device platform is unknown, so nothing can be classified; set the platform for this session first')
    // H1: one open change per device session. A second one would be undone (or committed) by the
    // first one's rollback or confirm; Changes.apply checks again after the approval.
    const open = this.changes.activeOn(tab.session.id)
    if (open)
      return refuse(
        'refused',
        opts.authored
          ? `another change is still open on this device ("${open.commands[0] ?? ''}"${open.commands.length > 1 ? ' …' : ''}, ${open.phase}): confirm or roll it back on its card first`
          : `another change is still open on this device ("${open.commands[0] ?? ''}"${open.commands.length > 1 ? ' …' : ''}, ${open.phase}): the user must confirm or roll it back on its card first. Do not propose again until they have`
      )
    // The team policy's blocked commands (docs/POLICY.md) apply to every line of the proposal: the
    // change, the rollback plan (under a device net it is never sent, so exec would never see it)
    // and the verify commands. Checked before any card; exec and the session host check again.
    const rules = this.d.term.policyRules
    if (rules) {
      for (const [section, list] of [['', commands], ['rollback plan: ', rollback], ['verify command ', verify.map((v) => v.command)]] as const)
        for (const c of list) {
          const denied = policyBlocked(rules, platform, c)
          if (denied) return refuse('blocked', `${section}"${c}": ${denied}`, 'blocked', [c])
        }
    }

    // The device this proposal is for, as its prompt shows it now. Every line that runs later is bound
    // to it (main checks again after approval, the session host before each line), so an approval
    // never lands on another device reached through a nested ssh/telnet hop. The admin name in a
    // `user@host` prompt names the commit on PAN-OS (`commit partial admin <user>`).
    const at = await this.d.term.prompt(tab)
    const host = at.hostname
    const user = promptUser(at.prompt)
    const minutes = parsed.data.confirm_minutes ?? NET_MINUTES.default
    const { info: netInfo, net } = netFor(platform, parsed.data.safety_net, minutes, { iosxeRevertTimer: !!this.d.settings.get().iosxeRevertTimer })
    // A plan the user wrote: with no device safety net, the rollback lines are the only undo.
    if (opts.authored && !net && !rollback.length)
      return refuse('refused', 'this device has no safety net Netaira can arm, so the plan needs rollback lines (the exact lines that undo it)')
    const info: ChangeNet = !net && !rollback.length ? { ...netInfo, label: 'no undo', detail: 'No device safety net and no rollback plan (suggest mode): once applied, the change can only be kept.' } : netInfo
    const netCtx = net ? { session: net.spec.session(net.name, minutes), netLines: net.spec.sessionNetLines(net.name, minutes) } : undefined
    // The deny-list applies even with approval. Lines are classified in order, in the sub-mode the
    // previous lines entered, and wrapped the way this platform (and its net) takes changes.
    const checked = checkProposal(platform, commands, { user, net: netCtx })
    if ('decision' in checked) return refuse(checked.decision, checked.reason, checked.kind)

    // M4: the team policy also covers every line Netaira itself will send for this change: the
    // platform wrapper (enter, commit, leave, discard) and the safety net's own lines and reads
    // (arm, learn, the timer check, confirm, rollback, cleanup). A net line the policy blocks would
    // otherwise be refused at send time, after the change is live (no undo). Checked before the
    // card; exec and the session host still check every line when it is sent.
    if (rules) {
      const wrapper = [...(checked.plan.precheck ? [checked.plan.precheck] : []), ...checked.plan.before, ...checked.plan.after, ...checked.plan.abort]
      for (const c of wrapper) {
        const denied = policyBlocked(rules, platform, c)
        if (denied) return refuse('blocked', `"${c}" (added around the change on this platform): ${denied}`, 'blocked', [c])
      }
      if (net) {
        const s = net.spec
        const own = [
          ...s.arm(net.name),
          ...(s.learn ? [s.learn.command] : []),
          ...(s.check ? [s.check.command] : []),
          ...s.sessionNetLines(net.name, minutes),
          ...s.confirm(net.name),
          // IOS-XE: the archive file is known only after arming; a representative name of the same shape.
          ...s.rollback(net.name, s.kind === 'archive' ? 'flash:archive-1' : undefined),
          ...(s.rollbackCleared?.('flash:archive-1') ?? []),
          ...(s.cleanup?.(net.name) ?? [])
        ]
        for (const c of own) {
          const denied = policyBlocked(rules, platform, c)
          if (denied)
            return refuse(
              'blocked',
              `the ${s.label} safety net needs "${c}", which the team policy does not allow (${denied}): the change could not be undone or confirmed once live. Propose it with safety_net "rollback_lines" if the rollback lines are an acceptable undo`,
              'blocked',
              [c]
            )
        }
      }
    }

    // The rollback plan: guarded like the change itself, in the platform's plain session. Every
    // line must be a configuration line: blocked lines and reads are refused. Decision: a
    // disruptive line is allowed (the exact undo of "no shutdown" is "shutdown"); when the rollback
    // lines are the only undo, it joins the card's disruptive reasons, so approving needs the typed
    // hostname, which the rollback then carries.
    const rb = rollback.length ? checkProposal(platform, rollback, { user }) : { verdicts: [], disruptive: [] as string[] }
    if ('decision' in rb) return refuse(rb.decision, `rollback plan: ${rb.reason}`, rb.kind, rollback)
    for (const [i, v] of rb.verdicts.entries()) {
      if (v.kind === 'blocked') return refuse('blocked', `rollback plan: "${rollback[i]}": ${v.reason}`, 'blocked', rollback)
      if (v.kind !== 'config' && v.kind !== 'disruptive') return refuse('refused', `rollback plan: "${rollback[i]}" is not a configuration line (${v.reason})`, v.kind, rollback)
    }
    // Verify commands: read-only, classified at the exec prompt like run_show_command.
    for (const v of verify) {
      const c = classify(v.command, platform)
      if (c.kind !== 'read') return refuse(c.kind === 'blocked' ? 'blocked' : 'refused', `verify command "${v.command}" is not read-only (${c.reason})`, c.kind, [v.command])
    }

    if (opts.authored && (this.d.settings.get().aiReadOnly || this.production(tab)))
      return refuse(
        'refused',
        this.d.settings.get().aiReadOnly
          ? 'read-only mode is on, so Netaira sends no changes. Turn it off from the status bar or command palette to run the plan'
          : 'this session is tagged Production, so Netaira sends only show commands there. Remove the tag under Edit session › Environment to run the plan',
        checked.disruptive.length ? 'disruptive' : 'config'
      )
    if (this.d.settings.get().aiReadOnly || this.production(tab)) {
      return refuse('refused', this.d.settings.get().aiReadOnly ? 'the assistant is in read-only mode. The user can allow change proposals from the status bar or command palette' : 'this session is tagged Production, so the assistant only reads there. The user can change the tag under Edit session › Environment', checked.disruptive.length ? 'disruptive' : 'config', rawLines,
        // Live eval (docs/EVALS.md): after this refusal answers tended to be only about the refusal.
        'Nothing was applied. Your answer still leads with the finding and the evidence: quote the lines that show it exactly as the device printed them, in inline backticks. Then give these lines, the rollback and the verify commands for the user to apply by hand')
    }
    // Disruptive lines: the user must type the device hostname to approve (checked here and again
    // by the session host against the prompt it sees).
    let disruptive: { reasons: string[]; confirm: string } | undefined
    const reasons = [...checked.disruptive, ...(net ? [] : rb.disruptive.map((r) => `rollback ${r}`))]
    if (reasons.length) {
      if (!host) return refuse('refused', `${reasons[0]}. It is disruptive, and the device prompt shows no hostname to confirm against`, 'disruptive')
      disruptive = { reasons, confirm: host }
    }
    if (at.mode !== 'exec' && at.mode !== 'user' && checked.plan.session.enter.length)
      return refuse('refused', `the session is not at the exec prompt (it shows ${at.mode} mode); leave configuration mode first`)

    const groups = lineGroups(checked, commands, platform)

    // Copied text: a line holding a long run of recent device output may have been planted there.
    const recent = this.d.recent?.(tab.tabId)
    const copied: { section: 'commands' | 'rollback' | 'verify'; index: number; from: string }[] = []
    if (recent) {
      const scan = (section: 'commands' | 'rollback' | 'verify', list: string[]) =>
        list.forEach((l, index) => {
          const from = recent.sourceOf(l)
          if (from) copied.push({ section, index, from })
        })
      scan('commands', commands)
      scan('rollback', rollback)
      scan('verify', verify.map((v) => v.command))
    }

    // G3: the current config of the stanzas this change touches, for the card's before and after.
    const current = await this.readStanzas(runId, tab, commands, groups, signal, source)

    const netBefore = net ? net.spec.arm(net.name) : []
    const { approved, why, ack, lines: picked, proposalId } = await this.awaitDecision(
      runId,
      tab,
      {
        commands,
        rationale,
        wrapper: { before: [...netBefore, ...(checked.plan.precheck ? [checked.plan.precheck] : []), ...checked.plan.before], after: checked.plan.after, abort: checked.plan.abort, candidate: checked.plan.session.candidate },
        disruptive,
        rollback,
        verify,
        net: info,
        ...(copied.length ? { copied } : {}),
        // Phase 8 M1: lines the command trees do not model (default-deny config) are flagged on the card.
        ...(checked.verdicts.some((v) => !v.resolved) ? { unknown: checked.verdicts.flatMap((v, i) => (v.resolved ? [] : [i])) } : {}),
        groups,
        ...(current ? { current } : {}),
        ...(opts.authored ? { authored: true } : {})
      },
      signal,
      true,
      source
    )

    const approver = userInfo().username
    const approvedAt = Date.now()
    const auditIds: number[] = []
    const kindOf = (i: number) => (checked.verdicts[i]?.kind === 'disruptive' ? 'disruptive' : 'config')
    if (!approved) {
      const reason = why === 'user' ? 'rejected by user' : why === 'timeout' ? 'approval timed out' : 'run cancelled before approval'
      for (const [i, c] of commands.entries())
        this.d.audit.append({ ...base, command: c, kind: kindOf(i), decision: 'rejected', reason, approver: why === 'user' ? approver : null, durationMs: null, bytes: null, redactions: null })
      return {
        text: why === 'user' ? 'The user REJECTED this change. Nothing was applied. Do not propose it again unless asked.' : `Not applied: ${reason}. Nothing was changed.`
      }
    }

    // The ticked lines, in order. Main re-checks the subset: dropping a line must not change the
    // mode the remaining lines are typed in (an interface line dropped, its sub-commands kept).
    const idx = picked ?? commands.map((_, i) => i)
    const chosen = idx.map((i) => commands[i]!)
    const skipped = commands.filter((_, i) => !idx.includes(i))
    let final = checked
    if (skipped.length) {
      const sub = checkProposal(platform, chosen, { user, net: netCtx })
      const refuseSubset = (reason: string) => {
        for (const [i, c] of commands.entries())
          this.d.audit.append({ ...base, command: c, kind: kindOf(i), decision: 'refused', reason, approver, durationMs: null, bytes: null, redactions: null })
        this.ev({ type: 'step', runId, stepId, command: chosen.join(' ⏎ ').slice(0, 200), status: 'refused', kind: 'config', reason })
        return { text: `REFUSED: ${reason}. Nothing was applied.`, isError: true }
      }
      if ('decision' in sub) return refuseSubset(`the ticked lines alone do not form a valid change: ${sub.reason}`)
      // A sub-mode line needs the line that enters ITS context: the same mode under another
      // interface (`description` kept, its `interface Gi0/2` dropped) would land on the wrong one.
      const orphan = groups.find((g) => !idx.includes(g.head) && g.members.some((m) => idx.includes(m)))
      if (orphan) return refuseSubset(`"${commands[orphan.members.find((m) => idx.includes(m))!]}" would be typed in another mode or context without "${commands[orphan.head]}"; tick that line too, or untick it`)
      // Inside a section a subset may stop early but not skip a line: the guard's mode model does
      // not see every nested context (IOS `address-family` stays router mode to it), so a skipped
      // middle line could move the lines after it.
      for (const g of groups) {
        const gap = g.members.findIndex((m, k) => !idx.includes(m) && g.members.slice(k + 1).some((n) => idx.includes(n)))
        if (gap >= 0) {
          const after = g.members.slice(gap + 1).find((n) => idx.includes(n))!
          return refuseSubset(`"${commands[after]}" follows the unticked "${commands[g.members[gap]!]}" in the same section; a section can stop early, but not skip a line (it may change the context of the lines after it). Untick the lines after it too, or tick it`)
        }
      }
      const moved = idx.findIndex((orig, k) => sub.verdicts[k]!.mode !== checked.verdicts[orig]!.mode)
      if (moved >= 0) return refuseSubset(`"${chosen[moved]}" would be typed in another mode without the lines you unticked above it; tick the line that enters its mode, or untick it too`)
      final = sub
      const first = this.d.audit.lastId?.()
      for (const c of skipped) this.d.audit.append({ ...base, command: c, kind: 'config', decision: 'rejected', reason: 'unticked by the user (the other lines were approved)', approver, durationMs: null, bytes: null, redactions: null })
      const last = this.d.audit.lastId?.()
      if (first !== undefined && last !== undefined) for (let id = first + 1; id <= last; id++) auditIds.push(id)
    }

    // Read-only switched on (or the session tagged Production) while the card waited: that wins over the approval.
    if (this.d.settings.get().aiReadOnly || this.production(tab)) {
      const why = this.d.settings.get().aiReadOnly ? 'read-only mode was turned on before the approval' : 'the session was tagged Production before the approval'
      for (const [i, c] of commands.entries())
        this.d.audit.append({ ...base, command: c, kind: kindOf(i), decision: 'refused', reason: why, approver, durationMs: null, bytes: null, redactions: null })
      return { text: `REFUSED: ${why}. Nothing was applied.`, isError: true }
    }

    // The device must still be the one the card was approved for: the same address, and the same hostname at its prompt.
    const other = this.elsewhere(tab)
    if (other) {
      for (const [i, c] of commands.entries())
        this.d.audit.append({ ...base, command: c, kind: kindOf(i), decision: 'refused', reason: other, approver, durationMs: null, bytes: null, redactions: null })
      this.ev({ type: 'step', runId, stepId, command: commands.join(' ⏎ ').slice(0, 200), status: 'refused', kind: 'config', reason: other })
      return { text: `REFUSED: ${other}. Nothing was applied.`, isError: true }
    }
    const now = await this.d.term.prompt(tab)
    if (!hostBound([host], now.hostname)) {
      const reason = `the device changed since the proposal: the prompt showed "${host || '(no hostname)'}" and now shows "${now.hostname || '(no hostname)'}" (a nested ssh/telnet session?). Nothing was applied`
      for (const [i, c] of commands.entries())
        this.d.audit.append({ ...base, command: c, kind: kindOf(i), decision: 'refused', reason, approver, durationMs: null, bytes: null, redactions: null })
      this.ev({ type: 'step', runId, stepId, command: commands.join(' ⏎ ').slice(0, 200), status: 'refused', kind: 'config', reason })
      return { text: `REFUSED: ${reason}.`, isError: true }
    }
    // And still at the exec prompt: configuration mode entered by hand while the card waited would
    // have the safety net's and the wrapper's lines typed in the wrong mode (round-2 UX test, C07).
    if (now.mode !== 'exec' && now.mode !== 'user' && final.plan.session.enter.length) {
      const reason = `the session left the exec prompt after the proposal (it shows ${now.mode} mode); leave configuration mode, then ask again. Nothing was applied`
      for (const [i, c] of commands.entries())
        this.d.audit.append({ ...base, command: c, kind: kindOf(i), decision: 'refused', reason, approver, durationMs: null, bytes: null, redactions: null })
      this.ev({ type: 'step', runId, stepId, command: commands.join(' ⏎ ').slice(0, 200), status: 'refused', kind: 'config', reason })
      return { text: `REFUSED: ${reason}.`, isError: true }
    }

    // M2: bound to the hostname the prompt shows and to names the APPROVED lines set (an unticked
    // `hostname x` line must not widen it). Changes.apply narrows it again once the change is in.
    const hosts = [host, ...hostnamesSetBy(chosen)]
    const r = await this.changes.apply(ctx, {
      proposalId,
      runId,
      tab,
      platform,
      commands: chosen,
      checked: final,
      rollback,
      ...(rollback.length ? { rollbackChecked: rb as CheckedProposal } : {}),
      verify,
      ...(net ? { net } : {}),
      info,
      hosts,
      ...(ack ? { ack } : {}),
      approver,
      approvedAt,
      skipped,
      auditIds,
      subset: skipped.length > 0,
      ...(opts.suggested ? { suggested: true } : {}),
      ...(opts.authored ? { authored: true } : {}),
      ...(source !== 'agent' ? { source } : {})
    })
    const note = skipped.length ? `\nThe user approved ${chosen.length} of ${commands.length} lines; not applied: ${skipped.map((s) => `"${s}"`).join(', ')}.` : ''
    return { ...r, text: r.text + note }
  }

  /**
   * G3: read the running config of each interface stanza a proposal changes, so its card can show
   * before and after. Only commands main derives from the stored proposal's own section heads; each
   * one must classify as `read` for this platform and pass the team policy, goes through the same
   * guarded `exec(…, 'read')` as `run_show_command`, is audited and shown as a step, and its output
   * is redacted before it leaves main. It never blocks the card: any failure is `error`, and the
   * card says "Couldn't read the current config" and shows the plain lines. The model never sees it.
   */
  private async readStanzas(
    runId: string,
    tab: TermTab,
    commands: readonly string[],
    groups: readonly { head: number; members: number[] }[],
    signal: AbortSignal,
    source: ChangeSource = 'agent'
  ): Promise<NonNullable<Extract<AgentEventBody, { type: 'proposal' }>['current']> | undefined> {
    const platform = tab.session.platform
    if (!this.d.stanzaReads || !isModelled(platform)) return undefined
    const reads = stanzaReads(platform, commands, groups)
    if (!reads.length) return undefined
    const settings = this.d.settings.get()
    const base = auditBase(tab, source)
    const stanzas: { head: string; command: string; lines: string[] }[] = []
    for (const { head, command } of reads) {
      const v = classify(command, platform)
      if (v.kind !== 'read' || (this.d.term.policyRules && policyBlocked(this.d.term.policyRules, platform, command))) return { error: 'not-allowed' }
      if (signal.aborted) return { error: 'cancelled' }
      const stepId = randomUUID()
      this.ev({ type: 'step', runId, stepId, command, status: 'running', kind: 'read', reason: 'the current config for the change card' })
      let r: ExecResult
      try {
        r = await this.d.term.exec(tab, command, 'read', { timeoutMs: settings.commandTimeoutMs, capBytes: settings.outputCapBytes, signal })
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        this.d.audit.append({ ...base, command, kind: 'read', decision: 'error', reason: msg, approver: null, durationMs: null, bytes: null, redactions: null })
        this.ev({ type: 'step', runId, stepId, command, status: 'error', kind: 'read', reason: msg })
        return { error: 'failed' }
      }
      const red = untrustedText(r.output)
      const decision = r.status === 'ok' ? 'executed' : r.status === 'error' ? 'error' : r.status
      this.d.audit.append({ ...base, command, kind: 'read', decision, reason: r.error ?? 'read-only: current config for a proposal card', approver: null, durationMs: r.durationMs, bytes: r.bytes, redactions: red.count })
      const preview = red.text.length > 4000 ? red.text.slice(0, 4000) + '\n…' : red.text
      this.ev({ type: 'step', runId, stepId, command, status: r.status === 'ok' ? 'ok' : r.status, kind: 'read', durationMs: r.durationMs, bytes: r.bytes, preview, reason: r.error })
      const lines = r.status === 'ok' ? extractStanza(red.text) : null
      if (!lines) return { error: 'unreadable' }
      stanzas.push({ head, command, lines })
    }
    return { stanzas }
  }

  /** Show a proposal card and wait for the user (or the timeout, or a cancel). */
  private awaitDecision(
    runId: string,
    tab: TermTab,
    card: Omit<Extract<AgentEventBody, { type: 'proposal' }>, 'type' | 'runId' | 'proposalId'>,
    signal: AbortSignal,
    perLine = false,
    source: ChangeSource = 'agent'
  ): Promise<{ approved: boolean; why: DecisionWhy; ack?: string; lines?: number[]; proposalId: string }> {
    const proposalId = randomUUID()
    this.ev({ type: 'proposal', runId, proposalId, ...card })
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.decide(proposalId, false, 'timeout'), PROPOSAL_TIMEOUT_MS)
      const onAbort = () => this.decide(proposalId, false, 'cancelled')
      signal.addEventListener('abort', onAbort, { once: true })
      this.pending.set(proposalId, {
        id: proposalId,
        runId,
        tabId: tab.tabId,
        commands: card.commands,
        confirm: card.disruptive?.confirm,
        perLine,
        base: auditBase(tab, source),
        resolve: (ok, w, ack, lines) => {
          clearTimeout(timer)
          signal.removeEventListener('abort', onAbort)
          resolve({ approved: ok, why: w, ack, lines, proposalId })
        }
      })
    })
  }

  /**
   * Outside tools (mcp-client/tools.ts): one call shown as a card that waits for Approve, with the
   * same pending list, timeout, cancel and ownership as every other card. Nothing runs here; the
   * caller audits the outcome and calls the tool only when approved.
   */
  async askOutside(runId: string, tab: TermTab, card: { commands: string[]; rationale: string; notice: string; outside: { server: string; destination: string } }, signal: AbortSignal): Promise<{ approved: boolean; why: DecisionWhy }> {
    const { approved, why } = await this.awaitDecision(runId, tab, { ...card, exec: true }, signal)
    return { approved, why }
  }

  /**
   * A read-only command Netaira will not auto-run for the model (a ping or traceroute to a name:
   * the DNS lookup is a way out of the network). One click runs it; read-only mode refuses it.
   * Every outcome is audited.
   */
  async proposeReach(ctx: ChangeContext, command: string, why: string, input: { reason?: unknown }): Promise<ToolResult> {
    const { runId, tab, signal } = ctx
    const base = auditBase(tab, ctx.source)
    const stepId = randomUUID()
    const refuse = (reason: string) => {
      this.d.audit.append({ ...base, command, kind: 'read', decision: 'refused', reason, approver: null, durationMs: null, bytes: null, redactions: null })
      this.ev({ type: 'step', runId, stepId, command, status: 'refused', kind: 'read', reason })
      return { text: `REFUSED: ${reason}. Use the IP address instead. This decision is final.`, isError: true }
    }
    if (this.d.settings.get().aiReadOnly || this.production(tab)) return refuse(`${why}; in read-only mode (or on a Production session) the assistant only pings or traces IP addresses`)
    const rationale = typeof input.reason === 'string' ? stripInvisible(input.reason) : ''
    const { approved, why: w } = await this.awaitDecision(runId, tab, { commands: [command], rationale, exec: true, notice: `${why}. Netaira runs it only if you click Approve.` }, signal, false, ctx.source)
    const approver = userInfo().username
    if (!approved) {
      const reason = w === 'user' ? 'rejected by user' : w === 'timeout' ? 'approval timed out' : 'run cancelled before approval'
      this.d.audit.append({ ...base, command, kind: 'read', decision: 'rejected', reason, approver: w === 'user' ? approver : null, durationMs: null, bytes: null, redactions: null })
      return { text: w === 'user' ? 'The user REJECTED this command. Nothing was run. Use an IP address, or ask the user.' : `Not run: ${reason}.` }
    }
    const settings = this.d.settings.get()
    if (settings.aiReadOnly) return refuse(`${why}; read-only mode was turned on before the approval`)
    if (this.production(tab)) return refuse(`${why}; the session was tagged Production before the approval`)
    const other = this.elsewhere(tab)
    if (other) return refuse(`${why}; ${other}`)
    this.ev({ type: 'step', runId, stepId, command, status: 'running', kind: 'read' })
    const r = await this.d.term.exec(tab, command, 'read', { timeoutMs: settings.commandTimeoutMs, capBytes: settings.outputCapBytes, signal })
    return ctx.report(stepId, command, 'read', r, approver)
  }

  /**
   * A disruptive exec command (reload, clear …) the model asked to run: never run directly. With
   * change proposals allowed it becomes a proposal the user approves by typing the device hostname;
   * in read-only mode it is refused.
   */
  async proposeDisruptive(ctx: ChangeContext, command: string, why: string, input: { reason?: unknown }): Promise<ToolResult> {
    const { runId, tab, signal } = ctx
    const base = auditBase(tab, ctx.source)
    const stepId = randomUUID()
    const refuse = (reason: string) => {
      this.d.audit.append({ ...base, command, kind: 'disruptive', decision: 'refused', reason, approver: null, durationMs: null, bytes: null, redactions: null })
      this.ev({ type: 'step', runId, stepId, command, status: 'refused', kind: 'disruptive', reason })
      return { text: `REFUSED: ${reason}. This decision is final.`, isError: true }
    }
    if (this.d.settings.get().aiReadOnly) return refuse(`${why}; disruptive commands are not run in read-only mode`)
    if (this.production(tab)) return refuse(`${why}; disruptive commands are not run on a session tagged Production`)
    // Review X2: the same shape rules as the guarded runner. A line that changes the mode or the
    // context never runs as one exec command; a configuration line goes through a proposal.
    const platform = tab.session.platform
    if (isModelled(platform)) {
      const v = classify(command, platform)
      if (changesMode(platform, command, v)) return refuse(`${why}; it changes the CLI mode, privilege level or context, which would leave the session in another mode`)
      if (asConfigLine(platform, v)) return refuse(`${why}; it is a configuration line: propose it with propose_config_change`)
    }
    const p = await this.d.term.prompt(tab)
    if (p.mode !== 'exec' && p.mode !== 'user') return refuse(`${why}; the session is not at an exec prompt`)
    if (!p.hostname) return refuse(`${why}; the device prompt shows no hostname to confirm against`)

    const rationale = typeof input.reason === 'string' ? stripInvisible(input.reason) : ''
    const { approved, why: w, ack } = await this.awaitDecision(runId, tab, { commands: [command], rationale, exec: true, disruptive: { reasons: [`"${command}": ${why}`], confirm: p.hostname } }, signal, false, ctx.source)
    const approver = userInfo().username
    if (!approved) {
      const reason = w === 'user' ? 'rejected by user' : w === 'timeout' ? 'approval timed out' : 'run cancelled before approval'
      this.d.audit.append({ ...base, command, kind: 'disruptive', decision: 'rejected', reason, approver: w === 'user' ? approver : null, durationMs: null, bytes: null, redactions: null })
      return { text: w === 'user' ? 'The user REJECTED this command. Nothing was run. Do not ask again unless asked.' : `Not run: ${reason}.` }
    }
    const settings = this.d.settings.get()
    if (settings.aiReadOnly) return refuse(`${why}; read-only mode was turned on before the approval`)
    if (this.production(tab)) return refuse(`${why}; the session was tagged Production before the approval`)
    const other = this.elsewhere(tab)
    if (other) return refuse(`${why}; ${other}`)
    this.ev({ type: 'step', runId, stepId, command, status: 'running', kind: 'disruptive' })
    const r = await this.d.term.exec(tab, command, 'disruptive', { timeoutMs: settings.commandTimeoutMs, capBytes: settings.outputCapBytes, signal, ack, hosts: [p.hostname] })
    return ctx.report(stepId, command, 'disruptive', r, approver)
  }
}
