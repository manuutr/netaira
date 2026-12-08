# Project direction

Netaira puts the evidence for a network incident beside the model that helps investigate it. A useful addition makes a device easier to understand, a finding easier to verify, or a proposed change easier to review.

| Area | Where contributions help |
| --- | --- |
| Evidence | Add compact, synthetic samples where a parser drops a routing context, misreads a column, or misses a vendor’s output. Include the command and the expected rows. |
| Privacy | Add fixtures for labels that survive masking. Show which hostname or description should disappear and which interface state, counter or route should remain usable. |
| Device support | Check a platform’s command classification and prompt handling against real equipment. Record the OS version and a sanitized transcript. |
| Distribution | Sign the Windows installer so updates install themselves there too. macOS builds are signed and notarized; Windows and Linux downloads are unsigned apart from checksums. |

[Architecture tour](contributing/architecture.md) · [Platform contributor guide](contributing/adding-a-platform.md) · [Technical follow-ups](BACKLOG.md) · [Open issues](https://github.com/manuutr/netaira/issues)

## Decisions for 1.5 (2026-12-01)

Left out of 1.5 on purpose: ZMODEM (large, and starting on device bytes is an attack surface), syslog forwarding of the audit log (a new egress path), signed policy files (needs a trust anchor with a different writer than the policy), OpenSSH user certificates and FIDO keys (ssh2 1.17 cannot parse them, even through an agent), and HashiCorp Vault or Delinea secret stores. The TFTP server, connect actions and the per-provider model picker are in progress for 1.6.

## Engineer-native terminal (decided 2026-12-06)

The terminal should read like the device: its mode in its own words, one status colour ladder, and guard rails an engineer would want on a change window (a paste for another device, a stop at the first rejected line, **unsaved** until the device confirms a save). All of it is per session and live; none of it is collected across devices. Netaira informs and asks; it never saves, filters or retypes on its own. Decisions and what was left out: [ENGINEER-NATIVE.md](design/ENGINEER-NATIVE.md#decisions).

## Vendor APIs (decided 2026-12-05)

Can vendor APIs (Cisco ACI, Catalyst Center, Fortinet and others) help? Research: [vendor-apis.md](research/vendor-apis.md) and the December competitor update [competitors-2026-12.md](research/competitors-2026-12.md).

**Yes, for point questions asked during an investigation.** A controller or firewall API is worth adding where it answers something no single show command does, scoped to the device or question the engineer is working on. Each call is read-only, audited, masked and stored nowhere.

**No to anything that turns Netaira into a system of record.** That means no controller inventory sync, polling, issue feeds, dashboards or scheduled collection. It also rules out Catalyst Center Command Runner as a way to fan out to many devices. These are estate-wide jobs, and they belong in estate-wide systems, not in a desktop tool.

**How each integration is built.** Every one follows the FortiOS design:
- **A fixed catalog of queries.** The model picks one by name, and main builds the path from typed parameters. A free path, even one limited to GET, cannot be proven read-only, because action endpoints sit beside the reads.
- **The certificate is pinned like an SSH host key.** The token is sent only after the pin matches. Meraki's public cloud is the one exception (item 5).
- **The token is kept like the other secrets.** It is sealed under the vault's data key and never crosses IPC.
- **The same safety chain as `run_show_command`.** Each call is audited, redacted, masked (JSON labels included) and framed as untrusted. There is also a per-run cap.

**Order:**
1. **FortiOS: built** (PR #122). It is one device and one token, and it fits the existing FortiOS session. It has not been checked against a live FortiGate yet.
2. **Catalyst Center: built.** Path trace, client by MAC and device by IP. Controllers are their own saved entity (**Settings › Assistant**), not a session type, and the password comes from a credential profile. Observer is enough: the sandbox account is OBSERVER, and a path trace worked with it.
3. **APIC: built.** Endpoint by IP or MAC, and faults for one tenant, EPG or node. Faults are matched by anchored DN wildcards, because a DN-subtree query misses the faults under `uni/epp/…` (checked on the 6.1 sandbox).
   **Built as a preview (2026-12-05): APIC over SSH**, for the many ACI engineers who stay on the CLI. APIC is a read-only CLI platform (`apic`) with Netaira's own parsers for `moquery` (block output, one row per object) and `show endpoints`. Decisions: the `apic1#` prompt is bash, so the profile is a *shell* (new `shell` flag). Words match exactly, with no abbreviations, because `sh` is the Bourne shell. Shell syntax is refused (`$`, `\`, and outside single quotes `" ! * [ ] { } ( ) ~ #`, on top of the shared set: `;`, `&`, `<`, `>`, backticks, `$(`, `${`, `?`). Pipes go only to `grep`/`egrep` with one pattern, `head`/`tail` with a count, and `wc`. moquery is limited to `-c -d -f -a -o -x` with known REST read options (no `-i -p -u`). acidiag allows only `fnvread`, `avread`, `rvread`, `version` and `verifyapic`. Anything else, `configure` and `icurl` included, is blocked rather than held for approval. Names inside DNs are learned and masked in place. The DevNet sandbox's SSH port did not answer, so it is built from Cisco documentation; the captures it needs are in BACKLOG.
   Controllers are offered on every device tab rather than only on tabs linked to them. That fits one engineer working on one estate; linking a controller to folders can follow if people keep separate estates in one app.
4. **One-shot device import** from Catalyst Center or APIC into the session list. Unlike NetBox, it has no re-sync.
5. **Meraki and PAN-OS: built as previews (2026-12-05)**, when the owner asked. Neither was checked live: the published Meraki DevNet demo key answered 401 on the day, and there is no public PAN-OS sandbox (BACKLOG lists the checks).
   - **Meraki is a controller kind, not a session.** It has no CLI, and its key is organization-wide. Each saved entry is scoped to one organization and one network the user picks in **Settings**; listing organizations and networks happens only there, never as a model tool. The catalog is point lookups by serial, MAC or IP (device, LLDP/CDP neighbours, switch ports, MX uplinks, loss and latency, client), GET only. A device answer whose network is not the saved one is refused before it is shaped. Live Tools (ping, cable test) are create-then-poll POSTs and are left out.
   - **Meraki's certificate is not pinned.** This is the one exception to the pin rule. `api.meraki.com` is a public cloud API with a CA-issued certificate that Cisco rotates; a pin would break on every rotation and teach people to re-trust without looking. The protection is different instead: the host is one of the regional hosts in code (global, Canada, China, India, FedRAMP), never typed; the chain must verify against Node's bundled trust store with TLS 1.2 or later; and redirects are followed at most twice, only over https inside the same Meraki domain. A TLS-inspecting proxy therefore fails closed.
   - **The Meraki key is a credential profile's password**, like the controllers' passwords: sealed in the vault (or a 1Password reference), never over IPC. The username is ignored. This reuses the controller plumbing rather than adding a second token store. A password is sent to Meraki only if it has the shape of a Meraki API key (40 hexadecimal characters), so a device password picked by mistake, or named by a compromised window, never leaves the machine.
   - **Meraki rate limit:** the organization's 10 requests a second are shared with the customer's other integrations. A 429 is retried once after its Retry-After when that is at most 5 s, and is otherwise an error. Meraki questions count against the 8 controller questions per run.
   - **PAN-OS follows the FortiOS pattern:** one firewall, one key, keyed to a saved session with platform PAN-OS, pinned certificate. The key has its own settings row and encryption label. Only `type=op` is ever sent, with the command built from fixed element names and validated, XML-escaped values; `type=config`, `commit`, `user-id`, `export` and the rest are never built, nor `request`/`clear` op commands. The key travels in `X-PAN-KEY`, never in the URL. Answers are read by a small strict XML reader that refuses any DTD or entity declaration, instead of a library that would need entity expansion turned off. Zone, virtual router, gateway and tunnel names the model only knows as placeholders are revealed in main, as for APIC tenants; address placeholders are refused.

**Left out:** RESTCONF, NETCONF, eAPI and NX-API as a second channel for show output. JSON over SSH (`| json`, `| display json`) already gives structured output on those platforms.

**Next, from the competitor update.** Ranked:
1. **Built (2026-12-05):** Production/Staging/Lab tags on each session. This reopened the "read-only cannot be changed per host" decision, and settled it this way: a tag can only tighten. Production makes that session behave as if read-only mode were on, for Aira, snippets and Run on many devices. It also blocks Confirm and Roll back of a change approved before the tag, as read-only mode does. It does not block what the user does in the terminal or the Files panel. Staging and Lab are labels and model context; Lab does not unlock anything. Clearing the tag asks for no confirmation, unlike turning off read-only mode: it is a label, and team-wide locks belong in team policy. A per-environment approval policy (for example a written reason for Staging) can follow.
2. **Built (2026-12-05): change plans an engineer writes** (**Plan a change…**). They run through the same proposal path as Aira's changes: guard, team policy, read-only and Production, one open change per device, card, safety net, checks, Confirm or Roll back. No model is involved, and nothing enters the conversation. The audit source is `plan`. Rollback lines are required only where the device has no safety net. A plan covers one device; plans across devices are out of scope, since running one change across an estate is an estate-wide job. A finished change can be copied or saved as a Markdown change record (2026-12-08). Still to do: saving plans as files.
3. **Built as a preview (2026-12-05), off by default: the IOS-XE revert timer.** The owner had no IOS-XE device and chose to build it from Cisco's documentation. It sits behind the setting `iosxeRevertTimer`, and the archive net stays the default. Cisco documents only the four fields of `show archive config rollback timer` (time configured, timer type, timer value, user). There is no backup-file line and no "nothing pending" output, so the design below changed:
   - Netaira takes its own `archive config` snapshot first, so the archive file is known without parsing the arm message.
   - Binding: before arming, a complete read must show no timer field. Right after arming, the read must show an absolute timer of the chosen minutes, and its `absolute|<minutes>|<user>` is the token later reads must match.
   - "Confirmed" requires Netaira's clean `configure confirm` (no `%` answer) followed by a read with no timer. "Rolled back" is never claimed from the device: an expired timer finishes as unknown with the `configure replace` line to run by hand. Roll back uses `configure revert now` while the timer is bound and pending, and `configure replace <archive> force` once it is gone.
   - The deadline starts at the enter line. If a line fails before anything is live, Netaira cancels the timer with `configure revert now`.
   - Still needed from a real device before it leaves preview (BACKLOG): the read with no timer pending, the arm/confirm/revert answers, whether "Time configured" moves, and the answers with nothing pending.

   The original plan, kept for reference: IOS-XE has one unnamed rollback slot per device, so "nothing pending" can mean confirmed, rolled back or never armed. Netaira must not report a state it cannot prove. The design is settled:
   - refuse to arm while another timer is pending;
   - bind the check to the backup file the device prints when armed;
   - claim "confirmed" only from Netaira's own clean `configure confirm`;
   - claim "rolled back" only with proof the config matches the snapshot;
   - roll back with `configure revert now` while the timer is pending, and with `configure replace` after it.
   
4. **Built (2026-12-05): agent access**, a loopback-only, opt-in MCP server through which outside agents (Claude Code, Codex) use the engineer's open sessions. Decisions:
   - **Off by default.** Turning it on asks for confirmation, and the status bar shows **Agents** while it listens.
   - **Kept off by policy.** `disableMcpServer`, an invalid policy, and any policy that limits or records where assistant data goes (`assistantLocalOnly`, `allowedProviders`, `requireEgressLog`) keep it off. An outside agent sends device output to a model Netaira neither chooses nor logs.
   - **127.0.0.1 only.** Requests need a bearer token, of which Netaira stores only the SHA-256. A non-loopback `Host` and any `Origin` header are refused, so a web page can't reach it by DNS rebinding. Requests must be JSON, at most 256 KB, with no CORS, no SSE stream and no batches. There is a cap of 60 calls a minute.
   - **Open tabs only.** Agents can't open connections, list saved sessions or run across devices; that would be estate-wide automation.
   - **Three tools:** `list_sessions`, `run_show_command` and `propose_config_change`. Agents can't approve, confirm or roll back. A proposal waits on the card, and closing the request cancels it. After apply the engineer reads the checks and decides, since `report_verification` is bound to a run.
   - **Same treatment as Aira.** Output gets the same redaction, masking and untrusted frame as Aira's, and the audit source is `mcp`. Calls share the tab's run lock with Aira.
   - **Checked against a real client:** the official MCP TypeScript SDK 1.32.2 negotiated 2025-11-25 and listed and called the tools.
5. **Decided and built (2026-12-05): outside tools, an MCP client (competitor gap G4).** The owner chose to add it, accepting a new egress path. Aira calls tools on MCP servers the engineer adds (NetBox, IP Fabric, Meraki MCP …). Decisions:
   - **Per-tool allowlist.** Every tool starts off; the engineer turns on each one. A server's read-only annotation is shown, never trusted.
   - **Pinned definitions.** Turning a tool on stores a SHA-256 of its name, description and input schema. Every connect compares; a changed or missing tool is not offered until approved again. Editing a server's address, program, arguments or environment withdraws all its approvals.
   - **Egress-logged, not blocked.** Every call goes to the "what left this machine" log (destination, tool, real arguments) and the audit log, whatever the request-logging setting. `requireEgressLog` therefore does not turn it off, but refuses a call it cannot record. `assistantLocalOnly` (or the user's Local only) allows only stdio programs and loopback servers. New keys: `disableMcpClient`, `allowedMcpServers`, `allowedMcpTools`.
   - **Masking direction.** Aira sees aliases; main turns aliases in argument values back into real names before sending (the server needs them), and masks the answer before the model reads it. Descriptions, schema strings and answers are untrusted text: cleaned, capped and framed.
   - **Ask before each call** on by default per server, and always on a Production session; read-only mode does not apply (nothing is sent to the device).
   - **Local, live, per engineer.** Connects only from Settings or a run; no polling, sync or background reconnects. Not offered through agent access, suggestions, plans or fleet. Client: the official TypeScript SDK (Streamable HTTP), with Netaira's own stdio transport (no shell, minimal environment).
6. **Built (2026-12-05): local document grounding (G7).** The owner chose G7. The engineer adds runbooks, standards and vendor guides under Settings › Assistant › Documents, and Aira searches them with `search_documents`. Decisions:
   - **Per engineer, on this machine.** No shared or team knowledge base: that would be an estate-wide store.
   - **Lexical index only** (BM25 over passages split by heading and paragraph, each with its file, heading path and lines). No embeddings: a cloud embedding model would be a second path for documents to leave the machine, and a local one is a heavy dependency for little gain on keyword-dense network documents.
   - **Citations come from the tool result.** Each passage gets an id (`D1`, unique within the conversation); the source list under an answer is built from the tool's event, so a citation the model invents never renders.
   - **Same path as any tool result.** Passages are cleaned, redacted, masked and framed as untrusted like device output, logged in What left this machine, capped per run, and each search is audited with its words and the files matched.
   - **Markdown, text and HTML only.** No PDF extractor is a dependency; adding pdf.js is a follow-up (BACKLOG).
   - `disableDocuments` turns it off for a team.
7. A policy that requires a change window or a written reason.

## Engineers' day-to-day gaps (researched 2026-12-08)

Research: [engineer-daily-gaps-2026-12.md](research/engineer-daily-gaps-2026-12.md). In NAF's 2025 survey, troubleshooting appears to be among the least automated tasks and the most wanted. The chart labels are inferred: 13% fully automated, 65% want it automated. The next additions therefore cut the mechanical part of an investigation or a change window.

**Finish first:** the IOS-XE revert timer leaves preview. This needs one IOS-XE device.

Then, ranked:
1. **Find a host.** Follow an IP or MAC address through ARP, the MAC table and CDP/LLDP across saved switches, using fleet's walk rules.
2. **Before/after across a window's devices.** Apply the Check engine to up to 32 selected sessions, with a retry list.
3. **Traceroute and ping reading** on top of the existing templates. Flag ICMP rate limiting at a middle hop, and show ECMP.
4. **Change record export and a "decide by" window clock.** The export is already in BACKLOG.
5. **Rates from counters in Watch:** bps, pps and error deltas between reads.

Decided:
- **The multi-device before/after (2) is in scope.** It is started by hand, held in memory, never scheduled, capped like fleet, and applies nothing. Governed change runs and firmware pre/post checks stay with estate-wide systems.
- **A shared terminal view for remote hands is left out.** It would be a new ingress path.
- **A per-command "syntax check" for Aira is not needed as a new feature.** The approval card already marks commands the platform's tree doesn't recognise.
