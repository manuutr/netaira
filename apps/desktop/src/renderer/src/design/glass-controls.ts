import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react'
import { cssVar } from './theme'

/**
 * Helpers for placing the kit's canvas controls (components/liquid-glass/controls) in the app.
 * The kit's files are never edited, so what they cannot take as a prop is done from outside here.
 */

/** The theme accent as #rrggbb: the kit's `color` takes a hex, never a CSS variable. */
function accentHex(): string {
  const v = cssVar('--c-accent')
  if (/^#[0-9a-f]{6}$/i.test(v)) return v
  const rgb = v.match(/\d+(\.\d+)?/g)?.slice(0, 3).map((n) => Math.round(Number(n)).toString(16).padStart(2, '0'))
  return rgb?.length === 3 ? '#' + rgb.join('') : '#3291ff'
}

const subscribe = (cb: () => void): (() => void) => {
  window.addEventListener('netaira:theme', cb)
  return () => window.removeEventListener('netaira:theme', cb)
}

/** The accent of the current theme, re-read when the theme changes. */
export function useAccentHex(): string {
  return useSyncExternalStore(subscribe, accentHex, () => '#3291ff')
}

/**
 * Names the control matching `selector` inside `ref` with `name`. For a kit control shown without
 * its visible label (a settings row already shows one): the kit then points `aria-labelledby` at a
 * label it did not render, which would hide any other name, so that pointer is dropped.
 */
export function useNameInside(ref: RefObject<HTMLElement | null>, selector: string, name: string): void {
  useLayoutEffect(() => {
    const el = ref.current?.querySelector(selector)
    if (!el) return
    const by = el.getAttribute('aria-labelledby')
    if (by && !by.split(/\s+/).some((id) => document.getElementById(id))) el.removeAttribute('aria-labelledby')
    el.setAttribute('aria-label', name)
  })
}
