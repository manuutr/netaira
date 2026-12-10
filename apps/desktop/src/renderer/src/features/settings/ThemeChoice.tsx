import { useEffect, useRef } from 'react'
import type { Settings } from '@shared/types'
import { GlassTabs } from '../../components/liquid-glass'
import { Segmented } from '../../design'
import { useGlass } from '../../design/glass'

type Theme = Settings['theme']

const THEMES: { value: Theme; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'contrast', label: 'High contrast' },
  { value: 'system', label: 'System' }
]

/**
 * The app theme: the Liquid Glass tabs where glass can draw, our segmented control in high contrast
 * (design/glass.ts). Picking High contrast swaps one for the other under the pointer or the arrow
 * keys, so focus is handed to the same choice in the control that replaces it.
 */
export function ThemeChoice({ value, onChange }: { value: Theme; onChange: (t: Theme) => void }): React.JSX.Element {
  const glass = useGlass()
  const box = useRef<HTMLDivElement>(null)
  const focused = useRef(false)
  useEffect(() => {
    const root = box.current
    if (!root || !focused.current || root.contains(document.activeElement)) return
    root.querySelector<HTMLElement>('[role=radio][aria-checked=true]')?.focus()
  }, [glass])
  return (
    <div
      ref={box}
      className="self-start"
      onFocus={() => (focused.current = true)}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null
        if (to) {
          if (!e.currentTarget.contains(to)) focused.current = false
          return
        }
        // Focus went nowhere: a click outside, or the choice was just removed by the swap.
        const from = e.target
        requestAnimationFrame(() => {
          if (from.isConnected) focused.current = false
        })
      }}
    >
      {glass ? (
        // 36 px of glass in a 28 px row: the negative margin lets it overhang the row's padding. The
        // choices not taken use our muted text, which keeps AA on the group's tint (the kit's grey does not).
        <GlassTabs
          aria-label="Theme"
          size="sm"
          className="-my-1 [&_[role=radio][aria-checked=false]]:text-fg-muted [&_[role=radio][aria-checked=false]:hover]:text-fg"
          value={value}
          onValueChange={onChange}
          options={THEMES}
        />
      ) : (
        <Segmented label="Theme" value={value} onChange={onChange} items={THEMES} />
      )}
    </div>
  )
}
