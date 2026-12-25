/**
 * WebGL contexts of terminals. xterm's addon drops its context without freeing it: its textures and
 * buffers (tens of MB a tab) then wait for a garbage collection, which destroys them all at once on
 * the window's thread (20 tabs: a freeze of 370 ms). Here they are freed when they are let go, and
 * only the few terminals hidden last keep theirs for a quick switch back.
 */

/** Hidden terminals that keep their context (each for GL_RELEASE_MS at most, TerminalView). */
export const MAX_HIDDEN = 3

/** The contexts drawn on by the canvases in `el`. Ask before the addon is disposed: it takes its canvas along. */
export function contextsIn(el: Element): WebGL2RenderingContext[] {
  // A canvas that already draws in 2D (the addon's link layer) answers null.
  return [...el.querySelectorAll('canvas')].flatMap((c) => c.getContext('webgl2') ?? [])
}

/** Give the GPU its memory back now. The canvas must be out of use. */
export function freeContext(gl: WebGL2RenderingContext): void {
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  gl.canvas.width = gl.canvas.height = 0
}

const hidden = new Map<string, () => void>()

/** `id` went off screen with its context: past MAX_HIDDEN, the one hidden longest lets go now. */
export function hiddenWithContext(id: string, release: () => void): void {
  hidden.delete(id)
  hidden.set(id, release)
  for (const [old, free] of hidden) {
    if (hidden.size <= MAX_HIDDEN) break
    hidden.delete(old)
    free()
  }
}

/** On screen again, released, or closed. */
export function notHidden(id: string): void {
  hidden.delete(id)
}
