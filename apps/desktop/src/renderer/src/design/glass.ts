import { useSyncExternalStore } from 'react'

/**
 * Where the Liquid Glass kit (components/liquid-glass, docs/design/LIQUID-GLASS.md) may draw.
 *
 * The kit's engine falls back to plain CSS on its own when WebGL2 is missing, but its Switch,
 * Checkbox and RangeSlider (controls/) draw nothing at all there: a VM, a remote desktop or a GPU
 * the driver blocks would show a label with no control. So every placement of those three goes
 * through `useGlass()` and renders our own control when it is false. The high-contrast theme also
 * keeps our own controls: glass bends what is behind it, which is the opposite of what that theme is for.
 */
let webgl2: boolean | null = null

export function hasWebGL2(): boolean {
  if (webgl2 !== null) return webgl2
  try {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2')
    webgl2 = !!gl
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    webgl2 = false
  }
  return webgl2
}

const contrast = (): boolean => typeof document !== 'undefined' && document.documentElement.classList.contains('contrast')

/** True when glass controls can draw and the theme wants them. */
export function glassOn(): boolean {
  return hasWebGL2() && !contrast()
}

const subscribe = (cb: () => void): (() => void) => {
  window.addEventListener('netaira:theme', cb)
  return () => window.removeEventListener('netaira:theme', cb)
}

/** `glassOn()`, re-read when the theme changes. */
export function useGlass(): boolean {
  return useSyncExternalStore(subscribe, glassOn, () => false)
}
