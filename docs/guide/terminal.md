# Terminal

The terminal is xterm.js with the WebGL renderer, edge to edge under the title bar. Every key without an app modifier goes to the device: Ctrl-C, Ctrl-Z, Ctrl-U, Ctrl-R, Tab, `?`, Ctrl+Shift+6 (Cisco break), `Ctrl+]` (Telnet escape), Alt+letter word motion. App shortcuts use **Mod** (Ctrl+Shift on Windows and Linux, ⌘ on macOS). The full list is in [Keyboard shortcuts](keyboard-shortcuts.md).

## Tabs

Tabs appear under **Open connections** in the session sidebar. Click a row to switch terminals. The selected row has a bar on its left edge. Each row shows the connection state and any pending approval, configuration mode, unknown platform or sign-in failure. Configuration mode outranks Aira's mark on the row. A split tab shows its focused session and **2 panes**; hover the row for the sessions in it.

The strip at the top of each pane names the session and, while the device is in configuration mode, the mode in the device's own words: `config`, `config-if`, `config-router`, or `edit interfaces ge-0/0/0` on Junos. How the session connected (*Authenticated as admin*) shows there for a few seconds after connect. The **Session** item in the status bar, and the info button on the strip, open the session's details: address and log path (click to copy), platform and version, mode, how long it has been connected and the round trip.

![The device in interface configuration mode, with the Session details open](img/config-mode.png)

- `Ctrl+Tab` cycles tabs by most recent use (hold Ctrl). `Ctrl+PgDn` / `Ctrl+PgUp` go to the next and previous tab, `Mod+PgUp` / `Mod+PgDn` move the tab.
- `Alt+1` … `Alt+8` go to a tab, `Alt+9` to the last one (⌘1 … ⌘9 on macOS).
- `Mod+T` reopens the last closed tab.
- In **Open connections**, Up and Down move between rows, Enter activates the focused tab and Delete closes it. Drag a row to reorder it or drop it onto a terminal to create a split.
- Closing a tab or the window with live sessions asks first ("Close N sessions?").

The tab menu (right-click a tab) has Save as session, Set a change window…, Files, Port forwarding, Run on many devices…, Send to many devices…, Back up config and Config backups….

## Splits

Splits are unlimited. `Mod+D` splits right and `Mod+E` splits down; each new pane opens a launcher where you pick a session. `Ctrl+Alt+←/→/↑/↓` (or `Mod+Alt+arrow`, for desktops that take Ctrl+Alt+arrow) moves focus between panes. `Mod+Enter` zooms the focused pane, and `Mod+W` closes it. Drag a divider, or focus it and use the arrow keys (see [Accessibility](accessibility.md#keyboard-only)).

![Three panes](img/splits.png)

## Layouts

A layout is a named set of tabs: each tab's splits, their sizes, and the saved session in each pane. Save the window you use for a job (the core switches side by side, the edge routers in a second tab) and open the same set again later.

- **View → Layouts → Save layout as…** (or **Save layout as…** in the command palette) asks for a name and stores the open tabs. Saving with a name that exists asks before replacing it.
- **View → Layouts → Open layout…** lists your layouts. Click one, or filter and press Enter, to open it. Its tabs are added after the ones already open; nothing open is closed.
- **Update layout with current** replaces the last layout you opened or saved with the open tabs, keeping its name. Each row in the list also has **Update with current tabs**, **Rename** and **Delete**.
- Only saved sessions are stored. Quick connect panes are left out, and the toast after saving names them; use **Save as session** on the tab to keep one. Empty "Connect to…" panes are kept.
- A session deleted after the layout was saved is skipped when you open it, and a toast names it. Its pane is removed and the split closes up. A tab with no sessions left is not opened.

Opening a layout does not log in everywhere at once. The focused pane of the active tab connects first. When it has connected (or after eight seconds), the other panes follow one at a time, a third of a second apart: the rest of the active tab, then the other tabs left to right. Clicking a pane that is still waiting connects it straight away. This was chosen over connecting each tab only when you first look at it, so a tab you switch to later is already logged in.

With a master password vault that is locked, the unlock dialog appears once before anything connects, and only when a pane uses a stored credential. If you choose **Continue without**, none of the layout's panes ask again; each device prompts for what it needs.

**Settings → Connections → Reopen last layout on launch** (off by default) opens the layout you saved or opened last when the app starts. It applies to the first window only; **New window** starts empty.

Layouts are stored on this machine with the app's other local settings. They are not part of the encrypted export or folder sync.

## Copy and paste

- Selecting text copies it.
- **Edit › Copy all terminal output** copies the active terminal’s retained scrollback and screen to the clipboard. Netaira joins soft-wrapped lines and masks recognised secrets. For a shorter incident note, select the relevant lines and choose **Add selection to scratchpad** from the terminal menu.
- `Mod+C` copies and `Mod+V` pastes (Ctrl+Shift+C / Ctrl+Shift+V on Windows and Linux). Plain Ctrl+C is the device's interrupt.
- Pasting more than one line asks first, with a preview: each line is sent as a command. The preview marks each line with what the guard makes of it (**config**, **disruptive**, **deny-listed**), following the modes the lines enter (`configure terminal`, `interface …`, `exit`, `end`) from the mode the prompt shows. When the lines are of different kinds, a line above counts them. With a disruptive or deny-listed line, the **Paste** button is red and Cancel has focus, so Enter does not paste by accident. When the paste names another device, in a `hostname` line or a copied prompt (`dist-sw2#`), a red line says so and the button reads **Paste into core-sw1 anyway**. It only informs: Netaira does not filter what you paste or type yourself.

  ![A five-line paste: the shutdown line is marked disruptive](img/paste-preflight.png)

  ![A paste that sets hostname dist-sw2, about to go to core-sw1](img/paste-foreign.png)
- **Paste pacing** helps when a device drops characters because text arrives faster than it can read it, often on a console server or an older switch. You can set three things under Settings › Terminal › Paste, or for a session or folder with [overrides](sessions.md#per-host-overrides):
  - **Line delay**: how long to wait after each line, from 0 to 5,000 ms.
  - **Character delay**: how long to wait between characters, from 0 to 100 ms.
  - **Wait for the prompt between lines**: the next line goes when the device shows its prompt again. If no prompt appears within 10 seconds, it goes anyway, for example after a question such as `Destination filename [startup-config]?`. The line delay still applies. Netaira skips this wait when the session isn't at a prompt it recognises at the moment you paste, such as a Unix shell. That paste uses only the line delay.

  All three are off by default, so a paste is sent at full speed. Pacing applies only to a paste of more than one line, after you confirm it. Single keystrokes are never delayed. The session host does the pacing, so a busy window does not change its timing.

  While a paced paste is running, the connection strip shows how many lines have been sent, for example *Pasting · 3 of 12 lines sent*. To stop it, press Esc or click **Stop paste**: the line being typed finishes, nothing more is sent, and the terminal says how far it got. Ctrl+C stops it at once and is sent to the device as usual. Keys you type during the paste are sent after it. The assistant does not type on that session until the paste ends.

  A paced paste also stops at the first line the device rejects (`% Invalid input`, `% Ambiguous command`, `% Incomplete command`), and the terminal names that line, so the rest of the configuration is not typed around the hole.

  Run snippets and button bar buttons are not paced. They already send one line at a time and wait for the device's prompt after each one. An insert snippet is always a single line.
- **Copy as config**, in the right-click menu for a selection or a block, copies configuration you can paste elsewhere: prompts, `--More--` leftovers and banners such as *Building configuration...* are removed. With a selection it copies the selection; otherwise the block under the pointer.
- The terminal's right-click menu shows what applies where you clicked: **Copy** and **Explain selection** only with a selection, paste, Select all, Find, and the block actions for the command under the pointer. **More** holds the rest: Copy as table or Markdown, Add selection to scratchpad, Copy for ticket, Command blocks, the colour and wrap switches, and Clear scrollback.
- A paste of configuration lines at an exec prompt, with no `configure terminal` first, says so in the confirmation: *You're at exec; these lines need configure terminal.*

Links (OSC 8 hyperlinks and plain URLs) open with Ctrl+click (⌘-click), after a confirmation that shows the address.

## Find

- `Mod+F` finds in the active terminal, with a match count, case sensitivity and regular expressions.
- `Mod+Alt+F` (**Find in all tabs…**) searches every open tab's scrollback and jumps to a match.

![The find bar](img/find-bar.png)

## Scrollback

Each tab keeps 20,000 lines by default (Settings › Terminal › Scrollback; about 1 MB per 10,000 lines). **Restore history** keeps each session's last 5,000 lines, encrypted on disk with the vault's key, and shows them again when you reconnect. It needs a persistent vault (OS keychain or master password). Netaira saves scrollback in the background and again before it quits.

## Logging

Turn on **Log session output to a file** on a session (or for a whole folder with [overrides](sessions.md#per-host-overrides)). Logs are written by the session host on the raw stream, with escape sequences removed and backspaces applied, so a log reads like a transcript. Settings › Connections › Logging:

- **Log folder**: by default `Documents/Netaira/logs`. **Choose…** opens a folder picker; only a folder on this computer is accepted (not a network share), and the Help menu opens it only while it is such a folder.
- **Log file name**: a template with SecureCRT-compatible tokens: `%S` session, `%H` host, `%P` port, `%U` user, `%Y %M %D` date, `%h %m %s` time, `%t` epoch milliseconds, `%%` a literal `%`. A `/` makes subfolders (`%Y-%M/%S_%D.log`); a template can never write outside the log folder, write a hidden file, or append to a file Netaira did not create. The default is `%S_%Y-%M-%D_%h-%m-%s.log`.
- **Timestamp each line** with `[hh:mm:ss.ms]`.
- **New log file daily**: a long-running session rolls over at midnight.

## Output highlighting

**Output highlighting** colours interfaces, IP and MAC addresses, up and down states, errors and syslog severities. States follow one ladder: green for up, connected and Established, yellow for states in transition (BGP Active or Connect, OSPF EXSTART), red for down, err-disabled and failed, and grey for what is off on purpose (`administratively down`, `disabled`, `shutdown`). A negated state ("not directly connected") and the keyword after `no` in configuration get no colour. It is display-only: logs and copied text stay plain. Under a heavy flood it backs off so output keeps up. Turn it off from Settings, the palette or per host.

### Your own highlight rules

**Settings › Terminal › Highlight rules** adds your own patterns on top of the built-in colors. A rule has a pattern, a match type, a colour from the terminal theme's palette, an optional background, bold, underline and **Match case**. Rules paint after the built-in colors and win where they overlap; between your own rules, the one higher in the list wins. Like the built-in colouring, rules are display-only, stop under a flood, leave output that carries its own colours alone, and are off while **Output highlighting** is off.

- **Whole word** matches the text with nothing joined to it, where `-` counts as part of a word: `disabled` does not match inside `err-disabled`.
- **Text** matches the text anywhere.
- **Regex** accepts a safe subset, so no pattern can stall the terminal: characters, classes such as `[0-2]` and `\d`, `^`, `$`, `\b` and groups with `|`. Repeats (`*`, `+`, `?`, `{n,m}`) apply to one character or class, never to a group. Back-references and lookarounds are refused. A pattern may have one open-ended repeat besides one at its very end, and only a short pattern after it; long fixed repeats and many alternatives are refused too. The editor says why a pattern is refused, and nothing is saved until every rule is valid.

Rules only look at the first 512 characters of a line, and a terminal uses at most 64 rules. The rules in effect also share a work budget per line: a costly pattern (many `{n,m}` choices before a long fixed repeat) counts for much more than a word, and a rule that would go over the budget is skipped while cheaper rules keep painting. If the rules still take too long on one burst of output, they are skipped for the rest of that burst and the built-in colouring stays.

Rules come in sets. A fresh install has an empty **My rules** set, turned on. **New set** adds another. The switch beside a set turns it on everywhere when you **Save** Settings; a host or folder can choose its own sets under **Overrides… › Highlight rules** ([overrides](sessions.md#per-host-overrides)). Rule edits save as you make them. The preview line under the editor shows a line of your choice, painted as the terminal would.

The built-in **Network examples** set adds emphasis the built-in colors do not: a red background on severity 0 to 2 syslog messages and `err-disabled`, a yellow background on `%LINK-3-UPDOWN`, and `deny` in bold, underlined red. It is off until you turn it on. **Copy to my sets** makes an editable copy.

**Export…** saves a set as JSON. **Import…** reads such a file, checks every pattern against the same rules and adds the sets turned off.

## Themes and fonts

Open **Settings › Themes and fonts** to compare 20 built-in terminal palettes. Choose **Dark** or **Light** to filter the list. Click a palette or use the arrow keys to preview the same interface table, link status and ANSI colours. **Save** applies it to open terminals that use the global theme. **Cancel** discards the selection. You can override it for a folder or session.

| Appearance | Built-in choices |
| --- | --- |
| Follows the app | Netaira |
| Dark | Amber Glass, Aubergine, Cobalt, Deep Sea, Forest, Graphite, Green Phosphor, Gruvbox Dark, Midnight, MobaXterm style, Nord, Royal TS style (PuTTY), Solarized Dark |
| Light | Glacier, Lavender, Paper, Porcelain, Sage, Sandstone |

![Comparing terminal palettes in Settings](img/terminal-palettes.png)

- **Create a theme.** Under **Your themes**, expand **Create a theme**. Pick a base and an accent, dark or light, and Netaira builds a full terminal theme in OKLCH: 16 ANSI colours, cursor and selection. A live preview and contrast rows (text, dim text, every ANSI colour, selection) update as you drag. Save it, use it, export it as JSON, or delete it. Custom themes colour the terminal only; the app's own colours, including the safety colours on approval cards and risk labels, never change with a theme.
- **Import:** Netaira JSON, iTerm2 `.itermcolors`, Royal TS `.rtcp` or `.termcolors` and the `[Colors]` section of a MobaXterm `.ini`. Keys missing from a file are filled from the Netaira palette and listed, and the import opens as a draft you keep or discard.
- **Fonts:** the terminal font, its size and line height, beside a preview that checks the font for ligatures and Nerd Font glyphs. The terminal draws `->`, `=>` and `!=` as separate characters even in a ligature font, so output stays exact.


![The theme generator in the light app theme](img/theme-generator-light.png)

The terminal font is set under Terminal: any installed monospace font, or the bundled JetBrains Mono. Size (13 px), line height (1.2) and cursor (bar, block or underline; blinking or not) sit next to it. With reduced motion on, the cursor stops blinking.

The app theme (dark or light) is under Workspace › Appearance, or **Toggle dark / light theme** in the palette.

## The keymap

Every app shortcut can be rebound in **Settings › Keyboard** (or **Edit keyboard shortcuts…** in the palette). Click a shortcut and press the new keys. The editor refuses:

- keys the device needs: keys without a modifier, Shift+key, Tab, Ctrl+letter, `Ctrl+[ ] \ Space`, Ctrl+Shift+6, Ctrl+Shift+2, Ctrl+Shift+-, and Alt+letter;
- copy and paste in the terminal, and ⌘Q on macOS;
- a key another action already uses (it says which).

Bindings match the physical key, so they work on any keyboard layout, survive restarts, and can be reset per action or all at once. Keys that two actions answer to (after an update, say) are listed at the top with a one-click fix. A character typed with AltGr (`@ { [ |` on many layouts) is always text, never a shortcut. `Mod+/` shows the cheat sheet.

![Settings, Keyboard](img/keyboard-settings.png)

## Saving configuration

On IOS, IOS-XE, NX-OS, EOS and ASA, configuration you enter takes effect at once but is lost when the device reloads unless you save it. After a configuration command the strip says **unsaved**, and Open connections and the session tree show an amber ring (*Unsaved: running config differs from startup*), until the device confirms a save (`write memory` or `copy running-config startup-config`). Closing the tab asks first: **Save first** types the save at the prompt for you to send (`write memory`; `copy running-config startup-config` on NX-OS), **Close anyway** closes. Netaira never saves for you.

![Closing core-sw1 with configuration not saved: Cancel, Save first, Close anyway](img/unsaved-close.png)

## Change window

A reminder of when to decide, so a rollback still fits in your window. Choose **Set a change window…** in the tab menu or the command palette, enter when the window ends and how long a rollback takes. The strip then shows **Decide by 21:15**: the end of the window minus the rollback time. It turns amber 10 minutes before that time and red once it has passed; hover it for the end of the window, click it to change or clear it.

It is only a reminder. Netaira blocks nothing and sends nothing when the time comes. The window belongs to that tab: it stays through a reconnect and is gone when you close the tab or quit. A time earlier than now means tomorrow. When it is set, a [change record](ai-assistant.md#change-record) includes it.

On IOS and IOS-XE, a ping or traceroute that runs for more than 5 seconds shows **Ctrl+Shift+6 to stop** beside the run timer: that is the device's break key, and Netaira sends it unchanged.

## Command blocks

Netaira splits the terminal into blocks: a prompt, its command, and the output until the next prompt, found with the session platform's prompt grammar. Nothing is written into the terminal buffer.

![A command block and its toolbar](img/command-block.png)

- Hover a block, or jump between prompts with `Mod+↑` / `Mod+↓`, to see its toolbar: **Copy output** (`Mod+Alt+C`), **Re-run** (hover it for when the command ran), **Attach**, **Ask Aira** and, when the output parses, **Table** with its row count (`Mod+Alt+T`). **Copy command** is in the block's right-click menu, **Copy for ticket** under its **More**, and both are in the palette.
- Hover an abbreviated interface name (`Gi1/0/3`) to see its full name; Ctrl+click (⌘-click) it for a small popover where you clicked, with **Copy full name**, **Insert show run** and **Ask Aira**.
- **Wide output beside a panel.** Output kept at its own width (`show interfaces status`, a long log) wraps to the pane when it would fit the pane at its widest but a panel or a split has made it narrower, so the prompt and the left edge stay in view. **Fit columns** in the strip puts the columns back, with sideways scrolling; your choice holds for that terminal. Output wider than the pane has ever been keeps its columns.
- **Re-run is safe.** The guard classifies the command first. A read-only command runs through the same checked path as the assistant's commands. Anything else (configuration, disruptive or unknown) is only typed at the prompt, without Enter, for you to review. Every re-run is in the audit log.
- **Show as table** parses the output with the bundled TextFSM templates when one matches. Drag the grip at the top of the viewer, or focus it and press ↑ or ↓. Shift makes a larger adjustment, Home restores the default, and End expands the table. Netaira remembers the height. See [Productivity › Parsed tables](productivity.md#parsed-tables).
- **Traceroute and ping are read for you.** When a traceroute or ping block finishes, a short note on the right of its first lines says what the output means. Netaira reads it on this computer, with fixed rules and no model, and sends nothing. The note shows for the latest block, and for any block you hover or pick. It sits beside rows with room, wraps in a narrow pane, and never covers output.
  - A middle hop that drops probes while a later hop drops fewer: *Hop 3 doesn't answer every probe, but later hops do: usually ICMP rate limiting on hop 3, not loss through it.* Loss that carries on to the end is not called rate limiting.
  - Several addresses on one hop are equal-cost paths (ECMP), and the note names them. The same addresses repeating hop after hop are a routing loop.
  - Where answers stop (*No answer after hop 2 (10.0.23.3).*), and a hop that answers `!A`, `!H` or `!N`. A trace that ends at another address than the one you traced (a router answering from its interface) is not called cut.
  - A ping gets one line: replies, which echoes were lost, and min/avg/max. IOS's `!.!!.` reads *3 of 5 replies (60%); the 2nd and 5th timed out*. A lone first `.` is the usual wait for ARP.
  - It reads IOS, IOS-XE, IOS-XR, ASA, NX-OS, EOS, Junos and FortiOS output. **Ask Aira** on the toolbar is still there for anything the note doesn't cover.
