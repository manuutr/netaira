# Autocomplete

At a device prompt, Netaira suggests the rest of the command from the platform's command model (`@netaira/cli-model`) and the mode the prompt shows: exec, privileged exec, or a configuration level.

![Ghost text and the hint list](img/autocomplete.png)

## Ghost text and hints

- **Ghost text** is the unique completion, drawn in grey after the cursor. It is an overlay, never written into the terminal, so copy, scrollback, logs and find never contain it.
- **The hint list** under the line shows the candidates that can follow, with their help text and argument labels (`WORD`, `<1-4094>`, `A.B.C.D`).
- **→ or End accepts** the ghost text. Netaira types the missing characters to the device as keystrokes, so the device's own echo stays the source of truth.
- **Tab and `?` always go to the device**, byte for byte, even with ghost text showing. The device's own completion and help are authoritative; Netaira's suggestions can disagree with them.
- **The device's own `?` answer wins.** Once the device has answered `?` at a point of the line in this session, the hint list there shows its words, marked **From the device**, and drops anything it did not list. Otherwise the list is marked **Suggestions**: it comes from Netaira's command model. After you press `?`, the hint list stays hidden for the rest of that line, so it never covers the device's help.

When the prompt is at the bottom of the pane, the hint list never covers the lines just above it (an error, the output you are reading): it sits to their right, or, when they are too long, becomes one row of words on the prompt line after the cursor.

Suggestions are computed from the line as you type it, not from the device's echo, so they keep up with fast typing; the echo re-syncs the line after Tab, `?`, history recall or a paste.

## Values learned from your own commands

Interface names, VLANs, VRFs and BGP and OSPF neighbours are offered as arguments once Netaira has seen them. It learns them **only from listing commands you run yourself**, such as `show ip interface brief`, `show vlan brief`, `show vrf`, `show ip bgp summary` and `show ip ospf neighbor`, in any abbreviation and without a pipe. Netaira never sends a command of its own to learn values.

These values are device text that accepting a completion would type into the device, so each kind is checked against a strict pattern (interface names in the platform's naming, VLAN ids 1–4094, IPv4 neighbours, VRF names without separators) and capped in length. Anything with spaces, control characters, pipes, quotes or separators is dropped.

## When it is off

Autocomplete shows nothing:

- on a session whose platform is Auto-detect or unknown;
- at a password prompt, a `--More--` pager or an unrecognised screen;
- in full-screen programs (the alternate screen) and while you scroll back;
- on an `@ai` line (there the `@` mention list takes over, see [Fleet](fleet.md#device-mentions));
- while the assistant is typing a command.

Turn it off in Settings › Terminal › **Autocomplete**, or per session or folder with [overrides](sessions.md#per-host-overrides).

## Platforms

Every platform in the command model has a tree: Cisco IOS, IOS-XE, NX-OS, IOS-XR, ASA, FTD, Catalyst 9800, AireOS, Small Business and APIC (its read commands only); Arista EOS; Juniper Junos; Palo Alto PAN-OS; Fortinet FortiOS; Aruba AOS-CX; Huawei VRP. The trees cover the common exec and configuration commands, not every command a vendor ships, so a missing suggestion does not mean the device rejects the command. On FortiOS, `config`, `show`, `show full-configuration` and `get` complete about 120 common tables (for example `config firewall policy`, `show vpn ipsec phase1-interface`); the fields inside a table are not modelled.
