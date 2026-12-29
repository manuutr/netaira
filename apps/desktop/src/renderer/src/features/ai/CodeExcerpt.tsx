import { Tooltip } from '../../design'
import { Check, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { notifyError } from '../../lib/connect'
import { writeClipboard } from '../../lib/clipboard'
import { askConfirm } from '../../lib/confirm'
import { citeLabel, citeTab, revealCite, selecting } from '../../lib/cite'
import { toast } from '../../lib/notify'
import { terminals } from '../../lib/terminals'
import { placeOfTab } from '../sessions/Place'
import { activeTab, useUi } from '../../store'

export function CodeExcerpt({ text, language, tabId, citeIn }: { text: string; language: string; tabId?: string; citeIn?: readonly string[] }) {
  const [copied, setCopied] = useState(false)
  const [index, choose] = useState(0)
  const readOnly = useUi((s) => s.settings?.aiReadOnly !== false)
  const tab = useUi((s) => s.tabs.find((t) => t.tabId === tabId))
  const lines = text.split('\n').filter((line) => line.trim())
  const line = lines[index] ?? ''
  async function copy() {
    try { await writeClipboard(text); setCopied(true) }
    catch (err) { notifyError('Could not copy the code', err) }
  }
  const printable = /^[\x20-\x7e]+$/.test(line)
  const reason = readOnly ? 'Read-only is on' : tab?.state !== 'connected' ? 'Connect the terminal first' : !printable ? 'Choose a printable CLI line' : 'Review this line before inserting it at the prompt'
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(timer)
  }, [copied])
  async function stage() {
    if (readOnly || !tab || !printable || tab.state !== 'connected') return
    const device = terminals.get(tab.tabId)
    const place = placeOfTab(useUi.getState(), tab.tabId)
    if (!device || !await askConfirm(`Insert into ${tab.title}${place ? ` (${place})` : ''}?`, 'Review the exact line. Press Enter at the device prompt to run it.', 'Insert line', { tone: 'primary', preview: line, defaultCancel: true })) return
    const ui = useUi.getState()
    const active = activeTab(ui)
    if (ui.settings?.aiReadOnly !== false || active?.tabId !== tab.tabId || active.state !== 'connected' || terminals.get(tab.tabId) !== device) return
    device.term.paste(line)
    device.focus()
  }
  return <div className="my-2 rounded-md border border-line bg-term">
    <pre tabIndex={0} className="selectable overflow-x-auto p-2.5 font-mono text-xs text-fg">{citeIn?.length ? <CitedLines text={text} citeIn={citeIn} /> : text}</pre>
    <div className="flex flex-wrap items-center gap-2 border-t border-line p-1.5 text-2xs">
      <span className="mr-auto text-fg-subtle">{language || 'Code'}</span>
      <button aria-label={copied ? 'Copied' : 'Copy code'} className="inline-flex items-center gap-1" onClick={() => void copy()}><span key={copied ? 'done' : 'copy'} className="hop-swap inline-flex">{copied ? <Check /> : <Copy />}</span> {copied ? 'Copied' : 'Copy'}</button>
      {tabId && <>{lines.length > 1 && <select aria-label="CLI line to insert" value={index} onChange={(e) => choose(Number(e.target.value))}>{lines.map((_, i) => <option key={'line-' + (i + 1)} value={i}>Line {i + 1}</option>)}</select>}
        {/* A disabled button gets no pointer events: the tooltip sits on a wrapper so it still says why. */}
        <Tooltip label={reason}><span className="inline-flex"><button aria-label={'Send to terminal. ' + reason} disabled={readOnly || !printable || tab?.state !== 'connected'} className="disabled:text-fg-subtle enabled:text-accent" onClick={() => void stage()}>Send to terminal</button></span></Tooltip></>}
    </div>
  </div>
}

/**
 * The block's lines, where each one that is a line of this session's terminal (lib/cite) links back
 * to it, as inline code does in Markdown.tsx: models quote device output in fenced blocks more than
 * anywhere else. Lines that match nothing stay plain text.
 */
function CitedLines({ text, citeIn }: { text: string; citeIn: readonly string[] }) {
  const lines = text.split('\n')
  return <>{lines.map((l, i) => {
    const end = i < lines.length - 1 ? '\n' : ''
    const tabId = citeTab(citeIn, l, false, true)
    if (!tabId) return l + end
    return <span key={i}><Tooltip label={citeLabel(citeIn, tabId)}><button
      type="button"
      data-cite=""
      onClick={(e) => { if (e.detail > 0 && selecting()) return; if (!revealCite(citeTab(citeIn, l, true, true) ?? tabId, l, true)) toast('That line is no longer in the terminal', { id: 'cite-gone' }) }}
      className="select-text whitespace-pre text-left [font:inherit] underline decoration-fg-subtle decoration-dotted underline-offset-2 hover:decoration-accent focus-visible:decoration-accent"
    >{l}</button></Tooltip>{end}</span>
  })}</>
}
