import { useRef } from 'react'
import { askConfirm } from './confirm'

/**
 * A form that would lose typed text asks before it goes: on Esc, its close button or a press outside
 * (all easy to do by accident). A form's own Cancel button is the decision itself, and does not ask.
 * `what` is the thing being edited: "core-sw1", "the new session".
 */
export function useUnsaved(dirty: boolean, what: string): (then: () => void) => void {
  const asking = useRef(false)
  const keptAt = useRef(-Infinity)
  return (then) => {
    // The Esc that answers the question also reaches the form a moment later (its layer is on top
    // again by then): a close right after "Keep editing" is that same key, not a new request.
    if (asking.current || performance.now() - keptAt.current < 250) return
    if (!dirty) return then()
    asking.current = true
    void askConfirm(`Discard changes to ${what}?`, 'Your edits are not saved.', 'Discard', { cancel: 'Keep editing', defaultCancel: true, keepFocus: true }).then((discard) => {
      asking.current = false
      if (discard) then()
      else keptAt.current = performance.now()
    })
  }
}
