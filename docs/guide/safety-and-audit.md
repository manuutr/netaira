# Safety and audit

Netaira sends commands to devices for you in several ways: the assistant, fleet workers, snippets, the button bar, send to many, multi-device runs, the neighbors view, change checks, watched commands, Find host, command block re-runs, config backups and the auto-detect probe. All of them go through the same rules. What you type into the terminal yourself is never filtered.

All enforcement runs outside the window. The window, and the model, can only ask.

- **Main** (Netaira's main process) classifies every command, owns approvals, the audit log, credentials and host keys.
- **The session host** (a separate process) owns every device connection. It writes a command Netaira generated only with an HMAC-signed verdict from main, bound to that tab, that exact command, its kind and the device's hostname, and it checks the deny-list again itself.

The design is in [ARCHITECTURE.md › Security model](../ARCHITECTURE.md#5-security-model).

## The classifier

Every command is classified by `@netaira/guard`, using the command tree of the session's platform from `@netaira/cli-model`, as one of:

| Kind | Meaning | What happens |
| --- | --- | --- |
| `read` | Provably read-only | Runs (the assistant runs it by itself) |
| `config` | Changes configuration | Needs your approval of the exact lines, and read-only mode off |
| `disruptive` | Drops traffic or sessions (`clear ip bgp *`, interface `shutdown`, trunk VLAN lists) | Needs approval **and** the device's hostname typed |
| `blocked` | On the deny-list, or not safe to send at all | Never runs, whatever you approve |

- **Default-deny.** Anything not provably read-only is not read-only. A command the tree does not know is not a read. On a session whose platform is Auto-detect or unknown, everything Netaira would send is refused.
- **Abbreviations** are expanded with the platform's own vocabulary. If any possible expansion is dangerous, the command is blocked: `rel` could be `reload` or `release`, so it is blocked; `wr er` is `write erase`.
- **State-changing exec commands** (`clear`, `debug`, `monitor`, `test` …) are not read-only, so the assistant can't run them without a proposal, and many are blocked outright.
- **Mode changes** as single lines are refused (`configure terminal`, `enable`, `exit`, Junos `configure`, VRP `system-view` …): Netaira enters and leaves configuration itself with the platform's wrapper.
- **Pipes:** only the platform's read-only filters (`include`, `exclude`, `begin`, `section`, `count`, `match` …). Redirects and file writes (`| redirect`, `| tee`, `show … to-file`, `tftp:` targets) are blocked, and the Linux filters on EOS, NX-OS and IOS-XR take only a fixed set of short options. Control characters, `;`, backticks, `$(` and `do`/`run` wrappers are rejected.
- **Configuration mode** on NX-OS, ASA, EOS, AOS-CX and VRP also accepts exec commands, so the exec deny-list applies there too. On every other platform, a line the configuration tree doesn't know is still checked against the exec deny-list: FortiOS `execute reboot` inside a `config` block is blocked.
- **Negations.** `no X`, `default X` and VRP `undo X` are blocked when `X` is, unless the tree lists that negation itself. So `no boot system`, `no crypto pki …` and `no event manager …` are blocked, while `no shutdown` and `no logging console` stay ordinary configuration.
- **Ping and traceroute** are read-only only within limits, on every platform: at most 10 packets, 1,500 bytes, a 5 s timeout and a TTL of 64, with no flood, payload or option Netaira doesn't know. Junos and PAN-OS need an explicit count (`rapid` on Junos counts). Past a limit the probe is `config`: it needs your approval, and the assistant can't run it in read-only mode. Abbreviated options are resolved like the device does (`rep` is `repeat`; an ambiguous `s` is refused).
- **A ping or traceroute to a name** is a DNS lookup, which can carry data out of the network in the name itself. The assistant runs a probe to an IP address by itself; a probe to a name shows a one-click card first (refused in read-only mode). A fleet worker may only probe IP addresses that appear in its own device's output or task. Other reads that name a host are held the same way: Junos `show host <name>`, and a dotted name in a show command's options that Netaira does not model (`show ip route x.example.com`).
- **Unknown commands.** A line Netaira's command tree doesn't recognise is `config` (default-deny). The approval card marks it: "Netaira doesn't recognise this command". Read-only mode and fleet runs refuse it.

### The deny-list

The deny-list is part of each platform's command tree (`packages/cli-model/src/trees/`). No approval, team policy or setting can allow what it blocks. On Cisco IOS and IOS-XE it includes `reload`, `erase`, `write erase`, `format`, `delete`, `rename`, `mkdir`, `squeeze`, `fsck`, `tclsh`, `guestshell`, `install`, `upgrade`, `license`, `test`, `hw-module`, `redundancy`, `request`, `archive`, `setup` and nested `telnet` / `ssh`. `copy` is blocked too, except `copy running-config startup-config`, which saves the configuration and is a `config` command that needs approval. Other platforms have their equivalents (Junos `request …`, `configure replace`, NX-OS `checkpoint`, ASA `changeto` and so on). Stored automation that runs CLI later is blocked: IOS `kron` and `event manager`, NX-OS `scheduler`, EOS `schedule`, AOS-CX `job` and `schedule`, Junos `event-options`. A [team policy](team-policy.md) can add commands to it, never remove them.

The safety nets' own lines (`archive config`, `configure replace … force`, the IOS-XE `configure terminal revert timer`, `configure confirm` and `configure revert now`, `commit confirmed`, `configure session … commit`, checkpoint rollback) stay blocked for the assistant. Netaira generates them itself from fixed templates, and the session host accepts them only when they match a template exactly, on the approved device, outside read-only mode.

## Approval

- **Bound to the stored lines.** A proposal's lines are stored in main; the window sends back only the proposal's id and which lines are ticked. Main checks the ticked subset again and runs the stored lines.
- **Bound to the device.** The prompt's hostname is signed into each line's verdict. If the prompt shows another device (a nested `ssh` or `telnet` hop), the line is refused.
- **Disruptive lines need the hostname typed.** Main checks it, and the session host checks it again against the prompt.
- **The card says when Netaira is unsure.** A line no command tree models is flagged "Netaira doesn't recognise this command"; a held read (a ping to a name) says why it is held.
- **Approve arms after a short delay**, and desktop notifications and the activity list only bring you to the card: nothing is ever approved from a notification or from the list.
- **Execution stops at the first device error** and reports what ran.

The copied-text hint looks for matching spans of at least 24 characters. Review every proposed line, including short or reworded lines.

## The executor

Before the session host types a command for you, it checks that:

- the session is connected and idle at a prompt of the expected mode, not at `--More--`, a password prompt or an unrecognised screen;
- you have nothing half-typed on the line;
- the device echoes (a tab known not to echo is refused, with how to recover).

It clears the line with the platform's key, types the command without Enter, and presses Enter only when every character came back in the echo at its own position. A wrong or partial echo erases the line and sends nothing. If the line can't be shown empty again, the tab is flagged "the line may hold unsent text": Netaira types nothing there until you clear the line (Ctrl-U, Ctrl-C or Enter), and the audit row says "typed, not sent".

When a command times out or reaches its output limit, Netaira sends the platform interrupt (Ctrl-Shift-6 on IOS). If the prompt does not return, take control in the terminal. Netaira waits for a prompt before sending another command.

While a command runs, your keyboard is locked except Ctrl-C, which cancels it. `--More--` is answered with Space; Netaira never changes `terminal length` or other session settings.

## Read-only mode

Read-only mode is **on by default**. While it is on, Netaira sends only read-only commands for you:

- the assistant can investigate but cannot propose changes;
- snippets, the button bar, send to many and multi-device runs send reads only;
- file uploads (SFTP, SCP, XMODEM and YMODEM) are refused, and so are new folders, renames and deletes in the Files panel;
- Confirm and Roll back on a change applied before it was turned on are refused.

It does not affect what you type yourself, port forwards, or the [TFTP server](connections.md#tftp-server): a TFTP server sends no command, and a device fetches a file only because you typed `copy`. A team policy controls the TFTP server instead (`disableTftpServer`, `disableTftpReceive`). The status bar says **Aira read-only**, in a neutral colour, or **Changes allowed**, in amber. It describes what Netaira sends for you, not the device session: the pane strip shows the device's own mode. It is a switch named "Assistant can propose changes": turning it on asks first ("Let the assistant propose changes?", **Allow changes** or **Keep read-only**), turning it off is one click. Its tooltip says what each mode covers and where the setting lives. The palette has **Turn read-only mode on** / **off**. A team policy can lock it on.

The refusal is enforced in main for every caller, and again by the session host: from the signed verdict for commands, and for uploads and file changes from main's own message to it. Every refusal is audited.

## Secrets never reach the model or the window

- **Redaction.** One table of rules (`REDACT_RULES` in `@netaira/guard`) is used everywhere text leaves main: prompts, the egress log, the window's previews, crash reports and the audit log. Only the secret itself is replaced, so the line's addresses and names stay readable. It covers enable secrets, type 5/7/8/9 hashes, SNMP communities and v3 keys, TACACS and RADIUS keys, key-strings, BGP and OSPF passwords, pre-shared keys, PEM and PuTTY keys (whole or cut off), Junos `$9$` and `SECRET-DATA`, PAN-OS XML secrets. The audit log records how many items were masked. Output is redacted before it is filtered, so a grep pattern can't probe for a secret.
- **Credentials** are decrypted only in main, never sent to the window, never put in a prompt. See [Sessions › The vault](sessions.md#the-vault).
- **Terminal escapes** are stripped from device text before a model or the assistant panel sees it, including OSC, DCS and other control strings, bidi and zero-width characters. The assistant and fleet panels have no link or clipboard sink a device could reach.

## Limits

| Limit | Default | Where |
| --- | --- | --- |
| Command timeout | 30 s, then interrupt | Settings › Assistant |
| Output per command | 512 KB, then interrupt | Settings › Assistant |
| Output sent to the model per command | 40,000 characters, with a note | Fixed |
| Model turns per question | 16 | Fixed |
| Tool calls per model turn | 8 | Fixed |
| Token budget per question | 200,000 | Settings, capped by a team policy |
| Fleet run | 400,000 tokens, 3 min per device, 15 min per run, 32 devices | Fleet view, capped by a team policy |

## The audit log

**Open audit log** in the palette. Every command Netaira sent or tried to send for you is recorded, whether it was executed, blocked, refused, rejected, timed out or cut off, with:

- time, session, host;
- source: `agent`, `plan` (a change you wrote with **Plan a change**), `mcp` (an outside agent through [agent access](ai-assistant.md#agent-access-mcp)), `fleet`, `snippet`, `multi` (send to many and multi-device runs), `neighbors`, `change-check` (the reason says before or after), `watch`, `backup`, `transfer`, `forward`, `tftp` (the TFTP server's start, stop, transfers and refused requests), `safety-net`, `app` (the auto-detect probe), `user` (block re-runs and suggestions you clicked);
- the command, its kind and the decision (`executed`, `blocked`, `refused`, `rejected`, `timeout`, `capped`, `error`, `inserted`, `cancelled`, `verified`, `not-verified`, `confirmed`, `rolled-back`, `expired`, `unknown`);
- the reason, the approver (your OS user name), duration, bytes and the number of secrets redacted;
- for fleet runs, the run id and the lane.

In the dialog, the approver, duration and redaction count share one **Details** column, shown only when a row has one of them. A long reason is cut to two lines; hover over it for the whole text.

![The audit log](img/audit-log.png)

![The audit log in the light theme](img/audit-log-light.png)

The filter matches command, device, decision and approver. **Copy CSV** copies the rows shown. The table is append-only: SQLite triggers refuse updates and deletes.

Commands and reasons are stored redacted, with the same rules as everything else: a password typed into a command line (`snmp-server community …`, `username … secret …`) is never written to disk in clear. Each row also keeps a keyed hash of the original command (HMAC-SHA256 with a key derived from the vault's key), so two rows can be compared without storing the secret; the hash is empty while the vault is locked. Rows written by older versions are redacted once at startup, the only time Netaira rewrites the command and reason text; it happens again only when the redaction rules change, and it leaves the hash chain intact. The 1.5 upgrade also writes each existing row's chain hashes, once.

### Integrity: the hash chain

Each row is linked to the one before it. It stores the previous row's hash (`prev_hash`) and its own (`row_hash`), a SHA-256 of the previous hash and the row's fixed fields. The chain is not keyed, so it works while the vault is locked and anyone can check an export without Netaira.

**Verify integrity** in the audit log recomputes the chain from the first row. Netaira's main process does the work in batches, so a large log takes a moment but nothing freezes. The result is either:

- **Chain intact**, with the number of rows and the head hash (the newest row's hash; **Copy** copies it), or
- **Chain broken at row N**, with the reason: the row was changed, a row before it was deleted, or it was written outside Netaira.

What the chain detects, and what it doesn't:

- It detects a changed time, device, host, source, kind, decision, approver, duration, byte count, fleet run or lane, or a changed command hash, in any row. It also detects a deleted row anywhere except at the end, and rows deleted from the start.
- It does **not** detect someone who can write the database file and rewrites the whole log, recomputing every hash. It does not detect rows cut from the end either. Against that, the head hash is the real anchor: export the log or copy the head hash, and keep it somewhere else, for example pasted into the change ticket. Later, the row with that hash must still be in a log that verifies.
- The command and reason text are **not** part of the hash. A new version of the redaction rules rewrites them once at startup (above), and that must not break the chain or the head hashes you saved. The command's keyed hash (the HMAC column, filled when the vault was unlocked as the row was written) is covered, but Verify integrity cannot compare it with the text, which needs the vault's key and the original command. An edit that changes only the text of a command or a reason is not detected.
- The raw command is never hashed without a key: a short secret could be guessed back from it.

Rows written before Netaira 1.5 have no hash of their own. The upgrade chains them once, in order, and **Verify integrity** says up to which row that was and when. Those rows are protected from the upgrade on, not from when they were written.

**Export** saves the whole log, not only the rows the filter shows, after verifying it:

- **JSON Lines, with hashes**: one object per row with every column (`ts`, `sessionId`, `sessionName`, `host`, `source`, `command`, `kind`, `decision`, `reason`, `approver`, `durationMs`, `bytes`, `redactions`, `runId`, `lane`, `commandHmac`, `prevHash`, `rowHash`), then a last `{"type":"head", ...}` record with the row count, the last row id, the head hash and whether the chain verified.
- **Markdown**: the verdict and head hash at the top, then a table, for a ticket or a review.

Both are written readable only by you, and the export itself is audited. That new row chains onto the exported head, so the head in the file stays a point on the live chain.

To check a JSON Lines export without Netaira, start from 64 zeros and, for each row in order, compute `sha256(prev + "\n" + json)` (hex, UTF-8), where `json` is the compact JSON array `["hopline-audit-chain/v1", ts, sessionId, sessionName, host, source, kind, decision, approver, durationMs, bytes, runId, lane, commandHmac]`. Each result must equal the row's `rowHash`, and the next row's `prevHash`. In Python:

```python
import hashlib, json, sys
prev = "0" * 64
for line in open(sys.argv[1], encoding="utf-8"):
    r = json.loads(line)
    if r["type"] == "head":
        print("intact, head", prev, "matches" if r["head"] == prev else "DOES NOT MATCH the head record")
        break
    fields = ["hopline-audit-chain/v1"] + [r[k] for k in ("ts", "sessionId", "sessionName", "host", "source", "kind", "decision", "approver", "durationMs", "bytes", "runId", "lane", "commandHmac")]
    data = prev + "\n" + json.dumps(fields, separators=(",", ":"), ensure_ascii=False)
    h = hashlib.sha256(data.encode("utf-8")).hexdigest()
    if r["prevHash"] != prev or r["rowHash"] != h:
        sys.exit(f"broken at row {r['id']}")
    prev = h
```

Netaira never sends the audit log anywhere by itself (no syslog forwarding): exporting it is always your action.

## What never leaves the machine

- Passwords, private keys, passphrases and the API key.
- Unredacted device output.
- Your session list, host names and addresses, except where you send them yourself: a host name you type in a question, or device output (redacted) the assistant reads.
- Anything at all when no model is configured and update checks and crash reports are off.

See [Privacy](privacy.md) for the full list of what can leave, and when.
