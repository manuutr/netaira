import { useEffect, useRef, useState } from 'react'
import { askAbout } from '../ai/store'
import { useDrafts } from '../ai/drafts'
import { selectDeviceChat } from '../ai/workspace-chat'
import { useUi } from '../../store'
import { useSummon } from '../summon/store'
import { canShow, claim, dismiss, hintsEnabled, release, subscribeHints, used } from '../../lib/hints'
import { visibleSelection } from '../../lib/selection-lines'
import { askable, type BlockController } from '../blocks/controller'
import { selectionChipAt, selectionEnd, selectionQualifies } from './anchor'
import { ChipButton, ChipDot, ChipSurface, gridOf, useChipSize, useEscape, useFollowGrid } from './chip'

/** How long the selection must hold still (no mouse button down) before the chip appears. */
export const SELECTION_SETTLE_MS = 300

/**
 * Feature 8 (docs/design/LIVENESS-AI.md): `Ask · Explain` at the end of a settled selection of
 * whole lines (or ~20 characters). It goes as soon as the selection clears or changes (not a
 * dismissal); Esc dismisses it. While it shows, it stands in for the terminal's Attach pill:
 * Ask attaches the same text and puts the keyboard in the composer. `onShown` tells the terminal.
 */
export function SelectionChip({ ctl, onShown }: { ctl: BlockController; onShown: (shown: boolean) => void }): React.JSX.Element | null {
  const tabId = ctl.tabId
  const term = ctl.term
  const [sel, setSel] = useState<{ key: number; endY: number; endX: number } | null>(null)
  const shown = useRef(false)
  const [ref, size] = useChipSize({ w: 104, h: 22 })
  const agentBusy = useUi((s) => !!s.tabs.find((t) => t.tabId === tabId)?.agentBusy)

  const hide = (how: 'release' | 'dismiss' | 'used') => {
    if (!shown.current) return
    shown.current = false
    if (how === 'dismiss') dismiss(tabId, 'selection')
    else if (how === 'used') used(tabId, 'selection')
    else release(tabId, 'selection')
    setSel(null)
  }
  const hideRef = useRef(hide)
  hideRef.current = hide

  useEffect(() => {
    const el = term.element
    let timer: ReturnType<typeof setTimeout> | undefined
    let down = false
    let lastKeyAt = 0
    let seq = 0
    const settle = () => {
      timer = undefined
      if (down || !term.hasSelection()) return
      const pos = term.getSelectionPosition()
      const lineLength = (y: number) => term.buffer.active.getLine(y)?.translateToString(true).length ?? 0
      if (!selectionQualifies(term.getSelection(), pos, lineLength) || !pos) return
      if (!canShow(tabId, 'selection', lastKeyAt) || !claim(tabId, 'selection')) return
      shown.current = true
      const end = selectionEnd(pos, lineLength)
      setSel({ key: ++seq, endY: end.y, endX: end.x })
    }
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(settle, SELECTION_SETTLE_MS)
    }
    const sub = term.onSelectionChange(() => {
      // A new or cleared selection: the chip goes (no penalty) and the settle timer restarts.
      hideRef.current('release')
      if (term.hasSelection()) arm()
      else clearTimeout(timer)
    })
    const data = term.onData(() => {
      lastKeyAt = Date.now()
      clearTimeout(timer)
      hideRef.current('release')
    })
    const onDown = () => (down = true)
    const onUp = () => {
      if (!down) return
      down = false
      if (term.hasSelection()) arm()
    }
    el?.addEventListener('mousedown', onDown)
    window.addEventListener('mouseup', onUp)
    const offHints = subscribeHints(() => !hintsEnabled() && hideRef.current('release'))
    return () => {
      clearTimeout(timer)
      sub.dispose()
      data.dispose()
      offHints()
      el?.removeEventListener('mousedown', onDown)
      window.removeEventListener('mouseup', onUp)
      hideRef.current('release')
    }
  }, [term, tabId])

  useFollowGrid(term, sel !== null)
  const g = sel ? gridOf(term) : null
  const at = g && sel ? selectionChipAt(g, sel.endY, sel.endX, size.w, size.h) : null
  const visible = !!at

  useEffect(() => onShown(visible), [visible, onShown])
  useEffect(() => () => onShown(false), [onShown])
  useEscape(term, visible && !agentBusy, () => hide('dismiss'))
  // The end of the selection scrolled away (new output) or the tab was hidden: give the slot back.
  useEffect(() => {
    if (sel && !visible) hideRef.current('release')
  }, [sel, visible])

  // Ask Netaira is open over this pane: its chips already carry the error and the selection.
  const summoned = useSummon((st) => st.open && st.tabId === tabId)
  if (!sel || !at || summoned) return null
  const explain = () => {
    const text = askable(visibleSelection(term))
    hide('used')
    askAbout({ tabId, text, intent: 'explain' })
  }
  const ask = () => {
    const selection = askable(visibleSelection(term))
    hide('used')
    // The device chat is where a terminal's attachment lives (as "Explain this output" does).
    selectDeviceChat()
    useDrafts.getState().edit(tabId, { attachment: { label: 'Selected terminal output', selection } })
    useUi.getState().activate(tabId)
    useUi.getState().set({ aiOpen: true })
    // The panel expands on the next frame; then its composer takes the keyboard (as "Ask the assistant" does).
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('aside[aria-label=Assistant] textarea')?.focus()))
  }
  return (
    <ChipSurface
      term={term}
      key={sel.key}
      surfaceRef={ref}
      label="Selected output"
      data-testid="selection-chip"
      data-side={at.side}
      className="hop-pop z-10"
      style={{ top: at.top, left: at.left, '--radix-popper-transform-origin': at.side === 'top' ? 'bottom left' : 'top left' } as React.CSSProperties}
      onEscape={() => {
        hide('dismiss')
        term.focus()
      }}
    >
      <ChipButton label="Ask about selection" tip="Attach the selection and write your own question" onClick={ask}>
        Ask
      </ChipButton>
      <ChipDot />
      <ChipButton label="Explain selection" tip="Ask Aira to explain the selected output" onClick={explain}>
        Explain
      </ChipButton>
    </ChipSurface>
  )
}
