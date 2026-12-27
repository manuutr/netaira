import { randomUUID } from 'node:crypto'
import { diffLines, normalizeOutput, stripEcho } from '@shared/output-diff'
import type { WatchEvent, WatchInfo, WatchStart } from '@shared/device-reads'
import { interfaceRates, parseCounters, ratesHint, type CounterSample } from '@shared/interface-rates'
import type { AgentTab, TabControl } from '../host/client'
import type { GuardedRunner } from './runner'

/**
 * Watch one show command: run it again every few seconds and report what changed since the last
 * read, for the person at the keyboard (an interface coming up, a counter that should stop rising).
 *
 * The command is classified in main for the tab's platform and must be read-only. Each read goes
 * through the GuardedRunner (source `watch`, audited, redacted). By default it runs on a background
 * connection to the same session, with the stored credentials, so the output does not scroll
 * through the terminal; the open tab is used only when the user asks. A watch stops after
 * MAX_RUNS reads or WATCH_MAX_MS, when its window closes, when the tab closes, or on Stop.
 * Nothing is kept after it stops.
 *
 * When a read parses as interface counters (shared/interface-rates.ts), the event carries rates
 * against the previous read: main parses the whole output (the event's text is capped) and holds
 * only the last read's counters, on the watch itself.
 */

export const WATCH_MIN_SEC = 5
export const WATCH_MAX_SEC = 3600
export const WATCH_MAX_MS = 60 * 60_000
export const MAX_RUNS = 720
/** Watches one window may run at once. */
export const MAX_WATCHES = 4
const MAX_OUTPUT = 16_000
const MAX_CHANGED_LINES = 60

export interface WatchHost extends TabControl {
  openBackground(sessionId: string, signal?: AbortSignal): Promise<AgentTab>
  close(tabId: string): void
}

export interface WatchDeps {
  host: WatchHost
  runner: GuardedRunner
  emit: (owner: object, e: WatchEvent) => void
  now?: () => number
  /** Timers (tests replace them). */
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
}

interface Watch {
  info: WatchInfo
  owner: object
  /** The tab the reads run on (the background connection, or the open tab). */
  runTab: string
  background: boolean
  abort: AbortController
  timer?: unknown
  last?: string
  /** The counters of the last read, while the watch runs (rates come from the next read's difference). */
  counters?: CounterSample
  startedAt: number
}

export class WatchService {
  private readonly watches = new Map<string, Watch>()

  constructor(private readonly d: WatchDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  /** Start watching a read-only command on the tab's device. */
  async start(req: WatchStart, owner: object): Promise<WatchInfo> {
    const tab = this.d.host.get(req.tabId)
    if (!tab) throw new Error('The tab is closed')
    // A background connection goes where the session points now: another device's counters under this tab.
    if (tab.moved && !req.inTab) throw new Error('The session was edited since this tab connected, so a background watch would read another device. Watch in this tab, or open the session again.')
    if ([...this.watches.values()].some((w) => w.owner === owner && w.info.tabId === req.tabId)) throw new Error('This tab already has a watch; stop it first')
    if ([...this.watches.values()].filter((w) => w.owner === owner).length >= MAX_WATCHES) throw new Error(`At most ${MAX_WATCHES} watches run at once`)
    const plan = await this.d.runner.analyze(req.tabId, [req.command], { readOnly: true })
    if (!plan) throw new Error('The tab is closed')
    // Refused here, before any connection is opened (the runner refuses again, and audits, at each read).
    if (plan.analysis.kind !== 'read') throw new Error(`Only read-only commands can be watched: ${plan.analysis.reason}`)
    const abort = new AbortController()
    let runTab = req.tabId
    const background = !req.inTab
    if (background) {
      try {
        runTab = (await this.d.host.openBackground(tab.session.id, abort.signal)).tabId
      } catch (e) {
        throw new Error(`Could not open a background connection (${e instanceof Error ? e.message : String(e)}). A watch in the background needs a saved password or key; you can watch in this tab instead.`)
      }
    }
    const id = randomUUID()
    const info: WatchInfo = { id, tabId: req.tabId, command: plan.analysis.commands[0] ?? req.command, intervalSec: req.intervalSec, background, startedAt: this.now(), runs: 0, ...(req.untilChange ? { untilChange: true } : {}) }
    const w: Watch = { info, owner, runTab, background, abort, startedAt: info.startedAt }
    this.watches.set(id, w)
    void this.tick(w)
    return info
  }

  stop(id: string, owner: object, why = 'stopped'): void {
    const w = this.watches.get(id)
    if (!w || w.owner !== owner) return
    this.end(w, why)
  }

  /** A window closed or reloaded: its watches stop. */
  stopFor(owner: object): void {
    for (const w of [...this.watches.values()]) if (w.owner === owner) this.end(w, 'the window closed')
  }

  /** What the window is watching (after a reload, the panel picks its watches up again). */
  list(owner: object): WatchInfo[] {
    return [...this.watches.values()].filter((w) => w.owner === owner).map((w) => ({ ...w.info }))
  }

  private end(w: Watch, why: string): void {
    if (!this.watches.delete(w.info.id)) return
    w.abort.abort()
    if (w.timer !== undefined) (this.d.clearTimer ?? clearTimeout)(w.timer as ReturnType<typeof setTimeout>)
    if (w.background) this.d.host.close(w.runTab)
    this.d.emit(w.owner, { id: w.info.id, tabId: w.info.tabId, at: this.now(), done: true, reason: why })
  }

  private async tick(w: Watch): Promise<void> {
    w.timer = undefined
    if (!this.watches.has(w.info.id)) return
    if (!this.d.host.get(w.info.tabId)) return this.end(w, 'the tab closed')
    const plan = await this.d.runner.analyze(w.runTab, [w.info.command], { readOnly: true })
    if (!plan) return this.end(w, w.background ? 'the background connection closed' : 'the tab closed')
    const sentAt = this.now()
    const r = await this.d.runner.run(w.runTab, plan.analysis, {
      source: 'watch',
      approved: false,
      readOnly: true,
      hostname: plan.hostname,
      note: `watch ${w.info.id.slice(0, 8)}, every ${w.info.intervalSec} s`,
      signal: w.abort.signal
    })
    if (!this.watches.has(w.info.id)) return
    w.info.runs++
    const at = this.now()
    if (r.status !== 'ok') {
      this.d.emit(w.owner, { id: w.info.id, tabId: w.info.tabId, at, status: r.status, reason: r.reason ?? r.status, run: w.info.runs })
      // A refusal or a failed connection does not get better by asking again.
      if (r.status === 'refused' || r.status === 'blocked' || r.status === 'cancelled') return this.end(w, r.reason ?? r.status)
    } else {
      const text = stripEcho(r.output, w.info.command).replace(/^(\s*\n)+/, '')
      // Clocks and uptimes are masked; counters and rates are not: a rising error counter is a change.
      const clean = normalizeOutput(text, { counters: true })
      const all = w.last === undefined ? [] : diffLines(w.last, clean)
      const ops = all.filter((o) => o.op !== 'same')
      // Lines of this read that are new since the last one, by index (normalising drops only trailing lines).
      const addedLines: number[] = []
      let line = 0
      for (const o of all) {
        if (o.op === 'add') addedLines.push(line)
        if (o.op !== 'del') line++
      }
      w.last = clean
      // Rates: counters are read somewhere between sending the command and the output ending; take the middle.
      const parsed = parseCounters(text)
      const sample = parsed ? { at: (sentAt + at) / 2, ...parsed } : undefined
      const rates = sample ? interfaceRates(w.counters, sample) : undefined
      const hint = sample ? undefined : ratesHint(w.info.command, text)
      w.counters = sample
      const output = text.length > MAX_OUTPUT ? text.slice(0, MAX_OUTPUT) + '\n…' : text
      this.d.emit(w.owner, {
        id: w.info.id,
        tabId: w.info.tabId,
        at,
        status: 'ok',
        run: w.info.runs,
        output,
        changed: ops.slice(0, MAX_CHANGED_LINES) as { op: 'add' | 'del'; text: string }[],
        changedCount: ops.length,
        addedLines: addedLines.slice(0, MAX_CHANGED_LINES),
        ...(rates ? { rates } : {}),
        ...(hint ? { ratesHint: hint } : {})
      })
      if (w.info.untilChange && ops.length) return this.end(w, 'the output changed')
    }
    if (w.info.runs >= MAX_RUNS || at - w.startedAt >= WATCH_MAX_MS) return this.end(w, 'the watch reached its limit (one hour); start it again to continue')
    w.timer = (this.d.setTimer ?? setTimeout)(() => void this.tick(w), w.info.intervalSec * 1000)
  }
}
