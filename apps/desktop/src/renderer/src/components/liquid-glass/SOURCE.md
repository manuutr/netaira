# Liquid Glass UI (vendored)

Copied byte for byte from https://github.com/bilalgursen/liquid-glass, `src/components/liquid-glass/`,
at commit 476bd84cf60d344ce76c76625bfde2ece43bfe4b (2026-12-09). MIT, see LICENSE in this folder.
`glass-wave-model.ts` and `glass-wave-renderer.ts` carry their own MIT notice.

Each .ts/.tsx file carries one added first line, `// @ts-nocheck`, written by
`scripts/vendor-liquid-glass.mjs` (the kit is not written for our `noUncheckedIndexedAccess`); nothing else
differs from upstream. Do not edit these files: the kit's look depends on its exact constants. Customise through documented
props, `className` and `--glass-tint`. To update, copy the folder again from a newer commit and change
the SHA above. Behaviour comes from UI SDK (`@ui-sdk/core`, `@ui-sdk/react`), pinned to the exact
version the kit's registry declares.
