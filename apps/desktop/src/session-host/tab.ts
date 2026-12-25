import type { Transport } from '@netaira/transports'
import { Forwards, SshTransport, TransportError } from '@netaira/transports'
import { StringDecoder } from 'node:string_decoder'
import { startsOnConnect, type ForwardSpec, type ForwardStatus } from '@shared/files'
import type { HostToMain, ModemResult, ModemSpec, OpenSpec, PortToHost, PortToRenderer } from '@shared/host-protocol'
import type { ConnState, SessionVitals, TabInfo } from '@shared/types'
import { cleanTerminalText, promptState } from '@shared/cli'
import { clampPace, isPaced, type PaceConfig } from '@shared/paste-pace'
import { PastePacer } from './pacer'
import type { ExecTarget } from './executor'
import { TabFiles } from './files'
import { SessionLogger } from './logger'
import { TabModem } from './modem'
import { SERIAL_DEFAULTS } from '@shared/types'
import { elapsed } from '@shared/time'

const TAIL_CHARS = 16 * 1024
const FIRST_OUTPUT_CHARS = 4096
const BACKOFF = [2, 4, 8, 15, 30, 30, 30, 60, 60, 60]
/**
 * Flow control: pause the device when the renderer is this far behind, resume below LOW. The window
 * is acknowledged about once a frame, so it is also the speed limit of a flood: 512 KB held every one
 * at 30 MB/s. More than this gains nothing, and typing beside a flood does not feel it: hidden tabs
 * have their own limit (renderer lib/output-feed).
 */
const HIGH = 1024 * 1024
const LOW = 512 * 1024
/** Output queued while no renderer port is attached (before attach, or while a window reloads). */
const MAX_QUEUE = 2 * 1024 * 1024
/** Largest single output message to the renderer. */
const MAX_MSG = 32 * 1024
/** Output is coalesced into batches this long; the first chunk after a quiet spell goes at once. */
const BATCH_MS = 8
/** A notice waits this long after the device's last output before it is written mid-line. */
const NOTICE_QUIET_MS = 150
/** An error's message without serialport's own "Error: " prefix. */
const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error:\s*/, '')
/** Keys typed while a paced paste runs are held (and sent after it) up to this many characters. */
const MAX_HELD = 4096
/** A folded capture that returned without the prompt back (timeout, cap) unfolds after this long at most. */
const FOLD_MAX_MS = 30_000

/** The one line a folded backup capture leaves in the terminal (review F20). */
export function foldSummary(r: { status: string; output: string } | undefined): string {
  if (!r || r.status !== 'ok') return `Running config not captured for backup (${r?.status ?? 'error'})`
  const text = cleanTerminalText(r.output).replace(/\r/g, '').replace(/^\n+|\n+$/g, '')
  const n = text ? text.split('\n').length : 0
  return `Running config captured for backup (${n} ${n === 1 ? 'line' : 'lines'})`
}

// Bright black, not SGR 2: xterm asks only half the minimum contrast of dim text, 3:1 on our themes.
const NOTE = (s: string) => `\r\n\x1b[90m[netaira] ${s}\x1b[0m\r\n`

/** Port-like object (Electron's MessagePortMain in the host, a fake in tests). */
export interface TabPort {
  postMessage(msg: PortToRenderer): void
  on(event: 'message', fn: (e: { data: PortToHost }) => void): void
  start(): void
  close(): void
}

export interface TabHooks {
  state(info: TabInfo): void
  makeTransport(spec: OpenSpec, password: string | undefined, notice: (text: string) => void): Transport
  /** Messages for main from this tab's file transfers and forwards (absent in tests that don't need them). */
  post?(m: HostToMain): void
  /**
   * Fresh credentials from main for a tab whose password comes from 1Password (AuthSpec.transient),
   * put into `spec` in place. Resolves with why it failed, or null.
   */
  refreshAuth?(spec: OpenSpec): Promise<string | null>
}

/** Whether any password of the tab (target or jump host) was read from 1Password for one attempt only. */
const hasTransient = (spec: OpenSpec): boolean => !!spec.auth.transient || !!spec.jump?.some((j) => j.auth.transient)

/**
 * One terminal tab inside the session host: a transport, its output stream, logging,
 * reconnects, flow control, and the input lock used by the agent executor.
 */
export class HostTab implements ExecTarget {
  state: ConnState = 'connecting'
  detail?: string
  tail = ''
  lock: ExecTarget['lock'] = null
  private transport: Transport | null = null
  private logger: SessionLogger | null = null
  private decoder = new StringDecoder('utf8')
  private taps = new Set<(t: string) => void>()
  private port: TabPort | null = null
  private queue: string[] = []
  private queued = 0
  private batch = ''
  private flushTimer: NodeJS.Timeout | null = null
  private lastFlush = 0
  private unacked = 0
  private paused = false
  private retry = 0
  private retryTimer: NodeJS.Timeout | null = null
  /**
   * When the link was lost, while Netaira reconnects on its own (G7). The terminal says
   * "Connection lost. Reconnecting…" once when it starts and "Reconnected after 9s" once when it
   * ends; each failed attempt and the routine sign-in lines in between go to the session log only.
   */
  private outageAt: number | null = null
  private disposed = false
  private logFailed = false
  private lastUserInput = 0
  private lastOutput = 0
  /** The first output after connecting (login banner, MOTD, first prompt), for auto-detect. */
  private firstOutput = ''
  private cols: number
  private rows: number
  /** SFTP/SCP on this tab's connection (SSH only). */
  readonly files: TabFiles | null
  /** Port forwards: they outlive reconnects (listeners stay bound, remote ones are re-requested). */
  readonly forwards: Forwards | null
  /** Saved forwards that start on connect were started (only once: later connects re-attach). */
  private savedStarted = false
  /** Forward notices held while the agent owns the terminal (they would land in its command output). */
  private heldNotices: string[] = []
  /**
   * Does the device echo typed characters (review E3, no-echo fallback)? Learned from the user's own
   * keystrokes at a prompt, Telnet echo negotiation and the executor's own echo checks; undefined
   * until known.
   */
  private echo: boolean | undefined
  private echoMisses = 0
  private echoProbe: { started: number; text: string; timer: NodeJS.Timeout } | null = null
  /** Text Netaira typed and could not confirm erased (the line may hold it), until the user clears the line. */
  private unsentText: string | null = null
  /** An XMODEM/YMODEM transfer owns the connection (session-host/modem.ts). */
  private modem: TabModem | null = null
  /** Paste pacing (Settings, or a session/folder override); main updates it live. */
  private pace: PaceConfig
  /** The paced paste running now, if any (multi-line pastes only, see pacer.ts). */
  private readonly pacer = new PastePacer({
    write: (d) => this.deviceWrite(d),
    atPrompt: () => {
      const p = promptState(this.line, this.spec.session.platform)
      return p.mode !== 'unknown' && !p.pending.trim()
    },
    progress: (p) => {
      this.port?.postMessage({ t: 'paste', ...p })
      if (p.failed && !this.disposed && this.connected) this.notice(`Paste stopped at line ${p.failed.line} (${p.failed.text}): ${p.failed.error} ${p.sent} of ${p.total} lines sent.`)
      else if (p.cancelled && !this.disposed && this.connected) this.notice(`Paste stopped: ${p.sent} of ${p.total} lines sent.`)
      if (p.done) this.releaseHeld()
    }
  })
  /** Keys the user typed during a paced paste, sent once it ends (Ctrl-C excepted: it cancels). */
  private held = ''
  /** Spec credentials from 1Password are still the ones main read for the current attempt. */
  private authFresh = true

  constructor(
    readonly spec: OpenSpec,
    private readonly hooks: TabHooks
  ) {
    this.cols = spec.cols
    this.rows = spec.rows
    this.pace = clampPace(spec.settings.pace)
    const ssh = spec.session.protocol === 'ssh'
    const post = (m: HostToMain) => hooks.post?.(m)
    this.files = ssh ? new TabFiles({ ssh: () => this.ssh() }, post) : null
    // A background connection has no window and nobody to see a listener: no forwards at all.
    this.forwards = ssh && !spec.background ? new Forwards() : null
    this.forwards?.on('change', (list: ForwardStatus[]) => post({ t: 'fwd-state', tabId: this.tabId, forwards: list }))
    this.forwards?.on('notice', (text: string) => this.notice(text))
  }

  /** The direct socket's addresses (SSH without a jump host, Telnet, raw TCP), when connected. */
  peer(): { local: string | null; remote: string | null } | null {
    if (this.state !== 'connected') return null
    return this.transport?.peerAddresses?.() ?? null
  }

  /** The live SSH connection, for files and forwards. */
  ssh(): SshTransport | null {
    return this.transport instanceof SshTransport && this.state === 'connected' ? this.transport : null
  }

  /**
   * A status line for the terminal. Held while the agent runs a command (it would land in the
   * command's output) and while the device is mid-line and still sending (it would split that
   * line); written once the line is quiet, or after 3 s regardless.
   */
  private notice(text: string): void {
    const ready = () => !this.lock && (!this.line || Date.now() - this.lastData >= NOTICE_QUIET_MS)
    if (ready() && !this.heldNotices.length) return this.output(this.above(text))
    this.heldNotices.push(text)
    if (this.heldNotices.length > 1) return
    const since = Date.now()
    const flush = () => {
      if (this.disposed) return void this.heldNotices.splice(0)
      if (this.lock || (!ready() && Date.now() - since < 3000)) return void setTimeout(flush, NOTICE_QUIET_MS)
      for (const n of this.heldNotices.splice(0)) this.output(this.above(n))
    }
    setTimeout(flush, NOTICE_QUIET_MS)
  }

  /** A status line from main (a folded batch of device-panel reads, G12), written like a notice. */
  note(text: string): void {
    if (this.disposed || this.state !== 'connected') return
    this.notice(text)
  }

  /** When the device last sent output. */
  private lastData = 0
  private vitals: SessionVitals = { steps: [] }
  private sampleTimer?: NodeJS.Timeout

  private publishVitals(): void {
    clearTimeout(this.sampleTimer)
    this.sampleTimer = undefined
    this.port?.postMessage({ t: 'vitals', sample: { ...this.vitals } })
  }

  private activity(direction: 'rxAt' | 'txAt'): void {
    this.vitals[direction] = Date.now()
    if (this.port && !this.sampleTimer) this.sampleTimer = setTimeout(() => this.publishVitals(), 250)
  }

  /**
   * A status line written above the device's current line: when the cursor sits on a prompt
   * ("router#"), the notice goes on its own line and the prompt is drawn again after it, so the
   * user keeps typing where they were.
   */
  private above(text: string): string {
    if (!this.line) return NOTE(text)
    return `\r\x1b[2K\x1b[90m[netaira] ${text}\x1b[0m\r\n${this.line}`
  }

  /**
   * A transport status line while connecting. During an automatic reconnect the routine ones
   * ("authenticated with password", "via jump1") were already shown for the first connection: they
   * go to the log only, so the outage stays one line in, one line out. Anything else is shown.
   */
  private notice2(text: string): void {
    if (this.outageAt !== null && /^(?:[^:]{1,80}: )?(?:authenticated with |via )/i.test(text)) this.logger?.note(text)
    else this.output(NOTE(text))
  }

  /** The device output after its last line break (a prompt, a half-typed command), capped. */
  private line = ''

  /**
   * Forwards saved on the session that start on connect. Decision: only a listener bound to a
   * loopback literal or `localhost` starts by itself. Any other bind (a wildcard in any spelling:
   * `0.0.0.0`, `0`, `0x0`, `::0`, `*`, empty; a LAN address; a name) exposes a port to the
   * network, so it is started by hand, wherever the session came from (an imported or synced file
   * included). A background connection starts none.
   */
  savedForwards(): ForwardSpec[] {
    if (this.spec.background) return []
    return (this.spec.session.options.ssh?.forwards ?? []).filter(startsOnConnect)
  }

  get tabId(): string {
    return this.spec.tabId
  }

  get connected(): boolean {
    return !!this.transport && this.state === 'connected'
  }

  info(): TabInfo {
    return { tabId: this.tabId, sessionId: this.spec.session.id, state: this.state, detail: this.detail, logPath: this.logger?.path }
  }

  /** `dropped`: the connection ended on its own (not closed or logged out by the user): main may notify. */
  private setState(state: ConnState, detail?: string, dropped = false): void {
    this.state = state
    if (state !== 'connected') {
      delete this.vitals.connectedAt
      delete this.vitals.echoRtt
      delete this.vitals.sampledAt
    }
    // The connection dropped during a folded capture: say so instead of folding what comes next.
    if (state !== 'connected') this.endFold()
    if (state !== 'reconnecting') {
      delete this.vitals.retryAt
      delete this.vitals.retryWait
    }
    this.publishVitals()
    this.detail = detail
    this.hooks.state(dropped ? { ...this.info(), dropped: true } : this.info())
  }

  // ------------------------------------------------------------------ renderer port

  attach(port: TabPort): void {
    this.port?.close()
    this.port = port
    // A fresh renderer has acked nothing; start the window over.
    this.unacked = 0
    port.on('message', (e) => this.onPort(e?.data))
    port.start()
    this.publishVitals()
    for (const chunk of this.queue) this.post(chunk)
    this.queue = []
    this.queued = 0
    this.updateFlow()
    if (this.state === 'connected') this.postLines()
    // A reloaded window gets the running paste's progress (and its Cancel) back; with none running,
    // a strip left over from before (a restarted host) is cleared.
    port.postMessage({ t: 'paste', ...(this.pacer.status() ?? { sent: 0, total: 0, done: true }) })
  }

  /** Serial tabs: tell the window the modem lines (status bar). Other transports have none. */
  private postLines(extra: { brk?: boolean; error?: string } = {}): void {
    const lines = (this.transport as { lines?: { dtr: boolean; rts: boolean; brk: boolean } } | null)?.lines
    if (!lines || !this.port) return
    this.port.postMessage({ t: 'sig', ...lines, ...extra })
  }

  private onPort(m: PortToHost): void {
    if (!m || typeof m !== 'object') return
    if (m.t === 'w' && typeof m.d === 'string' && m.d.length <= 1_000_000) this.userInput(m.d)
    else if (m.t === 'p' && typeof m.d === 'string' && m.d.length <= 1_000_000) this.paste(m.d)
    else if (m.t === 'pc') this.pacer.cancel('line')
    else if (m.t === 'r' && Number.isInteger(m.cols) && Number.isInteger(m.rows) && m.cols >= 10 && m.cols <= 1000 && m.rows >= 2 && m.rows <= 500)
      this.resize(m.cols, m.rows)
    // BREAK and modem signals are input too: never while the agent holds the session or a file transfer runs.
    else if ((m.t === 'b' || m.t === 'sig') && this.lock) this.postLines({ error: 'Aira is using this session' })
    else if ((m.t === 'b' || m.t === 'sig') && this.modem) this.postLines({ error: 'A file transfer is running on this session' })
    else if (m.t === 'b') {
      const brk = this.transport?.sendBreak?.(this.spec.session.options?.serial?.breakMs)
      if (!brk) return
      this.postLines({ brk: true })
      void brk.then(
        () => this.postLines(),
        (e) => this.postLines({ error: `Break not sent: ${reason(e)}` })
      )
    } else if (m.t === 'sig')
      void this.transport
        ?.setSignals?.({ dtr: m.dtr === undefined ? undefined : !!m.dtr, rts: m.rts === undefined ? undefined : !!m.rts })
        .then(
          () => this.postLines(),
          (e) => this.postLines({ error: `The port refused the change: ${reason(e)}` })
        )
    else if (m.t === 'a' && Number.isFinite(m.n) && m.n > 0) {
      this.unacked = Math.max(0, this.unacked - m.n)
      this.updateFlow()
    }
  }

  private post(chunk: string): void {
    this.unacked += chunk.length
    this.port!.postMessage({ t: 'd', d: chunk })
  }

  private updateFlow(): void {
    // A transfer's bytes don't go to the window: a slow renderer must not stall the device.
    if (this.modem) return
    const behind = this.unacked + this.batch.length
    if (!this.paused && this.port && behind > HIGH) {
      this.paused = true
      this.transport?.pause()
    } else if (this.paused && behind < LOW) {
      this.paused = false
      this.transport?.resume()
    }
  }

  // ------------------------------------------------------------------ lifecycle

  /** Opened without connecting: show why, and let Enter connect. */
  idle(reason: string): void {
    // Nothing connects until Enter: a password read from 1Password for this open is not kept.
    this.forgetTransient()
    this.authFresh = false
    this.output(NOTE(`${reason}. Press Enter to reconnect.`))
    this.setState('down', reason)
  }

  /** `typed`: a password the user just typed; it wins over a stored one, and 1Password is not asked. */
  async connect(typed?: string): Promise<void> {
    if (this.disposed) return
    const protocol = this.spec.session.protocol
    this.vitals = { steps: [protocol === 'serial' ? 'Opening port' : 'Connecting to ' + this.spec.session.host] }
    this.setState(this.retry ? 'reconnecting' : 'connecting')
    if (typed === undefined && !this.authFresh && hasTransient(this.spec) && this.hooks.refreshAuth) {
      const why = await this.hooks.refreshAuth(this.spec)
      if (this.disposed) return this.forgetTransient()
      if (why) {
        this.output(NOTE(`Cannot connect: ${why}`))
        this.setState('down', why)
        throw new Error(why)
      }
    }
    this.authFresh = false
    const password = typed ?? this.spec.auth.password
    const s = this.spec.session
    if (s.logToFile && !this.logger && !this.logFailed) {
      try {
        this.logger = new SessionLogger(this.spec.settings.log, { session: s.name, host: s.host, port: s.port, user: this.spec.auth.username }, undefined, (e) => {
          this.logger = null
          this.logFailed = true
          this.output(NOTE(`Logging stopped: ${e.message}`))
        })
      } catch (e) {
        // A bad log folder must not block the session: connect without logging and say why.
        this.logFailed = true
        this.output(NOTE(`Logging is off for this tab: ${e instanceof Error ? e.message : String(e)}`))
      }
    }
    let t: Transport
    try {
      t = this.hooks.makeTransport(this.spec, password, (text) => this.notice2(text))
    } catch (e) {
      this.forgetTransient()
      const msg = e instanceof Error ? e.message : String(e)
      this.output(NOTE(`Cannot connect: ${msg}`))
      this.setState('down', msg)
      throw e
    }
    this.transport = t
    this.pacer.cancel('now')
    // A new connection: what was learned about the old one's echo and line no longer holds.
    this.echo = undefined
    this.echoMisses = 0
    this.unsentText = null
    if (this.echoProbe) clearTimeout(this.echoProbe.timer)
    this.echoProbe = null
    // Transport status lines ("via jump1", "authenticated with publickey", legacy algorithms…).
    // Once the session is live they would land in the middle of the device's output (e.g. after a
    // "Username:" prompt), so later ones only go to the log, unless the user must act on them.
    let live = false
    t.on('stage', (stage: string) => {
      if (this.transport !== t || this.disposed || live || this.vitals.steps.includes(stage)) return
      this.vitals.steps.push(stage)
      this.publishVitals()
    })
    t.on('notice', (text: string) => {
      // Telnet echo negotiation (WONT ECHO / WILL ECHO).
      if (/server (?:does not echo|stopped echoing)/i.test(text)) this.echo = false
      else if (/server echoes/i.test(text)) this.echo = true
      if (live && !/local echo|refused|forward/i.test(text)) this.logger?.note(text)
      else this.notice2(text)
    })
    try {
      await t.connect()
    } catch (e) {
      this.forgetTransient()
      // A newer attempt (reconnect) or dispose replaced this one: its failure is not ours to report.
      if (this.transport !== t) return
      this.transport = null
      const msg = e instanceof Error ? e.message : String(e)
      const permanent = e instanceof TransportError ? e.permanent : /authentication/i.test(msg)
      // Don't hammer a device with bad credentials or a changed host key.
      const retrying = !permanent && this.retry > 0
      // While reconnecting, a failed attempt is a log line, not a terminal line: the strip counts down.
      if (retrying && this.outageAt !== null) this.logger?.note(`reconnect attempt ${this.retry} failed: ${msg}`)
      else this.output(NOTE(`Connection failed: ${msg}`))
      if (retrying) return this.scheduleReconnect(msg)
      this.outageAt = null
      this.setState('down', msg)
      throw e
    }
    this.forgetTransient()
    if (this.transport !== t || this.disposed) {
      // Superseded while connecting (reconnect, close): drop this connection.
      t.end()
      return
    }
    live = true
    this.firstOutput = ''
    this.retry = 0
    this.paused = false
    this.vitals.connectedAt = Date.now()
    this.vitals.steps.push(protocol === 'ssh' ? 'Authenticated as ' + this.spec.auth.username : protocol === 'serial' ? 'Port open' : 'Connected')
    if (this.outageAt !== null) {
      // One summary for the whole outage (G7).
      this.output(NOTE(`Reconnected after ${elapsed(Date.now() - this.outageAt, { whole: true })}`))
      this.outageAt = null
    }
    this.setState('connected')
    this.logger?.note('connected')
    this.postLines()
    this.files?.reset()
    if (this.forwards && t instanceof SshTransport) {
      void this.forwards.attach(t).then(async () => {
        if (this.savedStarted || this.disposed) return
        this.savedStarted = true
        for (const f of this.savedForwards()) await this.forwards!.start(f)
      })
    }
    this.line = ''
    t.on('data', (buf: Buffer) => {
      this.lastData = Date.now()
      this.activity('rxAt')
      // A file transfer: the bytes are the protocol's, never the terminal's, the log's or a tap's.
      if (this.modem) return this.modem.feed(buf)
      this.deviceText(buf)
    })
    t.on('close', (reason?: string) => {
      if (this.transport !== t) return
      this.transport = null
      this.forwards?.detach()
      this.files?.reset()
      this.pacer.cancel('now')
      this.lock?.onInterrupt()
      this.modem?.cancel('The connection closed')
      if (this.disposed) return
      this.endFold()
      this.logger?.note(`disconnected: ${reason ?? 'closed'}`)
      const { text, deliberate } = closeKind(reason, Date.now() - this.lastUserInput)
      if (text && !deliberate && this.spec.settings.autoReconnect) this.scheduleReconnect(text, true)
      else {
        this.output(NOTE(`Session closed${text ? `: ${text}` : ''}. Press Enter to reconnect.`))
        this.setState('down', text || 'closed', !!text && !deliberate)
      }
    })
    this.updateFlow()
  }

  private scheduleReconnect(reason: string, dropped = false): void {
    if (this.disposed) return
    if (this.retry >= BACKOFF.length) {
      const since = this.outageAt ?? Date.now()
      this.output(NOTE(`Could not reconnect after ${BACKOFF.length} attempts. Press Enter to try again.`))
      this.outageAt = null
      // The pane shows one panel for this (Reconnect, Edit session, Close), from `gaveUp`.
      this.vitals.gaveUp = { attempts: BACKOFF.length, since }
      this.setState('down', reason)
      return
    }
    const first = this.retry === 0
    const wait = BACKOFF[this.retry++]!
    // One line in the terminal per outage (review F21, G7): the reason is in the strip's tooltip
    // and the log, the countdown in the strip only, from `retryAt` (and `retryWait` for its ring).
    if (first) {
      this.outageAt ??= Date.now()
      this.logger?.note(`connection lost: ${reason}`)
      this.output(NOTE('Connection lost. Reconnecting…'))
    }
    this.vitals.retryWait = wait * 1000
    this.vitals.retryAt = Date.now() + wait * 1000
    this.setState('reconnecting', reason, dropped)
    this.retryTimer = setTimeout(() => void this.connect().catch(() => {}), wait * 1000)
  }

  async reconnect(password?: string): Promise<void> {
    if (password) this.spec.auth.password = password
    if (this.retryTimer) clearTimeout(this.retryTimer)
    // Asked for by hand: this attempt's lines are shown in full again.
    this.outageAt = null
    this.modem?.cancel('The session reconnected')
    const old = this.transport
    this.transport = null
    old?.end()
    this.retry = 0
    await this.connect(password || undefined)
  }

  /** A 1Password password lives for one connection attempt: forget it (target and jump hosts). */
  private forgetTransient(): void {
    if (this.spec.auth.transient) this.spec.auth.password = undefined
    for (const j of this.spec.jump ?? []) if (j.auth.transient) j.auth.password = undefined
  }

  dispose(): void {
    this.disposed = true
    this.pacer.cancel('now')
    this.held = ''
    clearTimeout(this.sampleTimer)
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.lock?.onInterrupt()
    this.modem?.cancel('The tab closed')
    this.files?.dispose()
    void this.forwards?.dispose()
    this.transport?.end()
    this.logger?.close()
    this.taps.clear()
    if (this.echoProbe) clearTimeout(this.echoProbe.timer)
    this.port?.close()
    this.spec.auth.password = undefined
    this.spec.auth.passphrase = undefined
    this.spec.auth.privateKey = undefined
  }

  // ------------------------------------------------------------------ data

  /** Device bytes as terminal text (not during a file transfer). */
  private deviceText(buf: Buffer): void {
    const text = this.decoder.write(buf)
    const nl = text.lastIndexOf('\n')
    this.line = (nl >= 0 ? text.slice(nl + 1) : this.line + text).slice(-400)
    this.seeEcho(text)
    this.output(text, !!this.fold)
    this.pacer.output(text)
    // A folded capture that already returned ends once the device shows its prompt again.
    if (this.fold?.summary != null && this.atPrompt()) this.endFold()
  }

  /** Device output (or our own status lines) → log, taps, tail, renderer. */
  private output(text: string, folded = false): void {
    if (!text || this.disposed) return
    if (!folded) this.logger?.write(text)
    this.tail = (this.tail + text).slice(-TAIL_CHARS)
    this.lastOutput = Date.now()
    if (this.firstOutput.length < FIRST_OUTPUT_CHARS) this.firstOutput = (this.firstOutput + text).slice(0, FIRST_OUTPUT_CHARS)
    for (const tap of this.taps) tap(text)
    // Folded (a backup on this tab): the executor's tap has it; the terminal and the log do not.
    if (folded) return
    this.batch += text
    // Checked here, not only at the flush: a channel resumed with megabytes buffered hands them all
    // over in one go, and by the end of an 8 ms batch the window had 5 MB to parse instead of HIGH.
    this.updateFlow()
    // Coalesce bursts into ~8 ms batches to keep message overhead low. After a quiet spell (an echo,
    // a prompt) the batch goes on the next turn of the event loop instead: waiting 8 ms there only
    // adds latency to every keystroke (bench: key → echo).
    if (this.flushTimer) return
    const quiet = performance.now() - this.lastFlush >= BATCH_MS
    this.flushTimer = setTimeout(() => this.flush(), quiet ? 0 : BATCH_MS)
  }

  private flush(): void {
    this.flushTimer = null
    this.lastFlush = performance.now()
    const chunk = this.batch
    this.batch = ''
    if (!chunk) return
    if (this.port) {
      // Small messages let the renderer interleave input and paint between them during a flood.
      for (let i = 0; i < chunk.length; i += MAX_MSG) this.post(chunk.slice(i, i + MAX_MSG))
      this.updateFlow()
    } else {
      this.queue.push(chunk)
      this.queued += chunk.length
      // Nobody is watching: keep the newest output only.
      while (this.queued > MAX_QUEUE && this.queue.length > 1) this.queued -= this.queue.shift()!.length
    }
  }

  /**
   * What auto-detect may look at, all passively observed: the SSH server identification, the
   * first output after login and the current tail, plus how long the line has been quiet and how
   * long since the user typed.
   */
  observed(): { sshServerVersion?: string; banner: string; tail: string; quietMs: number; idleMs: number } {
    const now = Date.now()
    const ident = (this.transport as { serverIdent?: string } | null)?.serverIdent
    return { sshServerVersion: ident, banner: this.firstOutput, tail: this.tail, quietMs: now - this.lastOutput, idleMs: now - this.lastUserInput }
  }

  /**
   * A folded capture (review F20): device bytes go to the taps and the tail only, until the
   * command is over and the device shows its prompt again. `summary` is set once the command
   * returned; Netaira's own lines (notices, "Session closed") are never folded.
   */
  private fold: { command: string; summary: string | null; kind?: 'backup' | 'read'; timer?: NodeJS.Timeout } | null = null

  /** The device's current line is an idle prompt (nothing typed after it). */
  private atPrompt(): boolean {
    const p = promptState(this.line, this.spec.session.platform)
    return p.mode !== 'unknown' && !p.pending.trim()
  }

  /**
   * Run a backup capture on this tab with its output folded (review F20): the running config, with
   * its community strings and keys, never reaches the terminal, its scrollback or the session log.
   * The prompt the user saw stays on screen; afterwards the command, one grey summary line and the
   * prompt again are written in its place. A capture that stops early (timeout, cap, cancel) stays
   * folded until the prompt is back, so the rest of the config never streams in either; the
   * connection dropping, or FOLD_MAX_MS without a prompt, ends it.
   */
  async folded<R extends { status: string; output: string; hostname?: string }>(command: string, run: () => Promise<R>, kind: 'backup' | 'read' = 'backup'): Promise<R> {
    if (this.fold) return run()
    // Anything already batched for the window goes first, so nothing before the command is lost.
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flush()
    }
    const fold: NonNullable<HostTab['fold']> = { command, summary: null, kind }
    this.fold = fold
    let r: R | undefined
    try {
      r = await run()
      return r
    } finally {
      if (this.fold === fold) {
        // Refused before anything was typed (no idle prompt): nothing to fold, nothing to say.
        const typed = !!r && (r.status === 'ok' || r.hostname !== undefined)
        if (!typed) this.fold = null
        else {
          fold.summary = foldSummary(r)
          if (this.atPrompt() || !this.connected) this.endFold()
          else fold.timer = setTimeout(() => this.endFold(), FOLD_MAX_MS)
        }
      }
    }
  }

  /** The fold is over: the command, its one summary line, and the prompt when the device shows one. */
  private endFold(): void {
    const f = this.fold
    if (!f) return
    this.fold = null
    clearTimeout(f.timer)
    if (this.disposed) return
    // A device-panel read leaves the terminal exactly as it was: the prompt the user saw is still
    // the device's line. Its caller writes one line for the whole batch (`note`).
    if (f.kind === 'read') return
    const summary = f.summary ?? 'Running config not captured for backup (the connection closed)'
    this.output(`${f.command}\r\n\x1b[90m[netaira] ${summary}\x1b[0m\r\n${this.atPrompt() ? this.line : ''}`)
  }

  addTap(fn: (t: string) => void): () => void {
    this.taps.add(fn)
    return () => this.taps.delete(fn)
  }

  // ------------------------------------------------------------------ echo and unsent text (executor)

  width(): number {
    return this.cols
  }

  echoes(): boolean | undefined {
    return this.echo
  }

  /** The executor's own observation: one echo is proof; "nothing at all" counts as one miss (two make it non-echoing). */
  noteEcho(echoes: boolean): void {
    if (echoes) {
      this.echo = true
      this.echoMisses = 0
    } else if (++this.echoMisses >= 2) this.echo = false
  }

  unsent(): string | null {
    return this.unsentText
  }

  markUnsent(text: string): void {
    this.unsentText = text
    this.notice(
      `The device's input line may still hold "${text.slice(0, 60)}", typed by Netaira but not sent (Enter was not pressed). Clear it with Ctrl-U or Ctrl-C before pressing Enter; Netaira types nothing on this session until you do.`
    )
  }

  /** Learn whether the device echoes: a few printable keys typed at a bare prompt must come back. */
  private watchEcho(data: string): void {
    // Letters and digits only: `?` and the like make some CLIs print help instead of an echo.
    if (this.echoProbe || data.length > 8 || !/^[A-Za-z0-9]+$/.test(data)) return
    if (promptState(this.line, 'auto').mode === 'unknown') return
    const timer = setTimeout(() => {
      this.echoProbe = null
      if (++this.echoMisses >= 2) this.echo = false
    }, 1500)
    this.echoProbe = { text: data, timer, started: performance.now() }
  }

  private seeEcho(text: string): void {
    const p = this.echoProbe
    if (!p || !cleanTerminalText(text).includes(p.text)) return
    if (text.startsWith(p.text)) {
      this.vitals.echoRtt = Math.max(1, Math.round(performance.now() - p.started))
      this.vitals.sampledAt = Date.now()
    }
    clearTimeout(p.timer)
    this.echoProbe = null
    this.echo = true
    this.echoMisses = 0
  }

  /** Write on behalf of the agent (bypasses the user lock). Callers must have verified a verdict. */
  send(data: string): void {
    if (this.modem) return
    if (this.connected) this.activity('txAt')
    this.transport?.write(data)
  }

  /** Paste pacing changed (main: Settings or an override). A paste already running keeps its own. */
  setPace(pace: unknown): void {
    this.pace = clampPace(pace)
  }

  /** A paced paste is sending lines: the agent's executor does not type in between. */
  pasting(): boolean {
    return this.pacer.active
  }

  /**
   * A confirmed multi-line paste from the renderer. Paced when the tab's pacing is on, the session
   * is live and nobody else holds it; otherwise exactly what typing it would do. A bracketed paste
   * (the device asked for one) is never split.
   */
  paste(data: string): void {
    // A file transfer owns the line: a paste is dropped like any other key.
    if (this.modem) return
    if (this.pacer.active) return this.notice('A paste is still being sent here. Wait for it, or press Esc to stop it, then paste again.')
    // More than one line: something other than whitespace after the first line break (linear, not a regex scan).
    const br = data.search(/[\r\n]/)
    const multiLine = br >= 0 && /\S/.test(data.slice(br))
    if (!isPaced(this.pace) || this.lock || !this.connected || data.includes('\x1b[200~') || !multiLine) return this.userInput(data)
    this.lastUserInput = Date.now()
    if (this.unsentText !== null) this.unsentText = null
    this.pacer.start(data, this.pace)
  }

  /** Bytes for the device on the user's behalf (keystrokes, paced paste lines). */
  private deviceWrite(data: string): void {
    if (!this.transport || !this.connected) return
    // A pasted `exit` that closes the session is deliberate, like a typed one (closeKind).
    this.lastUserInput = Date.now()
    this.activity('txAt')
    this.transport.write(data)
  }

  private releaseHeld(): void {
    const keys = this.held
    this.held = ''
    if (keys && !this.disposed) this.userInput(keys)
  }

  /** Keystrokes from the user. */
  userInput(data: string): void {
    this.lastUserInput = Date.now()
    // A file transfer owns the line: keys are dropped, Ctrl-C aborts it.
    if (this.modem) {
      if (data.includes('\x03')) this.modem.cancel()
      return
    }
    if (this.pacer.active) {
      // Ctrl-C stops the rest of the paste at once and goes to the device; other keys wait for the end.
      if (!data.includes('\x03')) {
        if (this.held.length + data.length <= MAX_HELD) this.held += data
        return
      }
      this.held = ''
      this.pacer.cancel('now')
    }
    if (this.lock) {
      if (data.includes('\x03')) this.lock.onInterrupt()
      return
    }
    if (this.transport && this.state !== 'connected') {
      // Mid-attempt (e.g. 20 s to an unreachable host): Ctrl-C abandons it and stops retrying.
      if (data.includes('\x03')) {
        const t = this.transport
        this.transport = null
        if (this.retryTimer) clearTimeout(this.retryTimer)
        this.retryTimer = null
        this.retry = 0
        t.end()
        this.outageAt = null
        this.output(NOTE('Connection attempt cancelled. Press Enter to reconnect.'))
        this.setState('down', 'cancelled')
      }
      return
    }
    if (!this.transport) {
      if (this.retryTimer && data.includes('\x03')) {
        clearTimeout(this.retryTimer)
        this.retryTimer = null
        this.outageAt = null
        this.output(NOTE('Reconnect cancelled. Press Enter to reconnect.'))
        this.setState('down', 'reconnect cancelled')
      } else if ((this.state === 'down' || this.state === 'idle') && /[\r\n]/.test(data)) {
        this.retry = 0
        this.outageAt = null
        void this.connect().catch(() => {})
      }
      return
    }
    // The user clears the line (or runs it): the unsent-text flag goes.
    if (this.unsentText !== null && /[\x03\x15\r\n]/.test(data)) this.unsentText = null
    this.activity('txAt')
    this.watchEcho(data)
    this.transport.write(data)
  }

  // ------------------------------------------------------------------ XMODEM / YMODEM

  get transferring(): boolean {
    return !!this.modem
  }

  /** Why a transfer can't start on this tab now, or null. */
  modemRefusal(): string | null {
    if (!this.connected) return 'The session is not connected'
    if (this.modem) return 'A file transfer is already running on this session'
    if (this.lock) return 'The assistant is using this session'
    const s = this.spec.session
    if (s.protocol === 'serial' && { ...SERIAL_DEFAULTS, ...s.options.serial }.flow === 'xonxoff')
      return 'XON/XOFF flow control eats bytes of the file: set flow control to none or hardware (RTS/CTS) for this session'
    if (this.pacer.active) return 'A paste is still being sent here. Wait for it, or press Esc to stop it, then start the transfer'
    return null
  }

  /** Run one XMODEM/YMODEM transfer on this connection. `post` carries its bytes and progress to main. */
  async runModem(spec: ModemSpec, post: (m: HostToMain) => void, started: (m: TabModem) => void): Promise<ModemResult> {
    const refusal = this.modemRefusal()
    if (refusal) throw new Error(refusal)
    const t = this.transport!
    const modem = new TabModem(spec, {
      writeRaw: (d) => {
        if (this.transport !== t) return
        this.activity('txAt')
        t.write(Buffer.from(d.buffer, d.byteOffset, d.byteLength))
      },
      setRaw: (on) => t.setRawMode?.(on)
    }, post)
    this.modem = modem
    started(modem)
    // Device output the renderer had paused must flow again: the engine reads it now.
    if (this.paused) {
      this.paused = false
      t.resume()
    }
    const what = spec.direction === 'upload' ? `${modem.label} upload${spec.name ? ` of ${spec.name}` : ''}` : `${modem.label} receive`
    this.output(NOTE(`${what} started. Keys are not sent while it runs; Ctrl-C aborts.`))
    this.logger?.note(`${what} started`)
    let result: ModemResult | undefined
    let error: unknown
    try {
      result = await modem.run()
    } catch (e) {
      error = e
    }
    // What the device sent after the transfer's last byte (its completion message, the prompt)
    // can share a read with the final ACK: it is terminal text again.
    const rest = modem.input.drain()
    this.modem = null
    // Whatever half character the decoder held belongs to no text.
    this.decoder = new StringDecoder('utf8')
    this.line = ''
    this.updateFlow()
    const end = result
      ? `${what} finished: ${result.bytes} bytes in ${result.blocks} blocks${result.retries ? `, ${result.retries} retries` : ''}`
      : `${what} stopped: ${error instanceof Error ? error.message : String(error)}`
    this.logger?.note(end)
    this.output(NOTE(end))
    if (rest.length && this.transport === t) this.deviceText(Buffer.from(rest))
    if (!result) throw error
    return result
  }

  resize(cols: number, rows: number): void {
    this.cols = cols
    this.rows = rows
    this.spec.cols = cols
    this.spec.rows = rows
    this.transport?.resize({ cols, rows })
  }

  size(): { cols: number; rows: number } {
    return { cols: this.cols, rows: this.rows }
  }
}

/**
 * Transports prefix close reasons: "logout:" means the device ended the session on request
 * (`exit`), "remote-closed:" means a clean close that may or may not be deliberate (Telnet). A
 * remote close right after the user typed is treated as deliberate, so `exit` doesn't log back in.
 */
export function closeKind(reason: string | undefined, msSinceInput: number): { text: string; deliberate: boolean } {
  if (!reason) return { text: '', deliberate: true }
  const m = /^(logout|remote-closed):\s*/.exec(reason)
  const text = m ? reason.slice(m[0].length) : reason
  if (m?.[1] === 'logout') return { text, deliberate: true }
  if (m?.[1] === 'remote-closed') return { text, deliberate: msSinceInput < 10_000 }
  return { text, deliberate: false }
}
