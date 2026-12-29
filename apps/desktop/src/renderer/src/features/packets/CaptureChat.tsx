import { useRef } from 'react'
import { Button, Input } from '../../design'
import { openSettings } from '../../lib/settings-nav'
import { useUi } from '../../store'
import { Markdown } from '../ai/Markdown'
import { WorkspaceFollowUp } from '../ai/WorkspaceFollowUp'
import { ChatLiveProgress } from '../ai/ChatLiveProgress'
import { useStickToBottom } from '../ai/useStickToBottom'
import { detachCapture, packetTask, showPackets, usePackets } from './store'
import { AttachImageButton, ImageChips, ImageStatus, pasteImages, useDraftImages } from '../ai/ImageAttachments'
import { CAPTURE_DRAFT, useDrafts } from '../ai/drafts'
import { wireImage } from '../ai/images'
import { orSay } from '../../lib/report'

/** The capture conversation is window-scoped and also works without an open terminal. */
export function CaptureChat() {
  const { view, busy, stage, error, chatTurns, selectedFrame, draft } = usePackets()
  const configured = useUi((s) => s.settings?.aiConfigured)
  const setDraft = (draft: string) => usePackets.setState({ draft })
  const input = useRef<HTMLInputElement>(null)
  const focusInput = () => input.current?.focus()
  // Images pasted, dropped on the panel (AiPanel.tsx) or attached here go with the next question.
  const { images, blind } = useDraftImages(CAPTURE_DRAFT)
  const latest = chatTurns.at(-1)
  const log = useRef<HTMLDivElement>(null)
  useStickToBottom(log, chatTurns.length)
  // The model is asked only while analyzing; other stages (decoding, transferring) are local work.
  const asking = busy && stage.startsWith('Analyzing')
  const ask = () => {
    // Not sent when the window can tell the model can't read the images (ImageStatus says why).
    if (!view || busy || !configured || blind) return
    const question = draft.trim() || 'What stands out in this capture? Cite the frames that support your findings.'
    const sent = images
    void packetTask('Analyzing capture…', async () => {
      const answer = await window.netaira.packets.ask({ id: view.id, page: view.page, frame: selectedFrame, question, ...(sent.length ? { images: sent.map(wireImage) } : {}) })
      usePackets.setState((s) => ({ chatTurns: [...s.chatTurns, { id: crypto.randomUUID(), question, answer, ...(sent.length ? { images: sent.map((i) => i.thumb) } : {}) }] }))
      setDraft('')
      // A refused question keeps its images in the composer; an answered one clears them.
      useDrafts.getState().clear(CAPTURE_DRAFT)
    })
  }
  // Esc anywhere in the capture conversation stops the analysis (the field is disabled while it runs).
  return <section aria-label="Capture conversation" className="flex min-h-0 flex-1 flex-col" onKeyDown={(e) => {
    if (e.key !== 'Escape' || !busy || e.defaultPrevented) return
    e.preventDefault()
    void orSay('Could not stop the capture', window.netaira.packets.cancel())
  }}>
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
      {view && <><div className="min-w-0 flex-1"><strong className="block truncate text-sm" title={view.name}>{view.name}</strong>
        <span className="text-xs text-fg-muted">{view.inspected.toLocaleString()} {view.inspected === 1 ? 'frame' : 'frames'}</span></div>
        <Button size="sm" onClick={() => { usePackets.setState({ acquire: false }); showPackets() }}>Inspect frames</Button></>}
      <Button size="sm" disabled={busy} onClick={() => void detachCapture()}>{view ? 'Remove attachment' : 'Back to Aira'}</Button>
    </div>
    <div ref={log} role="log" aria-label="Capture messages" aria-live="polite" className="min-h-0 flex-1 space-y-4 overflow-auto px-3 py-3 text-sm">
      {view && !chatTurns.length && <p className="text-fg-muted">{view.signals.length
        ? view.signals.map((s) => s.label + ' · ' + s.count + ' (first seen in frame ' + s.firstFrame + ')').join('. ')
        : 'Capture ready. Ask about a protocol, conversation or failure.'}</p>}
      {chatTurns.map((turn) => <div key={turn.id} className="space-y-2"><div className="whitespace-pre-wrap font-medium">{turn.question}</div>
        {turn.images && turn.images.length > 0 && <div className="flex flex-wrap gap-1.5" data-testid="user-images">
          {turn.images.map((src, n) => <img key={n} src={src} alt={`Attached image ${n + 1}`} className="h-16 max-w-28 rounded-sm border border-line object-cover" />)}
        </div>}
        <Markdown text={turn.answer} /></div>)}
      {error && <p role="alert" className="whitespace-pre-wrap text-danger">{error}</p>}
      {busy && <ChatLiveProgress subscribe={window.netaira.packets.onProgress} model={asking} verb={asking ? 'Thinking' : stage.replace(/…$/, '') || 'Working'} hint="Esc to stop" />}
    </div>
    {latest && view && !busy && <WorkspaceFollowUp
      question="Given this capture finding, which saved device should I check next, and what should I look for?"
      evidence={[
        ...view.signals.slice(0, 3).map(s => s.label + ' first seen in frame ' + s.firstFrame + ' (' + s.count + ' total)'),
        'Capture assistant’s answer: ' + latest.answer
      ].join('\n')}
    />}
    <form className="space-y-2 border-t border-line px-3 py-2" onSubmit={(e) => { e.preventDefault(); ask() }}>
      <ImageChips draftKey={CAPTURE_DRAFT} focus={focusInput} />
      <Input ref={input} aria-label="Question about attached capture" placeholder="Ask about this capture…" value={draft} maxLength={2000} disabled={!view || busy} onChange={(e) => setDraft(e.target.value)} onPaste={(e) => pasteImages(e, CAPTURE_DRAFT)} />
      <ImageStatus draftKey={CAPTURE_DRAFT} />
      <div className="@container/attach flex items-center justify-between gap-2">
        {view && <AttachImageButton draftKey={CAPTURE_DRAFT} focus={focusInput} />}
        <span className="mr-auto text-xs text-fg-muted">Asking shares sampled frame metadata. Payloads stay local.</span>
        {busy ? <Button size="sm" onClick={() => void orSay('Could not stop the capture', window.netaira.packets.cancel())}>Cancel</Button> : configured
          ? <Button type="submit" size="sm" variant="primary" disabled={!view}>{draft.trim() ? 'Send' : 'Analyze capture'}</Button>
          : <Button size="sm" onClick={() => openSettings('assistant')}>Connect a model…</Button>}
      </div>
    </form>
  </section>
}
