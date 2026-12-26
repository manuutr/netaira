# Productivity

Everything here that sends a command to a device goes through the same guard as the assistant: the command is classified for that device's platform, blocked commands never run, configuration needs your confirmation, and every attempt is in the audit log. With [read-only mode](safety-and-audit.md#read-only-mode) on (the default), only read-only commands are sent.

## Command palette

`Mod+K` opens the palette from anywhere (plain `Ctrl+K` works too when the terminal does not have focus). Every action is listed, including the ones with no shortcut. Prefixes narrow it:

| Prefix | Lists |
| --- | --- |
| `>` | commands |
| `@` | sessions and open tabs |
| `#` | tags and folders: pick one to list its sessions, then run on, send to, back up or investigate all of them |
| `!` | snippets |
| `?` | help |

![The command palette](img/palette.png)

![The command palette in the light theme](img/palette-light.png)

Settings search (inside Settings) covers every setting and every shortcut, with synonyms: "anti-idle" finds Keep-alive. See the [settings reference](settings-reference.md).

## Needs you

When something waits for you in another tab, the status bar says so: **1 needs you · 2 working**. Click it, or choose **Show activity** in the palette, for the list. It has three groups:

- **Needs you:** an assistant change waiting for approval, an applied change waiting for **Confirm** or **Roll back**, a session whose sign-in failed, and a device whose platform is unknown.
- **Working:** tabs where the assistant is still running.
- **Finished:** an assistant answer in a tab you were not looking at, a fleet run that ended with its view closed, a long command that finished in the background, and a watch whose output changed.

Each row shows the session, what happened and when ("just now", "3m ago"). Use Up and Down to move, and Enter or a click to go there: Netaira switches to the tab and focuses the approval card, the assistant panel, the device panel or the fleet view. The list only navigates. It has no Approve button, and it never shows device output. A finished row leaves the list once you have seen it; **Clear finished** empties that group. The item is hidden when nothing is pending.

`Mod+Alt+N` (**Go to next item that needs you**) jumps to the next row that needs you, tab by tab. The list is built in this window from what it already shows. Nothing is stored, and another window has its own list.

Tabs show the same states as small glyphs: a speech bubble with dots while the assistant works, a bubble with a dot when it answered and you have not looked yet, and a dot when a watch's output changed.

**Desktop notifications** (Settings › Workspace › Notifications) cover approvals waiting and unexpected disconnects, both on by default, and **Long runs finished**, off by default: an assistant run of 30 seconds or more, or a fleet run. They appear only while no Netaira window has focus. Each names the session and a count or a duration, never device output or the answer. A click brings forward the window that owns the tab and goes to it; it never approves anything.

`Mod+P` lists the rows that need you first, then open sessions, saved layouts, the Workspace chat, the current fleet run, an open packet capture and saved sessions.

## Session overview

Open **Overview** in the status bar or **View › Session overview…** to see connections in this window. Filter by **Open** or **Closed**, or search by name, host, protocol or folder. The accent bar marks the active tab. Selecting an open connection focuses its pane. Selecting a closed saved session opens it through the usual sign-in flow.

## Scratchpad

Choose **View › Open scratchpad…** to write an investigation note. To include terminal evidence, select the output, right-click and choose **Add selection to scratchpad**. Netaira adds the tab name and the complete selected lines, with recognised secrets masked. You can close and reopen the scratchpad while you work in this window. Choose **Save as text…** to keep the note after the window closes.

## Snippets and the button bar

A snippet is a saved command or block of lines. Manage them with **Snippets…** in the palette.

- **Scope:** everywhere, a folder (and its subfolders) or one session, optionally limited to some platforms.
- **Variables** such as `{{interface}}`, `{{vlan}}`, `{{vrf}}` and `{{neighbor}}` are filled in a small form, which suggests values the terminal learned from listings you ran.
- **Insert** types one line at the prompt without Enter. The guard still checks it, and a blocked command is never typed. Nothing runs until you press Enter yourself.
- **Run** goes through the guard: show commands run at once; configuration shows the exact lines in the platform's wrapper (`configure terminal` … `end`, `commit` …) and asks first; disruptive commands need the device's hostname typed; blocked commands never run. Exec commands that change state (`clear`, `debug`) are never wrapped in a configuration session, and an exec command Netaira cannot resolve is refused rather than guessed.

The **button bar** is an optional slim row under the tabs with the snippets for the focused session (**Show/Hide the button bar** in the palette, or Settings › Workspace › Appearance). Drag buttons to reorder them; right-click one to edit it. A coloured dot shows the guard's view of a button: amber for configuration, red for disruptive.

![The button bar](img/button-bar.png)

## Send to many devices

**Send to many devices…** (palette, the tab menu, or right-click a folder or a selection in the tree) sends the same lines to several devices. Pick open tabs, sessions, folders or tags.

- The preview shows the exact lines each device will get, classified by the guard for that device's own platform.
- Configuration needs one explicit confirmation. Disruptive and blocked commands are never sent to several devices; the preview gives the reason per device.
- A results panel shows each device's status and output, up to 8 devices at a time, with **Stop all**.

Each target is bound to the hostname its prompt showed at preview, so a tab that has since hopped to another device (a nested `ssh`) is refused.

## Run on many devices

**Run on many devices…** (`Ctrl+Shift+M` on Windows and Linux, `⇧⌘M` on macOS) runs one read-only command in parallel.

- **Translate per platform** sends each platform its own equivalent: `show interfaces status` becomes `show interfaces terse` on Junos and `show interface status` on NX-OS.
- Open tabs are reused. Other devices are reached over hidden background connections that use stored credentials only: no prompts, no auto-reconnect, closed when done. A session that needs a typed sign-in (Telnet, or "ask every time") needs an open tab.
- Results show each device's output, a **Compare** view against a baseline device with **Hide noise** (clocks, uptimes, counters), and a **Table** tab with the output parsed by TextFSM. **All devices** merges every device's rows under a Device column.

A run of `show routing route` on Palo Alto and Fortinet firewalls translates to each device's routing-table command. Choose **Table** and **All** to compare prefixes with their device, routing context, flags, next hop and outgoing interface. Enter a host address in **Destination IPv4** to find the longest matching active prefix per device and routing context, including equal-cost paths. The lookup runs on captured rows. A row-limit notice means a more specific path may exist outside the captured table. Select **This device** for its native columns. Filtering and choosing **CSV** or **TSV** copies the visible evidence for your case notes. [Try the branch VPN incident](getting-started.md#investigate-the-branch-vpn).

![Comparing devices](img/multi-run-compare.png)

### Copy evidence for a ticket

Choose **Copy run report** in the results footer for Markdown with each target’s identity, platform, requested command, result and captured output. Failed targets retain their reason. **Session → Reopen last multi-device results** brings the results back after you close them, until you start a new operation or close the window.

For a single command, right-click its terminal block and choose **Copy for ticket**. Netaira keeps line breaks, masks recognised secrets and marks any omitted middle section in long output. Both actions write to the local clipboard.

## Check these devices

**Check these devices…** runs the device panel's [Check](device-panel.md#check) on up to 32 devices at once, for a change window you work through by hand. Open it from a folder's menu in the session tree, **More › Check N selected…** on selected sessions, a folder or tag picked in the palette, or the palette command (the tabs in view).

1. Pick devices and untick the checks you do not need (the same list and choice as Check). Sessions that cannot be read in the background are listed as left out, with the reason: Telnet and serial, a quick connect, no saved password or key, or a platform Netaira does not know yet.
2. Choose **Take before**. Each device is read over its own background connection with its stored credentials, several at a time; the list shows each one's progress. **Stop** ends the run: devices already read keep their snapshot, the others keep none.
3. Make your change in the terminals.
4. Choose **Compare all**. **Findings** lists the devices with a change, worst first (rows gone, then changed, then new), each with Check's findings and per-check status. **No change** lists the rest, check by check.

**Retry these** lists devices that could not be read (no connection, a timeout, Stop) or a check that could not be compared, and reads just those again. A device whose before snapshot failed is retried only until the first **Compare all**: after that the change may already be made, so it is shown as not compared rather than given a new before.

**Copy for ticket** copies Markdown with the findings by device, the devices not read, those with no change and those left out, with secrets masked. The snapshots stay in memory until **Discard**, a new **Take before**, closing the window or quitting; nothing is written to disk or scheduled, and nothing is sent to the devices but show commands. Every read goes through the guard and appears in the audit log as **change check**, with the run's id.

## Config backups

Back up the running configuration from a tab (tab menu › **Back up config**), a selection in the tree, or on a schedule (folder menu › **Schedule backups…**). **Config backups…** opens a device's versions.

- **Capture:** each platform's own read-only command runs through the guard and is audited as `backup`. It runs over a background connection with stored credentials, even when a tab is open, so the config never scrolls through your terminal. Sessions that can't (telnet, serial, a typed password) use the open tab, which shows one line instead: "Running config captured for backup (N lines)".
- **Schedules** are per folder or tag, daily or weekly at a set time, and run while Netaira is open. A missed run catches up once at start.
- **Storage:** history is encrypted with the vault's key, identical configs are kept once, and retention is configurable.
- **Binding:** each version stores the hostname the prompt showed. A capture whose prompt shows another device is refused, so a hop can't file one device's config under another. A real rename shows **Device renamed: accept <new>**.
- **Diff viewer:** compare any two versions, or a version against the live config, side by side or inline, with sticky section headers, a change list and **Hide noise** (timestamps, byte counts, NTP clock period, certificate blobs, uptime).
- **Secrets** are shown redacted, and an export is redacted unless you confirm otherwise.

Netaira never pushes a configuration back to a device: there is no restore.

![Comparing two backups](img/backups-diff.png)

## Parsed tables

Use the bottom-right grip to resize the multi-device results viewer horizontally and vertically. Focus the grip to use the arrow keys, Home for the default size or End for maximum size. The terminal’s docked table has a top-edge grip.

Netaira bundles a TextFSM engine and 358 ntc-templates, covering Cisco IOS and IOS-XE, NX-OS, IOS-XR, ASA, WLC and SG first, then EOS, Junos, PAN-OS, FortiOS, AOS-CX and VRP. For Cisco APIC, Netaira has its own parsers for `moquery` (one row per object, in the default block format) and `show endpoints` (preview). The command can be typed in any case and in any abbreviation the device accepts (`sh cdp nei`, `SH INV`). When a command block's output parses, the block toolbar offers **Show as table** (`Mod+Alt+T`):

- sort and filter rows, choose columns, copy as CSV or TSV;
- status cells take the same colours as output highlighting (up, down, administratively down, BGP states), with the word always shown;
- **changed since last run** highlights new rows, changed cells (with the old value) and removed rows, compared with the previous run of the same command on the same session.

The block toolbar has **Copy output**, **Re-run** (its tooltip has the time the command ran), **Ask Aira** and **Table** with the row count. **Copy command** and **Copy for ticket** are in the block's right-click menu.

![A parsed table](img/block-table.png)

Parsing runs in a worker with a time budget, so hostile or huge output cannot hang the window. The assistant also gets the parsed rows next to the raw output when a template matches.
