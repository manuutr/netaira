import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type * as Monaco from 'monaco-editor/editor'
import { getTheme } from '../../design/theme'
import type { LineChange } from './changes'
import { errorText } from '../../lib/errors'

type MonacoModule = typeof import('./monaco')

let loading: Promise<MonacoModule> | null = null
/** The Monaco chunk, loaded once on the first diff (not at startup). */
export const loadMonaco = (): Promise<MonacoModule> => (loading ??= import('./monaco'))

export interface DiffHandle {
  go(dir: 'next' | 'previous'): void
  reveal(line: number, side: 'modified' | 'original'): void
}

export interface DiffSide {
  text: string
  platform: string
}

/** Monaco's diff editor over two config texts: read-only, stanza folding and sticky headers. */
export const DiffView = forwardRef<DiffHandle, { original: DiffSide; modified: DiffSide; sideBySide: boolean; collapseUnchanged: boolean; onChanges: (c: LineChange[]) => void; /** Accessible names of the two sides (Monaco's read-only text areas). */ labels?: readonly [string, string]; /** Wrap long lines instead of scrolling sideways (the approval card: every approved character in view). */ wrap?: boolean; /** The content's height in px, as it changes (a container that grows to fit). */ onHeight?: (px: number) => void }>(function DiffView(
  { original, modified, sideBySide, collapseUnchanged, onChanges, labels = ['Before', 'After'], wrap = false, onHeight },
  ref
) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null)
  const mod = useRef<MonacoModule | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const onChangesRef = useRef(onChanges)
  onChangesRef.current = onChanges
  const onHeightRef = useRef(onHeight)
  onHeightRef.current = onHeight

  useImperativeHandle(ref, () => ({
    go: (dir) => editor.current?.goToDiff(dir),
    reveal: (line, side) => {
      const e = side === 'modified' ? editor.current?.getModifiedEditor() : editor.current?.getOriginalEditor()
      e?.revealLineInCenter(line)
      e?.setPosition({ lineNumber: line, column: 1 })
      e?.focus()
    }
  }))

  useEffect(() => {
    let disposed = false
    let off: (() => void) | undefined
    loadMonaco()
      .then((m) => {
        if (disposed || !host.current) return
        mod.current = m
        const theme = () => (getTheme() !== 'light' ? 'netaira-dark' : 'netaira-light')
        const d = m.monaco.editor.createDiffEditor(host.current, {
          readOnly: true,
          originalEditable: false,
          // Monaco writes these into each side's input node itself; every updateOptions below repeats them.
          originalAriaLabel: labels[0],
          modifiedAriaLabel: labels[1],
          automaticLayout: true,
          theme: theme(),
          renderSideBySide: sideBySide,
          useInlineViewWhenSpaceIsLimited: false,
          minimap: { enabled: false },
          fontFamily: 'JetBrains Mono Variable, ui-monospace, monospace',
          fontSize: 12.5,
          lineHeight: 19,
          scrollBeyondLastLine: false,
          stickyScroll: { enabled: true, defaultModel: 'foldingProviderModel', maxLineCount: 4 },
          folding: true,
          renderOverviewRuler: false,
          ignoreTrimWhitespace: false,
          renderIndicators: true,
          hideUnchangedRegions: { enabled: collapseUnchanged, contextLineCount: 3, minimumLineCount: 6, revealLineCount: 20 },
          diffAlgorithm: 'advanced',
          contextmenu: false,
          wordWrap: wrap ? 'on' : 'off',
          diffWordWrap: wrap ? 'on' : 'off',
          // Round 7: wrap at spaces only, so GigabitEthernet1/0/2 and 255.255.255.252 stay whole
          // (Monaco's defaults also break after '/' and '.').
          ...(wrap ? { wordWrapBreakAfterCharacters: ' \t', wordWrapBreakBeforeCharacters: '' } : {}),
          scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 }
        })
        editor.current = d
        // Name each side's input node: Monaco leaves its EditContext textbox unnamed (axe: aria-input-field-name).
        const name = () => {
          for (const [side, label] of [[d.getOriginalEditor(), labels[0]], [d.getModifiedEditor(), labels[1]]] as const)
            side.getDomNode()?.querySelectorAll('.native-edit-context, textarea.inputarea').forEach((n) => n.setAttribute('aria-label', label))
        }
        name()
        d.onDidUpdateDiff(name)
        const sub = d.onDidUpdateDiff(() => onChangesRef.current((d.getLineChanges() ?? []) as LineChange[]))
        const shown = d.getModifiedEditor()
        const height = shown.onDidContentSizeChange(() => onHeightRef.current?.(shown.getContentHeight()))
        const onTheme = () => m.monaco.editor.setTheme(theme())
        window.addEventListener('netaira:theme', onTheme)
        off = () => {
          sub.dispose()
          height.dispose()
          window.removeEventListener('netaira:theme', onTheme)
        }
        setReady(true)
      })
      .catch((e: unknown) => setError(errorText(e)))
    return () => {
      disposed = true
      off?.()
      const d = editor.current
      const models = d?.getModel()
      d?.dispose()
      models?.original.dispose()
      models?.modified.dispose()
      editor.current = null
    }
    // Created once; options and models are updated below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const d = editor.current
    const m = mod.current
    if (!ready || !d || !m) return
    const prev = d.getModel()
    d.setModel({ original: m.makeModel(original.text, original.platform), modified: m.makeModel(modified.text, modified.platform) })
    prev?.original.dispose()
    prev?.modified.dispose()
  }, [ready, original.text, original.platform, modified.text, modified.platform])

  useEffect(() => {
    // The labels go with every update: Monaco rebuilds each side's options from the change alone, so
    // an update without them blanks both sides' accessible names.
    // (Typed as construction options: Monaco's update type omits the labels it does honour at runtime.)
    const opts: Monaco.editor.IDiffEditorConstructionOptions = { renderSideBySide: sideBySide, hideUnchangedRegions: { enabled: collapseUnchanged }, originalAriaLabel: labels[0], modifiedAriaLabel: labels[1] }
    editor.current?.updateOptions(opts)
  }, [ready, sideBySide, collapseUnchanged, labels[0], labels[1]])

  return (
    <div className="relative h-full min-h-0 w-full">
      <div ref={host} data-testid="backup-diff" className="absolute inset-0" />
      {!ready && !error && <div className="absolute inset-0 flex items-center justify-center text-xs text-fg-subtle">Loading the diff viewer…</div>}
      {error && <div className="absolute inset-0 flex items-center justify-center text-xs text-danger">Could not load the diff viewer: {error}</div>}
    </div>
  )
})
