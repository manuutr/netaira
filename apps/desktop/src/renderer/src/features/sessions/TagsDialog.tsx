import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Button, cn, Dialog } from '../../design'

/** A tag as stored: lower case, no spaces or commas. */
export const cleanTag = (t: string): string => t.trim().toLowerCase().replace(/^#/, '')

/** Split typed text into tags (comma or space separated). */
export const splitTags = (text: string): string[] => text.split(/[\s,]+/).map(cleanTag).filter(Boolean)

/** Existing tags that start with the text and are not chosen yet, most used first (at most 6). */
export function tagSuggestions(text: string, known: readonly string[], chosen: readonly string[]): string[] {
  const t = cleanTag(text)
  return known.filter((k) => !chosen.includes(k) && (!t || k.startsWith(t)) && k !== t).slice(0, 6)
}

interface Req {
  title: string
  tags: string[]
  known: string[]
  resolve: (tags: string[] | null) => void
}
const useTagsAsk = create<{ req: Req | null }>(() => ({ req: null }))

/**
 * P2-5: tags as chips, with the tags already in use offered as you type. Resolves with the final
 * list, or null when cancelled. `known` is every tag in use, most used first.
 */
export function askTags(title: string, tags: string[], known: string[]): Promise<string[] | null> {
  return new Promise((resolve) => useTagsAsk.setState({ req: { title, tags, known, resolve } }))
}

export function TagsDialogHost(): React.JSX.Element {
  const req = useTagsAsk((s) => s.req)
  const [chips, setChips] = useState<string[]>([])
  const [text, setText] = useState('')
  const [sel, setSel] = useState(-1)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    setChips(req?.tags ?? [])
    setText('')
    setSel(-1)
  }, [req])
  const suggestions = req ? tagSuggestions(text, req.known, chips) : []
  const add = (list: string[]) => setChips((c) => [...c, ...list.filter((t, i) => !c.includes(t) && list.indexOf(t) === i)])
  const done = (value: string[] | null) => {
    req?.resolve(value)
    useTagsAsk.setState({ req: null })
  }
  // Enter, or Save, keeps what is still typed as a tag too.
  const save = () => done([...new Set([...chips, ...splitTags(input.current?.value ?? text)])])
  const pick = (t: string) => {
    add([t])
    setText('')
    setSel(-1)
    input.current?.focus()
  }
  return (
    <Dialog
      open={!!req}
      onOpenChange={(o) => !o && done(null)}
      title={req?.title ?? ''}
      footer={
        <>
          <Button variant="secondary" onClick={() => done(null)}>Cancel</Button>
          <Button variant="primary" onClick={save}>Save tags</Button>
        </>
      }
    >
      <div
        className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border border-line-input bg-surface px-1.5 py-1 focus-within:border-accent"
        onClick={() => input.current?.focus()}
      >
        {chips.map((t) => (
          <span key={t} data-tag-chip={t} className="inline-flex h-6 items-center gap-0.5 rounded-sm bg-active pl-1.5 pr-0.5 text-xs text-fg">
            {t}
            <button type="button" aria-label={`Remove ${t}`} onClick={() => setChips((c) => c.filter((x) => x !== t))} className="flex size-4 items-center justify-center rounded-sm text-fg-subtle hover:bg-hover hover:text-fg">
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          ref={input}
          autoFocus
          aria-label="Tags"
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls="tag-suggestions"
          aria-activedescendant={sel >= 0 ? `tag-suggestion-${sel}` : undefined}
          spellCheck={false}
          value={text}
          placeholder={chips.length ? '' : 'Add tags, separated by commas'}
          onChange={(e) => {
            const v = e.target.value
            // A comma or space ends a tag.
            if (/[\s,]/.test(v)) {
              const parts = v.split(/[\s,]+/)
              const rest = parts.pop() ?? ''
              add(parts.map(cleanTag).filter(Boolean))
              setText(rest)
            } else setText(v)
            setSel(-1)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && suggestions.length) (e.preventDefault(), setSel((i) => (i + 1) % suggestions.length))
            else if (e.key === 'ArrowUp' && suggestions.length) (e.preventDefault(), setSel((i) => (i <= 0 ? suggestions.length - 1 : i - 1)))
            else if ((e.key === 'Tab' && text && suggestions.length) || (e.key === 'Enter' && sel >= 0)) {
              e.preventDefault()
              pick(suggestions[Math.max(0, sel)]!)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              save()
            } else if (e.key === 'Backspace' && !text && chips.length) setChips((c) => c.slice(0, -1))
          }}
          className="h-6 min-w-24 flex-1 bg-transparent px-1 text-sm text-fg placeholder:text-fg-subtle focus:outline-none"
        />
      </div>
      {suggestions.length > 0 && (
        <div id="tag-suggestions" role="listbox" aria-label="Tags in use" className="mt-2 flex flex-wrap gap-1">
          {suggestions.map((t, i) => (
            <button
              key={t}
              id={`tag-suggestion-${i}`}
              type="button"
              role="option"
              aria-selected={i === sel}
              tabIndex={-1}
              onClick={() => pick(t)}
              className={cn('h-6 rounded-sm px-1.5 text-xs ring-1 ring-inset ring-line-strong transition-colors duration-[var(--dur-fast)] hover:bg-hover hover:text-fg', i === sel ? 'bg-active text-fg' : 'text-fg-muted')}
            >
              #{t}
            </button>
          ))}
        </div>
      )}
    </Dialog>
  )
}
