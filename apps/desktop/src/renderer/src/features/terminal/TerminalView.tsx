import { useDrafts } from '../ai/drafts'
import { connectTurn } from '../../lib/connect-gate'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { appendTerminalSelection } from '../workspace/store'
import { reportShellDirectory, useFiles } from '../files/store'
import { remoteDirectory } from '../files/terminal-directory'
import { fmtWhen } from '../../lib/time'
import { SerializeAddon } from '@xterm/addon-serialize'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { ContextMenu as CM } from 'radix-ui'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, cn, Input, Tooltip } from '../../design'
import { ContextItem, MenuCheckboxItem, MenuChevron, menuContent, menuItem, menuLabel, menuSeparator, menuSurface } from '../../design/Menu'
import { trySplit } from '../actions/builtin'
import { notConnected, notifyError, reconnectTab, reopeners } from '../../lib/connect'
import { errorText } from '../../lib/errors'
import { AiPrefix, characterCount, isBarePrompt, isSecretPrompt } from '../../lib/aiprefix'
import { readClipboard } from '../../lib/clipboard'
import { copyText } from '../../lib/report'
import { askConfirm, requestClosePane } from '../../lib/confirm'
import { paneOfTab } from '../../lib/layout'
import { isLinkClick, openTerminalLink } from '../../lib/links'
import { cssVar } from '../../design/theme'
import { deviceKeyFor, modalOpen } from '../../lib/keys'
import { keepsFocus } from './keeps-focus'
import { installCaret } from './caret'
import { ConnectionStrip } from './ConnectionStrip'
import { ModemStrip } from '../files/modem'
import { dropSignals, useSignals, writeWithAlerts } from './liveness'
import { toast } from '../../lib/notify'
import { LocalText } from './local-text'
import { clearTerminal } from '../../lib/clear-terminal'
import { CommandHistory, InterfacePopover, TargetDialog } from './TranscriptTools'
import { installTargetLinks, selectionAsMarkdown, selectionAsTable, tableWidth } from './output-view'
import { preservedCols } from './wide'
import { pasteLines } from '../../lib/paste-lines'
import { asConfig, foreignHostname } from '../../lib/engineer-text'
import { promptState, type AnyPlatform } from '@shared/cli'
import { StreamHighlighter, type NetworkTarget } from '../../lib/highlight'
import { outputFeed, terminals } from '../../lib/terminals'
import { pauseHiddenDraws } from '../../lib/xterm-paused'
import { keepPacked, peek } from '../../lib/cold-lines'
import { softwareGL } from '../../design/glass-gpu'
import { contextsIn, freeContext, hiddenWithContext, notHidden } from '../../lib/gl-contexts'
import { cancelSave, queueSave, registerFlush, type Save } from '../../lib/save-queue'
import { SlicedSerializer } from '../../lib/serialize-slices'
import { sessionById, syncTabState, useUi, type Tab } from '../../store'
import { placeOfTab } from '../sessions/Place'
import { sessionSettings, useOverrides } from '../overrides/store'
import { useThemes } from '../themes/store'
import { paintRules } from '../highlight/store'
import { TermAutocomplete } from './autocomplete-view'
import { preflight, preflightSummary } from '../../lib/preflight'
import { BlockLayer, blockAtPoint } from '../blocks/BlockLayer'
import { useBlocks } from '../blocks/store'
import type { Block } from '../../lib/blocks'
import { BlockController } from '../blocks/controller'
import { TableView } from '../blocks/TableView'
import { ErrorChip } from '../inline/ErrorChip'
import { SelectionChip } from '../inline/SelectionChip'
import { applyOptions, BUNDLED_FONT, terminalOptions, terminalTheme, termMinContrast } from './theme'
import { useShortcutMap } from '../../lib/actions'
import { visibleSelection } from '../../lib/selection-lines'
import { AnnounceQueue, AnnounceScheduler, visibleText } from '../../lib/announce'
import { announce } from '../a11y/LiveRegion'
import { activeMention, suggestMentions, type MentionSuggestion } from '@shared/mentions'
import { askWithMentions, hasMentions } from '../fleet/mentions'
import { MentionList, mentionComplete, mentionKey } from '../fleet/MentionList'
import { selectDeviceChat } from '../ai/workspace-chat'

/** The theme accent as #rrggbb (xterm's search decorations take hex only; an alpha pair is appended). */
function accentHex(): string {
  const v = cssVar('--c-accent')
  if (/^#[0-9a-f]{6}$/i.test(v)) return v
  const rgb = v.match(/\d+(\.\d+)?/g)?.slice(0, 3).map((n) => Math.round(Number(n)).toString(16).padStart(2, '0'))
  return rgb?.length === 3 ? '#' + rgb.join('') : v
}

/** How long a hidden terminal keeps its WebGL renderer before falling back to idle DOM rendering. */
const GL_RELEASE_MS = 5_000
/** Pasted lines the pre-flight classifies (a long paste is still shown, the rest unchecked). */
const MAX_PREFLIGHT = 500

/** One row of the terminal's context menu (design/Menu: the menu bar's look). */

/** Ask the assistant about the current selection. Handled by the AI panel. */
export function explainSelection(tabId: string, text: string): void {
  useUi.getState().set({ aiOpen: true })
  window.dispatchEvent(new CustomEvent('netaira:explain', { detail: { tabId, text } }))
}

/**
 * `active`: the terminal is on screen (its tab is shown). `focused`: it is the focused pane and
 * gets keyboard focus. Mounting and placement are owned by TerminalHost; see there.
 */
export function TerminalView({ tab, active, focused = active }: { tab: Tab; active: boolean; focused?: boolean }): React.JSX.Element {
  const sc = useShortcutMap()
  const host = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<(() => void) | null>(null)
  const wrap = useRef(false)
  /** Wrap was turned on by a panel narrowing the pane, not by the engineer (round 3). */
  const autoWrap = useRef(false)
  /** The engineer chose Wrap or Fit columns: the pane's width no longer decides. */
  const wrapChosen = useRef(false)
  const raw = useRef(false)
  /** Mirrors `raw` for the context menu's check (the highlighter reads the ref). */
  const [rawColors, setRawColors] = useState(false)
  const [wrapped, setWrapped] = useState(false)
  const [wide, setWide] = useState(0)
  const [blockTools, setBlockTools] = useState(true)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [target, setTarget] = useState<(NetworkTarget & { at: { x: number; y: number } }) | null>(null)
  const targetOpen = useRef(false)
  targetOpen.current = !!target
  const [pendingLines, setPendingLines] = useState<number | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const clearRef = useRef<() => void>(() => {})
  /** Find next / previous from the Edit menu: the open find bar's query, else open the bar. */
  const findStepRef = useRef<(dir: 'next' | 'prev') => void>(() => {})
  /** Load / drop the WebGL renderer (set once xterm is open). */
  const glRef = useRef<{ acquire: () => void; release: () => void } | null>(null)
  const activeRef = useRef(active)
  useLayoutEffect(() => {
    activeRef.current = active
    // Coming on screen: whatever this terminal was still owed is written first.
    if (active) outputFeed.drain(tab.tabId)
  }, [active, tab.tabId])
  const [findOpen, setFindOpen] = useState(false)
  // Opened, or asked for again: the keyboard in the field, the last search selected.
  const findField = useRef<HTMLInputElement | null>(null)
  const findRef = useCallback((el: HTMLInputElement | null) => {
    findField.current = el
    el?.select()
  }, [])
  const [query, setQuery] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [regex, setRegex] = useState(false)
  /** Search results from the addon: index is -1 when the active match is past the limit. */
  const [results, setResults] = useState<{ index: number; count: number } | null>(null)
  const [attachmentAt, setAttachmentAt] = useState<{ top: number; left: number } | null>(null)
  const [hasSelection, setHasSelection] = useState(false)
  /** The inline selection chip is up: it stands in for the Attach pill (its Ask attaches too). */
  const [selectionChip, setSelectionChip] = useState(false)
  // The command block under the right-click, for the context menu's block actions.
  const [menuBlock, setMenuBlock] = useState<Block | null>(null)
  // Command blocks (features/blocks): created once xterm is open.
  const [blocks, setBlocks] = useState<BlockController | null>(null)
  // "@ai … @dev" (F11): the device list under the "@ai" line while a mention is typed.
  const [mentionView, setMentionView] = useState<{ items: MentionSuggestion[]; index: number; pos: React.CSSProperties } | null>(null)
  const pickMentionRef = useRef<(i: number) => void>(() => {})

  useEffect(() => {
    let disposed = false
    let removeCaret = () => {}
    let localText: LocalText | null = null
    /** `text` goes into an "@ai" question, typed already or its own. */
    let asking = (_text: string) => false
    /** Nothing typed or pasted reaches a device now: the host drops it. */
    const offline = () => useUi.getState().tabs.find((t) => t.tabId === tab.tabId)?.state !== 'connected'
    // Scrollback persistence: save when something changed, every 30 s and when the tab closes.
    let dirty = false
    /** The 30 s save: through the shared queue once the terminal is live (lib/save-queue). */
    let periodicSave = (): void => {}
    let highlighter: StreamHighlighter | null = null
    let autocomplete: TermAutocomplete | null = null
    let blockCtl: BlockController | null = null
    let webgl: WebglAddon | null = null
    let glFailed = false
    let srScheduler: AnnounceScheduler | null = null
    const term = new Terminal({
      ...terminalOptions(sessionSettings(tab.sessionId)),
      letterSpacing: 0,
      allowProposedApi: true,
      macOptionIsMeta: true,
      rightClickSelectsWord: false,
      // OSC 8 hyperlinks: the device chooses the address, so ask in-app (never the native confirm()).
      linkHandler: { activate: (_e, uri) => void openTerminalLink(uri), allowNonHttpProtocols: false }
    })
    let joiner: number | null = null
    const updateLigatures = () => {
      if (!term.element) return
      const enabled = sessionSettings(tab.sessionId)?.termLigatures
      if (enabled && joiner === null) {
        joiner = term.registerCharacterJoiner((line) =>
          Array.from(line.matchAll(/===?|!==?|=>|->|<=|>=|&&|\|\|/g), (m) => [m.index, m.index + m[0].length])
        )
      } else if (!enabled && joiner !== null) {
        term.deregisterCharacterJoiner(joiner)
        joiner = null
      }
    }
    let folderTimer: ReturnType<typeof setTimeout> | undefined
    let latestFolder: string | null = null
    const folderReports = term.parser.registerOscHandler(7, (uri) => {
      const saved = sessionById(useUi.getState(), tab.sessionId)
      if (saved?.protocol !== 'ssh') return true
      const path = remoteDirectory(uri, saved.host)
      if (!path) return true
      latestFolder = path
      if (!folderTimer) folderTimer = setTimeout(() => {
        folderTimer = undefined
        if (latestFolder) reportShellDirectory(tab.tabId, latestFolder)
      }, 200)
      return true
    })
    const fit = new FitAddon()
    const search = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(search)
    const serialize = new SerializeAddon()
    term.loadAddon(serialize)
    // Plain URLs in output: Ctrl/Cmd+click, then the same in-app confirmation.
    term.loadAddon(new WebLinksAddon((e, uri) => isLinkClick(e) && void openTerminalLink(uri)))
    termRef.current = term
    let tableCols = 0
    let historyCols = 0
    let widestCols = 0
    // The addon counts the host's padding as room, which cut the last row, the prompt, at about one
    // window height in three: whole rows only, inside the padding and above a sideways scrollbar.
    const wholeRows = (el: HTMLElement): number | undefined => {
      const row = (term.element?.querySelector('.xterm-screen')?.getBoundingClientRect().height ?? 0) / term.rows
      if (!row) return undefined
      const pad = getComputedStyle(el)
      return Math.max(1, Math.floor((el.clientHeight - parseFloat(pad.paddingTop) - parseFloat(pad.paddingBottom)) / row + 0.01))
    }
    const fitGrid = () => {
      if (!term.element || !host.current?.offsetWidth) return
      const proposed = fit.proposeDimensions()
      const dims = proposed && { cols: proposed.cols, rows: wholeRows(host.current) ?? proposed.rows }
      const screen = term.element.querySelector<HTMLElement>('.xterm-screen')
      if (!dims || !screen || !screen.clientWidth) return
      const cellWidth = screen.getBoundingClientRect().width / term.cols
      // Reflow is synchronous in xterm. Keep deep scrollback at its existing width when a
      // dock opens. The same Wrap control lets the operator explicitly request a full reflow.
      if (term.buffer.active.type === 'normal' && term.buffer.active.length >= 25_000 && dims.cols < term.cols) historyCols = Math.max(historyCols, term.cols)
      const preserved = preservedCols(tableCols, historyCols, cellWidth, window.devicePixelRatio)
      const overflow = term.buffer.active.type === 'normal' && preserved > dims.cols
      // Round 3 (ENGINEER-NATIVE "Wide output beside a panel"): kept columns that would fit the
      // widest this pane has been, but not its width now (a panel or split narrowed it), wrap, so the
      // prompt and the left edge stay in view; Fit columns is one click away in the strip. Output
      // wider than the pane has ever been keeps its columns (that table needs them). Deep scrollback
      // (kept to avoid a long reflow) and the engineer's own choice are left alone.
      widestCols = Math.max(widestCols, dims.cols)
      if (!wrapChosen.current) {
        if (overflow && !wrap.current && historyCols < preserved && preserved <= widestCols) {
          wrap.current = autoWrap.current = true
          setWrapped(true)
        } else if (!overflow && autoWrap.current) {
          wrap.current = autoWrap.current = false
          setWrapped(false)
        }
      }
      const cols = overflow && !wrap.current ? preserved : dims.cols
      term.element.style.width = cols > dims.cols ? Math.ceil(cols * cellWidth + 16) + 'px' : ''
      if (term.cols !== cols || term.rows !== dims.rows) term.resize(cols, dims.rows)
      // Review F25: a grid that fits the pane is never left scrolled sideways (a dialog's focus
      // moves, a dock closing). Wide output kept at its columns scrolls on purpose and keeps it.
      if (cols <= dims.cols && host.current.scrollLeft) host.current.scrollLeft = 0
      setWide(overflow ? preserved : 0)
    }
    fitRef.current = fitGrid
    searchRef.current = search
    search.onDidChangeResults(({ resultIndex, resultCount }) => setResults({ index: resultIndex, count: resultCount }))

    /** Counts what moves or changes rows: a sliced save that sees it move starts over. */
    let changes = 0
    let parsedAt = 0
    term.onWriteParsed(() => {
      dirty = true
      parsedAt = performance.now()
      changes++
    })
    term.onResize(() => changes++)
    let slicing: { at: number; text: SlicedSerializer } | null = null
    /** "Clear scrollback" was chosen and waits for xterm: nothing may be saved before it is done. */
    let clearDue = false
    const clearBuffer = () => {
      clearDue = false
      clearTerminal(term) // fires no write, so the buffer is marked changed by hand
      changes++
      dirty = true
    }
    const saveScrollback = () => {
      if (clearDue) clearBuffer()
      if (slicing) {
        slicing = null
        dirty = true
      }
      if (!dirty || !useUi.getState().settings?.termRestoreScrollback || !term.element) return
      dirty = false
      const data = peek(() => serialize.serialize({ scrollback: 5000 }))
      return window.netaira.scrollback.save(tab.sessionId, data).catch(() => {})
    }
    // Main asks for an immediate save before the window closes or Netaira quits (review L8).
    const offFlush = registerFlush(tab.tabId, async () => {
      // A hidden tab may still be owed output (lib/output-feed): it is history too.
      if (outputFeed.waiting(tab.tabId)) {
        outputFeed.drain(tab.tabId)
        await new Promise<void>((r) => term.write('', r))
      }
      return saveScrollback()
    })
    // Off screen and quiet: its history is kept packed (lib/cold-lines).
    const offPacked = keepPacked(term, () => !activeRef.current && !slicing && performance.now() - parsedAt > 1000)
    /** The periodic save, in slices (lib/save-queue). */
    const slicedSave: Save = {
      now: () => void saveScrollback(),
      slice: (ms) => {
        if (!useUi.getState().settings?.termRestoreScrollback || !term.element || (!slicing && !dirty)) {
          slicing = null
          return 'done'
        }
        if (clearDue) return 'changed'
        if (!slicing) {
          dirty = false
          slicing = { at: changes, text: new SlicedSerializer(term, 5000) }
        }
        if (slicing.at !== changes) {
          slicing = null
          dirty = true
          return 'changed'
        }
        const text = slicing.text
        const data = peek(() => text.next(ms))
        if (data === null) return 'more'
        slicing = null
        void window.netaira.scrollback.save(tab.sessionId, data).catch(() => {})
        return 'done'
      }
    }
    // "Clear scrollback" also clears what is saved, so old history does not come back on reconnect.
    const clear = () => {
      clearBuffer()
      tableCols = 0
      historyCols = 0
      if (!disposed) fitRef.current?.()
      saveScrollback()
    }
    clearRef.current = () => {
      if (clearDue) return
      // Deleted, not only saved over with the empty screen: a locked vault takes no saves.
      void window.netaira.scrollback.clear(tab.sessionId).catch((e) => notifyError('Could not delete the saved history', e))
      if (!localText?.showing) return clear()
      // A typed "@ai" comes off first: what it wrapped onto would stay.
      clearDue = true
      localText.output(() => term.write('', () => { if (clearDue) clear() }))
    }
    const el = host.current!
    /** A confirmed paste is going through xterm right now: its text goes to the host as a paste (paced there). */
    let pasteInFlight = false
    // Measure with the real font, not the fallback. A failed load (it rejects with NetworkError)
    // opens the terminal on the fallback font instead of surfacing as an unhandled rejection.
    void document.fonts.load(`13px ${BUNDLED_FONT}`).catch(() => []).then(async () => {
      if (disposed) return
      term.open(el)
      pauseHiddenDraws(term)
      el.dataset.renderer = 'dom'
      // WebGL only while the terminal is on screen (see the [active] effect): Chromium allows 16
      // live WebGL contexts, so the 17th tab used to make the oldest one lose its context, and every
      // hidden tab kept a glyph atlas and GPU buffers for nothing (bench: 20 tabs).
      glRef.current = {
        acquire: () => {
          if (webgl || disposed || glFailed) return
          // Benchmarks (e2e builds only) can force the DOM renderer to measure the fallback path.
          if (window.netaira.testMode && localStorage.getItem('netaira:bench:renderer') === 'dom') return
          // Remote desktops, virtual machines, blocked GPU drivers.
          if (softwareGL()) return
          try {
            const addon = new WebglAddon()
            addon.onContextLoss(() => {
              if (webgl === addon) {
                webgl = null
                el.dataset.renderer = 'dom'
              }
              addon.dispose()
            })
            term.loadAddon(addon)
            webgl = addon
            el.dataset.renderer = 'webgl'
          } catch {
            // No WebGL: xterm falls back to the DOM renderer.
            glFailed = true
          }
        },
        release: () => {
          const addon = webgl
          webgl = null
          el.dataset.renderer = 'dom'
          if (!addon) return
          const contexts = contextsIn(el)
          addon.dispose()
          contexts.forEach(freeContext)
        }
      }
      removeCaret = installCaret(term, () => !!sessionSettings(tab.sessionId)?.termSmoothCaret)
      updateLigatures()
      if (activeRef.current) glRef.current.acquire()
      fit.fit()
      fitGrid()
      let queuedFit = false
      term.onRender(({ start, end }) => {
        const width = tableWidth(term, start, end, tableCols)
        if (width <= tableCols) return
        tableCols = width
        if (queuedFit) return
        queuedFit = true
        queueMicrotask(() => { queuedFit = false; if (!disposed) fitGrid() })
      })
      term.buffer.onBufferChange(fitGrid)
      installTargetLinks(term, (t, at) => setTarget({ ...t, at }), () => targetOpen.current)
      let away = false
      let incoming = 0
      term.onLineFeed(() => { if (away) incoming++ })
      const scrollPosition = () => {
        const buf = term.buffer.active
        const scrolled = buf.type === 'normal' && buf.viewportY < buf.baseY
        if (!scrolled) incoming = 0
        if (scrolled || away) setPendingLines(scrolled ? incoming : null)
        away = scrolled
      }
      term.onScroll(scrollPosition)
      let deepHistory = false
      term.onWriteParsed(() => {
        scrollPosition()
        const deep = term.buffer.active.length >= 25_000
        if (deep !== deepHistory) {
          deepHistory = deep
          el.toggleAttribute('data-deep-history', deep)
        }
      })

      // Screen reader mode (docs/ACCESSIBILITY.md): new complete lines of the active tab are queued
      // and spoken through the app's polite live region, at most once a second, summarised when long.
      // xterm's own live region is assertive and unthrottled: it is muted whenever it exists.
      const muteXtermLiveRegion = () => {
        for (const r of el.querySelectorAll('.xterm-accessibility .live-region')) {
          r.setAttribute('aria-live', 'off')
          r.setAttribute('aria-hidden', 'true')
        }
      }
      const srQueue = new AnnounceQueue()
      const srAllowed = () => {
        const st = useUi.getState()
        return !!st.settings?.termScreenReader && st.activeTabId === tab.tabId && term.buffer.active.type === 'normal'
      }
      srScheduler = new AnnounceScheduler(srQueue, announce, undefined, undefined, srAllowed)
      const cursorRow = () => term.buffer.active.baseY + term.buffer.active.cursorY
      let announcedTo = cursorRow()
      term.onWriteParsed(() => {
        const cur = cursorRow()
        if (!srAllowed()) {
          announcedTo = cur
          srQueue.clear()
          return
        }
        muteXtermLiveRegion()
        if (cur < announcedTo) announcedTo = cur // cleared, or scrolled out of the scrollback
        const lines: string[] = []
        // As shown: concealed (SGR 8) cells are spoken as blanks (lib/announce › visibleText).
        for (let y = announcedTo; y < cur; y++) lines.push(visibleText(term.buffer.active.getLine(y)))
        announcedTo = cur
        srQueue.setPartial(visibleText(term.buffer.active.getLine(cur)))
        if (lines.length) {
          srQueue.push(lines)
          srScheduler?.kick()
        }
      })
      muteXtermLiveRegion()

      const ctl = new BlockController(term, tab.tabId, tab.sessionId, () => sessionById(useUi.getState(), tab.sessionId)?.platform ?? 'auto')
      blockCtl = ctl
      term.onWriteParsed(() => ctl.written())
      setBlocks(ctl)
      const hl = new StreamHighlighter(
        (s) => local.output(() => writeWithAlerts(term, tab.tabId, s)),
        () => !raw.current && (sessionSettings(tab.sessionId)?.termHighlight ?? true),
        undefined,
        () => paintRules(sessionSettings(tab.sessionId)?.termHighlightSets)
      )
      highlighter = hl
      // When the device last wrote, and when we last sent it a key (for the fresh-prompt check below).
      let lastKeyAt = 0
      let lastOutputAt = 0
      let ac: TermAutocomplete | null = null
      terminals.set(tab.tabId, {
        term,
        focus: () => term.focus(),
        openFind: () => {
          setFindOpen(true)
          findField.current?.focus()
          findField.current?.select()
        },
        findStep: (dir) => findStepRef.current(dir),
        clear: () => clearRef.current(),
        paste: (text, o) => paste(text, o),
        write: (d) => {
          lastOutputAt = performance.now()
          ac?.output(d)
          hl.push(d)
        },
        visible: () => activeRef.current,
        ghost: () => ({ text: ac?.ghost ?? '', latencies: ac?.latencies ?? [], work: ac?.work ?? [], live: ac?.harvest.values ?? {} }),
        blocks: ctl,
        renderer: () => (webgl ? 'webgl' : 'dom')
      })
      // "@ai <question>" typed at the prompt goes to the assistant, not the device. The prefix is
      // held locally until it is resolved (see lib/aiprefix), so no keystroke races its echo.
      const aiColor = () => {
        const hex = cssVar('--c-accent').replace('#', '')
        const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
        return Number.isNaN(r) ? '\x1b[36m' : `\x1b[38;2;${r};${g};${b}m`
      }
      const ai = new AiPrefix()
      const local = new LocalText(term, (s) => aiColor() + s + '\x1b[0m', () => showMention())
      localText = local
      asking = (text) => ai.capture !== null || /^ *@ai /.test(ai.held + text)
      term.onWriteParsed(() => local.parsed())
      /** Text before the cursor on its line. */
      const beforeCursor = () => {
        const b = term.buffer.active
        return b.getLine(b.cursorY + b.viewportY)?.translateToString(true, 0, b.cursorX) ?? ''
      }
      // Mention autocomplete inside the "@ai" capture: the list follows what is typed after "@".
      // Accepting types backspaces and the name through `input` (still the capture: nothing reaches the device).
      let mention: { start: number; query: string; items: MentionSuggestion[]; index: number } | null = null
      let mentionClosed: number | null = null
      const showMention = () => {
        const cap = ai.capture
        const a = cap === null ? null : activeMention(cap)
        if (!a) mentionClosed = null
        if (!a || cap === null || mentionClosed === a.start) {
          if (mention) setMentionView((mention = null))
          return
        }
        const st = useUi.getState()
        const items = suggestMentions(a.query, { sessions: st.sessions, folders: st.folders })
        // Moved by output, not typed: the choice stays.
        const index = mention?.start === a.start && mention.query === a.query ? mention.index : 0
        mention = { start: a.start, query: a.query, items, index }
        const screen = term.element?.querySelector<HTMLElement>('.xterm-screen')
        const outer = host.current?.parentElement
        if (!screen || !outer || !term.cols || !term.rows) return
        const sr = screen.getBoundingClientRect()
        const or = outer.getBoundingClientRect()
        const cw = sr.width / term.cols
        const ch = sr.height / term.rows
        const b = term.buffer.active
        const col = Math.max(0, b.cursorX - (cap.length - a.start))
        const left = Math.max(0, Math.min(sr.left - or.left + col * cw, or.width - 320))
        // The list's height in pixels: 28 px rows, the padding and the hint footer (fleet/MentionList).
        const listHeight = Math.max(1, Math.min(items.length, 8)) * 28 + 36
        const below = sr.top - or.top + (b.cursorY + 1) * ch + 2 + listHeight <= or.height
        const pos: React.CSSProperties = below ? { position: 'absolute', left, top: sr.top - or.top + (b.cursorY + 1) * ch + 2 } : { position: 'absolute', left, bottom: or.bottom - (sr.top + b.cursorY * ch) + 2 }
        setMentionView({ items, index, pos })
      }
      const moveMention = (index: number) => {
        if (!mention) return
        mention.index = index
        setMentionView((v) => (v ? { ...v, index } : v))
      }
      pickMentionRef.current = (i: number) => {
        const item = mention?.items[i]
        if (!mention || !item || ai.capture === null) return
        const typed = characterCount(ai.capture.slice(mention.start + 1))
        input('\x7f'.repeat(typed) + item.insert.slice(1))
      }
      /** A key the list used on keydown: its keypress (Enter's "\r") must not reach xterm either. */
      let swallow: string | null = null
      const input = (d: string) => {
        const before = beforeCursor()
        // Not connected: what stands there is Netaira's own ("Press Enter to reconnect"), nothing typed.
        if (!ai.busy && offline()) ai.line = ''
        const lineBefore = ai.busy ? null : ai.line
        const o = ai.input(d, {
          mayHold: !isSecretPrompt(before),
          // Only trusted when the screen is current: device output after our last keystroke.
          atLineStart: () => lastOutputAt > lastKeyAt && isBarePrompt(before)
        })
        if (o.echo) local.set(ai.held + (ai.capture ?? ''))
        else if (mention && ai.capture === null) showMention()
        if (o.send) {
          lastKeyAt = performance.now()
          ctl.sent(o.send)
          if (pasteInFlight) window.netaira.term.paste(tab.tabId, o.send)
          else window.netaira.term.write(tab.tabId, o.send)
        }
        for (const q of o.ask) {
          // Device mentions: the fleet view with this tab's session and the mentioned ones (nothing starts).
          if (hasMentions(q)) {
            void askWithMentions(tab.tabId, q)
            continue
          }
          useUi.getState().set({ aiOpen: true })
          window.dispatchEvent(new CustomEvent('netaira:ask', { detail: { tabId: tab.tabId, text: q } }))
        }
        ac?.sent(d, lineBefore)
      }
      term.onData(input)
      // Autocomplete: ghost text and hints at the device prompt (features/terminal/autocomplete-view).
      ac = new TermAutocomplete(term, {
        platform: () => {
          const s = sessionById(useUi.getState(), tab.sessionId)
          return s && s.platform !== 'auto' ? s.platform : null
        },
        enabled: () => sessionSettings(tab.sessionId)?.termAutocomplete !== false,
        blocked: () => ai.busy || !!useUi.getState().tabs.find((t) => t.tabId === tab.tabId)?.agentBusy,
        line: () => (ai.busy ? null : ai.line),
        setLine: (line) => ai.syncDeviceLine(line),
        type: input
      })
      autocomplete = ac
      term.onWriteParsed(() => ac?.parsed())
      term.onScroll(() => ac?.refresh())
      term.onResize(() => ac?.refresh())
      // After arrows/Tab the line is unknown; a fresh, empty prompt from the device (output that
      // arrived after our last keystroke) makes it known again, so "@ai" works on the next line.
      term.onWriteParsed(() => {
        if (ai.line === null && lastOutputAt > lastKeyAt && isBarePrompt(beforeCursor())) ai.promptSeen()
      })
      term.onResize(({ cols, rows }) => window.netaira.term.resize(tab.tabId, cols, rows))
      term.onSelectionChange(() => {
        const sel = term.getSelection()
        setHasSelection(!!sel)
        const end = term.getSelectionPosition()?.end
        const grid = term.element?.querySelector('.xterm-screen')?.getBoundingClientRect()
        const pane = host.current?.parentElement?.getBoundingClientRect()
        const y = end && end.y - term.buffer.active.viewportY
        if (sel && end && grid && pane && y !== undefined && y >= 0 && y < term.rows) {
          setAttachmentAt({
            left: Math.max(4, Math.min(pane.width - 72, grid.left - pane.left + end.x * grid.width / term.cols)),
            top: Math.max(4, Math.min(pane.height - 28, grid.top - pane.top + (y + 1) * grid.height / term.rows))
          })
        } else setAttachmentAt(null)
        if (sel) void copyText(sel) // copy-on-select
      })
      // Shortcuts that belong to the app, not the device.
      term.attachCustomKeyEventHandler((e) => {
        // R reconnects an ended session, but not inside a typed "@ai" question.
        if (!ai.busy && e.type === 'keydown' && e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.altKey && !e.metaKey) {
          const live = useUi.getState().tabs.find((t) => t.tabId === tab.tabId)
          if (live && (live.state === 'down' || (live.state === 'reconnecting' && useSignals.getState()[tab.tabId]?.vitals?.retryAt))) {
            e.preventDefault()
            reconnectTab(live)
            return false
          }
        }
        // Keys xterm does not translate (Ctrl+Shift+6 = Ctrl+^): straight to the device on keydown, even
        // during an "@ai" capture, without touching the line tracking; keypress/keyup are swallowed.
        const seq = deviceKeyFor(e)
        if (seq !== undefined) {
          if (e.type === 'keydown') {
            e.preventDefault()
            ctl.sent(seq)
            window.netaira.term.write(tab.tabId, seq)
          }
          return false
        }
        if (swallow !== null && e.type !== 'keydown' && e.key === swallow) {
          if (e.type === 'keyup') swallow = null
          return false
        }
        // The mention list (inside an "@ai" capture): ↑↓ choose, Tab/Enter insert, Esc closes the list only.
        if (mention && ai.capture !== null && e.type === 'keydown') {
          const k = mentionKey(e, mention.index, mention.items.length, mentionComplete(mention.query, mention.items))
          if (k !== null) {
            e.preventDefault()
            swallow = e.key
            if (k === 'pick') pickMentionRef.current(mention.index)
            else if (k === 'close') {
              mentionClosed = mention.start
              setMentionView((mention = null))
            } else moveMention(k)
            return false
          }
        }
        if (e.type !== 'keydown') return true
        // Esc that closes something of Netaira's (the block table, a selected block) is Netaira's
        // only: sent on, IOS would take it as a prefix and swallow the next key ("show" → "how").
        // With nothing of ours open, Esc goes to the device as typed.
        if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
          const blocks = useBlocks.getState()
          if (blocks.table[tab.tabId] != null) {
            e.preventDefault()
            blocks.openTable(tab.tabId, null)
            return false
          }
          if (blocks.selected[tab.tabId] != null) {
            e.preventDefault()
            blocks.select(tab.tabId, null)
            return false
          }
        }
        // Esc stops a paced paste after the line being sent (it is not sent to the device then).
        if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && useSignals.getState()[tab.tabId]?.paste) {
          e.preventDefault()
          window.netaira.term.cancelPaste(tab.tabId)
          return false
        }
        // → / End accept the ghost text (only while one is shown; otherwise they go to the device).
        if (ac?.keydown(e)) return false
        const mod = e.ctrlKey && e.shiftKey
        if (mod && e.code === 'KeyC') {
          void copyText(term.getSelection())
          return false
        }
        if (mod && e.code === 'KeyV') {
          // Chromium pastes on this key too: left alone, the same text went to the device twice.
          e.preventDefault()
          void readClipboard().then((t) => paste(t))
          return false
        }
        return true
      })
      term.focus()

      // Credentials are resolved in main; anything missing (password, passphrase, MFA) is asked
      // for by the session host through the prompt dialog, only when the device wants it.
      // Show this session's previous history (encrypted at rest) above the new connection.
      // The tab may close during any of these awaits: then never open the connection, or it would
      // stay alive with no terminal to show it.
      // P2-9: a second connection to a session already open starts clean: the saved history is the
      // other connection's (both save under the session), and showing it here would read as this one's.
      const sibling = useUi.getState().tabs.some((t) => t.tabId !== tab.tabId && t.sessionId === tab.sessionId)
      if (useUi.getState().settings?.termRestoreScrollback && !sibling) {
        // Around an "@ai" typed already, as the device's output.
        const restore = (data: string) => new Promise<void>((r) => localText ? localText.output(() => term.write(data, r)) : term.write(data, r))
        const saved = await window.netaira.scrollback.load(tab.sessionId).catch(() => null)
        if (disposed) return
        if (saved?.data) {
          await restore(saved.data)
          if (disposed) return
          const when = fmtWhen(saved.savedAt)
          await restore(`\x1b[0m\r\n\x1b[90mrestored history from ${when}\x1b[0m\r\n`)
          if (disposed) return
          const marker = term.registerMarker(-1)
          if (marker) {
            // Review F25: the chip takes its own full row (the dim "restored history" line it sits
            // on), so it never covers device output beside it.
            const decoration = term.registerDecoration({ marker, layer: 'top', width: term.cols })
            decoration?.onRender((chip) => {
              chip.classList.add('history-chip') // full width: the .history-chip rule (styles.css)
              chip.textContent = 'Restored · ' + when
              chip.title = fmtWhen(saved.savedAt, { seconds: true, cap: true })
            })
            const shade = () => {
              const rows = Math.max(0, Math.min(term.rows, marker.line - term.buffer.active.viewportY))
              el.style.setProperty('--history-height', (rows / term.rows * 100) + '%')
            }
            term.onRender(shade)
            shade()
          }
        }
      }
      if (disposed) return
      // A tab from a saved layout waits for its turn, so a layout does not log in everywhere at once.
      await connectTurn(tab.tabId)
      if (disposed) return
      ctl.live = true
      dirty = false
      periodicSave = () => queueSave(tab.tabId, slicedSave, () => performance.now() - lastOutputAt < 1000)
      const open = async () => {
        // Opened again: said at once, since main may first wait for the credentials (1Password).
        if (reopeners.delete(tab.tabId)) useUi.getState().updateTab({ tabId: tab.tabId, state: 'connecting', detail: undefined })
        try {
          const info = await window.netaira.term.open(tab.tabId, tab.sessionId, term.cols, term.rows)
          // Closed while opening: the close went out before the open landed, so close again.
          if (disposed) return void window.netaira.term.close(tab.tabId).catch(() => {})
          syncTabState(info)
        } catch (e) {
          // Some failures happen before the host can emit a connection-state event.
          if (disposed) return
          useUi.getState().updateTab({ tabId: tab.tabId, state: 'down', detail: errorText(e) })
          reopeners.set(tab.tabId, open)
          throw e
        }
      }
      // The strip over the terminal says it already, if it can be seen and has room for a sentence.
      const said = () => activeRef.current && !modalOpen() && el.clientWidth >= 650
      await open().catch((e) => { if (!said()) notifyError(`Could not open ${tab.title}`, e) })
    })

    const paste = (text: string, o?: { confirm?: boolean }) => {
      if (!text) return
      const lines = pasteLines(text)
      // No device to take it. An "@ai" question, one line, is Netaira's own and still can.
      const lost = () => {
        if (!offline() || (lines.length < 2 && asking(text))) return false
        toast('Nothing was pasted', { description: notConnected(tab.tabId, 'paste') })
        return true
      }
      if (lost()) return
      // Edit › Paste to device… always shows what is about to be sent, even one line.
      if (lines.length < 2 && !o?.confirm) return void term.paste(text)
      // Several lines run as several commands on a device: ask first, in-app (Enter pastes, Esc cancels).
      const preview = lines.slice(0, 8).join('\n') + (lines.length > 8 ? `\n… ${lines.length - 8} more` : '')
      // Pre-flight: each line as the guard sees it, from the mode the prompt shows. It informs; it never blocks.
      const s = sessionById(useUi.getState(), tab.sessionId)
      const pf = preflight(s?.platform ?? '', lines.slice(0, MAX_PREFLIGHT), autocomplete?.currentMode() ?? null)
      // Hostname-aware guard (ENGINEER-NATIVE): a paste carrying `hostname X` or an `X#` prompt, where
      // X is not the device behind this prompt, was probably meant for another device.
      const buf = term.buffer.active
      const here = promptState([-2, -1, 0].map((d) => buf.getLine(buf.baseY + buf.cursorY + d)?.translateToString(true) ?? '').join('\n'), (s?.platform || 'auto') as AnyPlatform).hostname || undefined
      const foreign = foreignHostname(lines, here)
      const risky = pf.worst === 'disruptive' || pf.worst === 'blocked' || !!foreign
      // One fact in one place: the title has the count and each line carries its tag. The summary
      // stays only when the lines are of mixed kinds, and the caveats only when they apply.
      const mixed = (['blocked', 'disruptive', 'config', 'read'] as const).filter((k) => pf.counts[k]).length > 1
      const note = (pf.supported
        ? (mixed ? preflightSummary(pf) : '') + (pf.needsConfigure ? " You're at exec; these lines need configure terminal." : '') + (pf.modeKnown ? '' : ' The prompt mode is not known, so the lines were read from exec mode.') + (lines.length > MAX_PREFLIGHT ? ` Only the first ${MAX_PREFLIGHT} lines were checked.` : '')
        : preflightSummary(pf)
      ).trim()
      // A single line says whether it runs; several lines are several commands, which the list shows.
      const description = lines.length > 1 ? '' : /[\r\n]$/.test(text) ? 'It is sent as a command.' : 'It is typed at the prompt; nothing runs until you press Enter.'
      const place = placeOfTab(useUi.getState(), tab.tabId)
      void askConfirm(`Paste ${lines.length === 1 ? 'a line' : `${lines.length} lines`} into ${tab.title}${place ? ` (${place})` : ''}?`, description, foreign ? `Paste into ${here} anyway` : 'Paste', {
        tone: risky ? 'danger' : 'primary',
        ...(foreign ? { alert: `This looks like config for ${foreign}; you are on ${here}.` } : {}),
        preview,
        ...(note ? { note } : {}),
        ...(pf.supported ? { checked: pf.lines.slice(0, 200), more: Math.max(0, lines.length - 200) } : {}),
        // A disruptive or deny-listed line: Enter does not paste by accident.
        defaultCancel: risky
      }).then((ok) => {
        // It can end while the question is open.
        if (!ok || disposed || lost()) return
        // xterm hands the paste to onData synchronously; the host paces it when pacing is on.
        pasteInFlight = true
        try {
          term.paste(text)
        } finally {
          pasteInFlight = false
        }
      })
    }
    // Intercept native paste (Ctrl+V on some platforms, middle click) to confirm multi-line pastes.
    const onPaste = (e: ClipboardEvent) => {
      e.preventDefault()
      e.stopImmediatePropagation()
      paste(e.clipboardData?.getData('text/plain') ?? '')
    }
    el.addEventListener('paste', onPaste, true)

    // Layout: fit at most every 100 ms (trailing), so dragging a divider or a panel transition
    // does not send the device a resize storm; the last call lands after the layout settles.
    let fitTimer = 0
    let lastFit = 0
    const fitNow = () => {
      fitTimer = 0
      lastFit = performance.now()
      if (el.offsetParent !== null) fitGrid()
    }
    const ro = new ResizeObserver(() => {
      if (fitTimer) return
      fitTimer = window.setTimeout(fitNow, Math.max(0, 100 - (performance.now() - lastFit)))
    })
    ro.observe(el)
    // Review F25: focus coming back (a dialog closed) resets a sideways scroll the grid doesn't need.
    const unscroll = () => {
      if (!term.element?.style.width && el.scrollLeft) el.scrollLeft = 0
    }
    term.textarea?.addEventListener('focus', unscroll)
    // Wide output kept at its columns scrolls sideways on purpose, but typing brings the cursor
    // back into view: the prompt (the left edge, "core-sw1(config)#") is what an engineer reads first.
    const followCursor = term.onData(() => {
      if (!term.element?.style.width) return
      const screen = term.element.querySelector<HTMLElement>('.xterm-screen')
      if (!screen) return
      const x = (term.buffer.active.cursorX * screen.getBoundingClientRect().width) / term.cols
      const view = el.clientWidth - 32
      if (x < view) {
        if (el.scrollLeft) el.scrollLeft = 0
      } else if (x < el.scrollLeft || x > el.scrollLeft + view) el.scrollLeft = Math.max(0, x - view / 2)
    })
    // The padding around the grid takes the terminal theme's background too.
    const paintBg = () => {
      const bg = term.options.theme?.background ?? ''
      el.style.background = bg
      // The active tab and empty panes join the pane below in whatever colour it really paints.
      // Only the focused terminal sets it: with per-host themes, tabs paint different colours.
      const focusedTab = useUi.getState().activeTabId
      if (focusedTab && focusedTab !== tab.tabId) return
      if (bg) document.documentElement.style.setProperty('--term-paint', bg)
      else document.documentElement.style.removeProperty('--term-paint')
    }
    paintBg()
    const onTheme = () => {
      const theme = terminalTheme(sessionSettings(tab.sessionId)?.termTheme)
      term.options.theme = theme
      term.options.minimumContrastRatio = termMinContrast()
      paintBg()
    }
    // Font, cursor, scrollback and theme apply live when settings change.
    // So do a session's or folder's overrides, custom themes, and a move to another folder.
    const reapply = () => {
      const st = sessionSettings(tab.sessionId)
      if (!st) return
      applyOptions(term, terminalOptions(st))
      updateLigatures()
      // Turning screen reader mode on creates xterm's live region: mute it (we announce instead).
      for (const r of el.querySelectorAll('.xterm-accessibility .live-region')) {
        r.setAttribute('aria-live', 'off')
        r.setAttribute('aria-hidden', 'true')
      }
      paintBg()
      if (term.element) fitRef.current?.()
    }
    const unsubUi = useUi.subscribe((st, prev) => {
      if (st.settings !== prev.settings || st.folders !== prev.folders || st.sessions !== prev.sessions) reapply()
      else if (st.activeTabId !== prev.activeTabId && st.activeTabId === tab.tabId) paintBg()
      if (st.settings !== prev.settings || st.tabs !== prev.tabs) autocomplete?.refresh()
    })
    const unsubOverrides = useOverrides.subscribe(reapply)
    const unsubThemes = useThemes.subscribe(reapply)
    const motionQuery = matchMedia('(prefers-reduced-motion: reduce)')
    motionQuery.addEventListener('change', reapply)
    window.addEventListener('netaira:theme', onTheme)
    // Benchmarks (e2e builds only): run the periodic scrollback save now.
    const saveTimer = setInterval(() => periodicSave(), 30_000)
    const onBenchSave = () => periodicSave()
    if (window.netaira.testMode) window.addEventListener('netaira:bench:save-scrollback', onBenchSave)
    ;(el as HTMLDivElement & { __paste?: (t: string) => void }).__paste = paste

    return () => {
      disposed = true
      removeCaret()
      localText?.dispose()
      autocomplete?.dispose()
      blockCtl?.dispose()
      srScheduler?.dispose()
      clearInterval(saveTimer)
      cancelSave(tab.tabId)
      offFlush()
      reopeners.delete(tab.tabId)
      offPacked()
      // Output still waiting (a hidden tab that floods) is the newest history: parse it, then save and go.
      const owed = outputFeed.waiting(tab.tabId) > 0
      if (owed) outputFeed.drain(tab.tabId)
      else saveScrollback()
      clearTimeout(fitTimer)
      ro.disconnect()
      term.textarea?.removeEventListener('focus', unscroll)
      followCursor.dispose()
      el.removeEventListener('paste', onPaste, true)
      motionQuery.removeEventListener('change', reapply)
      window.removeEventListener('netaira:theme', onTheme)
      window.removeEventListener('netaira:bench:save-scrollback', onBenchSave)
      unsubUi()
      unsubOverrides()
      unsubThemes()
      terminals.delete(tab.tabId)
      outputFeed.drop(tab.tabId)
      dropSignals(tab.tabId)
      highlighter?.flush()
      glRef.current?.release()
      glRef.current = null
      folderReports.dispose()
      clearTimeout(folderTimer)
      if (!useUi.getState().tabs.some((t) => t.tabId === tab.tabId)) useFiles.setState((s) => {
        if (!s.byTab[tab.tabId]) return s
        const byTab = { ...s.byTab }
        delete byTab[tab.tabId]
        return { byTab }
      })
      if (!owed) return term.dispose()
      term.write('', () => {
        dirty = true
        saveScrollback()
        term.dispose()
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.tabId])

  // A hidden terminal gives its WebGL context back after a while (quick tab switches keep it).
  useEffect(() => {
    if (active) return void glRef.current?.acquire()
    const release = () => {
      notHidden(tab.tabId)
      glRef.current?.release()
    }
    hiddenWithContext(tab.tabId, release)
    const t = window.setTimeout(release, GL_RELEASE_MS)
    return () => {
      notHidden(tab.tabId)
      clearTimeout(t)
    }
  }, [active, tab.tabId])

  useEffect(() => {
    if (!active) return
    // Focus follows the pane, unless a divider was focused before the frame came: taking it back
    // would send that key (Home, an arrow) to the device instead. Only a divider: an overlay that
    // hands focus back on close must still land here. A dialog that opened with the tab (a reconnect
    // asking for its password) keeps it too: the password was typed into the terminal behind it.
    const before = document.activeElement
    requestAnimationFrame(() => {
      fitRef.current?.()
      const now = document.activeElement
      const leftOnDivider = now === before && now?.getAttribute('role') === 'separator'
      // Find too: the rest of the word, and its Escape, are its own.
      if (focused && useUi.getState().activeTabId === tab.tabId && (leftOnDivider || !keepsFocus(now))) termRef.current?.focus()
    })
  }, [active, focused])

  const find = (dir: 'next' | 'prev', q = query, o: { caseSensitive: boolean; regex: boolean; incremental?: boolean } = { caseSensitive, regex }) => {
    const s = searchRef.current
    if (!s) return
    if (!q) {
      s.clearDecorations()
      setResults(null)
      return
    }
    // Decorations are what make the addon report result counts.
    const accent = accentHex()
    const opts = { ...o, decorations: { matchOverviewRuler: accent, activeMatchColorOverviewRuler: accent, activeMatchBackground: accent + '66', matchBackground: accent + '22' } }
    try {
      if (dir === 'next') s.findNext(q, opts)
      else s.findPrevious(q, opts)
    } catch {
      setResults({ index: -1, count: 0 }) // an unfinished regex
    }
  }
  useLayoutEffect(() => {
    findStepRef.current = (dir) => (findOpen && query ? find(dir) : setFindOpen(true))
  })
  const closeFind = () => {
    setFindOpen(false)
    setResults(null)
    searchRef.current?.clearDecorations()
    termRef.current?.focus()
  }
  const noMatch = !!query && results?.count === 0
  const counter = !query || !results ? '' : results.count === 0 ? 'No results' : results.index < 0 ? `${results.count}+ matches` : `${results.index + 1} of ${results.count}`
  /** The pane this terminal is in (a right-click acts on it, not on the focused one). */
  const paneHere = () => {
    const ws = useUi.getState().workspaces.find((w) => paneOfTab(w.root, tab.tabId))
    return ws ? paneOfTab(ws.root, tab.tabId)?.id : undefined
  }
  const pasteFromMenu = async () => {
    const t = await readClipboard()
    ;(host.current as (HTMLDivElement & { __paste?: (t: string) => void }) | null)?.__paste?.(t)
  }

  const toggleWrap = () => {
    wrapChosen.current = true
    autoWrap.current = false
    wrap.current = !wrap.current
    setWrapped(wrap.current)
    fitRef.current?.()
  }
  return (
    <div className="relative h-full w-full bg-term" style={{ display: active ? 'block' : 'none' }}>
      {mentionView && active && <MentionList id={`term-mentions-${tab.tabId}`} items={mentionView.items} index={mentionView.index} onPick={(i) => pickMentionRef.current(i)} style={mentionView.pos} />}
      <CM.Root modal={false}>
        <CM.Trigger asChild>
          <div ref={host} onContextMenu={(e) => setMenuBlock(blocks ? (blockAtPoint(blocks, e.clientY) ?? null) : null)} className="terminal-grid absolute inset-x-0 bottom-0 top-7 overflow-x-auto overflow-y-hidden py-1.5 pl-2.5" />
        </CM.Trigger>
        <CM.Portal>
          <CM.Content {...menuSurface} className={menuContent}>
            {/* Round 3: what applies here, once. Selection items only with a selection; one Copy as
                config (the selection's when there is one, else the block's); rare items under More. */}
            {hasSelection && (
              <>
                <ContextItem label="Copy" keys="Mod+C" onSelect={() => void copyText(termRef.current?.getSelection() ?? '')} />
                <ContextItem label="Copy as config" onSelect={() => void copyText(asConfig(termRef.current?.getSelection() ?? ''))} />
                <ContextItem label="Explain selection" onSelect={() => explainSelection(tab.tabId, termRef.current ? visibleSelection(termRef.current) : '')} />
              </>
            )}
            <ContextItem label="Paste" keys="Mod+V" onSelect={() => void pasteFromMenu()} />
            {/* Nothing to send to while not connected. */}
            {tab.state === 'connected' && <ContextItem label="Paste to device…" keys={sc('edit.pasteToDevice')} onSelect={() => void readClipboard().then((t) => terminals.get(tab.tabId)?.paste?.(t, { confirm: true }))} />}
            <ContextItem label="Select all" keys={sc('edit.selectAll')} onSelect={() => termRef.current?.selectAll()} />
            <ContextItem label="Find…" keys={sc('terminal.find') ?? 'Mod+F'} onSelect={() => setFindOpen(true)} />
            {blocks && menuBlock && (
              <>
                <CM.Separator className={menuSeparator} />
                <CM.Label className={cn(menuLabel, 'font-mono')}>{menuBlock.command}</CM.Label>
                <ContextItem label="Copy output" keys={sc('blocks.copyOutput')} onSelect={() => void blocks.copyOutput(menuBlock)} />
                <ContextItem label="Copy command" keys={sc('blocks.copyCommand')} onSelect={() => void blocks.copyCommand(menuBlock)} />
                {!hasSelection && <ContextItem label="Copy as config" keys={sc('blocks.copyConfig')} onSelect={() => void blocks.copyAsConfig(menuBlock)} />}
                {useBlocks.getState().parsed[tab.tabId]?.[menuBlock.id] && <ContextItem label="Show as table" keys={sc('blocks.table')} onSelect={() => blocks.openTable(menuBlock)} />}
                {tab.state === 'connected' && <ContextItem label="Re-run" keys={sc('blocks.rerun')} onSelect={() => void blocks.rerun(menuBlock)} />}
                <ContextItem label="Ask Aira about this block" onSelect={() => blocks.ask(menuBlock)} />
              </>
            )}
            <CM.Separator className={menuSeparator} />
            <CM.Sub>
              <CM.SubTrigger className={menuItem}>
                <span className="flex-1">More</span>
                <MenuChevron />
              </CM.SubTrigger>
              <CM.Portal>
                <CM.SubContent {...menuSurface} className={menuContent} sideOffset={4}>
                  {hasSelection && (
                    <>
                      <ContextItem label="Copy as table" onSelect={() => void copyText(selectionAsTable(termRef.current?.getSelection() ?? ''))} />
                      <ContextItem label="Copy as Markdown" onSelect={() => void copyText(selectionAsMarkdown(termRef.current?.getSelection() ?? ''))} />
                      <ContextItem label="Add selection to scratchpad" onSelect={() => appendTerminalSelection(tab.tabId)} />
                    </>
                  )}
                  {blocks && menuBlock && <ContextItem label="Copy for ticket" keys={sc('blocks.copyReport')} onSelect={() => void blocks.copyForTicket(menuBlock)} />}
                  {(hasSelection || (blocks && menuBlock)) && <CM.Separator className={menuSeparator} />}
                  <ContextItem label="Command blocks…" onSelect={() => setHistoryOpen(true)} />
                  <MenuCheckboxItem as={CM.CheckboxItem} label="Command block tools" checked={blockTools} onCheckedChange={setBlockTools} />
                  <MenuCheckboxItem
                    as={CM.CheckboxItem}
                    label="Semantic colors"
                    checked={!rawColors}
                    onCheckedChange={(on) => {
                      raw.current = !on
                      setRawColors(!on)
                    }}
                  />
                  <MenuCheckboxItem as={CM.CheckboxItem} label="Wrap long lines" checked={wrapped} onCheckedChange={(on) => on !== wrapped && toggleWrap()} />
                  <ContextItem label="Clear scrollback" keys={sc('terminal.clear')} onSelect={() => clearRef.current()} />
                </CM.SubContent>
              </CM.Portal>
            </CM.Sub>
            <CM.Separator className={menuSeparator} />
            <ContextItem
              label="Split right"
              keys={sc('pane.splitRight')}
              onSelect={() => {
                const p = paneHere()
                if (p) useUi.getState().focusPane(p)
                trySplit('row')
              }}
            />
            <ContextItem
              label="Split down"
              keys={sc('pane.splitDown')}
              onSelect={() => {
                const p = paneHere()
                if (p) useUi.getState().focusPane(p)
                trySplit('column')
              }}
            />
            <ContextItem
              label="Close pane"
              keys={sc('pane.close')}
              onSelect={() => {
                const p = paneHere()
                if (p) void requestClosePane(p)
              }}
            />
          </CM.Content>
        </CM.Portal>
      </CM.Root>

      {hasSelection && attachmentAt && !selectionChip && !findOpen && <button className="terminal-pill absolute z-10" style={attachmentAt}
        onPointerDown={(e) => e.preventDefault()} onClick={() => {
          const term = termRef.current
          if (!term?.hasSelection()) return
          const selection = visibleSelection(term)
          selectDeviceChat()
          useDrafts.getState().edit(tab.tabId, { attachment: { label: 'Selected terminal output', selection } })
          useUi.getState().activate(tab.tabId)
          useUi.getState().set({ aiOpen: true })
        }}>Attach</button>}
      {target && termRef.current && (target.kind === 'interface'
        ? <InterfacePopover term={termRef.current} insert={(c) => terminals.get(tab.tabId)?.paste?.(c)} target={target} at={target.at} close={() => setTarget(null)} ask={(t) => explainSelection(tab.tabId, t)} />
        : <TargetDialog insert={(c) => terminals.get(tab.tabId)?.paste?.(c)} target={target} close={() => setTarget(null)} ask={(t) => explainSelection(tab.tabId, t)} />)}
      {historyOpen && blocks && <CommandHistory ctl={blocks} close={() => setHistoryOpen(false)} />}
      {pendingLines !== null && <button className="terminal-pill absolute bottom-3 right-3" onClick={() => { termRef.current?.scrollToBottom(); termRef.current?.focus() }}>
        Jump to bottom{pendingLines > 0 && ' · ' + pendingLines + ' new'}
      </button>}
      {/* Review F21: no block tools over the output of a session that is down or reconnecting. */}
      {blockTools && blocks && tab.state === 'connected' && <BlockLayer ctl={blocks} />}
      {blocks && <ErrorChip ctl={blocks} />}
      {blocks && <SelectionChip ctl={blocks} onShown={setSelectionChip} />}
      {blocks && <TableView ctl={blocks} />}

      <ConnectionStrip tab={tab} focused={focused} visible={active} wide={wide > 0 ? { cols: wide, wrapped, toggle: toggleWrap } : undefined} />
      <ModemStrip tabId={tab.tabId} />

      {findOpen && (
        <div
          role="search"
          aria-label="Find in scrollback"
          // The popover motion, grown from its top-right corner as if anchored to the pane's edge.
          data-side="bottom"
          style={{ '--radix-popper-transform-origin': 'top right' } as React.CSSProperties}
          // In a narrow pane the field gives way first; then the buttons take a row of their own.
          className="hop-pop @container/find absolute right-4 top-2 z-10 flex w-[min(26.75rem,calc(100%-2rem))] flex-wrap items-center gap-0.5 rounded-lg bg-overlay p-1 shadow-menu"
        >
          <Input
            ref={findRef}
            data-find-field=""
            autoFocus
            value={query}
            placeholder="Find in scrollback"
            aria-label="Find in scrollback"
            aria-invalid={noMatch || undefined}
            className="h-6 w-auto min-w-0 flex-[1_1_6rem]"
            onChange={(e) => {
              setQuery(e.target.value)
              find('next', e.target.value, { caseSensitive, regex, incremental: true })
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') find(e.shiftKey ? 'prev' : 'next')
              if (e.key === 'Escape') closeFind()
            }}
          />
          <div className="ml-auto flex min-w-0 items-center gap-0.5 [&>button]:shrink-0">
            <span aria-live="polite" className={cn('w-20 shrink-0 pl-1.5 text-right text-2xs tabular-nums @max-[230px]/find:sr-only', noMatch ? 'text-danger' : 'text-fg-subtle')}>
              {counter}
            </span>
            {(
              [
                ['Match case', 'Aa', caseSensitive, () => (setCaseSensitive(!caseSensitive), find('next', query, { caseSensitive: !caseSensitive, regex }))],
                ['Regular expression', '.*', regex, () => (setRegex(!regex), find('next', query, { caseSensitive, regex: !regex }))]
              ] as const
            ).map(([label, glyph, on, toggle]) => (
              <Tooltip key={label} label={label}>
                <button
                  type="button"
                  aria-label={label}
                  aria-pressed={on}
                  onClick={toggle}
                  className={cn(
                    'flex size-6 items-center justify-center rounded-md font-mono text-2xs transition-colors duration-[var(--dur-fast)]',
                    on ? 'bg-accent-soft text-accent' : 'text-fg-subtle hover:bg-hover hover:text-fg'
                  )}
                >
                  {glyph}
                </button>
              </Tooltip>
            ))}
            <Button variant="ghost" size="icon-sm" aria-label="Previous match" onClick={() => find('prev')}>
              <ChevronUp />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Next match" onClick={() => find('next')}>
              <ChevronDown />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Close find" onClick={closeFind}>
              <X />
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
