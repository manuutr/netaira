/**
 * Liquid Glass draws only on a hardware GPU (docs/design/LIQUID-GLASS.md).
 *
 * The kit's engine copies its WebGL canvas into each glass surface every frame. On a GPU that is
 * cheap; on software WebGL (SwiftShader, llvmpipe, Windows' WARP, a macOS VM's paravirtual GPU:
 * virtual machines, remote desktops, CI runners) every copy is CPU work, and a launch spent over a
 * second of renderer time on it, slowing the whole app. There the kit is refused WebGL2, so it keeps its own CSS look, and
 * `design/glass.ts` keeps our own controls.
 *
 * The refusal is narrow: only `getContext('webgl2', …)` calls that ask for `premultipliedAlpha:
 * true`, which every kit renderer does and xterm's WebGL renderer never does (test/glass-gpu.test.ts
 * checks both). The kit's files stay untouched.
 *
 * e2e builds can allow software glass (`localStorage['netaira:glass'] = 'software'`, then reload), so
 * the glass specs still cover the WebGL paths on GPU-less CI runners.
 */

import { GlassBudget, timeGlassFrames } from './glass-budget'

/** Software renderers, and the paravirtual GPU of a macOS virtual machine (as slow for this; real Macs name their GPU). */
const SOFTWARE = /SwiftShader|llvmpipe|softpipe|Software Rasterizer|Microsoft Basic Render|Apple Paravirtual/i

const original = typeof HTMLCanvasElement !== 'undefined' ? HTMLCanvasElement.prototype.getContext : undefined

let gpu: boolean | null = null

/** The WebGL2 renderer's name, or null without WebGL2. Asked without the gate. */
function rendererName(): string | null {
  if (!original) return null
  try {
    const gl = original.call(document.createElement('canvas'), 'webgl2') as WebGL2RenderingContext | null
    if (!gl) return null
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '') : ''
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return name
  } catch {
    return null
  }
}

let name: string | null | undefined

/**
 * True when WebGL2 runs on the CPU (or not at all). Terminals then draw with xterm's DOM renderer: one
 * blink of the cursor is a 100 ms frame of software WebGL, every 600 ms.
 */
export function softwareGL(): boolean {
  if (name === undefined) name = rendererName()
  return name === null || SOFTWARE.test(name)
}

/** A test's or benchmark's choice (e2e builds only): glass on software WebGL, or none at all. */
function testChoice(): string | null {
  try {
    return window.netaira?.testMode ? localStorage.getItem('netaira:glass') : null
  } catch {
    return null
  }
}

/** True when WebGL2 runs on a hardware GPU (or a test allowed software glass): the kit may draw. */
export function glassGPU(): boolean {
  if (gpu !== null) return gpu
  const choice = testChoice()
  // Software glass is still WebGL2: where there is none, there is no glass either.
  gpu = choice !== 'off' && (!softwareGL() || (choice === 'software' && name !== null))
  return gpu
}

/** True for the context options every kit renderer passes, never xterm's. */
export const isKitContext = (type: string, options: unknown): boolean =>
  type === 'webgl2' && typeof options === 'object' && options !== null && (options as { premultipliedAlpha?: unknown }).premultipliedAlpha === true

/** The kit's live contexts: stepping down takes them back. */
const kit = new Set<WebGL2RenderingContext>()
let stepped = false

/**
 * Glass is more than this machine can carry (glass-budget.ts): until Netaira starts again the kit gets
 * no WebGL2, as on a software GPU, and loses what it has. It goes on with its own CSS look, and
 * design/glass.ts with our own controls.
 */
export function stepDownGlass(): void {
  if (stepped) return
  stepped = true
  gpu = false
  for (const gl of kit) gl.getExtension('WEBGL_lose_context')?.loseContext()
  kit.clear()
  console.info('Liquid Glass is off until the next start: drawing it took too long on this computer')
  window.dispatchEvent(new Event('netaira:glass'))
}

// Software glass is a test's own choice: slow, and wanted.
const budget = new GlassBudget()
const watch = original ? timeGlassFrames((ms) => void (!stepped && testChoice() !== 'software' && budget.spent(ms) && stepDownGlass())) : undefined

if (original) {
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, options?: unknown) {
    if (!isKitContext(type, options)) return original.call(this, type, options as never)
    if (!glassGPU()) return null
    const gl = original.call(this, type, options as never) as WebGL2RenderingContext | null
    if (gl && !kit.has(gl)) {
      kit.add(gl)
      watch?.(gl)
    }
    return gl
  } as typeof HTMLCanvasElement.prototype.getContext
}
