import { randomUUID } from 'node:crypto'
import { MULTI_CHECK_MAX, retryPhase, type CheckId, type MultiCheckDevice, type MultiCheckEvent, type MultiCheckPhase, type MultiCheckPick, type MultiCheckState, type ReadStep } from '@shared/device-reads'
import type { TargetSpec } from '@shared/productivity'
import type { Folder, Session } from '@shared/types'
import type { AgentTab } from '../host/client'
import { afterPlan, CHECKS, checkCommands, compareWith, readsInBackground, takeSnapshot, type ReadBatch, type Snapshot } from './device-reads'
import { MAX_CONCURRENCY, subtree } from './multi'
import type { GuardedRunner } from './runner'

/**
 * Check across a change window's devices: the device panel's Check, on up to 32 saved sessions
 * at once. Started by hand, held in memory for the window that started it, never scheduled, and it
 * applies nothing. Every device is read over its own background connection with stored
 * credentials (no prompts, closed when done), through the guard as read-only, audited as
 * `change-check`. Snapshots stay until Discard, a new Take before, the window closing or quit.
 */

export interface MultiCheckDeps {
  runner: GuardedRunner
  host: {
    get(tabId: string): AgentTab | undefined
    /** The tab is shown in this window. */
    ownedBy(tabId: string, owner: object): boolean
    openBackground(sessionId: string, signal?: AbortSignal): Promise<AgentTab>
    close(tabId: string): void
  }
  repo: { listSessions(): Session[]; listFolders(): Pick<Folder, 'id' | 'parentId'>[]; getSession(id: string): Session | undefined }
  emit: (owner: object, e: MultiCheckEvent) => void
}

interface Check {
  state: MultiCheckState
  snapshots: Map<string, Snapshot>
  abort: AbortController | null
}

/** Why a session can't be part of a multi-device check, or undefined when it can. */
export function excludedReason(s: Session): string | undefined {
  if (s.platform === 'auto') return 'the platform is not known yet: connect once so Netaira can detect it, or set it in the session'
  if (!checkCommands(s.platform).length) return 'Netaira has no check commands for this platform'
  if (s.protocol === 'serial') return 'a serial port is only used from its open tab'
  if (s.protocol === 'telnet' || s.protocol === 'raw') return 'the sign-in is typed at the device, so it cannot be read in the background'
  if (s.ephemeral) return 'a quick-connect session is only used from its open tab'
  if (!readsInBackground(s)) return 'needs a typed sign-in: save its password or key to include it'
  return undefined
}

const shown = (d: MultiCheckDevice): MultiCheckDevice => ({ ...d })

export class MultiCheckService {
  /** One check per window. */
  private readonly checks = new Map<object, Check>()

  constructor(private readonly d: MultiCheckDeps) {}

  /** The picked devices (deduplicated, at most 32 that can be read), the ones left out and why, and the checks their platforms have. */
  resolve(spec: TargetSpec, owner: object): MultiCheckPick {
    const out = new Map<string, Session>()
    for (const tabId of spec.tabs ?? []) {
      const tab = this.d.host.ownedBy(tabId, owner) ? this.d.host.get(tabId) : undefined
      const s = tab && this.d.repo.getSession(tab.session.id)
      if (s) out.set(s.id, s)
      else if (tab) out.set(tab.session.id, tab.session)
    }
    const folders = this.d.repo.listFolders()
    const wanted = new Set(spec.sessions ?? [])
    const inFolders = new Set((spec.folders ?? []).flatMap((f) => [...subtree(f, folders)]))
    const tags = new Set(spec.tags ?? [])
    for (const s of this.d.repo.listSessions()) if (wanted.has(s.id) || (s.folderId && inFolders.has(s.folderId)) || s.tags.some((t) => tags.has(t))) out.set(s.id, s)
    const devices = [...out.values()].map((s): MultiCheckDevice => {
      const why = excludedReason(s)
      return { sessionId: s.id, name: s.name, host: s.host, platform: s.platform, status: 'idle', ...(why ? { excluded: why } : {}) }
    })
    const readable = devices.filter((x) => !x.excluded).length
    if (readable > MULTI_CHECK_MAX) throw new Error(`That is ${readable} devices; one check reads at most ${MULTI_CHECK_MAX}`)
    const has = new Set(devices.filter((x) => !x.excluded).flatMap((x) => checkCommands(x.platform).map((c) => c.id)))
    return { devices, checks: CHECKS.filter((c) => has.has(c.id)).map((c) => ({ id: c.id, label: c.label })) }
  }

  state(owner: object): MultiCheckState | null {
    const c = this.checks.get(owner)
    return c ? { ...c.state, devices: c.state.devices.map(shown) } : null
  }

  /** Take a before snapshot on every device that can be read. Replaces this window's earlier check. */
  before(req: { targets: TargetSpec; checks: CheckId[] }, owner: object): MultiCheckState {
    const prev = this.checks.get(owner)
    if (prev?.abort) throw new Error('A check is still reading: stop it first')
    const { devices } = this.resolve(req.targets, owner)
    // A device none of the chosen checks applies to is left out, not signed in to for nothing.
    for (const x of devices) if (!x.excluded && !checkCommands(x.platform).some((c) => req.checks.includes(c.id))) x.excluded = 'none of the chosen checks apply to this platform'
    if (!devices.some((x) => !x.excluded)) throw new Error('None of the picked devices can be read in the background with these checks')
    const check: Check = { state: { id: randomUUID(), checks: [...req.checks], devices, running: null }, snapshots: new Map(), abort: null }
    this.checks.set(owner, check)
    void this.run(owner, check, 'before', devices.filter((x) => !x.excluded))
    // After the run's first, synchronous step: the devices are already queued in what is returned.
    return this.state(owner)!
  }

  /** Read every device that has a before snapshot again and compare; the others are named as not compared. */
  compare(owner: object): void {
    const check = this.mine(owner)
    const now = Date.now()
    check.state.comparedAt = now
    this.d.emit(owner, { id: check.state.id, comparedAt: now })
    for (const dev of check.state.devices) {
      if (dev.excluded || check.snapshots.has(dev.sessionId)) continue
      this.update(owner, check, dev, { status: 'failed', phase: 'compare', reason: 'no before snapshot, so it was not compared' })
    }
    void this.run(owner, check, 'compare', check.state.devices.filter((x) => !x.excluded && check.snapshots.has(x.sessionId)))
  }

  /** Run again what failed, each device in the phase it failed in. */
  retry(owner: object): void {
    const check = this.mine(owner)
    const list = check.state.devices.filter((x) => x.retry)
    if (!list.length) throw new Error('Nothing to retry')
    void this.run(owner, check, 'retry', list)
  }

  cancel(owner: object): void {
    this.checks.get(owner)?.abort?.abort()
  }

  /** Drop this window's check and its snapshots. */
  discard(owner: object): void {
    const c = this.checks.get(owner)
    if (!c) return
    c.abort?.abort()
    this.checks.delete(owner)
  }

  /** The window reloaded: stop what it was reading. The snapshots stay, so the check can be shown again. */
  cancelFor(owner: object): void {
    this.checks.get(owner)?.abort?.abort()
  }

  /** The window closed: nothing of its check is kept. */
  dropFor(owner: object): void {
    this.discard(owner)
  }

  private mine(owner: object): Check {
    const c = this.checks.get(owner)
    if (!c) throw new Error('Take a before snapshot first')
    if (c.abort) throw new Error('A check is still reading: stop it first')
    return c
  }

  private update(owner: object, check: Check, dev: MultiCheckDevice, patch: Partial<MultiCheckDevice>): void {
    Object.assign(dev, patch)
    if (patch.status !== undefined && patch.reason === undefined) delete dev.reason
    const r = retryPhase(dev, check.state.comparedAt !== undefined)
    if (r) dev.retry = r
    else delete dev.retry
    if (this.checks.get(owner) === check) this.d.emit(owner, { id: check.state.id, device: shown(dev) })
  }

  private async run(owner: object, check: Check, kind: MultiCheckPhase | 'retry', list: MultiCheckDevice[]): Promise<void> {
    const abort = new AbortController()
    check.abort = abort
    check.state.running = kind
    this.d.emit(owner, { id: check.state.id, running: kind })
    const note = `check on ${list.length} device${list.length === 1 ? '' : 's'} ${check.state.id.slice(0, 8)}`
    const phaseOf = (dev: MultiCheckDevice): MultiCheckPhase => (kind === 'retry' ? (dev.retry ?? 'compare') : kind)
    const jobs = list.map((dev) => ({ dev, phase: phaseOf(dev) }))
    for (const { dev, phase } of jobs) {
      if (phase === 'before') check.snapshots.delete(dev.sessionId)
      this.update(owner, check, dev, { status: 'queued', phase, ...(phase === 'before' ? { before: undefined, report: undefined } : { report: undefined }) })
    }
    const queue = [...jobs]
    const one = async ({ dev, phase }: (typeof jobs)[number]): Promise<void> => {
      const session = this.d.repo.getSession(dev.sessionId)
      if (abort.signal.aborted) return this.update(owner, check, dev, { status: 'stopped', reason: 'stopped before this device was read' })
      if (!session) return this.update(owner, check, dev, { status: 'failed', reason: 'the session was deleted' })
      try {
        const snap = await this.snapshot(session, phase, check, `${note}, ${phase === 'before' ? 'before' : 'after'}`, abort.signal, () => this.update(owner, check, dev, { status: 'reading' }), () => this.update(owner, check, dev, { status: 'connecting' }))
        if (phase === 'before') {
          check.snapshots.set(dev.sessionId, snap)
          this.update(owner, check, dev, { status: 'done', before: snap.summary })
        } else {
          const report = compareWith(check.snapshots.get(dev.sessionId)!, snap)
          this.update(owner, check, dev, { status: 'done', report })
        }
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e)
        if (abort.signal.aborted) this.update(owner, check, dev, { status: 'stopped', reason: 'stopped while it was read' })
        else this.update(owner, check, dev, { status: 'failed', reason: why })
      }
    }
    const width = Math.min(MAX_CONCURRENCY, queue.length)
    await Promise.all(
      Array.from({ length: width }, async () => {
        for (let job = queue.shift(); job; job = queue.shift()) await one(job)
      })
    )
    check.abort = null
    check.state.running = null
    if (kind === 'before' || (kind === 'retry' && check.state.comparedAt === undefined)) check.state.beforeAt = Date.now()
    if (this.checks.get(owner) === check) this.d.emit(owner, { id: check.state.id, running: null })
  }

  /**
   * One device's snapshot over its own background connection: one connection for every check of
   * the phase (and the route-count fallback), closed when done. A device that does not sign in on
   * its own, or lands at a configuration or unknown prompt, fails with the reason.
   */
  private async snapshot(session: Session, phase: MultiCheckPhase, check: Check, note: string, signal: AbortSignal, reading: () => void, connecting: () => void): Promise<Snapshot> {
    const { runner } = this.d
    const commands = check.state.checks
    const was = phase === 'compare' ? check.snapshots.get(session.id) : undefined
    const plan = was ? afterPlan(was) : { only: commands, counts: new Set<CheckId>() }
    connecting()
    let bg: string
    try {
      bg = (await this.d.host.openBackground(session.id, signal)).tabId
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e)
      if (!signal.aborted) runner.record({ tabId: '', session }, '(connect)', 'read', 'error', `could not connect: ${why}`, { source: 'change-check', note })
      throw new Error(`could not connect: ${why}`)
    }
    try {
      const tab = this.d.host.get(bg)
      if (!tab) throw new Error('the background connection closed')
      const p = await runner.term.prompt(tab)
      if (p.mode === 'config') throw new Error('the background connection landed in configuration mode')
      if (p.mode === 'unknown') throw new Error('Netaira could not read the prompt on the background connection')
      reading()
      const read: ReadBatch = async (list, why) => {
        const results: (ReadStep & { output: string })[] = []
        for (const command of list) {
          if (signal.aborted) throw new Error('Stopped')
          const a = await runner.analyze(bg, [command], { readOnly: true })
          if (!a) throw new Error('the background connection closed')
          const r = await runner.run(bg, a.analysis, { source: 'change-check', approved: false, readOnly: true, hostname: a.hostname, note: `${why}, background connection`, session, signal })
          if (r.status === 'cancelled' || signal.aborted) throw new Error('Stopped')
          results.push({ command, status: r.status, output: r.output, ...(r.reason ? { reason: r.reason } : {}) })
        }
        return { hostname: p.hostname, results }
      }
      return await takeSnapshot(session.id, session.platform, read, note, plan.only, plan.counts)
    } finally {
      this.d.host.close(bg)
    }
  }
}
