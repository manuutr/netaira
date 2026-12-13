import { Fragment, memo, type ReactNode } from 'react'
import { Tooltip } from '../../design'
import { citeLabel, citeTab, revealCite, selecting } from '../../lib/cite'
import { toast } from '../../lib/notify'
import { CodeExcerpt } from './CodeExcerpt'
import { parseMarkdown, type Align, type Block, type Inline } from './markdown-parse'

/**
 * Assistant answers as Markdown. Builds React elements only (no innerHTML), so model output can
 * never inject markup. Parsing lives in markdown-parse.ts (unit-tested).
 */
const codeClass = 'rounded-sm bg-active px-1 py-px font-mono text-xs text-fg'

/** Where quotes link: one tab's terminal (the device chat), or any of several (the workspace chat). */
type CiteIn = readonly string[] | undefined

/**
 * Inline code that is a line of a terminal in `citeIn` (lib/cite): a link back to it, so a finding
 * can be checked where the device said it. Anything else stays plain code.
 */
function CodeSpan({ v, citeIn }: { v: string; citeIn: CiteIn }): React.JSX.Element {
  const tabId = citeIn?.length ? citeTab(citeIn, v) : null
  if (!tabId) return <code className={codeClass}>{v}</code>
  return (
    <Tooltip label={citeLabel(citeIn!, tabId)}>
      <button
        type="button"
        data-cite=""
        onClick={(e) => { if (e.detail > 0 && selecting()) return; if (!revealCite(citeTab(citeIn!, v, true) ?? tabId, v)) toast('That line is no longer in the terminal', { id: 'cite-gone' }) }}
        className={codeClass + ' select-text underline decoration-fg-subtle decoration-dotted underline-offset-2 hover:decoration-accent focus-visible:decoration-accent'}
      >
        {v}
      </button>
    </Tooltip>
  )
}

function spans(c: Inline[], key: string, citeIn: CiteIn): ReactNode[] {
  return c.map((n, i) => {
    const k = `${key}-${i}`
    switch (n.t) {
      case 'text':
        return n.v
      case 'code':
        return <CodeSpan key={k} v={n.v} citeIn={citeIn} />
      case 'strong':
        return (
          <strong key={k} className="font-semibold text-fg">
            {spans(n.c, k, citeIn)}
          </strong>
        )
      case 'em':
        return (
          <em key={k} className="italic">
            {spans(n.c, k, citeIn)}
          </em>
        )
      case 'del':
        return (
          <del key={k} className="text-fg-subtle">
            {spans(n.c, k, citeIn)}
          </del>
        )
    }
  })
}

const alignClass = (a: Align) => (a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left')

function block(b: Block, k: string, citeIn: CiteIn, tabId?: string): ReactNode {
  switch (b.t) {
    case 'code':
      return <CodeExcerpt key={k} text={b.v} language={b.lang} tabId={tabId} citeIn={citeIn} />
    case 'h':
      return (
        <div key={k} className={`mb-1 mt-3 font-semibold text-fg first:mt-0 ${b.level <= 2 ? 'text-base' : 'text-sm'}`}>
          {spans(b.c, k, citeIn)}
        </div>
      )
    case 'ul':
      return (
        <ul key={k} className="my-1.5 list-disc space-y-0.5 pl-5 marker:text-fg-subtle">
          {b.items.map((it, j) => (
            <li key={j}>{spans(it, `${k}-${j}`, citeIn)}</li>
          ))}
        </ul>
      )
    case 'ol':
      return (
        <ol key={k} start={b.start} className="my-1.5 list-decimal space-y-0.5 pl-5 marker:text-fg-subtle">
          {b.items.map((it, j) => (
            <li key={j}>{spans(it, `${k}-${j}`, citeIn)}</li>
          ))}
        </ol>
      )
    case 'table':
      return (
        <div key={k} className="my-2 overflow-x-auto rounded-md border border-line">
          <table className="w-full border-collapse text-xs leading-[1.45]">
            <thead className="bg-active/60">
              <tr>
                {b.head.map((c, j) => (
                  <th key={j} scope="col" className={`whitespace-nowrap border-b border-line px-2.5 py-1.5 font-semibold text-fg ${alignClass(b.align[j] ?? null)}`}>
                    {spans(c, `${k}-h${j}`, citeIn)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri} className="border-b border-line/60 last:border-b-0">
                  {r.map((c, j) => (
                    <td key={j} className={`px-2.5 py-1.5 align-top ${j === 0 ? 'whitespace-nowrap text-fg' : ''} ${alignClass(b.align[j] ?? null)}`}>
                      {spans(c, `${k}-${ri}-${j}`, citeIn)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'quote':
      return (
        <blockquote key={k} className="my-2 border-l-2 border-line-strong pl-3 text-fg-subtle">
          {b.c.map((x, j) => block(x, `${k}-${j}`, citeIn, tabId))}
        </blockquote>
      )
    case 'hr':
      return <hr key={k} className="my-3 border-line" />
    case 'p':
      return (
        <p key={k} className="my-1.5 first:mt-0">
          {b.lines.map((l, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {spans(l, `${k}-${j}`, citeIn)}
            </Fragment>
          ))}
        </p>
      )
  }
}

/**
 * `tabId`: the device chat's tab (quotes link to its terminal, code can be sent to it). `citeIn`:
 * the tabs whose terminals quotes may link to, when there are several (the workspace chat).
 */
// Memoised: a parent re-renders on every keystroke in its composer, and each quote is looked up in
// the terminals (lib/cite). A new answer, tab or terminal output re-renders it as usual.
export const Markdown = memo(function Markdown({ text, tabId, citeIn }: { text: string; tabId?: string; citeIn?: readonly string[] }): React.JSX.Element {
  const scope = citeIn ?? (tabId ? [tabId] : undefined)
  return <div className="selectable text-sm leading-[1.6] text-fg">{parseMarkdown(text).map((b, i) => block(b, String(i), scope, tabId))}</div>
})
