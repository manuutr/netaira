import { viewTransition } from './view-transition'

export type Theme = 'dark' | 'light' | 'contrast'
/** What the user picked: a theme, or 'system' to follow the OS. */
export type ThemePref = Theme | 'system'

const KEY = 'hopline.theme'

const media = (): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null)
const resolve = (p: ThemePref): Theme => (p === 'system' ? (media()?.matches ? 'light' : 'dark') : p)

/** The user's choice (dark, light or system). */
export function getThemePref(): ThemePref {
  const v = localStorage.getItem(KEY)
  return v === 'light' || v === 'system' || v === 'contrast' ? v : 'dark'
}

/** The theme on screen now ('system' resolved). */
export function getTheme(): Theme {
  return resolve(getThemePref())
}

let following: (() => void) | null = null

export const reducedMotion = (): boolean =>
  (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-reduce-motion')) ||
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches)

/**
 * Web Animations options for a layout move. An easing token (`--ease-*`) runs over --dur-base; a
 * spring token (`--spring-snappy`, `--spring-smooth`, …) runs over its own `--spring-*-duration`.
 * CSS minification may serialize 200ms as .2s; Web Animations expects milliseconds.
 */
export function layoutMotionOptions(
  element: HTMLElement,
  easing: '--ease-spring' | '--ease-out' | '--ease-out-quint' | '--spring-snappy' | '--spring-smooth' | '--spring-sheet' | '--spring-release'
): KeyframeAnimationOptions {
  const css = getComputedStyle(element)
  const duration = css.getPropertyValue(easing.startsWith('--spring-') ? `${easing}-duration` : '--dur-base').trim()
  const ms = parseFloat(duration) * (duration.endsWith('ms') ? 1 : 1000)
  return { id: 'netaira-layout', duration: ms, easing: css.getPropertyValue(easing).trim() }
}

/** CSS follows the media query live. Finish any in-flight Web Animations layout effect as well. */
function finishLayoutMotion(): void {
  for (const animation of document.getAnimations?.() ?? []) {
    if (animation.id === 'netaira-layout') animation.finish()
  }
}

if (typeof window !== 'undefined' && typeof matchMedia === 'function') {
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    if (e.matches) finishLayoutMotion()
  })
}

export function applyMotion(reduce: boolean): void {
  document.documentElement.toggleAttribute('data-reduce-motion', reduce)
  localStorage.setItem('hopline.reduceMotion', String(reduce))
  if (reduce) finishLayoutMotion()
}

/** The theme this window shows (the stored one is shared by all windows). */
let applied: ThemePref | null = null
export const appliedTheme = (): ThemePref | null => applied

export function applyTheme(pref: ThemePref, animate = true): void {
  applied = pref
  localStorage.setItem(KEY, pref)
  const theme = resolve(pref)
  const root = document.documentElement
  const paint = () => {
    // No staged colour transitions while the theme class changes: off for one frame (styles.css).
    root.classList.add('theme-swap')
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-swap')))
    root.classList.toggle('dark', theme !== 'light')
    root.classList.toggle('contrast', theme === 'contrast')
    root.dataset.theme = theme
    root.style.colorScheme = theme === 'light' ? 'light' : 'dark'
    window.dispatchEvent(new CustomEvent('netaira:theme', { detail: theme }))
  }
  if (animate && root.dataset.theme && root.dataset.theme !== theme) revealTheme(paint)
  else paint()
  // 'system': follow the OS when it switches (a scheduled dark mode at dusk).
  following?.()
  following = null
  const m = media()
  if (pref === 'system' && m) {
    const on = () => applyTheme('system')
    m.addEventListener('change', on)
    following = () => m.removeEventListener('change', on)
  }
}

// Where the reveal starts: the last pointer press (the swatch just clicked), else the focused control.
let pressed: { x: number; y: number; at: number } | null = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => { pressed = { x: e.clientX, y: e.clientY, at: performance.now() } }, true)
}
function revealOrigin(): { x: number; y: number } {
  if (pressed && performance.now() - pressed.at < 1500) return pressed
  const focused = document.activeElement
  if (focused instanceof HTMLElement && focused !== document.body) {
    const r = focused.getBoundingClientRect()
    if (r.width) return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  return { x: innerWidth / 2, y: innerHeight / 2 }
}

/**
 * The theme change as one View Transition: the new theme grows in a circle from the control that
 * chose it, 400 ms ease-out-quint, over a still image of the old one. The new image is live, so the
 * terminal repaints in place. Under reduced motion it is a 120 ms cross-fade.
 */
function revealTheme(paint: () => void): void {
  const { x, y } = revealOrigin()
  viewTransition('theme', paint, {
    ready: () => {
      // Reduced motion: a 120 ms cross-fade, not a moving circle.
      if (reducedMotion()) {
        document.documentElement.animate({ opacity: [0, 1] }, { duration: 120, easing: 'linear', pseudoElement: '::view-transition-new(root)' })
        return
      }
      const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
      const css = getComputedStyle(document.documentElement)
      document.documentElement.animate(
        { clipPath: [`circle(8px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 400, easing: css.getPropertyValue('--ease-out-quint').trim() || 'ease-out', pseudoElement: '::view-transition-new(root)' }
      )
    }
  })
}

export function toggleTheme(): Theme {
  const next: Theme = getTheme() === 'dark' ? 'light' : 'dark'
  applyTheme(next)
  return next
}

/** Read a CSS custom property (used to theme xterm from the same tokens). */
export function cssVar(name: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  // The CSS minifier shortens hex colors. Terminal palettes use six-digit RGB.
  return /^#[a-f0-9]{3}$/i.test(value) ? '#' + Array.from(value.slice(1), (digit) => digit + digit).join('') : value
}
