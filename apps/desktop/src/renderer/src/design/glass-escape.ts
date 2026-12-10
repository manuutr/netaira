import type { KeyboardEvent } from 'react'

/**
 * Escape for a Liquid Glass popup (popover, menu) while its glass is still opening: the kit's
 * layer takes the key only once it has settled, so an Escape pressed during the opening did
 * nothing (the same gap design/early-escape.ts closes for Radix). Put it on the popup's content and
 * on its trigger; the popup must be controlled (`open` / `onOpenChange`).
 */
export function glassEscape(close: () => void): (e: KeyboardEvent) => void {
  return (e) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
    e.preventDefault()
    close()
  }
}
