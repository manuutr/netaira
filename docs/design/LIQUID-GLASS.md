# Liquid Glass

Netaira uses every component of [Liquid Glass UI](https://liquidglass.onemorethink.dev), vendored unmodified in
`apps/desktop/src/renderer/src/components/liquid-glass/` (see `SOURCE.md` there and
[third-party notices](../../third_party/liquid-glass/README.md)). Each component has one verb and one place. `#/design`
shows all of them together, and `e2e/liquid-glass.spec.ts` renders them under the production CSP.

## Where each one is

Paths are under `apps/desktop/src/renderer/src`.

| Verb | Component | Where | What it does there |
| --- | --- | --- | --- |
| press | GlassButton | `features/onboarding/FirstRun.tsx` | The first-run step's main action (Connect to the lab device). |
| merge | GlassActionButton | `features/backups/BackupsDialog.tsx` | Back up now: Backing up, then Backed up, or Not backed up. |
| travel | GlassTabs | `features/settings/ThemeChoice.tsx` | Settings → Appearance → Theme. High contrast keeps our segmented control. |
| flow | GlassBadge | `features/sessions/FortiApiSection.tsx` | Preview, on the FortiOS and PAN-OS API sections. |
| drag | GlassSlideToConfirm | `features/snippets/SnippetDialogs.tsx` | Runs a disruptive snippet after the hostname is typed. |
| hold | GlassCard | `features/onboarding/MeetAira.tsx` | The Meet Aira card, over Aira's gradient. |
| share | GlassButtonGroup | `features/layout/NewMenu.tsx` | Split right, Split down and New, in the title bar. |
| slide | RangeSlider | `features/themes/ThemesPanel.tsx` | Terminal font size (8–32 px, half steps). |
| flip | Switch | `design/Toggle.tsx` | Every settings switch. Inline toolbar toggles stay ours. |
| tick | Checkbox | `design/Checkbox.tsx` | A labelled checkbox with no indeterminate state (the SSH options in New session). |
| stretch | GlassSelect | `features/settings/AssistantSection.tsx` | Settings → Assistant → Provider. |
| open | GlassDropdownMenu | `features/layout/NewMenu.tsx` | The New menu, out of the title bar group. |
| unfold | GlassPopover | `features/layout/ConnectionDetails.tsx` | The connection strip's details. |
| grow | GlassMenu | `features/ai/PersonaMenu.tsx` | Aira's persona menu. |
| find | GlassSearch | `features/terminal/LauncherSearch.tsx` | The empty workspace: sessions, user@host, snippets, commands. |
| type | GlassInput | `features/vault/UnlockDialog.tsx` | The master password field. |
| rise | GlassDialog | `lib/confirm.tsx` | Plain confirmations asked over the workspace. |
| expand | GlassAccordion | `features/settings/PrivacyPanel.tsx` | Tiles at the top of Updates & privacy: what leaves this machine, what Aira sees, where keys are kept. |
| arrive | GlassToaster | `main.tsx`, `lib/notify.ts` | Every toast. |
| spin | GlassDateReel | `features/terminal/ChangeWindowDialog.tsx` | When a change window ends. |
| turn | sweepPage | `features/vault/UnlockDialog.tsx` | Unlocking the vault with no terminal on screen. The only sweep in the app. |

## Rules

- Glass draws only on a hardware GPU (`design/glass-gpu.ts`). On software WebGL (SwiftShader, llvmpipe,
  Windows' basic render driver, a macOS VM's paravirtual GPU) the kit's engine copied its canvas on the CPU
  every frame and cost a launch over a second of renderer time, so the kit is refused WebGL2 there and keeps
  its CSS look. The refusal matches the kit's context options (`premultipliedAlpha: true`), never xterm's;
  `test/glass-gpu.test.ts` checks both. e2e specs that test glass call `allowSoftwareGlass(page)`.

- Never edit the kit. Use its documented props, `className` and `--glass-tint`. To update it, run
  `apps/desktop/scripts/vendor-liquid-glass.mjs` from a newer commit.
- Our panels are flat colour, so glass over them is `material="tinted"` with a token class (`bg-accent`,
  `bg-raised`). The kit's page snapshot cannot see a `<canvas>`. It cannot see terminals or the Aira field.
- The kit's Switch, Checkbox and RangeSlider draw nothing without WebGL2. Each placement checks `useGlass()`
  (`design/glass.ts`) and falls back to our own control. That covers no WebGL2 and the high-contrast theme.
  Engine components fall back to CSS on their own. Those three controls go through `useGlassControls()`
  instead, which also keeps our own on WSLg's Mesa D3D12 driver: it draws their tracks as a dark bow-tie.
- The kit's menus and lists take the app's density (13 px text, 30 px rows), and the select's button the
  height of the inputs beside it. That is done from `styles.css`, as the kit's own classes stay untouched.
- The sweep and the toaster's page lean also follow Settings → Reduce motion, not only the OS setting.
- Escape closes a glass popup even while it is still opening (`design/glass-escape.ts`). Inside a dialog, Escape on a
  glass list closes only the list (`design/Dialog.tsx`).
- Scans of renderer source in `apps/desktop/test` skip `components/liquid-glass/`.

## Known limits

- On WSL, Netaira turns GPU acceleration off unless it starts with `NETAIRA_GPU=1`, so there is no WebGL2
  and no glass at all: every placement shows our own control. CI runners have no GPU either, so most of
  the suite runs the plain look; the glass specs opt in.
- The empty-workspace launcher has two forms (glass and plain) with different markup: specs that touch it
  must work with both.

- The sweep plays only when no terminal is on screen. Its lean is a picture of the page, and a terminal is a
  canvas it cannot draw.
- A confirm asked over another dialog keeps the plain dialog. A glass pane on top of a modal cannot take focus or presses.
- The kit's focus ring and its primary alert button use the kit's blue, not our accent.
