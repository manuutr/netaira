import { asConnected } from '@shared/endpoint'
import { resolve as resolveCommand, PROFILES, type PlatformId } from '@netaira/cli-model'
import type { Terminal } from '@xterm/xterm'
import { toast } from '../../lib/notify'
import { promptState, type AnyPlatform } from '@shared/cli'
import { blockOutput, BlockTracker, type Block } from '../../lib/blocks'
import { copyText } from '../../lib/report'
import { copyTicketReport, outputExcerpt, scrubTerminalText } from '../../lib/command-evidence'
import { platformLabel } from '../../lib/platforms'
import { notConnected, notifyError } from '../../lib/connect'
import { hasTemplate, parseInWorker } from '../../lib/parse-client'
import { probeKind, readProbe } from '@netaira/parsers/probe'
import { parseHistory, ParseHistory } from '../../lib/table'
import { sessionById, useUi } from '../../store'
import { useBlocks } from './store'
import { asConfig, saveEffect, SAVE_PLATFORMS, type ReadPrompt } from '../../lib/engineer-text'

/** Under the IPC limit (200k): main redacts the whole text first, then keeps the first line and the tail for the model. */
const ASK_MAX_CHARS = 190_000

/**
 * Terminal text for a question to the assistant: scrubbed, then cut to its last ASK_MAX_CHARS.
 * Main redacts the whole text before it cuts it to what the model sees (never cut a key here).
 * Every inline ask (block toolbar, error chip, selection chip) goes through this.
 */
export function askable(text: string): string {
  const out = scrubTerminalText(text)
  return out.length > ASK_MAX_CHARS ? `[… first ${(out.length - ASK_MAX_CHARS).toLocaleString('en-US')} characters of output omitted]\n` + out.slice(-ASK_MAX_CHARS) : out
}

/** History key: the command in its canonical form where cli-model resolves it (sh ip int br = show ip interface brief). */
function canonical(platform: AnyPlatform, command: string): string {
  if (platform === 'auto' || !(platform in PROFILES)) return command
  try {
    const r = resolveCommand(platform as PlatformId, 'exec', command)
    return r.status === 'ok' && r.expanded ? r.expanded : command
  } catch {
    return command
  }
}

/**
 * One terminal's command blocks: detection (lib/blocks), parsing finished blocks in the worker,
 * and the block actions. Lives as long as the xterm instance; the React layer only renders.
 */
export class BlockController {
  readonly tracker: BlockTracker
  /** Off while restored scrollback is written, so old history makes no blocks. */
  live = false
  private listeners = new Set<() => void>()

  constructor(
    readonly term: Terminal,
    readonly tabId: string,
    readonly sessionId: string,
    readonly platform: () => AnyPlatform
  ) {
    this.tracker = new BlockTracker(term, { platform, onBlock: (b) => this.closed(b), afterParsed: (fn) => term.write('', fn) })
  }

  /** Call on every parsed write (O(1)). */
  written(): void {
    if (this.live) this.tracker.written()
  }

  /** Call before anything typed in this terminal goes to the device (keys, pastes, inserts). */
  sent(data: string): void {
    if (this.live) this.tracker.sent(data)
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(): void {
    for (const f of this.listeners) f()
  }

  private closed(b: Block): void {
    this.emit()
    this.trackSave(b)
    const platform = b.platform
    this.read(b)
    // Index lookup first: the end of a show tech costs nothing when no template knows the command.
    if (platform === 'auto' || !hasTemplate(platform, b.command)) return
    const text = this.output(b)
    void parseInWorker(platform, b.command, text).then((result) => {
      if (!result || !result.rows.length) return
      const key = ParseHistory.key(this.sessionId, canonical(platform, b.command), result.template)
      const prev = parseHistory.push(key, result)
      useBlocks.getState().setParsed(this.tabId, b.id, { result, at: Date.now(), prev })
    })
  }

  /**
   * Traceroute and ping reading (E3): local and deterministic, on any platform (the reader knows
   * the output shapes, so `auto` works too). Linear regexes over capped input: safe on this thread.
   */
  private read(b: Block): void {
    if (!probeKind(b.command)) return
    const reading = readProbe(b.command, this.output(b))
    if (reading) useBlocks.getState().setReading(this.tabId, b.id, reading)
  }

  /**
   * Running ≠ startup (ENGINEER-NATIVE): a configuration command on a platform that needs saving
   * marks the tab unsaved; a save the device confirms ([OK], Copy complete) clears it. Read only:
   * nothing is ever sent.
   */
  private trackSave(b: Block): void {
    if (!SAVE_PLATFORMS.has(b.platform)) return
    const tab = useUi.getState().tabs.find((t) => t.tabId === this.tabId)
    if (!tab) return
    const platform = b.platform
    const read = (line: string): ReadPrompt | null => {
      const p = promptState(line, platform)
      return p.detected ? { config: p.mode === 'config', mode: p.detected.mode, command: p.pending } : null
    }
    const enters = (mode: string, command: string): boolean => {
      if (!(platform in PROFILES)) return false
      try {
        return !!resolveCommand(platform as PlatformId, mode as never, command).enters
      } catch {
        return false
      }
    }
    const effect = saveEffect(b.prompt, b.command, this.output(b), read, enters)
    if (effect === 'unsaved' && !tab.unsaved) useUi.getState().updateTab({ tabId: this.tabId, unsaved: true })
    if (effect === 'saved' && tab.unsaved) useUi.getState().updateTab({ tabId: this.tabId, unsaved: false })
  }

  get blocks(): readonly Block[] {
    return this.tracker.blocks
  }

  byId(id: number | null | undefined): Block | undefined {
    return id == null ? undefined : this.tracker.blocks.find((b) => b.id === id && !b.start.isDisposed)
  }

  output(b: Block): string {
    return blockOutput(this.term.buffer.active, b, b.platform)
  }

  /** The block actions act on: the one picked with the keyboard, else the latest. */
  current(): Block | undefined {
    return this.byId(useBlocks.getState().selected[this.tabId]) ?? [...this.tracker.blocks].reverse().find((b) => !b.start.isDisposed)
  }

  /** Jump to the previous/next prompt and select its block. */
  navigate(dir: -1 | 1): void {
    const b = this.term.buffer.active
    const sel = this.byId(useBlocks.getState().selected[this.tabId])
    const from = sel ? sel.start.line : dir < 0 ? b.baseY + b.cursorY : b.viewportY - 1
    const next = this.tracker.step(from, dir)
    if (!next) {
      // Past the last block going down: back to the live prompt.
      if (dir > 0) {
        useBlocks.getState().select(this.tabId, null)
        this.term.scrollToBottom()
      }
      return
    }
    useBlocks.getState().select(this.tabId, next.id)
    this.reveal(next)
  }

  reveal(b: Block): void {
    const buf = this.term.buffer.active
    const top = b.start.line
    if (top < buf.viewportY || top >= buf.viewportY + this.term.rows - 1) this.term.scrollToLine(Math.max(0, top - 1))
    this.emit()
  }

  /** `inPlace`: the button that asked shows its own check, so no toast says it again. */
  async copyOutput(b: Block, opts: { inPlace?: boolean } = {}): Promise<boolean> {
    if (!(await copyText(this.output(b)))) return false
    if (!opts.inPlace) toast.success('Output copied', { description: b.command })
    return true
  }

  /**
   * The block as configuration to paste elsewhere: prompts, pager residue and banners stripped
   * (lib/engineer-text asConfig). A command typed in configuration mode is configuration too.
   */
  async copyAsConfig(b: Block): Promise<void> {
    // The prompt and command go through the same filter as the output: `do show run` or `end` drop out.
    const text = asConfig(`${b.prompt}${b.command}\n${this.output(b)}`)
    if (!text) return void toast('Nothing to copy as config', { description: b.command })
    if (!(await copyText(text))) return
    toast('Copied as config', { description: `${text.split('\n').length} lines` })
  }

  async copyCommand(b: Block): Promise<void> {
    if (!(await copyText(b.command))) return
    toast.success('Command copied', { description: b.command })
  }

  async copyForTicket(b: Block): Promise<void> {
    const ui = useUi.getState()
    const saved = sessionById(ui, this.sessionId)
    const session = saved && asConnected(saved, ui.tabs.find((t) => t.tabId === this.tabId)?.endpoint)
    try {
      await copyTicketReport('block', [{
        device: b.hostname || session?.name || this.sessionId,
        session: session?.name,
        host: session?.host,
        platform: platformLabel(b.platform),
        recordedAt: b.closedAt,
        command: b.command,
        output: this.output(b)
      }])
      toast.success('Command report copied')
    } catch (e) {
      notifyError('Could not copy the command report', e)
    }
  }

  /** Re-run through main's guard: a read runs (executor, audited); anything else is typed without Enter. */
  async rerun(b: Block): Promise<void> {
    if (useUi.getState().tabs.find((t) => t.tabId === this.tabId)?.state !== 'connected') return void toast('Nothing was run', { description: notConnected(this.tabId, 'run it') })
    // The new run lands at the live prompt: that is where the user is now.
    useBlocks.getState().select(this.tabId, null)
    try {
      const r = await window.netaira.blocks.rerun(this.tabId, b.command)
      if (r.action === 'insert') {
        this.sent(r.command)
        window.netaira.term.write(this.tabId, r.command)
        this.term.focus()
        toast('Inserted at the prompt, not run', { description: `${r.reason}. Review it and press Enter yourself.` })
      } else if (r.status !== 'ok') toast.error('Re-run did not complete', { description: r.error ?? r.status })
      else this.term.focus()
    } catch (e) {
      notifyError('Could not run the command again', e)
    }
  }

  attachment(b: Block): { label: string; selection: string } {
    const label = scrubTerminalText(b.command)
    return { label, selection: `${label}\n${outputExcerpt(this.output(b))}` }
  }

  /** Send the block to the assistant as context (redacted in main before any provider sees it). */
  ask(b: Block): void {
    useUi.getState().set({ aiOpen: true })
    window.dispatchEvent(new CustomEvent('netaira:explain', { detail: { tabId: this.tabId, text: this.askText(b) } }))
  }

  /** What an ask about the block sends: the prompt line and its output, scrubbed and capped. */
  askText(b: Block): string {
    return `${scrubTerminalText(b.prompt) + scrubTerminalText(b.command)}\n${askable(this.output(b))}`
  }

  openTable(b: Block): void {
    if (!useBlocks.getState().parsed[this.tabId]?.[b.id]) {
      toast('No table for this output', { description: 'No bundled TextFSM template parses this command on this platform.' })
      return
    }
    useBlocks.getState().openTable(this.tabId, b.id)
  }

  dispose(): void {
    this.tracker.dispose()
    this.listeners.clear()
    useBlocks.getState().dropTab(this.tabId)
  }
}
