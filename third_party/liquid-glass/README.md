# Liquid Glass UI

The glass controls in the desktop app come from [Liquid Glass UI](https://github.com/bilalgursen/liquid-glass)
by Bilal Abdullah Gürşen, MIT. The kit is vendored unmodified in
`apps/desktop/src/renderer/src/components/liquid-glass/`. That folder holds its LICENSE, and SOURCE.md
records the commit and the one line we add to each file.

Parts of the kit carry their own notices in their files:

| Part | From | License |
| --- | --- | --- |
| `glass-wave-model.ts`, `glass-wave-renderer.ts` | Distortion Waves by Jakub Antalik | MIT |
| Accordion pill motion (`glass-accordion.tsx`) | Apple Accordion by Chánh Đại | MIT |
| Action Button flow (`glass-action-button.tsx`), page lean (`glass-gather.ts`) | glimm by Noman Ijaz | MIT |

The kit's behaviour comes from [UI SDK](https://www.npmjs.com/package/@ui-sdk/react) (`@ui-sdk/core`,
`@ui-sdk/react`), Apache-2.0. It is pinned to the exact version the kit declares.

To update the kit, run `node apps/desktop/scripts/vendor-liquid-glass.mjs <clone> <sha>`.
