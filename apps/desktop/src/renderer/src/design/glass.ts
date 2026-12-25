import { useSyncExternalStore } from 'react'
import { glassGPU } from './glass-gpu'

/**
 * Where the Liquid Glass kit (components/liquid-glass, docs/design/LIQUID-GLASS.md) may draw.
 *
 * The kit's engine falls back to plain CSS on its own when WebGL2 is missing, but its Switch,
 * Checkbox and RangeSlider (controls/) draw nothing at all there: a VM, a remote desktop or a GPU
 * the driver blocks would show a label with no control. Software WebGL counts as none (glass-gpu.ts).
 * So every placement of those three goes through `useGlass()` and renders our own control when it is false. The high-contrast theme also
 * keeps our own controls: glass bends what is behind it, which is the opposite of what that theme is for.
 */
/** WebGL2 on a hardware GPU (design/glass-gpu.ts): on software WebGL the kit is refused it too. */
export function hasWebGL2(): boolean {
  return glassGPU()
}

const contrast = (): boolean => typeof document !== 'undefined' && document.documentElement.classList.contains('contrast')

/** True when glass controls can draw and the theme wants them. */
export function glassOn(): boolean {
  return hasWebGL2() && !contrast()
}

const subscribe = (cb: () => void): (() => void) => {
  window.addEventListener('netaira:theme', cb)
  window.addEventListener('netaira:glass', cb)
  return () => {
    window.removeEventListener('netaira:theme', cb)
    window.removeEventListener('netaira:glass', cb)
  }
}

/** `glassOn()`, re-read when the theme changes or glass steps down (glass-gpu.ts). */
export function useGlass(): boolean {
  return useSyncExternalStore(subscribe, glassOn, () => false)
}

let controlsDriver: boolean | null = null

/**
 * Whether the GPU draws the kit's canvas controls (Switch, Checkbox, RangeSlider) as they should look.
 * WSLg's Mesa D3D12 driver (ANGLE reports "Microsoft Corporation, D3D12") draws their tracks as a dark
 * bow-tie; the shared engine (buttons, menus, tabs) draws correctly there. Native Windows reports
 * Direct3D11 and is unaffected.
 */
export function controlsDraw(): boolean {
  if (controlsDriver !== null) return controlsDriver
  controlsDriver = true
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    const renderer = info ? String(gl?.getParameter(info.UNMASKED_RENDERER_WEBGL) ?? '') : ''
    controlsDriver = !/Microsoft Corporation, D3D12/i.test(renderer)
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    /* keep the kit's controls */
  }
  return controlsDriver
}

/** True when the kit's canvas controls (Switch, Checkbox, RangeSlider) can draw and the theme wants them. */
export function glassControlsOn(): boolean {
  return glassOn() && controlsDraw()
}

/** `glassControlsOn()`, re-read when the theme changes. */
export function useGlassControls(): boolean {
  return useSyncExternalStore(subscribe, glassControlsOn, () => false)
}

/**
 * The kit's switches and sliders draw with a renderer of their own, built with the first one shown:
 * a WebGL context and its shaders, 80 ms in which the first Settings froze. Build it ahead, once the
 * app has started and nobody is typing or clicking.
 */
export function warmGlassControls(): void {
  let touched = performance.now()
  const touch = (): void => void (touched = performance.now())
  const inputs = ['keydown', 'pointerdown', 'wheel'] as const
  for (const e of inputs) window.addEventListener(e, touch, { capture: true, passive: true })
  const look = (): void => {
    if (performance.now() - touched < 2000) return void setTimeout(look, 1000)
    requestIdleCallback(() => {
      for (const e of inputs) window.removeEventListener(e, touch, { capture: true })
      if (!glassControlsOn()) return
      void import('../components/liquid-glass/controls/glass/runtime').then(({ getGlassRuntime }) => requestIdleCallback(() => void getGlassRuntime()))
    })
  }
  setTimeout(look, 3000)
}
