import { useId, useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
import { askConfirm } from './confirm'

/**
 * A form that would lose typed text asks before it goes: on Esc, its close button or a press outside
 * (all easy to do by accident). A form's own Cancel button is the decision itself, and does not ask.
 * `what` is the thing being edited: "core-sw1", "the new session". While it is saving it stays open:
 * the save closes it, or fails and needs the text (and the place to say why).
 */
export function useUnsaved(dirty: boolean, what: string, saving = false): (then: () => void) => void {
  const asking = useRef(false)
  const keptAt = useRef(-Infinity)
  return (then) => {
    // The Esc that answers the question also reaches the form a moment later (its layer is on top
    // again by then): a close right after "Keep editing" is that same key, not a new request.
    if (saving || asking.current || performance.now() - keptAt.current < 250) return
    if (!dirty) return then()
    asking.current = true
    void askConfirm(`Discard changes to ${what}?`, 'Your edits are not saved.', 'Discard', { cancel: 'Keep editing', defaultCancel: true, keepFocus: true }).then((discard) => {
      asking.current = false
      if (discard) then()
      else keptAt.current = performance.now()
    })
  }
}

/** Typed text in forms drawn inside a dialog's page (Settings › Controllers), by form, for the dialog to ask about. */
const useDrafts = create<{ by: Record<string, string> }>(() => ({ by: {} }))

/** A form inside a page says it has typed text; `what` as in useUnsaved. It is forgotten as the form goes. */
export function useInnerDraft(dirty: boolean, what: string): void {
  const id = useId()
  // Layout effects: the dialog knows in the same step as the keystroke, so an Esc right behind it asks.
  useLayoutEffect(() => {
    if (!dirty) return
    useDrafts.setState((s) => ({ by: { ...s.by, [id]: what } }))
    return () => useDrafts.setState(({ by: { [id]: _, ...by } }) => ({ by }))
  }, [id, dirty, what])
}

/** What the forms inside this dialog would lose, or null: "the new controller and Lab tools". */
export const useInnerDrafts = (): string | null => useDrafts((s) => Object.values(s.by).join(' and ') || null)
