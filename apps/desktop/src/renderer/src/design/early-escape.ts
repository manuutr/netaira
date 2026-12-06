import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'

/** Escape events a surface's own Radix layer handled (so the early handler steps aside). */
const handled = new WeakSet<KeyboardEvent>()

/**
 * Escape for a Radix modal surface (Dialog, CommandSurface, the tour card) while it is opening.
 *
 * Radix acts on Escape only once the new layer has registered and re-rendered (effects, after
 * paint). Before that, a field with `autoFocus` already has focus (it is focused at commit), and the
 * layer the surface was opened from (a context menu still fading out) counts as the top layer and
 * takes the key. Either way that Escape did nothing and the surface stayed open (menu.spec flake,
 * #147; a fast typist can hit it too).
 *
 * For that moment only, a React handler on the content closes the surface: live from commit. It
 * steps aside when the key comes from a portalled layer opened from the surface (outside the content
 * in the DOM, inside it in React), when the surface's own Radix layer handled it, or when the
 * surface's `onEscapeKeyDown` keeps it open. Once open has settled, Radix owns Escape as before.
 *
 * Pass the returned `onEscapeKeyDown` to Radix's Content (it wraps yours) and `onKeyDown` to the
 * same Content.
 */
export function useEarlyEscape(
  open: boolean,
  close: () => void,
  onEscapeKeyDown?: (e: KeyboardEvent) => void
): { onEscapeKeyDown: (e: KeyboardEvent) => void; onKeyDown: (e: ReactKeyboardEvent) => void } {
  const settled = useRef(false)
  useEffect(() => {
    settled.current = false
    if (!open) return
    // After Radix's own effects and the re-render they trigger.
    const t = setTimeout(() => (settled.current = true), 250)
    return () => clearTimeout(t)
  }, [open])
  return {
    onEscapeKeyDown: (e) => {
      handled.add(e)
      onEscapeKeyDown?.(e)
    },
    onKeyDown: (e) => {
      if (settled.current || e.key !== 'Escape' || e.nativeEvent.isComposing || handled.has(e.nativeEvent)) return
      // currentTarget, not a ref: the autoFocus field takes focus during commit, before refs attach.
      if (!(e.currentTarget as Node).contains(e.target as Node)) return
      // The surface's own onEscapeKeyDown keeps it open by preventDefault. Asked on a copy: the
      // original may already be marked handled by the layer that took the key.
      if (onEscapeKeyDown) {
        const n = e.nativeEvent
        const ask = new KeyboardEvent('keydown', { key: n.key, code: n.code, shiftKey: n.shiftKey, ctrlKey: n.ctrlKey, altKey: n.altKey, metaKey: n.metaKey, cancelable: true })
        onEscapeKeyDown(ask)
        if (ask.defaultPrevented) return
      }
      e.preventDefault()
      close()
    }
  }
}
