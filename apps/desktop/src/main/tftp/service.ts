/**
 * The TFTP server, main's side (docs/design/TFTP.md). Main decides everything (review B1, B2):
 * - a run starts only after main's own native confirmation, and only one exists at a time
 *   (a pending confirmation counts);
 * - the bind is found in a fresh os.networkInterfaces(), the folder is main's (picked with its own
 *   dialog, kept in memory only) and re-checked on every start, the macOS wildcard fallback needs a
 *   token main minted after it saw EACCES for that exact bind;
 * - the run's lifetime is enforced here too: a monotonic deadline, a wall-clock check on every tick
 *   and on resume, stop or wind-down on power and lock events, and kill then SIGKILL if the
 *   tftp-host does not exit.
 */
import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import type { NetworkInterfaceInfo } from 'node:os'
import { isAbsolute, join, parse, relative, resolve } from 'node:path'
import { canonicalIpv4, formatIpv4, parseIpv4 } from '@netaira/transports/src/tftp/addr.ts'
import { wireText } from '@netaira/transports/src/tftp/packet.ts'
import type { PolicyLocks } from '@shared/policy'
import {
  TFTP_EXTEND_MIN,
  TFTP_GRACE_MS,
  TFTP_MAX_TOTAL_MIN,
  type MainToTftpHost,
  type TftpDrops,
  type TftpFolderView,
  type TftpHostToMain,
  type TftpInterface,
  type TftpPeer,
  type TftpStartRequest,
  type TftpStartResult,
  type TftpStatus,
  type TftpTransferView
} from '@shared/tftp'
import { z } from 'zod'
import type { AuditEntry } from '../db/audit'
import { cleanupParts, listFolder, probeLinks, type FolderSpec } from '../../tftp-host/files'

/** One tftp-host process, as main drives it. */
export interface TftpHostHandle {
  post(m: MainToTftpHost): void
  onMessage(fn: (m: TftpHostToMain) => void): void
  onExit(fn: () => void): void
  /** SIGTERM on POSIX. */
  kill(): void
  /** SIGKILL. */
  forceKill(): void
}

export interface MainClock {
  /** Monotonic milliseconds. */
  now(): number
  /** Wall-clock milliseconds. */
  wall(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(h: unknown): void
}

export interface TftpDeps<W = unknown> {
  platform: NodeJS.Platform
  interfaces(): NodeJS.Dict<NetworkInterfaceInfo[]>
  /** The window owns the tab, and the tab's direct socket addresses. */
  ownsTab(tabId: string, wc: W): boolean
  peerOf(tabId: string): Promise<{ local: string | null; remote: string | null } | null>
  audit: { append(e: AuditEntry): void }
  locks(): PolicyLocks
  /** Main's native confirmation: true only when the user clicked the OK button. */
  confirm(wc: W, message: string, detail: string, ok: string): Promise<boolean>
  pickFolder(wc: W, defaultPath: string): Promise<string | null>
  spawn(env: Record<string, string>): TftpHostHandle
  env: NodeJS.ProcessEnv
  home: string
  userData: string
  /** Port 0 (an ephemeral port) is only for e2e in unpackaged builds. */
  allowPort0: boolean
  broadcast(status: TftpStatus): void
  /** A locked vault ends a run (it winds down), so a run can't start while it is locked. */
  vaultLocked(): boolean
  /** Whether the screen is locked right now (Linux has no lock-screen event). */
  screenLocked(): boolean
  clock: MainClock
}

const hostText = (max: number) => z.string().max(max)
const Drops = z.strictObject({
  packets: z.number().int().min(0),
  distinct: z.number().int().min(0),
  overflow: z.boolean(),
  sources: z.array(z.strictObject({ address: hostText(15), count: z.number().int().min(0) })).max(64)
})
const Dir = z.enum(['get', 'put'])
/** What main accepts from a tftp-host (shared/tftp.ts TftpHostToMain). Anything else is dropped. */
const HostMessage = z.discriminatedUnion('t', [
  z.strictObject({ t: z.literal('started'), port: z.number().int().min(1).max(65535) }),
  z.strictObject({ t: z.literal('bind-error'), code: z.enum(['EACCES', 'EADDRINUSE', 'EADDRNOTAVAIL', 'other']), message: hostText(400) }),
  z.strictObject({
    t: z.literal('transfer'),
    id: hostText(40),
    dir: Dir,
    client: hostText(15),
    file: hostText(512),
    bytes: z.number().int().min(0),
    total: z.number().int().min(0).optional(),
    state: z.enum(['running', 'done', 'error', 'cancelled', 'timeout']),
    blksize: z.number().int().min(8).max(65464),
    durationMs: z.number().min(0),
    error: hostText(400).optional(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/).optional()
  }),
  z.strictObject({ t: z.literal('refused'), client: hostText(15), dir: Dir, file: hostText(512), why: hostText(400) }),
  z.strictObject({ t: z.literal('drops'), drops: Drops, rateDrops: z.number().int().min(0) }),
  z.strictObject({ t: z.literal('winding-down'), reason: hostText(200) }),
  z.strictObject({ t: z.literal('folder-replaced') }),
  z.strictObject({ t: z.literal('stopped'), reason: hostText(200), drops: Drops, rateDrops: z.number().int().min(0) })
])

/** The tftp-host's environment: just enough to run, never a secret (review B9). */
export function tftpHostEnv(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, e2e: boolean): Record<string, string> {
  const keep = ['PATH', 'LANG', ...(platform === 'win32' ? ['SystemRoot', 'SYSTEMDRIVE', 'WINDIR', 'TEMP', 'TMP'] : [])]
  const out: Record<string, string> = {}
  for (const k of keep) {
    const v = env[k] ?? Object.entries(env).find(([n]) => n.toUpperCase() === k.toUpperCase())?.[1]
    if (v !== undefined) out[k] = v
  }
  if (e2e && env['NETAIRA_E2E']) out['NETAIRA_E2E'] = env['NETAIRA_E2E']
  return out
}

const sameish = (a: string, b: string, platform: NodeJS.Platform) => (platform === 'linux' ? a === b : a.toLowerCase() === b.toLowerCase())

/** Is `child` inside `parent` (or equal to it)? */
function within(parent: string, child: string, platform: NodeJS.Platform): boolean {
  const p = platform === 'linux' ? parent : parent.toLowerCase()
  const c = platform === 'linux' ? child : child.toLowerCase()
  const r = relative(p, c)
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** The real path (links in every component resolved), or the resolved path when it doesn't exist. */
async function real(p: string): Promise<string> {
  return fs.realpath(resolve(p)).catch(() => resolve(p))
}

const MISSING = 'The folder does not exist.'

/**
 * § 6.1: the folder refusals, re-run on every start. Every comparison is on real paths (an ancestor
 * that is a link can't disguise home or Netaira's data), and home and the data folder are also
 * compared by identity. Returns the real path, pinned by its identity, or why not.
 */
export async function checkFolder(path: string, o: { home: string; userData: string; platform: NodeJS.Platform }): Promise<{ spec: FolderSpec } | { refusal: string }> {
  if (!isAbsolute(path)) return { refusal: 'The folder must be an absolute path.' }
  const st = await fs.lstat(resolve(path), { bigint: true }).catch(() => null)
  if (!st) return { refusal: MISSING }
  if (st.isSymbolicLink()) return { refusal: 'The folder is a link. Choose the folder it points to.' }
  if (!st.isDirectory()) return { refusal: 'That is not a folder.' }
  if (st.ino === 0n) return { refusal: "This kind of drive can't be served (no file identity)." }
  const p = await real(path)
  if (p === parse(p).root) return { refusal: 'Choose a folder, not the root of a drive.' }
  const [home, data] = await Promise.all([real(o.home), real(o.userData)])
  const same = async (other: string) => {
    const x = await fs.stat(other, { bigint: true }).catch(() => null)
    return !!x && x.dev === st.dev && x.ino === st.ino
  }
  if (sameish(p, home, o.platform) || (await same(home))) return { refusal: 'Choose a folder, not your home folder.' }
  if (within(data, p, o.platform) || within(p, data, o.platform) || (await same(data))) return { refusal: "Netaira's own data folder can't be served." }
  // The real path must still be the folder that was checked (nothing swapped in between).
  const again = await fs.lstat(p, { bigint: true }).catch(() => null)
  if (!again || again.dev !== st.dev || again.ino !== st.ino) return { refusal: 'The folder changed while it was being checked. Try again.' }
  return { spec: { path: p, dev: String(st.dev), ino: String(st.ino) } }
}

interface Run {
  host: TftpHostHandle
  address: string
  port: number
  wildcard: boolean
  folder: string
  allow: string[]
  receive: boolean
  totalMin: number
  /** Monotonic start, and the deadline relative to it. */
  started: number
  deadline: number
  wallStart: number
  state: 'starting' | 'running' | 'winding-down'
  graceEnd: number | null
  transfers: Map<string, TftpTransferView>
  drops: TftpDrops
  rateDrops: number
  refusedRows: number
  refusedMore: number
  /** Transfer rows written, and the rest counted into the stop row. */
  transferRows: number
  transfersMore: number
  /** A lock arrived while the host was still starting: wind down as soon as it has. */
  pendingWindDown: string | null
  /** stop() has run: the host was asked to stop and its kill is scheduled. */
  stopping: boolean
  /** Wall-clock time the wind-down began (the grace is measured from it). */
  windWall: number | null
  done: number
  quiet: boolean
  stopReason: string | null
  exited: boolean
  timers: unknown[]
  /** Main's own backstop kill at deadline + grace + 5 s, moved by every extension. */
  backstop: unknown
}

const NO_DROPS: TftpDrops = { packets: 0, distinct: 0, overflow: false, sources: [] }
const MAX_REFUSED_ROWS = 50
const MAX_TRANSFER_ROWS = 200
const TICK_MS = 5000
const PING_MS = 2000
const KILL_AFTER_MS = 3000
const SIGKILL_AFTER_MS = 2000
/** Slack for the wall-clock check (timers drift a little). */
const WALL_SLACK_MS = 15_000

export class TftpService<W = unknown> {
  private folderPath: string | null = null
  private run: Run | null = null
  /** A start is between its first check and the end of the confirmation (review B1: one at a time). */
  private pending = false
  private token: { value: string; address: string; port: number; expires: number } | null = null
  private lastStop: string | undefined

  constructor(private readonly d: TftpDeps<W>) {}

  // ------------------------------------------------------------------ queries

  interfaces(): TftpInterface[] {
    const out: TftpInterface[] = []
    for (const [iface, list] of Object.entries(this.d.interfaces())) {
      for (const a of list ?? []) {
        if (a.family !== 'IPv4' || parseIpv4(a.address) === null) continue
        out.push({ iface, address: a.address, cidr: a.cidr ?? null, loopback: a.internal })
      }
    }
    return out.sort((a, b) => Number(a.loopback) - Number(b.loopback))
  }

  async peer(tabId: string, wc: W): Promise<TftpPeer | null> {
    if (!this.d.ownsTab(tabId, wc)) return null
    const p = await this.d.peerOf(tabId).catch(() => null)
    if (!p) return null
    const v4 = (s: string | null) => {
      const n = s ? canonicalIpv4(s) : null
      return n === null ? null : formatIpv4(n)
    }
    return { local: v4(p.local), remote: v4(p.remote) }
  }

  private defaultFolder(): string {
    return join(this.d.home, 'Netaira TFTP')
  }

  /** The folder, checked and (unless `list` is false) listed. On Windows the listing asks PowerShell, which can be slow. */
  async folder(list = true): Promise<TftpFolderView> {
    const path = this.folderPath ?? this.defaultFolder()
    const checked = await checkFolder(path, this.d)
    if ('refusal' in checked) return { path, files: [], skipped: 0, refusal: this.folderPath ? checked.refusal : checked.refusal === MISSING ? 'This folder does not exist yet. Create it, or choose another.' : checked.refusal }
    if (!list) return { path: checked.spec.path, files: [], skipped: 0, refusal: null, reading: true }
    try {
      const l = await listFolder(checked.spec.path, { platform: this.d.platform })
      if (l.unknownHidden) return { path: checked.spec.path, files: [], skipped: 0, refusal: "Windows didn't say in time which files are hidden, so nothing is served yet.", retry: true }
      const files = [...l.entries].map(([name, e]) => ({ name, size: Number(e.size) })).sort((a, b) => a.name.localeCompare(b.name))
      return { path: checked.spec.path, files, skipped: l.skipped, refusal: null }
    } catch {
      return { path, files: [], skipped: 0, refusal: "The folder can't be read." }
    }
  }

  async chooseFolder(wc: W): Promise<TftpFolderView> {
    const def = this.defaultFolder()
    if (!this.folderPath) await fs.mkdir(def, { recursive: true, mode: 0o700 }).catch(() => {})
    const picked = await this.d.pickFolder(wc, this.folderPath ?? def)
    if (picked) this.folderPath = picked
    else if (!this.folderPath) this.folderPath = def
    // The path shows at once; the renderer asks folder() for the files (slow on Windows).
    return this.folder(false)
  }

  status(): TftpStatus {
    const r = this.run
    if (!r) return { state: 'idle', lastStop: this.lastStop }
    const now = this.d.clock.now()
    const remainingMs = Math.max(0, Math.round((r.state === 'winding-down' && r.graceEnd !== null ? r.graceEnd : r.started + r.deadline) - now))
    return {
      state: r.state,
      address: r.address,
      port: r.port,
      wildcard: r.wildcard,
      folder: r.folder,
      allow: r.allow,
      receive: r.receive,
      remainingMs,
      totalMinutes: r.totalMin,
      canExtend: r.state === 'running' && r.totalMin + TFTP_EXTEND_MIN <= TFTP_MAX_TOTAL_MIN,
      transfers: [...r.transfers.values()].slice(-50),
      drops: r.drops,
      quiet: r.quiet
    }
  }

  get running(): boolean {
    return this.run !== null
  }

  // ------------------------------------------------------------------ start

  async start(req: TftpStartRequest, wc: W): Promise<TftpStartResult> {
    if (this.d.locks().tftpDisabled) return { ok: false, code: 'refused', error: 'The TFTP server is turned off by your team policy.' }
    if (this.run || this.pending) return { ok: false, code: 'refused', error: 'A TFTP server is already running.' }
    if (this.d.vaultLocked()) return { ok: false, code: 'refused', error: 'Unlock the vault first: a locked vault ends the TFTP server.' }
    this.pending = true
    try {
      return await this.startChecked(req, wc)
    } finally {
      this.pending = false
    }
  }

  private async startChecked(req: TftpStartRequest, wc: W): Promise<TftpStartResult> {
    const refuse = (error: string): TftpStartResult => ({ ok: false, code: 'refused', error })
    if (req.receive && this.d.locks().tftpReceiveDisabled) return refuse('Receiving files is turned off by your team policy.')
    // The bind: exactly an IPv4 address this machine has right now, on that interface.
    const iface = this.interfaces().find((i) => i.iface === req.iface && i.address === req.address)
    if (!iface) return refuse('That address is not on this computer any more. Choose another.')
    if (req.port === 0 && !this.d.allowPort0) return refuse('Choose a port from 1 to 65535.')
    // The macOS wildcard fallback (review B2, OP2): only with the token main minted for this bind.
    let wildcard = false
    if (req.wildcardToken !== undefined) {
      const t = this.token
      this.token = null
      const valid = !!t && t.value === req.wildcardToken && t.address === req.address && t.port === req.port && this.d.clock.now() < t.expires
      if (!valid || this.d.platform !== 'darwin' || req.port >= 1024 || req.port === 0) return refuse('Listening on all addresses is only offered on macOS, right after port 69 was refused.')
      if (req.receive) return refuse('Receiving is turned off when listening on all addresses.')
      wildcard = true
    }
    const allow = [...new Set(req.allow.map((a) => formatIpv4(parseIpv4(a)!)))]
    if (!allow.length) return refuse('Add the address of at least one device.')
    // The folder: main's own, checked again now (review B2).
    if (!this.folderPath) return refuse('Choose a folder to serve.')
    const checked = await checkFolder(this.folderPath, this.d)
    if ('refusal' in checked) return refuse(checked.refusal)
    const folder = checked.spec
    let served = 0
    try {
      served = (await listFolder(folder.path, { platform: this.d.platform })).entries.size
    } catch {
      return refuse("The folder can't be read.")
    }
    if (req.receive) {
      // Only when receiving (review B5): uploads commit with link(), which must refuse to replace.
      if (!(await probeLinks(folder.path))) return refuse("This folder's drive can't receive files safely (FAT, exFAT and many network shares). Choose a folder on a local disk, or turn receiving off.")
      await cleanupParts(folder.path)
    }
    // The native confirmation (review B1): nothing starts without it.
    const where = wildcard ? `all network interfaces, port ${req.port}` : `${req.address}:${req.port}`
    const detail = [
      `Folder: ${folder.path}`,
      `Files served: ${served}`,
      `Devices allowed: ${allow.join(', ')}`,
      `Receiving files: ${req.receive ? 'on (new files only, up to 256 MB each)' : 'off'}`,
      `Stops after: ${req.minutes} minutes`,
      ...(wildcard ? ['macOS only allows port 69 on all network interfaces. Only the allowed devices are answered.'] : [])
    ].join('\n')
    if (!(await this.d.confirm(wc, `Start a TFTP server on ${where}?`, detail, 'Start server'))) return { ok: false, code: 'cancelled', error: 'Cancelled.' }
    // The policy may have changed while the box was open? It can't (loaded once), but check again anyway.
    if (this.d.locks().tftpDisabled) return refuse('The TFTP server is turned off by your team policy.')
    return this.spawnRun({ address: req.address, port: req.port, wildcard, allow, folder, receive: req.receive, minutes: req.minutes })
  }

  private spawnRun(o: { address: string; port: number; wildcard: boolean; allow: string[]; folder: FolderSpec; receive: boolean; minutes: number }): Promise<TftpStartResult> {
    const c = this.d.clock
    const host = this.d.spawn(tftpHostEnv(this.d.env, this.d.platform, this.d.allowPort0))
    const run: Run = {
      host,
      address: o.address,
      port: o.port,
      wildcard: o.wildcard,
      folder: o.folder.path,
      allow: o.allow,
      receive: o.receive,
      totalMin: o.minutes,
      started: c.now(),
      deadline: o.minutes * 60_000,
      wallStart: c.wall(),
      state: 'starting',
      graceEnd: null,
      transfers: new Map(),
      drops: NO_DROPS,
      rateDrops: 0,
      refusedRows: 0,
      refusedMore: 0,
      transferRows: 0,
      transfersMore: 0,
      pendingWindDown: null,
      stopping: false,
      windWall: null,
      done: 0,
      quiet: true,
      stopReason: null,
      exited: false,
      timers: [],
      backstop: null
    }
    this.run = run
    return new Promise<TftpStartResult>((resolveStart) => {
      let settled = false
      const settle = (r: TftpStartResult) => {
        if (settled) return
        settled = true
        resolveStart(r)
      }
      host.onExit(() => {
        run.exited = true
        if (!settled) settle({ ok: false, code: 'other', error: 'The TFTP server process ended before it started.' })
        this.ended(run)
      })
      host.onMessage((raw) => {
        // The host is ours, but a malformed message must never throw here: drop it.
        const parsed = HostMessage.safeParse(raw)
        if (!parsed.success) return
        const m = parsed.data as TftpHostToMain
        if (m.t === 'started') {
          if (run.state !== 'starting') return
          run.port = m.port
          run.state = 'running'
          this.auditServer(run, `tftp start ${run.wildcard ? '0.0.0.0' : run.address}:${run.port}`, 'executed', this.describe(run))
          this.armTimers(run)
          this.publish()
          settle({ ok: true })
          // A lock that arrived while starting is not lost.
          if (run.pendingWindDown !== null) this.windDown(run.pendingWindDown)
        } else if (m.t === 'bind-error') {
          const r: TftpStartResult = { ok: false, code: m.code, error: bindMessage(m.code, o.port, this.d.platform) }
          this.auditServer(run, `tftp start ${o.address}:${o.port}`, 'error', `${bindMessage(m.code, o.port, this.d.platform)} ${this.describe(run)}`)
          // macOS refuses a specific address below 1024: offer the wildcard bind, once, for this bind.
          if (m.code === 'EACCES' && this.d.platform === 'darwin' && o.port > 0 && o.port < 1024 && !o.wildcard) {
            this.token = { value: randomBytes(16).toString('hex'), address: o.address, port: o.port, expires: c.now() + 2 * 60_000 }
            r.wildcardToken = this.token.value
          }
          run.stopReason = 'bind failed'
          settle(r)
          this.kill(run)
        } else this.onEvent(run, m)
      })
      host.post({
        t: 'start',
        bind: o.address,
        port: o.port,
        wildcard: o.wildcard,
        allow: o.allow,
        folder: o.folder,
        receive: o.receive,
        durationMs: run.deadline,
        graceMs: TFTP_GRACE_MS
      })
      run.timers.push(
        c.setTimeout(() => {
          if (settled) return
          settle({ ok: false, code: 'other', error: 'The TFTP server did not start.' })
          run.stopReason = 'did not start'
          this.kill(run)
        }, 15_000)
      )
    })
  }

  private describe(r: Run): string {
    return [
      `serve on, receive ${r.receive ? 'on' : 'off'}`,
      `folder ${r.folder}`,
      `allow ${r.allow.join(', ')}`,
      `${r.totalMin} min`,
      ...(r.wildcard ? ['all interfaces (macOS port 69)'] : [])
    ].join('; ')
  }

  // ------------------------------------------------------------------ lifetime

  private armTimers(run: Run): void {
    const c = this.d.clock
    const ping = () => {
      if (this.run !== run) return
      run.host.post({ t: 'ping' })
      run.timers.push(c.setTimeout(ping, PING_MS))
    }
    run.timers.push(c.setTimeout(ping, PING_MS))
    const tick = () => {
      if (this.run !== run) return
      this.check('tick')
      if (this.run === run) {
        this.publish()
        run.timers.push(c.setTimeout(tick, TICK_MS))
      }
    }
    run.timers.push(c.setTimeout(tick, TICK_MS))
    this.armBackstop(run)
  }

  /** Main's own backstop: whatever the host does, the run ends by deadline + grace + 5 s. */
  private armBackstop(run: Run): void {
    const c = this.d.clock
    if (run.backstop !== null) c.clearTimeout(run.backstop)
    // While running there is no grace: the host winds down at the deadline and main then re-arms
    // this to the grace (winding-down); a host that never says so is stopped just after the deadline.
    run.backstop = c.setTimeout(() => this.stop('time limit'), Math.max(0, run.started + run.deadline + WALL_SLACK_MS - c.now()))
  }

  /**
   * The checks of every tick and of a resume: wall time beyond the time box (or the grace, once winding down)
   * (a suspend main never heard about, a monotonic clock that paused), a locked screen.
   */
  check(why: 'tick' | 'resume'): void {
    const r = this.run
    if (!r) return
    const wall = this.d.clock.wall()
    const wallElapsed = wall - r.wallStart
    // The grace counts only once winding down: while running, the time box is the limit.
    const over = r.windWall !== null ? wall - r.windWall > TFTP_GRACE_MS + WALL_SLACK_MS : wallElapsed > r.totalMin * 60_000 + WALL_SLACK_MS
    if (wallElapsed < -WALL_SLACK_MS) return void this.stop('the clock jumped')
    if (over) {
      // Main's monotonic clock agrees: just the limit. Otherwise a suspend or a paused clock.
      const mono = r.windWall !== null ? this.d.clock.now() - (r.graceEnd ?? 0) > WALL_SLACK_MS : this.d.clock.now() - r.started > r.deadline + WALL_SLACK_MS
      return void this.stop(mono ? 'time limit' : 'the clock jumped')
    }
    if (why === 'tick' && r.state === 'running' && this.d.screenLocked()) this.windDown('screen locked')
  }

  windDown(reason: string): void {
    const r = this.run
    if (!r) return
    if (r.state === 'starting') {
      r.pendingWindDown ??= reason
      return
    }
    if (r.state !== 'running') return
    r.host.post({ t: 'wind-down', reason })
  }

  /** Stop now: ask the host, then kill it if it has not exited (and SIGKILL after that). */
  stop(reason: string): void {
    const r = this.run
    if (!r) return
    if (r.stopReason === null) r.stopReason = reason
    // Once: later stops (every tick past the limit, a lock, quit) must not stack more kills.
    if (r.stopping) return
    r.stopping = true
    if (r.state === 'starting') return this.kill(r)
    r.host.post({ t: 'stop', reason })
    this.kill(r, KILL_AFTER_MS)
  }

  /** Kill after `after` ms unless it exited, then SIGKILL 2 s later (review B7). */
  private kill(r: Run, after = 0): void {
    const c = this.d.clock
    const hard = () => {
      if (!r.exited) r.host.forceKill()
    }
    const soft = () => {
      if (r.exited) return
      r.host.kill()
      r.timers.push(c.setTimeout(hard, SIGKILL_AFTER_MS))
    }
    if (after) r.timers.push(c.setTimeout(soft, after))
    else soft()
  }

  extend(): { ok: boolean; error?: string } {
    const r = this.run
    if (!r || r.state !== 'running') return { ok: false, error: 'No TFTP server is running.' }
    if (r.totalMin + TFTP_EXTEND_MIN > TFTP_MAX_TOTAL_MIN) return { ok: false, error: `A TFTP server runs for ${TFTP_MAX_TOTAL_MIN} minutes at most.` }
    r.totalMin += TFTP_EXTEND_MIN
    r.deadline += TFTP_EXTEND_MIN * 60_000
    // The host gets the remaining duration, never a time of day (review B7).
    r.host.post({ t: 'extend', durationMs: Math.max(1, Math.round(r.started + r.deadline - this.d.clock.now())) })
    this.armBackstop(r)
    this.auditServer(r, 'tftp extend', 'executed', `${r.totalMin} min in total`)
    this.publish()
    return { ok: true }
  }

  private ended(r: Run): void {
    if (this.run !== r) return
    for (const t of r.timers) this.d.clock.clearTimeout(t)
    if (r.backstop !== null) this.d.clock.clearTimeout(r.backstop)
    this.run = null
    if (r.state !== 'starting') {
      const reason = r.stopReason ?? 'the server process ended unexpectedly'
      const firstFive = r.drops.sources.slice(0, 5).map((s) => `${s.address} (${s.count})`).join(', ')
      const parts = [
        reason,
        `${r.done} transfer${r.done === 1 ? '' : 's'}`,
        ...(r.drops.packets ? [`dropped ${r.drops.packets} packets from ${r.drops.distinct}${r.drops.overflow ? '+' : ''} addresses${firstFive ? ` (${firstFive})` : ''}`] : []),
        ...(r.rateDrops ? [`${r.rateDrops} over the rate limit`] : []),
        ...(r.refusedMore ? [`refused ${r.refusedMore} more requests`] : []),
        ...(r.transfersMore ? [`${r.transfersMore} more transfers not logged one by one`] : [])
      ]
      this.auditServer(r, 'tftp stop', r.stopReason === null ? 'error' : 'executed', parts.join('; '))
      this.lastStop = reason
    }
    this.publish()
  }

  // ------------------------------------------------------------------ host events

  private onEvent(r: Run, m: TftpHostToMain): void {
    switch (m.t) {
      case 'transfer': {
        r.quiet = false
        const view: TftpTransferView = { id: m.id.slice(0, 40), dir: m.dir, client: wireText(m.client, 15), file: wireText(m.file, 128), bytes: m.bytes, total: m.total, state: m.state, error: m.error === undefined ? undefined : wireText(m.error, 160) }
        r.transfers.delete(view.id)
        r.transfers.set(view.id, view)
        while (r.transfers.size > 200) r.transfers.delete(r.transfers.keys().next().value!)
        if (m.state !== 'running') {
          if (m.state === 'done') r.done++
          if (r.transferRows >= MAX_TRANSFER_ROWS) {
            r.transfersMore++
            return this.publish()
          }
          r.transferRows++
          this.d.audit.append({
            sessionId: null,
            sessionName: 'TFTP server',
            host: view.client,
            source: 'tftp',
            command: `tftp ${m.dir} ${view.file}`,
            kind: m.dir === 'get' ? 'read' : 'write',
            decision: m.state === 'done' ? 'executed' : m.state,
            reason: m.state === 'done' ? `sha256 ${m.sha256 ?? '?'}; blksize ${m.blksize}` : (view.error ?? m.state),
            approver: 'user',
            durationMs: Math.round(m.durationMs),
            bytes: m.bytes,
            redactions: null
          })
        }
        return this.publish()
      }
      case 'refused':
        r.quiet = false
        if (r.refusedRows >= MAX_REFUSED_ROWS) {
          r.refusedMore++
          return
        }
        r.refusedRows++
        this.d.audit.append({
          sessionId: null,
          sessionName: 'TFTP server',
          host: wireText(m.client, 15),
          source: 'tftp',
          command: `tftp ${m.dir} ${wireText(m.file, 128)}`,
          kind: m.dir === 'get' ? 'read' : 'write',
          decision: 'refused',
          reason: wireText(m.why, 120),
          approver: null,
          durationMs: null,
          bytes: null,
          redactions: null
        })
        return
      case 'drops':
        r.drops = m.drops
        r.rateDrops = m.rateDrops
        return this.publish()
      case 'winding-down':
        if (r.state === 'winding-down') return
        r.state = 'winding-down'
        r.graceEnd = this.d.clock.now() + TFTP_GRACE_MS
        r.windWall = this.d.clock.wall()
        // The backstop follows: grace from now, not from the original deadline (an early lock).
        if (r.backstop !== null) this.d.clock.clearTimeout(r.backstop)
        r.backstop = this.d.clock.setTimeout(() => this.stop(`${m.reason}; grace period over`), TFTP_GRACE_MS + 5000)
        if (r.stopReason === null) r.stopReason = m.reason
        return this.publish()
      case 'folder-replaced':
        r.stopReason = 'the folder was replaced'
        return
      case 'stopped':
        r.drops = m.drops
        r.rateDrops = m.rateDrops
        if (r.stopReason === null) r.stopReason = m.reason
        return
    }
  }

  private auditServer(r: Run, command: string, decision: AuditEntry['decision'], reason: string): void {
    this.d.audit.append({
      sessionId: null,
      sessionName: 'TFTP server',
      host: r.wildcard ? '0.0.0.0' : r.address,
      source: 'tftp',
      command,
      kind: 'server',
      decision,
      reason,
      approver: 'user',
      durationMs: null,
      bytes: null,
      redactions: null
    })
  }

  private publish(): void {
    this.d.broadcast(this.status())
  }
}

export function bindMessage(code: string, port: number, platform: NodeJS.Platform): string {
  if (code === 'EACCES') {
    if (platform === 'linux') return `Linux only lets privileged programs use port ${port}.`
    if (platform === 'darwin') return `macOS refused port ${port} on this address.`
    return `Port ${port} was refused on this address.`
  }
  if (code === 'EADDRINUSE') return `Another program is using port ${port} on this address (another TFTP server?).`
  if (code === 'EADDRNOTAVAIL') return 'That address is not on this computer any more.'
  return `The TFTP server could not listen on port ${port}.`
}
