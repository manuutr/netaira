import { ArrowUp, CircleStop, Paperclip, Terminal, X } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { acceptMention, activeMention, parseMentions, suggestMentions } from '@shared/mentions'
import { Button, cn, Tooltip, PlatformChip } from '../../design'
import { productionTab } from '../../lib/endpoint'
import { attachButton, composerAction, composerField, composerInput, ghostChip } from './look'
import { PLATFORM_SHORT } from '../../lib/platforms'
import { outputExcerpt } from '../../lib/command-evidence'
import { terminals } from '../../lib/terminals'
import { useUi } from '../../store'
import { MentionList, mentionComplete, mentionKey } from '../fleet/MentionList'
import { askWithMentions, hasMentions } from '../fleet/mentions'
import { ModelPill } from './ModelMenu'
import { useAi } from './store'
import { useDrafts } from './drafts'
import { AttachImageButton, ImageChips, ImageStatus, pasteImages, useDraftImages } from './ImageAttachments'
import { setComposerListening } from './useAiraState'
import { SendNextNote, useSendNext } from './useSendNext'

// Memoised: the panel re-renders with every repaint of a streaming answer.
export const AssistantComposer = memo(function AssistantComposer({ tabId, sessionName, running }: { tabId: string; sessionName: string; running: boolean }): React.JSX.Element {
  const sessions = useUi((s) => s.sessions)
  const settings = useUi((s) => s.settings)
  const folders = useUi((s) => s.folders)
  const input = useRef<HTMLTextAreaElement>(null)
  // Aira listens while the composer has focus and text (one boolean, set only when it flips).
  const [focused, setFocused] = useState(false)
  // Global read-only, or this session tagged Production: Aira only reads either way.
  const production = useUi((s) => {
    const tab = s.tabs.find((t) => t.tabId === tabId)
    return productionTab(tab, s.sessions.find((x) => x.id === tab?.sessionId))
  })
  const readOnly = useUi((s) => s.settings?.aiReadOnly ?? true) || production
  // The "@ adds devices" hint only while the field is wide enough to keep the placeholder on one
  // line (second pass): a wrapped placeholder makes an empty composer look two lines tall.
  const [roomy, setRoomy] = useState(true)
  const asking = `Ask about ${sessionName}${readOnly ? ' (read-only)' : ''}…`
  useEffect(() => {
    const el = input.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // The full placeholder's width in the field's own font (measured once per text, not per resize).
    const ctx = document.createElement('canvas').getContext('2d')
    const cs = getComputedStyle(el)
    if (ctx) ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
    const need = (ctx?.measureText(`${asking} @ adds devices`).width ?? 300) + 4
    const ro = new ResizeObserver(([e]) => setRoomy((e?.contentRect.width ?? 0) >= need))
    ro.observe(el)
    return () => ro.disconnect()
  }, [asking])
  const composer = useDrafts((s) => s.byTab[tabId])
  const draft = composer?.text ?? ''
  const hasText = !!draft.trim()
  useEffect(() => setComposerListening(focused && hasText), [focused, hasText])
  useEffect(() => () => setComposerListening(false), [])
  const attachment = composer?.attachment
  const { images, blind } = useDraftImages(tabId)
  const focusInput = () => input.current?.focus()
  const setDraft = (text: string) => useDrafts.getState().edit(tabId, { text })
  const [needsCommand, setNeedsCommand] = useState(false)
  const attach = () => {
    const controller = terminals.get(tabId)?.blocks
    const block = controller?.current()
    if (!controller || !block) {
      setNeedsCommand(true)
      return
    }
    setNeedsCommand(false)
    useDrafts.getState().edit(tabId, { attachment: controller.attachment(block) })
    input.current?.focus()
  }

  // @-mentions (F11): "@" opens a list of saved sessions; a question that mentions devices opens
  // the fleet view with them (this tab's session first) instead of asking this tab's assistant.
  const [caret, setCaret] = useState(0)
  const [mIndex, setMIndex] = useState(0)
  const [mClosed, setMClosed] = useState<number | null>(null)
  const active = activeMention(draft, caret)
  const mItems = active ? suggestMentions(active.query, { sessions, folders }) : []
  const mOpen = !!active && mClosed !== active.start
  const syncCaret = (el: HTMLTextAreaElement) => setCaret(el.selectionStart ?? el.value.length)
  const pickMention = (i: number) => {
    const item = mItems[i]
    if (!active || !item) return
    const r = acceptMention(draft, active.start, caret, item)
    // Commit the replacement before placing the caret. A later frame could rewind past the next keystroke.
    flushSync(() => {
      setDraft(r.text)
      setCaret(r.caret)
      setMIndex(0)
    })
    input.current?.setSelectionRange(r.caret, r.caret)
  }

  const send = () => {
    if (!draft.trim()) return
    setMClosed(null)
    const q = draft.trim().replace(/^@ai\s+/i, '')
    if (hasMentions(q)) {
      if (attachment || images.length) {
        setMClosed(active?.start ?? null)
        return
      }
      void askWithMentions(tabId, q)
      setDraft('')
      return
    }
    if (blind) return
    if (running) return next.queue()
    void useAi.getState().ask(tabId, q, attachment?.selection, undefined, images.length ? { images } : undefined)
    useDrafts.getState().clear(tabId)
  }

  const next = useSendNext({ running, draft, mark: () => useAi.getState().byTab[tabId]?.endedWell, send })

  return (
    <>
      {parseMentions(draft).map((m) => {
        const session = m.kind === 'session' && sessions.find((s) => s.name.toLowerCase() === m.ref.toLowerCase())
        if (!session || (mOpen && active?.start === m.start)) return null
        return <button key={m.start} className={cn(ghostChip, 'mb-1 mr-1')} aria-label={'Remove mention ' + session.name} onClick={() => { setDraft(draft.slice(0, m.start) + draft.slice(m.end)); input.current?.focus() }}>
          <PlatformChip>{PLATFORM_SHORT[session.platform]}</PlatformChip> {session.name} <X className="inline size-3" />
        </button>
      })}
      {attachment && (
        <div className="mb-1.5 flex min-w-0 items-center gap-1.5 rounded border border-line bg-raised pl-2 text-xs animate-evidence-in">
          <Terminal aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
          <details className="min-w-0 flex-1 py-1 font-mono">
            <summary className="cursor-pointer truncate text-fg" title={attachment.label}>{attachment.label}</summary>
            <pre tabIndex={0} aria-label="Attached output" className="selectable max-h-36 overflow-auto py-2 text-fg-muted">{outputExcerpt(attachment.selection)}</pre>
          </details>
          <Button variant="ghost" size="icon-sm" aria-label="Remove attachment" onClick={() => {
            useDrafts.getState().edit(tabId, { attachment: undefined })
            input.current?.focus()
          }}><X /></Button>
        </div>
      )}
      <ImageChips draftKey={tabId} focus={focusInput} />
      {/* Dropped images reach this draft through the panel's drop handler (AiPanel.tsx). */}
      <div className={composerField}>
        {mOpen && <MentionList id="composer-mentions" items={mItems} index={Math.min(mIndex, Math.max(0, mItems.length - 1))} onPick={pickMention} className="absolute bottom-full left-0 mb-1" />}
        <textarea
          ref={input}
          data-aira-composer=""
          value={draft}
          rows={1}
          aria-autocomplete="list"
          aria-controls={mOpen ? 'composer-mentions' : undefined}
          aria-activedescendant={mOpen && mItems.length ? `composer-mentions-${Math.min(mIndex, mItems.length - 1)}` : undefined}
          onChange={(e) => {
            setDraft(e.target.value)
            syncCaret(e.target)
            setMIndex(0)
            // Esc closes the list for that one mention only: a new mention (or none) clears it.
            if (activeMention(e.target.value, e.target.selectionStart ?? e.target.value.length)?.start !== mClosed) setMClosed(null)
          }}
          onSelect={(e) => syncCaret(e.currentTarget)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPaste={(e) => pasteImages(e, tabId)}
          onKeyDown={(e) => {
            if (mOpen && active) {
              const k = mentionKey(e.nativeEvent, Math.min(mIndex, Math.max(0, mItems.length - 1)), mItems.length, mentionComplete(active.query, mItems))
              if (k !== null) {
                e.preventDefault()
                e.stopPropagation()
                if (k === 'pick') pickMention(Math.min(mIndex, mItems.length - 1))
                else if (k === 'close') setMClosed(active.start)
                else setMIndex(k)
                return
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
            if (e.key === 'Escape' && next.queued) {
              e.preventDefault()
              next.unqueue()
              return
            }
            // While a run is on, Esc bubbles to the panel, which stops it; otherwise it goes back to the terminal.
            if (e.key === 'Escape' && !running) terminals.get(tabId)?.focus()
          }}
          placeholder={`${asking}${roomy ? ' @ adds devices' : ''}`}
          className={composerInput}
        />
        <div className="@container/attach flex min-w-0 items-center gap-1">
          <Tooltip label={attachment ? 'Replace attached output' : 'Attach command output'} side="top">
            <button type="button" className={attachButton} onClick={attach}>
              <Paperclip aria-hidden className="size-4" /><span className="sr-only @min-[560px]/attach:not-sr-only">{attachment ? 'Replace attached output' : 'Attach command output'}</span>
            </button>
          </Tooltip>
          <AttachImageButton draftKey={tabId} focus={focusInput} />
          {settings?.aiConfigured && <ModelPill settings={settings} />}
          {running ? (
            <Tooltip label="Stop">
              <Button size="icon-sm" variant="secondary" aria-label="Stop" className={composerAction} onClick={() => useAi.getState().cancel(tabId)}>
                <CircleStop />
              </Button>
            </Tooltip>
          ) : (
            <Button size="icon-sm" variant="primary" aria-label="Send" className={composerAction} disabled={!draft.trim() || !!blind} onClick={() => send()}>
              <ArrowUp />
            </Button>
          )}
        </div>
      </div>
      {(attachment || images.length > 0) && hasMentions(draft) && (
        <p role="status" className="mt-1 px-1.5 text-xs text-fg-muted">Remove the {attachment ? 'attachment' : 'images'} to ask across devices.</p>
      )}
      <SendNextNote queued={next.queued} />
      <ImageStatus draftKey={tabId} />
      {needsCommand && <p role="status" className="mt-1 px-1.5 text-xs text-fg-muted">Run a command in this terminal first, then attach its output.</p>}
    </>
  )
})
