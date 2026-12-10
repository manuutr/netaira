# Visual direction (0.6)

Netaira is a terminal that network engineers keep open all day. The window should look like a well-made instrument: the terminal fills it, the chrome is quiet, and colour appears only when it means something. The reference for feel is a minimal, terminal-first window like Hyper. Nothing is copied from it: no name, logo, assets or layout measurements.

Every token lives in one file, `apps/desktop/src/renderer/src/styles/tokens.css` (colour, spacing, type, radius, elevation, icons, motion, focus, and the Tailwind `@theme` wiring); `styles.css` imports it and holds the rules that use them. Components read only the semantic names (`bg-surface`, `text-fg-muted`, `border-line`), never raw hex. This document is the rulebook, and the CSS is the source of truth for values.

## Principles

1. **The terminal is the hero.** It is the largest of three inset panels (see "Inset panels (1.8)"): a rounded card on the app base, with no border that takes pixels and no padding beyond its 8 px. The gaps between panels may cost the grid a couple of columns, never a row at the reference sizes.
2. **Chrome recedes.** The title bar and the status bar sit on the app base, the darkest step. The status bar is 24 px of quiet text in groups. Panels are separated by a 4 px gap on the base, not by lines; inside a panel, rows are separated by 1 px low-contrast lines or a single background step, never both.
3. **Colour means something.** There is one accent, a calm teal, for focus, selection and the active tab line. Red, amber and green mean danger, caution and healthy, and they are never used for decoration. The one exception is AI presence (see "AI colour and glass (1.4)").
4. **Dense and aligned.** Rows are 28 to 32 px, labels align on one column, and every control has the same height (28 px). Information sits in rows, not in cards inside cards.
5. **Terse copy.** Copy is sentence case, says what happens, and has no marketing voice. For example: "No sessions. Press Ctrl+Shift+P to connect."
6. **Safety is never quiet.** Approve and reject, the typed hostname, risk labels, read-only state and "Platform unknown — AI commands blocked" stay the most prominent things on their surfaces. Restraint everywhere else is what makes them stand out.

## Tokens

### Colour

| Token | Dark | Light | Use |
|---|---|---|---|
| `app` | `#08090a` | `#ebebee` | App base: title bar, status bar and the gaps between panels (high contrast `#000000`) |
| `canvas` / `term` | `#0d0e10` | `#fcfcfc` | Terminal panel |
| `surface` | `#131416` | `#f4f4f5` | Side panels (sessions, assistant), one step off the terminal |
| `raised` | `#1a1b1e` | `#ffffff` | Inputs, code wells, hovered tabs |
| `overlay` | `#1d1e21` | `#ffffff` | Menus, popovers, tooltips, toasts, palette, dialogs |
| `float` | `#26272b` | `#f0f0f2` | A layer above an overlay |
| `scrim` | black 60 % | ink 32 % | Behind modal dialogs and the palette |
| `fg` | `#e6e7ea` | `#17181b` | Primary text |
| `fg-muted` | `#a4a7ae` | `#4f535a` | Secondary text |
| `fg-subtle` | `#969aa3` | `#61656d` | Hints, metadata (still ≥ 4.5:1 on every surface, hovered, selected and accent-tinted rows included) |
| `line` / `line-strong` | white 7 % / 12 % | black 8 % / 14 % | Hairlines; `line-strong` is the 1 px ring on floating layers |
| `panel-edge` | white 6 % | black 7 % | The inset ring of a panel card (high contrast: the `line` grey) |
| `accent` | `#5ec9b6` | `#0a6c60` | Focus, selection, active tab line, primary button |
| `ok` / `warn` / `danger` | `#62cb8c` / `#e3ad57` / `#f17a78` | `#17733f` / `#875700` / `#b42d33` | State only |
| `danger-fg` | `#1a0606` | `#ffffff` | Text and icons on a solid danger fill (`danger-solid`, the window Close button) |

Dark neutrals are near-neutral greys with a faint cool cast (blue 2 to 4 steps above red), not blue-tinted slate. High contrast (`.dark.contrast`) uses the same greys, darker: `#08090b` / `#101113` / `#18191c` / `#212226` / `#2a2b2f`. There is no light high-contrast theme.

Every text token passes WCAG AA (4.5:1) on `canvas`, `surface` and `raised` in both themes. `apps/desktop/test/design-tokens.test.ts` enforces this.

### Type

Amended in the 2026-12 premium pass: the UI face now follows the OS, and tracking is set per size.

- **UI face, per OS.** The preload sets `html[data-os]` before the first paint, and `styles/tokens.css` picks the stack (`--font-ui`). The UI uses the platform's own face where it has one:

| OS | Stack |
|---|---|
| macOS | `-apple-system, BlinkMacSystemFont, 'SF Pro Text', system-ui` |
| Windows | `'Segoe UI Variable Text', 'Segoe UI Variable', 'Inter Variable', 'Segoe UI'`, optical sizing auto |
| Linux, and anywhere without `data-os` | `'Inter Variable'` (bundled), with `cv11` (single-storey a). Linux has no one system UI face (Cantarell, Ubuntu, Noto Sans, DejaVu Sans depending on the desktop), so the bundled Inter keeps the layout and metrics the same on every distribution |

- **Mono:** JetBrains Mono (bundled) on every OS, only for what the engineer types or reads off a device: the terminal, code blocks, commands, config lines, hostnames, IP addresses, ports, interface names, file paths, keys and fingerprints (`dataText` in `design/typography.tsx`). Everything that labels the UI is the UI face, even when it is short, uppercase or technical-looking: platform chips (`XE`, `EOS`), protocol pills (`ssh`, `telnet`), the CLI mode (`exec`, `config`), "local" and "cloud", DTR/RTS, durations and counts. In a line that mixes the two ("Type **core-sw1** to run", "TFTP **10.0.0.5:69** · 12:41"), only the data is mono. `test/typography.test.ts` guards the common slips and ratchets the number of `font-mono` uses down.
- **Numbers in the UI** that tick or line up (RTT, uptime, durations, token counts, timestamps in a list) use the UI face with tabular figures (`uiNum`: `font-sans tabular-nums`), not mono.
- **Times:** one formatter, `lib/time` (`fmtTime`, `fmtWhen`, `ago`, `elapsed`, `clock`). Clock times are 24-hour in every locale ("22:35", "today 22:35", "Mon 1 Dec 02:30"): they sit next to device output, syslog and NTP time, which are 24-hour. Day and month names follow the locale. Nothing formats a time by hand (`test/when.test.ts`).
- **Weights:** 400 and 500. Use 600 only for dialog titles, page titles, the sidebar's section headers and the persona name in the assistant header. Never use 700.
- **Figures** are proportional by default, so "1.7.0", "2.3k / 200k" and "2/4" don't gap. Counters, timers, uptime and table columns opt in with `tabular-nums` (`Roll` and `CountBadge` already do).
- **Scale.** Tracking applies to Inter only; SF and Segoe use `normal`, because they carry their own tracking tables (`--track-*`).

| Token | Size / leading | Tracking (Inter) | Weight | Use |
|---|---|---|---|---|
| `text-2xs` | 11 / 14 | +0.005em | 400 / 500 | Status bar, badges, the CFG badge |
| `text-xs` | 12 / 16 | 0 | 400 / 500 | Secondary text, section labels (sentence case) |
| `text-sm` | 13 / 18 | −0.003em | 400 / 500 | UI body |
| `text-base` | 14 / 20 | −0.006em | 400 / 600 | Dialog titles (600), empty-state titles (400) |
| `text-title` | 17 / 22 | −0.013em | 600 (built in) | Page headings only: the launcher, Settings, the persona gallery |

- Section labels are sentence case at 12 px medium in `fg-muted`. The sidebar's two section headers (Open connections, Sessions) are 13 px semibold in `fg`, with a 16 px icon (`PanelHeader` with `icon`). Counts beside them and beside tree sections use one `CountBadge`. Don't use uppercase or tracked-out labels.

### Spacing and size

- Spacing uses a 4 px grid. Rows are 28 px when dense and 32 px in lists. Controls are 28 px (`md`) or 24 px (`sm`).
- The title bar is 36 px and the status bar is 24 px. The terminal's inner padding is 8 px.

### Radius

Radii are concentric: an inner radius is the outer radius minus the padding between them.

| Token | Value | Use |
|---|---|---|
| `rounded-sm` | 4 | Badges, kbd, the CFG badge, protocol pills, checkboxes |
| `rounded-md` | 6 | Buttons, inputs, selects, rows, menu items, segmented |
| `rounded-lg` | 8 | Menus, popovers, tooltips, cards, toasts, the select popup |
| `rounded-xl` | 12 | Dialogs, sheets, the palette, the composer |
| `rounded-full` | — | Dots, toggles, suggestion chips, pills |

- `rounded-2xl` is retired. It stays as an alias of `xl` so old classes keep their look.
- Bare `rounded` and `rounded-[Npx]` are banned in renderer classes, and raw pixel radii are banned in the stylesheets (use `var(--radius-*)`). `apps/desktop/test/design-system.test.ts` enforces both. Files that still have them are listed in the test with their count, which may only go down.
- Persona avatars are the one exception: a rounded square at 22 % of their size (`rounded-[22%]`), the mascot tiles' own corner, at every size (see "Mascots").

### Elevation

Each surface has one edge: a hairline or a ring shadow, never both, and never a `border` on top of a ring.

| Level | Token | Surfaces | Treatment |
|---|---|---|---|
| e0 | `bg-app` | App base | None |
| e1 | `panel-card` | Inset panels | No shadow; the gaps divide them |
| e2 | `border-line` | Cards inside a panel | A 1 px `line` hairline |
| e3 | `shadow-e3` | Menus, popovers, tooltips, hints, the terminal pill | `line-strong` ring, `0 4px 12px` and `0 12px 32px -8px` drops. Dark adds a 1 px inset top highlight (white 6 %) |
| e4 | `shadow-e4` | Dialogs, sheets, the palette | Ring and a `0 24px 64px -12px` drop (45 % black in dark). The scrim is 60 % black in dark and 32 % ink in light |
| e5 | `shadow-e5` | Toasts | e3 plus a `0 8px 24px` drop |

- **The ring** (`--edge-ring`) is 0.5 px `line-strong` on 2x screens and 1 px at 1x, where half a pixel disappears. In high contrast it is a solid 1 px.
- **Light drops** are about half as dark as dark's (8 % and 14 % for e3), so menus don't look smudged on white.
- **Legacy names** stay as aliases: `shadow-menu` = e3, `shadow-dialog` = e4, `shadow-toast` = e5. `shadow-overlay` is retired and maps to e3. Primitives and stylesheets use only the e-levels (the test checks this).
- **Stacking:** `--z-scrim` 40, `--z-dialog` 50, `--z-popover` 60. Menus, selects, popovers and tooltips open above the dialog they came from.

### Materials

- **macOS:** the session sidebar uses the native sidebar material. The window has `vibrancy: 'sidebar'` and `visualEffectState: 'followWindow'`, and is transparent behind the page (`main/ipc/window.ts`). The preload marks `html[data-vibrancy]`.
  - The sidebar shows the material through its surface at 72 %, and so do the 4 px gaps between panels.
  - The title bar, status bar, terminal, assistant, dialogs and menus stay opaque.
  - The material follows the macOS appearance, not the app theme, so it only shows when the two match. A dark app on a light Mac stays solid.
  - *Not yet checked on a Mac.*
- **Windows and Linux:** everything is opaque, with no backdrop blur on menus, the palette or their scrim.
- **AI surfaces** keep their glass (see "AI colour and glass (1.4)"). Never put glass on glass.
- **Fallbacks:** reduced transparency, `prefers-contrast: more` and the high-contrast theme are fully solid.
- No coloured shadows or glows, except on AI presence surfaces.

### Focus

| Element | Ring |
|---|---|
| Controls | `outline: var(--ring-width) solid var(--c-ring)` with a 2 px offset (global `:focus-visible`) |
| Text fields and selects | A 1 px `accent` border plus the 2 px `shadow-ring` outside it, on focus |
| Rows, tree items, inputs inside cards | `shadow-ring-inset` (2 px inset), or the `.hop-ring-inset` class, which replaces the outline |
| High contrast | 3 px (`--ring-width`) |

Never set `outline: none` without one of these rings.

### Hover and press

- **Hover:** `bg-hover`, eased over 120 ms.
- **Press:** buttons and anything with `.hop-press` scale to 0.97 in 100 ms ease-out and spring back on `--spring-snappy`. Neutral buttons also go to `bg-active`.
- **Destructive:** `danger` and `danger-solid` never scale (`.hop-press-flat`); they only darken.
- **Rows and menu items** change colour only (`active:bg-active`). The highlighted row in every list is `bg-active`; `bg-hover` is for pointer hover only. Menus have one sliding highlight bar (`menuSurface`).
- **Disabled buttons** keep a faint form of their variant, so a disabled primary never looks like an enabled secondary:
  - primary: `accent/20` with an `fg-muted` label
  - danger-solid: `danger/25` with an `fg-muted` label
  - danger and ok: their soft tint with an `fg-subtle` label
  - secondary and ghost: `fg-subtle`, with no fill (ghost) or `bg-hover` (secondary)
- **Saying why:** a disabled button says why with `disabledReason` ("Type core-sw1 to run", "Enter a host"). It shows as the tooltip and is read through `aria-describedby`.

#### Buttons: one treatment per role

| Role | Variant | Examples |
|---|---|---|
| Reject or cancel a change, close a dialog without acting | `secondary` (never red, never a bare ghost) | Reject on every proposal, Cancel in every dialog footer |
| Approve or confirm a change, the dialog's main action | `primary` | Approve, Apply, Confirm, Run on N, Send to N, Save |
| Run a disruptive change (after the typed hostname) | `danger-solid` | Run disruptive, in the proposal and the snippet confirmation alike |
| Destroy or disrupt (delete, discard, stop, close a live session) | `danger` | Delete, Discard, Stop run, Close anyway |
| A quiet tool in a header or toolbar | `ghost` | New conversation, Show tips |

Red is only for what destroys or disrupts. A safe action is never red, whatever the risk of the change it belongs to: Reject on a disruptive proposal and Reject on a configuration proposal look the same. Confirm dialogs (`askConfirm`) default to `danger`; a safe go-ahead (Connect all, Insert line, Open link) passes `tone: 'primary'`. In the change panel, Roll back is secondary and Confirm primary in every state; Roll back restores the saved config, so it is never red, and a failed verification shows as the red "not verified" label beside them. `test/button-roles.test.ts` guards this.

Every control has hover, focus-visible, active (press) and disabled states: Button, Toggle (track brightens or firms its edge; a disabled track is a faint form of its state, never opacity), Segmented (hover and press tint the segments you can move to; one look everywhere, labels truncate inside their segment), SelectMenu, Input and Select (hover firms the border; disabled is `bg-hover` with `fg-subtle` text), menu items and tree rows (`bg-hover`, `bg-active`, the inset ring).

### Motion

The motion tokens are durations for colour and fades, and springs for anything that moves.

**Durations:**
- Chrome: `--dur-fast` 120, `--dur-base` 200, `--dur-slow` 320, `--dur-exit` 120.
- Overlays: `--dur-press` 100, `--dur-popover` 150 in / `--dur-popover-exit` 100 out, `--dur-scrim` 150, `--dur-dialog-exit` 140, `--dur-collapse` 200 / `--dur-collapse-exit` 160, `--dur-chevron` 150.

**Springs** (`design/spring.ts`, mass 1):
- Each spring is a CSS `linear()` easing plus its own settle time. Use them as a pair: `var(--spring-smooth-duration) var(--spring-smooth)`.
- JS motion uses `springEasing()` / `springTiming()` from the same constants. `test/motion.test.ts` checks that the CSS tokens still match the sampler.

| Token | ζ | Response | k / c | Settles | Use |
|---|---|---|---|---|---|
| `--spring-snappy` | 1.0 | 0.25 s | 632 / 50 | 400 ms | Press release, toggle thumb, segmented, closing panels |
| `--spring-smooth` | 1.0 | 0.35 s | 322 / 36 | 550 ms | Popovers, the dock and sidebar, the tab rail, disclosures, toasts |
| `--spring-sheet` | 0.9 | 0.40 s | 247 / 28 | 533 ms | Dialogs and sheets |
| `--spring-release` | 0.8 | 0.30 s | 439 / 34 | 450 ms | Only after a drag, when the gesture carried momentum |

`--spring-stiffness` and `--spring-damping` are the smooth spring's constants. `--ease-spring` (a critically damped curve squeezed into `--dur-base`) stays for the 200 ms layout moves (list reflow).

**Timings:**

| Interaction | Timing |
|---|---|
| Press | 100 ms ease-out, `scale(0.97)`; release on the snappy spring |
| Hover | 120 ms ease-out (never ease-in-out: its first 40 ms barely move, so a hover reads as late) |
| Menu highlight | The bar slides 120 ms; Home, End and typeahead jumps are instant |
| Popover (`.hop-pop`) | 150 ms in: opacity, scale 0.97 → 1 and a 4 px slide from the side it opens on, from the Radix origin. 100 ms out. Never from scale 0 |
| Dialog | Scale 0.97 → 1 on the sheet spring. The panel is opaque within 100 ms and its words materialize after it (150 ms from 2 px soft, slow to start), so the view behind never shows beside the dialog's own text. Out, the words go in 100 ms and the panel in 140 ms. The scrim fades in 150 ms |
| Palette | 120 ms fade plus scale 0.98 → 1 (opened dozens of times a day), its rows with it (no per-row stagger); the same fade out |
| Toast | In and reflow on the smooth spring, 120 ms out |
| Dock and sidebar | One motion: the card's edge sweeps in from the window side, clipped to the card, its contents riding 24 px behind the edge. The smooth spring in, the snappy one out. The panel takes its final width at once, so the terminal refits once and never loses a row |

**Rules:**
- Exits are faster than entrances and leave the way the element came in. The transform origin is the trigger.
- An overlay closed while it is still arriving (a tooltip swept past, Escape right after opening) leaves from where it is drawn, never from a flash to full: `design/exit-from.ts` keeps its drawn opacity and transform in `--exit-o` / `--exit-t` during the entrance, and the exit keyframes start from them.
- The other way round too (1.9.1): an overlay reopened while it is still leaving (Mod+K again just after Escape) arrives from where it is drawn, never dipping to nothing first. During the exit the same file keeps its drawn opacity, transform and filter in `--enter-o` / `--enter-t` / `--enter-f`, and the entrance keyframes start from them.
- Anything that can be retriggered (the dock, the sidebar, indicators, disclosures, presence, the auto height) animates in JS from its current on-screen value. Toggling it again mid-way reverses from where it is (`design/view-transition.ts`, `design/motion.tsx`).
- Only chrome animates. The terminal text never does: View Transitions hide its old image and show the live new one unscaled.
- While the theme class changes, transitions are off for one frame (`.theme-swap`), so colours never stage.
- **Nothing loops at rest.**
  - A connected dot is still. It rings once (about 550 ms) when it connects or reconnects.
  - Loops are only for real work: the 10 px ring spinner while connecting or reconnecting, `animate-spin` on a running step, thinking dots, and the busy AI rim.
  - The bar caret should stop blinking after 5 s idle. The `.terminal-caret[data-idle]` style exists, but the caret code doesn't set it yet.

**Reduced motion** (the OS setting, or Settings › Reduce motion): nothing moves, but changes still read.
- No keyframe animation runs, so loops stop and slides and scales go.
- Transitions are limited to colour and opacity, so hover and state changes still ease.
- **Fades instead of moves:**
  - Popovers, dialogs, the palette and the scrim cross-fade in 120 ms (`.hop-pop`, `.hop-fade`).
  - The dock, the sidebar and the theme change are a 120 ms cross-fade.
  - New list rows fade in.
  - `CrossFade` keeps its fade (it is opacity only).
- **Instant:** indicators, `Roll` counters, disclosures (with a short fade) and the press scale.
- **Spinners:** they become a still, half-filled dot, with `aria-busy`.
- **Terminal cursor:** it stops blinking.
- **Arming delay:** the Approve delay is a timer, so it still holds; only its progress bar stops drawing.
- **Checked by:** `e2e/motion.spec.ts` checks that only opacity and colour animate and that nothing is left running.

#### Motion vocabulary

These are the primitives for new UI. Use one of them before writing new motion.

| Change | Primitive | What it does |
|---|---|---|
| A row arrives or leaves; the rows around it move | `useListMotion(ref, attr, keys)` | New rows slide 4 px and fade in; removed rows fold away while the rest glide into the gap |
| One element appears or goes (a notice, a banner, a card) | `<Presence show>` | Rises 4 px and fades in on the smooth spring; drops and fades out in 120 ms, then unmounts. Reverses mid-way |
| Content grows or shrinks (an expanding card, a growing list) | `useAutoHeight(ref, key)` / `<AutoHeight deps>` | Glides from the height on screen to the new one |
| A section opens and closes | `<Disclosure summary>` | Chevron turns in 150 ms; the body grows on the smooth spring and folds in 160 ms |
| A number changes | `<Roll value>` | Rises (up) or drops (down) 2 px into place in 120 ms, with tabular figures |
| The selection moves along a row of options | `<SelectionIndicator>` (used by `Segmented` and tabs) | One face slides to the choice on a spring from where it is |
| State words change ("Connecting…" → "Connected") | `<CrossFade value>` | The old words fade out while the new fade in, in the same place |
| A connection comes up | `StatusDot` | One ring, then still |
| Anything else that must move | `animateFrom(el, to, { spring })` | Animates from the current value on a spring token |

**When not to animate:**
- **Terminal output.** Never animate the terminal's text, scrollback or cursor position.
- **Things that change often.** Don't animate values that change every second (uptime: `Roll off`), streaming text, or progress that is already continuous.
- **Repeated keyboard actions.** Don't animate what the keyboard repeats faster than the motion: arrow keys in lists, the menu highlight on a jump, typeahead.
- **The first paint of a view.** Motion explains a change, and a mount on load is not one. The launch stagger runs once per app start.
- **Safety surfaces.** Never animate for attention on Approve or Reject, the typed hostname, or risk labels, beyond the existing two-pulse `attention`.
- **Decoration.** Never add motion that says nothing: no parallax, idle shimmer, bouncing icons or looping gradients outside the busy AI rim.
- **Settled overshoot.** Only the release spring overshoots, and only after a drag.

## Do and don't

| Do | Don't |
|---|---|
| Mark the active tab with fg text and a 2 px accent line on top | Use filled pills or coloured tab backgrounds |
| Give each tab a 6 px status dot; show the close × only on hover or keyboard focus | Put icons and badges on every tab |
| Show a session's colour as a short dash under its tab (bottom edge), never on the active marker | Tint whole tabs by session colour |
| Show a risk label as a small outlined word in its colour (`Badge` / `RiskLabel`) | Use big badges, filled pills or stacked badges |
| Keep safety surfaces loud: the approval card's danger/warn frame, the typed hostname, the read-only and "Platform unknown" indicators | Quieten safety UX along with everything else |
| Show AI messages as a transcript: a "You" label or the persona's name, then text. A persona avatar appears only in the assistant header and the persona menu, dialog, templates gallery and settings list (amended for personas) | Use chat bubbles, avatars in the transcript, or sparkles |
| Show commands as monospace rows | Put each command in its own card |
| Use one line icon set (lucide) on one scale (`--icon-*` in `tokens.css`): 16 px at stroke 1.5 in panel chrome (section headers, the title bar and every 28 px `size="icon"` button), 14 px inline in rows, text buttons, 24 px `icon-sm` header actions and chips and 12 px in the 11 px status bar, both at stroke 1.75 so they read at the same weight; only where it adds meaning. The global `svg.lucide` rules set the stroke; never pass `strokeWidth`. The one 10 px glyph is the hand inside the 14 px approval disc (`.icon-micro`); a check inside a drawn box is `CheckMark` | Use oversized icons, emoji, or illustrations in empty states (a suggestion chip's small icon is fine: it is an action) |
| Write empty states as one line of text plus the shortcut (`EmptyState` with `title`, `hint` and `shortcut`, an action id whose current key it shows) | Use hero empty states with illustrations or centred marketing copy, or a button where a key does the same |
| Give every hint on chrome the themed `Tooltip` (with its shortcut). A disabled button says why with `disabledReason` (tooltip and `aria-describedby`); other disabled controls get the tooltip on a wrapper | Use a native `title` as a hint, or both at once. `title` is only the overflow reveal on truncated names, paths and commands |
| Give each icon one meaning (a paperclip attaches output to the message; `FileUp` brings in a capture file) | Reuse an icon for a different action |
| Use the type scale only: `text-2xs` / `xs` / `sm` / `base`, and `text-title` for a page heading | Use arbitrary sizes such as `text-[12px]` or `text-[11.5px]`, or `text-lg` |
| Use settings with a left nav and aligned label/control rows | Use top tabs over a long scrolling form |
| Use 1 px hairlines or a background step | Use gradients, glassmorphism, neon or double borders (AI presence surfaces excepted; see below) |
| Put lists inside a dialog directly on the dialog, with hairline or row-hover rows. Only editors, terminals and output wells get a frame | Use boxed lists or a card per item inside a dialog |
| Size titled tabs to their label (min 96 px, max the plan's width) | Stretch a short tab to the maximum width |
| Use the `scrim` token behind modals (faint in light, deeper in dark) | Use a fixed black scrim, which turns the light theme grey |

## Inset panels (1.8)

The owner asked for a more premium, finished window. The sidebar, the terminal area and the assistant are cards on the app base.

- **Geometry.** `--panel-gap` is 4 px: the space above the panels (under the title bar) and at the window's left and right. The resize handles are the gaps between panels: transparent, with a 2 px line in the middle on hover (after 200 ms), while dragging and on keyboard focus. A collapsed side panel takes its handle to zero width, so the window edge keeps one gap. There is no gap above the status bar: its 24 px already leave room. `--panel-radius` is 8 px.
- **Edge.** `.panel-card` clips its contents to the radius and draws `--c-panel-edge` as an inset ring on a pseudo-element above them, so it takes no pixels from the terminal grid. Split panes, the files and device splits, pane zoom and the focus frame live inside the terminal card unchanged.
- **Cost.** Measured with `e2e/refresh-capture.spec.ts`: 112 × 40 → 110 × 40 at 1440 × 900 and 85 × 30 → 83 × 30 at 1100 × 700.
- **Inside the panels.** The connection strip shows the protocol and session name as quiet pills (`bg-hover`, `bg-active`), the uptime, the wrap control and an info button that opens the session details. The assistant puts every row on one 12 px column (`AI_INSET`), shows the persona avatar at 28 px and the read-only switch as a `headerPill` (the header no longer shows the model: the model is in the status bar, and a click on it opens Settings › Assistant), suggestions as `suggestionChip`s with a 14 px icon, and the composer as a 12 px-radius field with the send button inside (`features/ai/look.ts`). The status bar groups its items with a 12 px hairline (`.status-group`) and shows "N needs you" as an accent-soft pill.

## AI colour and glass (1.4)

The owner asked for Siri-like colour and Apple's liquid glass on the AI. This is the one exception to "one teal accent, no gradients or glows", and it has hard limits.

- **Only AI presence surfaces.** The Ask Netaira bar and answer card, its pane edge, the live orb in the status line, the inline AI chips (Explain · Fix, Ask · Explain), the assistant composer's focus ring and the "assistant at the wheel" rail. Nothing else: the terminal and its text, the sidebar, menus, the palette and dialogs stay solid and single-accent. The assistant panel stays calm, with only the composer's focus ring.
- **Colour means "AI is here" or "AI is working".** It never shows while AI is idle and absent: with no model connected, the bar that offers to connect one has no rim and the pane gets no edge. Brighter and moving means working. Faint and still means present.
- **Safety stays the loudest thing on screen.** The gradient never goes on Approve or Reject, the typed hostname, risk labels, Read-only or "Platform unknown — AI commands blocked", and never on any button. Text never sits on the gradient. The error chip keeps its danger dot.
- **Tokens** (`styles.css`): `--ai-1`…`--ai-4` are blue, violet, pink and amber, tuned per theme (light hues stay at or above 3:1 on white, for the focus ring). There are also `--ai-stops`, `--ai-gradient` (conic), `--ai-gradient-linear`, `--ai-glow` (the live orb's halo) and `--ai-glow-opacity` (the pane edge's blurred band). In high contrast and under `prefers-reduced-transparency`, all four hues become `--c-accent` and the glow is off.
- **Glass** (`.ai-glass`, `styles/ai-glass.css`) is a translucent fill (dark `rgb(28 28 32 / .62)`, light `rgb(250 250 252 / .62)`, chips `.78`) over `backdrop-filter: blur(24px) saturate(180%)`. It has a 1 px specular rim, brighter at the top with a faint shade at the bottom, and a soft drop. It goes solid (`--c-overlay` and the usual shadow) when `backdrop-filter` is unsupported, under `prefers-reduced-transparency`, in high contrast, and over a terminal theme of the opposite brightness to the app (`features/ai/glass.ts`), where the glass would turn grey under the text.
- **Rim** (`.ai-rim`) is a 1 px conic ring drawn by a masked pseudo-element. It is faint at rest and turns once every 4 s while `data-ai-busy` is set.
- **Motion.** Only opacity, `rotate` and the registered `--ai-angle` animate, never JS frames. Reduced motion stops every turn and breath, which leaves a still gradient.
- **Liquid glass lens (1.8).** The Ask Aira bar and card refract their backdrop the way the newer liquid glass does: only a 16 px bezel along the rounded edge bends (up to 16 px, inward, so it never samples past the surface; a surface shorter than 64 px, like the 32 px collapsed bar, gets a bezel and bend of a quarter of its height, so it keeps a flat middle), the red, green and blue channels bend 0 %, 6 % and 12 % more than each other for a faint spectral fringe, and the middle is a light 5 px frost with no distortion, so terminal text under the bar never warps. The fill is clearer there (`.48` light, `.5` dark) so the bend shows. It is an SVG filter per surface in `backdrop-filter: url(#…)` (`features/ai/liquid.ts`); its displacement map is drawn on a canvas once per size, never per frame. Chips keep the plain frost: they sit on 12 px terminal text. The 1.4 note that rejected refraction still holds for what it tried (turbulence over the whole surface); the lens confines the bend to the rim instead. All the solid fallbacks above apply unchanged.
- **Liquid Glass UI (1.9).** The controls use the vendored Liquid Glass UI kit, one component per verb, each at one place. Where each one is, its fallbacks and its limits: [LIQUID-GLASS.md](LIQUID-GLASS.md). The Aira lens above stays as it was; kit glass never sits on an `ai-glass` surface.
- **Specular edge (1.8).** Every glass surface has a 1 px highlight drawn as if lit from the upper left: bright on that corner, a fainter catch on the opposite one. It sits under the AI rim and goes with the glass in every solid fallback.
- **Micro-interactions (1.8).** Each answers an input and settles on the snappy spring; nothing loops; Reduce motion keeps the end state only (styles.css, `.hop-press-icon`, `.hop-swap`, `.hop-drop-in`, `hop-ring-settle`).
  - Icon-only buttons press to .9 (text buttons stay at .97: the press must be visible on a 16 px glyph).
  - A swapped icon pops in from .6 (Copy → Check), so success is seen, not only read.
  - An attached image drops in from .85, 4 px above.
  - A focus ring settles onto its field from a wider clear halo, as macOS draws it.
  - A dragged image over the Ask Aira bar lights the bar's edge in the accent.
- **Source list (1.8).** Sidebar section titles are 11 px semibold in the secondary colour with plain counts; the open connection's selection is a rounded fill that slides between rows, not a rail. A finished checklist step is quieter text, never struck through.
- **Images anywhere Aira is asked (1.8).** Paste or drop works in the panel, the workspace chat and the Ask Aira bar. A paste whose only text is one word (the image's URL or path) attaches the image; prose or cells beside an image stay text.
- **Selection is a fill (1.8).** Lists show the current item as a fill (sidebar, session overview), never a leading rail. A leading bar means something else: a session's colour tag, or a block quote.
- **On/off settings are switches (1.8).** A setting that is on or off is a switch, never a button that disables itself beside a state word.
- **Tips (1.8).** A one-time note reads as a tip: an icon, the point as a title, one line of detail, a close button, on a tinted inset.
- **Materialize (1.8).** Dialogs and the palette arrive 2 px soft and sharpen as they land (a dialog's words, not its panel, since 1.9.1). Popovers don't (glass popovers keep their backdrop untouched).

## Mascots (persona avatars)

The built-in persona avatars are a family of illustrated animal mascots, one per job. They replaced flat SVG creatures that looked cheap. Each is a 256 px WebP tile: a pastel ground, a 22 % corner radius and transparent outside it, the animal front-on and centred with one prop that says what it does. The app draws every avatar (built-in or uploaded) as a rounded square with the same 22 % radius, never a circle, with `object-cover`. Uploaded pictures are centre-cropped to a full square PNG (96 px) and rounded only when drawn, so they sit with the mascots at 16 to 56 px.

| Persona | Mascot | Why |
|---|---|---|
| Aira | Red panda with a headset | The calm senior on the support line |
| Change reviewer | Tortoise with reading glasses | Slow, careful, reads every line |
| Teacher | Owl with spectacles | Explains the why |
| Terse | Calm black cat | Says little, misses nothing |
| BGP doctor | Fox with a stethoscope | Diagnoses sessions and paths |
| Link & interface medic | Rabbit with a patch cable | Lives at the port |
| Wireless RF helper | Bat with radio waves | Hears the air |
| VPN & IPsec fixer | Mole with a helmet and padlock | Works in the tunnels |
| Capture analyst | Raccoon with a magnifier | Goes through every packet |
| MOP writer | Beaver with a clipboard | Builds the plan step by step |
| Rollback planner | Armadillo with an undo arrow | Armoured, always has a way back |
| Hardening auditor | Hedgehog with a shield | Spikes out, defaults locked down |
| Firewall rule reviewer | Badger with a gatekeeper cap | Guards the gate, stubborn about rules |
| Network documenter | Elephant with a notebook | Never forgets |
| Shift handover | Meerkat with coffee | On watch, hands over the shift |
| Vendor translator | Parrot with speech bubbles | Speaks every CLI |

New mascots must match this set: the same soft illustrated style, line weight and front-on framing, a distinct pastel ground, one animal and one prop that says the job, 256 px WebP with transparent corners, under 24 KB. Original art only: no existing characters or brand mascots. Mascots appear only where persona avatars do (see "Do and don't"); never in the transcript, on safety surfaces or as decoration.

**Aira's states (ui-polish, Track B).** Aira, and only Aira, has nine matched poses (`assets/aira/`), drawn by `features/ai/Aira.tsx` from one state machine (`features/ai/aira-state.ts`): idle, listening, thinking, working, success, warning, error and read-only, plus a blink. The state always comes from the assistant (the run, the provider's health, read-only, the composer), never chosen for looks. Other personas keep their picture with a thin ring in the state's colour.
- **Where she appears:** the panel header (28 px, 22 px when narrow), as a large greeting (64 px) in an empty conversation, and at 28 px in the connect-a-model card. Onboarding may use her at 96 px. These are the places a persona avatar already stood or an empty state needs a face; she is still never in the transcript, on a proposal card or on any safety surface.
- **Motion:** pose cross-fades (`--aira-fade`), one breath and a check when an answer lands or a change is verified, a slight tilt while listening, a gentle bob only while working (the one loop: it shows real work), and a blink every 6 to 10 s at idle (not while hidden). Warning and error do not move. Reduced motion: only the cross-fade and the fading check remain.
- **Read-only:** a small lock on her corner in every state, with the tooltip "Read-only: Aira can read and explain, not change".

## Terminal themes

- **Netaira** (default, follows the app theme) is tuned for `#0d0e10` and `#fcfcfc` (the canvas did not change in 1.4). Every ANSI colour except black reaches at least 4.5:1 on its background. xterm's `minimumContrastRatio` covers dim text.
- **Graphite** is a softer, low-glare dark theme.
- The existing Midnight, Solarized Dark, Nord, Gruvbox Dark and Paper themes are kept. Their ids are stored in settings and must never be renamed.

## Window

- The window is frameless with tabs in the title bar.
  - **macOS:** native traffic lights (`titleBarStyle: 'hiddenInset'`, at {14, 11}), with the tab strip padded to clear them (76 px kept free for dragging). The window follows its active state (`visualEffectState: 'followWindow'`) and the sidebar uses the native material (see "Materials").
  - **Windows and Linux:** `frame: false` with Netaira's own minimise, maximise and close buttons at the right end of the title bar. Close calls `win.close()`, so the "Close N sessions?" confirmation still runs.
- Only empty title-bar space is a drag region. Tabs and buttons are `no-drag`.

## Design C details (Juice, 2026-12-05)

Three directions were generated with Juice from the 1.8 workspace (`docs/design/juice-2026-12-05/`), and C was chosen. The shell keeps its inset cards from 1.8. From C we take:

- **Session tab.** The connection strip shows the session name with its protocol after it in small capitals, and a 2 px accent underline on the focused pane. The underline grows from the centre on the snappy spring. Under Reduce motion it simply appears.
- **Connect status.** "Authenticated as admin" shows for 5 s after connect, then folds away from its end in 160 ms (`.strip-status-out`, a clip, never a fade, so the words keep their contrast to the last frame). Under Reduce motion it goes at once.
- **Progress ring.** "Getting started" shows a 16 px ring and a `2/4` count in place of pips.
- **Cited rows.** When Aira answers about a device (or in the workspace chat, in each open terminal), the terminal rows that *start with* an address or full interface name from her answer get an accent wash and a 2 px rail just left of the text (at most 6 rows, from recent output only). It is a decoration over the canvas, never written to the buffer. Typing in the terminal or the next answer clears it. See `features/ai/cited-rows.ts`.
