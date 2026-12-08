# Engineer-native UX round (2026-12-06)

Goal from the owner: make Netaira feel like a Cisco-grade application that network engineers want to use.

**What "Cisco feel" means here.** It means instantly familiar to engineers who live in IOS, IOS-XE and NX-OS, with dense, data-first, professional screens. It does not mean Cisco branding: no Cisco name, logo, CiscoSans font, device art or "Cisco blue" chrome, and nothing that implies Cisco made or endorses Netaira. The research concluded that the feel comes from three things:
- **Correct CLI meaning:** modes, abbreviations, admin-down versus down.
- **Keyboard fidelity:** `?`, Tab, Esc, Ctrl-Shift-6 and Ctrl-Z reach the device untouched.
- **Dense tables:** status shown on a clear ladder.

Colour is not part of it.

Inputs:
- Research covering Cisco's public design guidance (Magnetic, product status tokens), community pain points with SecureCRT, MobaXterm, Royal TS and Termius, and IOS CLI ergonomics.
- A hands-on test: a senior engineer's day against the simulator, 100 screenshots at 1440×900, dark and light.

## Findings (hands-on test)

Paths are relative to `apps/desktop/src/renderer/src/`.

### P0
1. **Esc that closes a Netaira overlay (block selection, block table) also reaches the device.** IOS treats Esc as a prefix and swallows the next key, so `show version` arrives as `how version`. The cause is in `features/blocks/BlockLayer.tsx`, which clears the selection only as a side effect of `term.onData`, and `features/terminal/TerminalView.tsx` (the custom key handler). Netaira should swallow Esc only while one of its own layers owns it. With nothing open, Esc must still reach the device byte-exact.
2. **The approval card clips the exact lines being approved.** Change lines, rollback lines and the before/after diff scroll sideways, the "copied from output" badge covers the rest of the line, and Approve sits below the fold. See `features/ai/ProposalCard.tsx` and `StanzaDiff.tsx`.
3. **With a side panel open, the terminal can be scrolled sideways away from the prompt** ("129 columns · Wrap"). Engineers read the left edge and the prompt first. See `features/terminal/ConnectionStrip.tsx` and `TerminalView.tsx`.

### P1
1. **"Read-only" in the status bar is green, even in `(config)#`.** It is the app-wide read-only mode (Aira, snippets, Run on many devices, plans), not the session's mode. Use neutral colour and name the scope. See `features/layout/StatusBar.tsx`.
2. **Config mode shows as `CFG`.** It never shows the sub-mode (`config-if`), and the sidebar shows Aira's mascot instead of it. Show the device's own mode next to the session name, and config mode must win in the row. See `StatusGlyph.tsx`, `OpenConnections.tsx` and `ConnectionStrip.tsx`.
3. **Autocomplete offers words the device's `?` doesn't list,** and its popup covers the `?` output. See `lib/autocomplete.ts`.
4. **Aira's show commands run in the live terminal.** This is intended, so the engineer sees everything sent; it is recorded as a decision below.
5. **The approval card's safety copy is generic** ("end discards what was typed"), and the card shows two rollback ideas. Derive the copy from what the apply path actually does per platform.
6. **The same session list shows in five places.** The launcher repeats the tree beside it.
7. **"Skip setup" leaves the 250 px getting-started checklist in the sidebar.**
8. **Searching the palette for "bgp" returns subsequence noise.** See `features/palette/rank.ts`.
9. **Two right panels sit side by side and squeeze the terminal to about 430 px.**
10. **The audit log is titled "AI audit log" but shows non-AI rows,** and its columns clip.
11. **Settings contradicts itself on ligatures,** and the terminal theme and font are set in two places.

### P2
1. **Highlighting gets negation and normal config wrong.** It colours `no` in `no switchport` red, `connected` in "not directly connected" green, and every `disabled` red.
2. **The pane strip shows "Authenticated as admin" forever.**
3. **The Session popover is missing what engineers need:** host:port, platform and version, uptime and the log path.
4. **Session tree rows:** 15 identical idle rings and no address on hover.
5. **The tags dialog is a bare text field,** and `#prod` in tree search finds nothing.
6. **Quick connect has no validation** (`admin@10.1.1.` is accepted) and no matching saved sessions.
7. **The block toolbar is unclear:** a bare "13", unlabeled icons.
8. **The table view drops status colours,** and it explains "First run · changes show from the next one".
9. **A second connection to the same device restores the other connection's scrollback,** and its split label is cryptic.
10. **The first-run privacy step says each fact twice.**
11. **Aira setup has two privacy paragraphs, and the empty panel adds a third.**
12. **The title bar says "Assistant"; everywhere else says "Aira".**
13. **The files panel over-explains** and its footer is cut off.
14. **The log file name pattern has no preview.**
15. **Light theme contrast is low** for descriptions and the CFG chip.
16. **When a session is disconnected,** its strip overflows and the approval card for that device stays live.
17. **The session context menu has 17 items.**
18. **Mascot size and placement.** The owner chose the mascots and they stay; the change is that safety state (config mode) wins over the mascot in session rows.

Works well, keep:
- interface highlighting;
- the `% Invalid input` caret with the Explain · Fix chip;
- the TextFSM table with its parser name;
- the neighbors diagram with Connect;
- the amber "Changes allowed" pill;
- collapsed Aira step rows.

## Research: engineer-native additions (ranked)
1. **Key fidelity.** `?`, Tab, Esc, Ctrl-Shift-6, Ctrl-Z and Break reach the device byte-exact, proven by an e2e test.
2. **Hostname-aware paste guard.** Warn when pasted config contains `hostname X`, or an `X#` prompt, that is not this session's device.
3. **Paced config paste with progress,** stopping at the first `% Invalid input` or `% Ambiguous`.
4. **Config sub-mode breadcrumb,** for example `config › interface Gi1/0/3`.
5. **"Running ≠ startup" indicator,** cleared by `write memory` or `copy run start`, with a prompt on close.
6. **A status ladder:** ok, warn, severe, danger, plus a neutral state for unknown or admin-down, each with a text label.
7. **Interface-name intelligence:** hover to expand abbreviations, and click to show that interface.
8. **A network highlighting preset:** `err-disabled`, `%LINK-3-UPDOWN`, and the BGP states.
9. **Ctrl-Shift-6 hint** on long pings and traceroutes.
10. **"Copy as config"**, which strips prompts and pager artifacts.

## Decisions
- **No Cisco marks.** The feel comes from semantics and keyboard fidelity.
- **Aira runs its reads in the visible terminal (P1-4).** This is kept on purpose so nothing happens behind the engineer's back; see the BACKLOG entry "Change check commands scroll".
- **The mascots stay** (the owner chose them). In session rows, config mode wins.
- **Read-only names its scope (P1-1).** The status bar says **Aira read-only** in neutral; the tooltip lists everything it covers (Aira, snippets, Run on many devices, Plan a change, uploads). "Aira" is the shortest true name for what Netaira sends for you; the amber **Changes allowed** pill is kept as it was.
- **The device's mode in its own words (P1-2).** The strip shows the prompt's own mode text (`config-if`, `edit interfaces …`), read with cli-model's prompt grammar; the regex fallback can only widen config mode, never narrow it. Rows keep the compact CFG chip, and config mode outranks Aira's mark there (her halo still runs), even while she waits for an approval: config is the top glyph (round 3, C07); the waiting card is counted in the status bar's **needs you**. Approve waits at a configuration prompt and the card's hint says why (*core-sw1 is in config-if; leave configuration mode first (Ctrl+Z)*); main refuses it too (#151).
- **Status ladder.** ok, warn, severe (orange), danger, neutral (grey), each AA in light, dark and high contrast and always beside its word. In the terminal, severe shares danger's red (ANSI has no orange) and neutral is the muted grey. `disabled` and `shutdown` are neutral everywhere, `notconnect` is warn (round 5); err-disabled stays danger; BGP Idle is danger, Active/Connect warn, but only on a neighbor row or a `BGP state =` line (`Idle` is a column in `show users`). In tables, a port whose Status is administratively down or disabled has a neutral Protocol too.
- **Autocomplete and `?` (P1-3).** Keys an IOS engineer relies on are never intercepted: Tab and `?` always reach the device byte-exact (0x09, 0x3F), with a ghost shown or the list open, proven by e2e; only → and End accept a ghost. After `?` the hint list stays hidden for the rest of that line. The device's `?` answer, learned passively, replaces the model's keywords at that point of the line; otherwise the list says **Suggestions**.
- **Block toolbar (P2-7).** Labelled buttons only; Copy command and Copy for ticket moved to the block's right-click menu (Copy for ticket under More since round 3) and the palette.
- **Second connection (P2-9).** It never restores saved history. Both connections still save under the session, so the last one to save wins; acceptable for now.
- **The session lists and right panels** came out of owner-approved rounds. The launcher stops repeating the saved list beside the tree. A single right rail is not adopted without the owner.
- **The launcher is one input plus recents (P1-6).** At rest it lists up to five sessions by last connection (File › Clear recent clears them too, and nothing shows behind the first-run steps). Typing still searches every saved session and offers a typed `user@host:port`. The tree, Favorites, Recent, Open connections and the palette keep their lists: the owner approved them in earlier rounds.
- **Skip setup skips the checklist (P1-7).** The palette (Show getting started) and Settings › Getting started bring it back. After a first connection it arrives as its one collapsed line.
- **Palette matching (P1-8).** Commands and settings match on word prefixes or keywords only; sessions keep fuzzy matching, since engineers type fragments of hostnames. "Connect to" is offered only for text with `.`, `@` or `:`; Mod+O quick connect still takes a bare host name.
- **Terminal theme and font live in Settings › Themes and fonts (P1-11).** The Terminal tab keeps the cursor, history and input. Checked on screen: with a ligature font and the old Font ligatures switch on, the terminal (WebGL renderer) still draws `->`, `=>` and `!=` as separate characters, so the switch is gone from Settings and the preview's note says the terminal draws them apart. Old `terminal/<key>` links to the moved rows still land on them. If the terminal owner makes the joiner render, the switch can come back beside the preview.
- **Session context menu (P2-17).** Connect, Connect in split, Run a show command, Edit and Delete stay on top; Send commands, Investigate, backups, Rename, Overrides, Duplicate, Favorite, Tags and Color are under More.
- **The empty Aira panel's trust card is gone (P2-11).** It repeated "nothing runs without your OK", which first run and every approval card already say; the setup form keeps the one line about where requests go.
- **Paste for another device.** A paste whose `hostname X` line or copied `X#` prompt names a device other than the one at the prompt gets a red line naming both; Cancel has focus and the button reads **Paste into <here> anyway**. Only compared when the current prompt's hostname is known.
- **Paced paste stops at the first rejected line.** `% Invalid input`, `% Ambiguous command` and `% Incomplete command` in the reply to a line end the paste; the terminal names the line and the error. Unpaced pastes go at full speed as before (nothing to stop).
- **Running ≠ startup.** IOS, IOS-XE, NX-OS, EOS and ASA, the platforms whose save confirmation is known (`[OK]`, `Copy complete`, `Copy completed successfully`): a configuration command the device accepted marks the session **unsaved** (entering a sub-mode such as `interface Gi1/0/2` does not: what is typed inside does; an empty new loopback is the accepted miss) (strip and row) until a save the device confirms. AOS-CX and others wait until their save output is checked. Closing asks with **Save first** (types `write memory`, `do write memory` from IOS config mode, or `copy running-config startup-config` on NX-OS, without Enter), **Close anyway** and Cancel. Netaira never saves by itself.
- **Ctrl+Shift+6 hint.** IOS and IOS-XE only: a ping or traceroute past 5 s adds "Ctrl+Shift+6 to stop" to the run timer. No key is remapped. When the strip is short of room the command shortens, never the hint.
- **Interface names.** Hovering an abbreviated interface (`Gi1/0/3`) shows its full name; Mod+click opens a popover anchored at the click (name, full name, **Copy full name**, Insert show run, Ask Aira), not a centred dialog. No click-to-run. Addresses keep the dialog.
- **Copy as config.** Block right-click menu, palette and selection menu: prompts, `--More--` residue and "Building configuration" banners stripped; exec commands at a prompt dropped.
- **Paste confirm says each fact once.** The title has the count and each line its tag; the summary appears only when the lines are of mixed kinds, plus a caveat when one applies (unknown prompt mode, lines past the check limit). No "Each line is sent as a command".
- **Watch and Check use the status ladder.** Status words in Watch output, its changes and Check diffs take the same colours as the terminal and tables; a before/after value is coloured by what it is, not by being old or new.
- **Wide output beside a panel (round 3).** Rule: kept columns that would fit the pane at the widest it has been, but not at its width now (a panel, a split or a smaller window narrowed it), switch that terminal to Wrap, so the prompt and the left edge stay in view; **Fit columns** in the strip is one click back. It does not matter whether the output came before or after the panel opened (Aira's reads arrive with her panel open). The automatic wrap undoes itself when the pane fits again. Not applied to output wider than the pane has ever been (that table needs its columns), to deep scrollback (a reflow of 25,000+ lines is the cost the keep avoids), or once the engineer has chosen Wrap or Fit columns in that terminal.
- **Hint list at the bottom of the pane (A12).** Under the line when there is room; otherwise beside the lines above the prompt, bottom-aligned with it; when those lines are too long for that, one row of words on the prompt line after the cursor. It never covers the lines just above the prompt.
- **Terminal right-click menu.** One Copy as config (the selection's with a selection, else the block's); selection items only with a selection; Copy as table and Markdown, scratchpad, Copy for ticket, Command blocks, the colour and wrap switches and Clear scrollback under **More**, like the session menu.
- **Unsaved marker.** One amber ring, *Unsaved: running config differs from startup* (tooltip and accessible name), in Open connections and the session tree; the strip keeps its **unsaved** word. Small warn text (the unsaved chip, CFG, "copied from output") uses a darker warn ink in the light theme so it stays AA at 11 px.
- **Config at an exec prompt.** The paste confirm adds one line, *You're at exec; these lines need configure terminal.*, when a config line comes before any `configure terminal` from a known exec prompt.
- **Host notices do not switch colouring off.** The session host batches output, so its dim `[netaira]` line can share a chunk with the device's reply; it no longer counts as the device colouring its own output, so `% Invalid input` stays red when a paced paste stops.
- **Two right panels on a narrow window (lead's decision, 2026-12-06).** When Aira's panel and the device panel are both open and the terminal column would be under 520 px (about 64 columns), the one opened earlier closes: the panel you asked for last wins, at its own width, and the freed room goes to the terminal. At 1280 px both would leave the terminal well under 300 px. At 1600 px with default widths it keeps about 540, so both stay. The keyboard, menus and buttons all go through the same check, and there is no new rail. Then, as before, the sessions step aside if a pane is still under 300 px. That is now said by a **Sessions hidden · Show** chip beside the title bar's sidebar toggle, instead of a toast over the terminal's last lines near the prompt. It goes after 6 s or when the sessions come back.
- **A lost connection outranks Aira's mark (round 5, C08).** Every state that outranks her mark on a row (config, authentication failed, down, reconnecting) is above approval in the glyph order, so a waiting approval can never hide one; the approval stays in **needs you** (it can't be approved without a connection anyway). Opening her panel, from **needs you** or its button, while a card waits shows the card from its top.
- **`notconnect` is warn (round 5, lead's decision).** No link reads the same as down/down to an engineer, but nobody turned it off: muted amber in the terminal, tables, Watch and Check. `disabled` and administratively down stay neutral, err-disabled danger. This replaces round 3's neutral.
- **Ctrl+Shift+6 hint, round 5.** With the hint shown, the command is cut at a word with "…" (`ping 10.0.0.2 …`, or the verb alone), never inside an address; the tooltip has the whole command.
- **Device panel per connection.** Its view (Neighbors, Check, Watch, Notes) is shared; what it shows is the focused connection's, loaded when that connection comes forward (a second connection to the same device included). Neighbors: until the engineer picks Diagram or List, a panel too narrow for the diagram (content under 320 px) shows the list.
- **Several connections to one device (round 5, D03/D04).** While a session has more than one connection open, the pane strip and the Files header use the connection's numbered name (`core-sw1 · 2`), as its row and the status bar already did; the first keeps the plain name. A split row counts connections to one device (`core-sw1 ×2`) instead of listing numbered names that were cut.
- **Log file name tokens (D07).** A `%` token Netaira does not know is named under the field in warn (*Unknown token %Q*) and the preview turns warn; the token is still kept literally in the name, as before.

- **Change window clock (E6, 2026-12-08).** **Set a change window…** (tab menu, palette, or a click on the chip) takes the window's end and the rollback time; the strip shows **Decide by HH:MM** (end minus rollback) beside CFG and unsaved, quiet until 10 minutes before (warn), danger once passed, with the window's end in the tooltip. It also shows while the session is down or reconnecting, since the window keeps running. Per tab (one connection), in memory only: it survives a reconnect and goes with the tab or on quit. Below 420 px of strip only the time shows. No toast, notification or block: enforcement stays with ROADMAP "Next" item 7.
- **Change record (E6).** Offered on a change card only once nothing is left to decide (confirmed, rolled back, expired, not applied, or unknown and closed). Main sends the facts only it knows (approval time, the ticked lines, what reached the device, who decided, the audit row ids, bracketed around each synchronous audit write so Aira's later reads are never listed); the card builds the Markdown with the Copy for ticket rules (indented code blocks, redaction again). Save goes through main's own dialog and private-file write.
