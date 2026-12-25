import { expect, it } from 'vitest'
import { glassTokens } from '../src/renderer/src/components/liquid-glass/controls/glass/tokens'
import '../src/renderer/src/design/Toggle'

/** The kit's switch draws a white knob on `track`; in light the kit's own color hid it (WCAG 1.4.11 asks for 3:1). */
it.each(['light', 'dark'] as const)('a glass switch that is off shows its knob (%s)', (theme) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(glassTokens[theme].track.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  expect(1.05 / (0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05)).toBeGreaterThanOrEqual(3)
})
