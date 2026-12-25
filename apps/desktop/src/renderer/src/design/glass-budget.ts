/**
 * What Liquid Glass costs, and when it is too much (docs/PERFORMANCE.md › Glass).
 *
 * The kit draws in animation frames of its own, on the window's one thread: on a slow CPU that time is
 * taken from typing and scrolling. Its files stay untouched, so its frames are told apart by what they
 * do: a callback that draws on one of the kit's WebGL contexts (glass-gpu.ts hands those out) is glass.
 */

/** Glass may take this much of a frame (16.7 ms at 60 Hz). */
export const GLASS_MS = 8
/**
 * The glass frames looked at, and how many over GLASS_MS are too many. In the incident benchmark under
 * 1 % of them are on a fast desktop and nearly all on the same one at a quarter of its CPU speed, where
 * glass alone takes typing past 50 ms (docs/PERFORMANCE.md › Glass).
 */
export const WINDOW = 60
export const TOO_MANY = 15

/** Decides, from the cost of each glass frame, when glass is more than the machine can carry. */
export class GlassBudget {
  private readonly over: boolean[] = []

  /** One glass frame took `ms`. True: step down. */
  spent(ms: number): boolean {
    this.over.push(ms > GLASS_MS)
    if (this.over.length > WINDOW) this.over.shift()
    return this.over.filter(Boolean).length >= TOO_MANY
  }
}

let drew = false
/** The last glass frames (ms), for benchmarks. */
export const glassFrames: number[] = []

/** Time every animation frame that draws on a context passed to `watch`; `spent` hears what each took. */
export function timeGlassFrames(spent: (ms: number) => void): (gl: WebGLRenderingContext | WebGL2RenderingContext) => void {
  const next = window.requestAnimationFrame
  window.requestAnimationFrame = (callback) =>
    next.call(window, (at) => {
      drew = false
      const from = performance.now()
      callback(at)
      if (!drew) return
      const ms = performance.now() - from
      glassFrames.push(ms)
      if (glassFrames.length > 2000) glassFrames.shift()
      spent(ms)
    })
  return (gl) => {
    const draw = gl.drawArrays
    gl.drawArrays = (...args) => {
      drew = true
      draw.apply(gl, args)
    }
  }
}
