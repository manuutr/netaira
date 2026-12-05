# Competitive research update: AI network terminals and adjacent tools

Research date: 2026-12-05. This updates `docs/research/competitors-ai.md` and `docs/research/competitors-terminals.md`, both dated 2026-11-24. It records only what changed since then, plus older facts the earlier docs missed. Section numbers like "AI §1.1" point to the earlier AI doc.

## How to read this document

- **[P] Primary, fetched.** I read the source directly: a GitHub README or release via `gh api`, a vendor page via fetch, or VanDyke's `history.txt`.
- **[S] Snippet.** The claim comes from search-result summaries or third-party listings, not a full read.
- **[?]** The claim is uncertain, conflicting, or my own inference.
- **Dating.** "New since 11-24" means the evidence is dated after 2026-11-24. "Backfill" means the fact is older but missing from the earlier docs. Many vendor pages carry no dates, so undated claims say so.
- **Scope filter.** Features stay local, live and per-engineer. Estate-wide inventory, monitoring, compliance and scheduled collection are out of scope. Section 5 applies this filter to every gap.
- **Not reconsidered.** ROADMAP "Decisions for 1.5" left these out on purpose: ZMODEM, syslog forwarding of the audit log, signed policy files, OpenSSH certificates and FIDO keys, and Vault or Delinea. They are not raised as discoveries here.

---

## 1. Summary

1. **NetCopilot has gone quiet.** Its last release, v0.19.0, and its last push were both on 2026-10-21. There is no activity since. It has 14 stars and 2 forks [P]. Its change-control model from 0.17.0 (Oct 21) is now documented in its release notes and is the parity bar (§2.1).
2. **Two direct competitors were missing from the earlier docs.** **Transit** (Rust/Tauri, read-only AI agent, REST controller pane, PCAP digest) and **NetStacks** (Tauri, MOPs, topology maps, BYO model, optional team "Controller"). Transit is the closest philosophical match to Netaira: investigation only, policy gate plus approval modal, a no-phone-home scan, and Apache-2.0 [P].
3. **Transit gave up on selling a desktop client.** On 2026-10-21 it open-sourced the client as "Transit Community Edition" (Apache-2.0). Annual plans ended Nov 5 and the hosted AI shut down Nov 22 [P]. This is the main pricing signal of the period: paid AI on a network terminal did not hold.
4. **RTRGRD now publishes pricing**: Core $0, Apex $15/mo, Apex-Py $35/mo. It also has an **MCP Server** (beta), metered **MCP Connectors**, and a "Python Builder" with dry-run and verify-readback. It is still a "Private Beta" with a waitlist [P, undated].
5. **RSSH is the only direct competitor that moved in the window.** It renamed its org to `rssh-org` (538 stars). Its Nov 3–25 releases made MCP central: it shares its AI terminal tools with local coding agents, exposes session skills and file tools, and manages MCP from its CLI. Approved AI commands now run in the existing terminal session [P].
6. **SecureCRT still has no AI.** 9.7.4 (2026-11-03) contains bug fixes only, and there is no public 9.8 beta [P]. **Termius** releases through 10.4.1 (Nov 9) contain no AI items [S]. **Warp** made its cloud "Factories" product the default pricing page; its terminal prices are unchanged [P/S].
7. **Controller and device APIs reach engineers through MCP servers, not terminals.** Cisco ships an official **Meraki MCP** (read-only, hosted or local) and an open-source **Catalyst Center MCP** (full generated API catalogue, *no* read-only enforcement). Juniper ships an official **Junos MCP** over NETCONF, with config commit and a block-list guardrail. Community servers cover ACI, eAPI, PAN-OS XML, FortiOS REST and gNMI [P/S].
8. **Only one terminal-class tool has a controller API surface: Transit.** Its REST pane covers Meraki, UniFi, ACI, SD-WAN, Apstra, Aruba and NetBox, and the agent may only *propose* a read-only GET that reuses the human's session [P]. No terminal-class competitor uses NETCONF, RESTCONF, gNMI, eAPI or NX-API.
9. **Netaira's gaps are narrow.** It already matches or beats the field on guarded execution, safety nets, audit, masking, egress logging, parsing, PCAP, TFTP and imports. The real gaps are:
   - per-connection environment tags,
   - a self-reverting Cisco safety net (`revert timer` / `reload in`),
   - read-only controller and device API evidence,
   - MCP in either direction,
   - a change window or written-reason policy,
   - user-authored change plans run through the same executor,
   - grounding in local documents.

   The ranked list is in §9.

---

## 2. Terminal-class competitors: what is new

### 2.1 NetCopilot: no change since 2026-10-21 [P]

Sources: the README at https://github.com/AnasProgrammer2/netcopilot, and the releases API (`gh api repos/AnasProgrammer2/netcopilot/releases`).

- **Activity.** The latest release is v0.19.0 (2026-10-21), which shipped in-app "What's new". The last push was 2026-10-21T14:32Z, with no commits since 2026-11-01. The repo has 14 stars, 2 forks, and its licence is reported as NOASSERTION (the README says BSL 1.1).
- **Backfill from v0.17.0 (2026-10-21).** These release-note details sharpen AI §1.1:
  - "ARIA no longer types configuration into your devices. Its own commands are read-only in every mode; every change goes through a **change plan** that NetCopilot applies itself."
  - Each plan runs: config snapshot → pre-checks → safety net → apply ("automatic back-out on the first rejected line") → verify → **Keep** or **Roll back**, with a countdown.
  - Safety nets: Junos `commit confirmed`, the EOS config session `commit timer`, IOS `reload in` "when the management path is touched", an NX-OS checkpoint, and RouterOS Safe Mode.
  - **Change policy:** "keep production read-only, or require a written reason for changes outside a maintenance window."
  - **Change History** exports Markdown "for change tickets". The pre-change config is kept encrypted.
  - "Closed several ARIA guardrail bypasses (control characters, cross-session targets, Auto Watch turns)." This admits that the earlier guard could be bypassed.
- **Backfill: platforms and providers.** It supports Nokia SR OS, Huawei VRP, MikroTik, ProCurve, F5 TMOS and Windows Server. Providers are a "NetCopilot license (hosted Claude)", Anthropic, OpenAI (`gpt-4.1`, `gpt-5`), Grok, and OpenAI-compatible endpoints.
- **Integrations.** None found: no REST, NETCONF, controller or MCP support.
- **Pricing.** The README still says "free … no trial clock" under BSL 1.1, and commercial use needs a licence. netcopilot.app returned only a title, so licence prices are still not public [?].
- **Read.** It is stagnant but feature-complete on paper. It has two parity items Netaira lacks: **per-connection Production/Staging/Lab tags** and a **maintenance-window or written-reason policy**.

### 2.2 RTRGRD: pricing and MCP now public [P, undated]

Sources: https://rtrgrd-website.pages.dev/ and /features. The /changelog.html page is rendered by JavaScript and shows nothing ("Loading release history…") [?]. One search snippet reported a "v1.0.0 2026-02-01 first public release" [S].

- **Pricing tiers:**

  | Tier | Price | What it includes |
  |---|---|---|
  | **rtr-core** | $0 "forever" | Copilot 15 queries/day, Command Deck 10/month |
  | **rtr-apex** | $15/mo | War Room, full RAG, Privacy Mode (local Gemma 4), single-device Python Builder, MCP Server sharing up to 4 devices |
  | **rtr-apex-py** | $35/mo | Fleet Python Builder with "verify-readback, dry-run, per-device rollback, fleet audit", metered MCP Connectors, unlimited MCP Server devices |

  Every account starts with a 15-day full trial. The footer says "Private Beta" and the site takes waitlist sign-ups.
- **New since the earlier doc** (dates unknown):
  - "MCP Server" (Beta), which shares its devices with external agents.
  - "MCP Connectors", where the agent calls external tools.
  - "Architecture Principles" grounding for the Python builder.
  - A separate `/rag` page: "a RAG system purpose-built for network engineering", with verified syntax kept apart from user documents [S].
- **Platforms.** The features page still lists only "Windows 10/11" for the trial. The home page mentions DPAPI, Keychain and libsecret, which suggests macOS and Linux are coming [?].
- **Still not found:** an audit log, a per-command approval flow, or controller/NETCONF APIs.

### 2.3 RSSH (now `rssh-org/rssh`): MCP-first [P]

Sources: `gh api repos/rssh-org/rssh/releases` and its commits.

- **Status.** 538 stars, MIT licence, last push 2026-12-04. The project moved from `shihuili1218/rssh` (cited in AI §1.3).
- **New since 11-24:**
  - v1.0.13 (Nov 25) adds:
    - "feat(mcp): expose session skills and file tools";
    - "refactor(ai): run approved commands in existing terminal sessions";
    - native AWS SSM discovery;
    - "excerpt logs from the terminal into a local fault report";
    - snippet parameters matched from raw text;
    - SFTP replace and resume.
  - Commit on Nov 26: a live terminal preview of broadcast targets.
- **Backfill (Nov 3–14):**
  - v1.0.8: "share AI terminal tools with local coding agents" over MCP.
  - v1.0.10: editable prompts, AI tools selected "by session capabilities", and an explicit OpenAI Responses provider.
  - v1.0.12: "manage MCP through local IPC" from its CLI, and an "automatic mode with selected tool defaults".
  - v0.3.1 (Sep): sandboxed plugins.
- **Read.** RSSH bets that the terminal becomes the **guarded execution surface for external agents** such as Claude Code and Codex, while it keeps the review record. It is still server-ops first, with no network-OS safety.

### 2.4 Transit / Transit Community Edition: new to our docs [P]

Sources:
- Repo: https://github.com/transit-community/transit (README, releases, `src-tauri/src/api_session.rs`, `docs/security/threat-model.md`).
- Site: https://transitai.app/ and /open-source.
- Winget listing: TransitAISoftware.Transit 6.5.9.

- **What it is.** A Rust/Tauri SSH client for network engineers. It has tabs, splits, jump hosts (up to 4 hops), a button bar, broadcast, USB-serial, a local shell, SFTP, a **REST API pane for controllers**, and a **packet-capture explorer the agent reads as a digest**.
- **The agent has six fixed tools:**
  1. list sessions;
  2. read redacted scrollback;
  3. propose a command;
  4. ask the user;
  5. propose a read-only API GET;
  6. query a capture.

  "A seventh agent tool" and "any bypass of the policy gate or the approval modal" are listed as never accepted. Every command passes a per-vendor **policy gate** (Junos, IOS, IOS-XE, IOS-XR, NX-OS, EOS, PAN-OS, plus user YAML) **and** an approval modal: "Both, always. Nothing runs unattended."
- **Controller API design** (source comments in `api_session.rs`):
  - An `[[api_session]]` is an inventory item (e.g. a UniFi controller). The human sends stateless requests, and each exchange is framed into a per-controller scrollback ring that the agent can read.
  - The agent receives the controller's known GET endpoints, taken from the user's collection, "so it knows what it can propose without guessing".
  - Agent GETs replay the auth header the **human** last sent. It is kept in memory only and bound to the origin: "an id alone would let tenant A's cookie ride the agent's next GET to tenant B's controller".
  - Named controllers: Meraki (static Bearer key), ACI, SD-WAN, Apstra, Aruba (login-flow tokens) and UniFi.
  - The homepage also claims Postman collection import [S; the homepage is stale on other points].
- **Bring your own policy.** A user policy "can **add** allowed commands but can never punch through a shipped block". A custom vendor "always gets the per-command modal with no auto-approve shortcut".
- **Trust features:**
  - `scripts/no-phone-home-scan.sh` fails the build if any hosted hostname appears in the binary.
  - `cargo deny` stops the agent crate from depending on the secrets crate.
  - Per-chat device scope.
  - The homepage claims SOC 2 Type I and a patent-pending architecture, from the commercial era [S].
- **Providers.** Anthropic or OpenAI keys, "Sign in with ChatGPT" (preview, Plus/Pro only, not Workspace accounts), and Ollama or other OpenAI-compatible endpoints. It notes "Anthropic plans are not offered" because of Anthropic's terms, which is relevant to Netaira's own account sign-in work.
- **Activity.** 22 stars. Releases: 6.5.9 (Oct 20, first Community Edition), 6.5.10 (Oct 21), 6.5.11 (Oct 27), 6.5.12 (Nov 15, dependency and security fixes only). Last push Dec 1. The builds are **unsigned**.
- **Read.** Transit is Netaira's closest philosophical twin, with less breadth: no change execution, no parsing, no multi-vendor equivalents, no TFTP. Its controller-API pane is the one feature in this class that Netaira lacks outright.

### 2.5 NetStacks: new to our docs [P for site, ? for licence]

Sources: https://www.netstacks.net/ [P], and a dev.to post dated "May 7" with no year shown [S] (https://dev.to/viperbmw69/netstacks-an-open-source-ai-powered-ssh-terminal-that-thinks-with-you-58dl). The `github.com/netstacks` org returned 404, so its "Apache 2.0 open source" claim is unverified [?].

- **What it is.** A Tauri desktop terminal for SSH, Telnet and SFTP, free for individuals with "no account required". An optional commercial **Controller** adds shared credentials, RBAC, SSO, a central audit log, controller-proxied SSH and plugins. Controller pricing is not public.
- **AI ("NetBot").**
  - Providers: BYO Anthropic, OpenAI, OpenRouter, Ollama, LiteLLM or any OpenAI-compatible API; "No proxy".
  - Actions: Explain / Fix / Suggest on a selection, autocomplete, next-step suggestions, and editable system prompts.
  - An "AI engineer profile" sets name, working style and **autonomy level**.
  - Ask mode holds commands and file writes for approval, and device configuration needs "AI Configuration Mode" in every mode.
  - MCP client support for external tool servers [S].
- **Change control.** **MOPs** have pre-checks, post-checks and rollback, "REST quick actions" as steps, and export as `.mop.json`. The dev.to post adds risk classes, "multi-approver workflows" and a per-procedure autonomy level [S].
- **Other features:**
  - 2D/3D topology from open sessions, using SNMP v2c, LLDP/CDP and nmap fingerprinting.
  - Visual traceroute.
  - NetBox, LibreNMS and Netdisco import.
  - Clipboard review before multi-line pastes.
  - Runbooks and documents stored next to the terminal.
- **Platforms.** IOS/XE/XR, NX-OS, Junos, EOS, PAN-OS, FortiOS and Linux.

### 2.6 Smaller entrants and adjacent tools

| Tool | What it is | Relevance | Evidence |
|---|---|---|---|
| **Netcatty** (binaricat/Netcatty) | Electron SSH/SFTP/Telnet/Mosh/serial client with the "Catty Agent". General ops, not network-specific. GPL-3.0 | **7,875 stars**, v1.2.2 on 2026-12-04. This is the general AI-SSH client gaining real traction. It does not compete on network depth | [P] stars and dates; [S] features |
| **69 AI Network Console** | MIT Electron console for SSH, serial and Bluetooth, with a multi-vendor co-pilot | 0 stars. One pre-release (v1.1.0, 2026-09-30), untested on real hardware. Ignore | [P] |
| **NetPilot** (netpilot.io) | Web SaaS with an on-prem option. An AI agent builds and validates containerlab labs from prose; "access to live devices is opt-in" through team approval steps; integrates with NetBox, Nautobot and Nornir over API or MCP | Lab-first and not a terminal. Overlaps with Netaira's simulator lab only | [P] |
| **NetClaw** (automateyournetwork) | Agent platform on OpenClaw or Hermes with "244 skills and 131 registered MCP servers", a HUD, a VS Code extension, a mobile app, local RAG over your documents with cited passages, and pyATS testbeds | 739 stars. Latest tagged release v1.18.6 (Nov 5); the README says source 1.26.0. This is the DIY agent stack that Netaira competes with for advanced users | [P] README |

---

## 3. Incumbents and general terminals

- **SecureCRT** [P] (https://www.vandyke.com/products/securecrt/history.txt):
  - 9.7.3 (2026-07-01) and **9.7.4 (2026-11-03)** are bug fixes only, such as a crash on a malformed key-exchange packet and TUI colours.
  - The beta channel still shows 9.7 Beta 5 (2025-11-18), so there is no public 9.8 beta. The only AI-adjacent item in its history is that macOS 9.7 *ignores* Amazon Q shell-integration OSC sequences.
  - There is no AI and no pricing change.
- **Termius** [S] (https://docs.termius.com/changelog, summarised):
  - The releases are 10.0.6 (Sep 17) through **10.4.1 (Nov 9)**, and none mentions AI.
  - Backfill: 10.1.0 (Sep 21) made "Proxy, Agent Forwarding, Host chains, and Serial connections … available for free".
  - The AI Agent is still described as beta in third-party guides (termai.sh, Aug 2026) [S].
- **Warp** [P pricing page, S tracker]:
  - Pricing page (fetched Dec 5): the terminal plans are unchanged from the AI doc (Free $0, Build $20/$18, Max $200/$180, Business $50/$45 per user).
  - **New:** a "Factories" cloud-agent plan family is now the default pricing view. It has Start ($0 + usage, $3.50 per agent-hour), Scale ($250/mo per team, $150 shared usage, $3.00 per agent-hour) and Enterprise (adds Bedrock and Vertex). The switch happened between Nov 16 and 23, per a pricingsaas.com tracker [S].
  - Changelog Nov 3 to Dec 3 [P]: custom inference endpoints are no longer blocked when credits run out, plus MCP compatibility fixes. It has **no SSH or network-device items**.
  - Read: Warp is moving away from the terminal seat toward cloud agents.

---

## 4. Network-vendor and platform AI: deltas

None of these is a desktop per-engineer tool. I found no dated announcement after Nov 24 for Marvis, AVA, Itential, Selector or Kentik. The rows below are backfill that matters for the API question.

| Vendor | Delta vs AI §Part 2 | Evidence |
|---|---|---|
| **Cisco** | **Cloud Control is GA in the US (2026-08-25)**, with AI Canvas as its workspace and "Agentic Workflows". It spans Meraki, Catalyst Center (via Meraki Global Overview), Catalyst SD-WAN, Nexus Dashboard, Hyperfabric, Intersight, Security Cloud Control, ThousandEyes and Splunk, plus ServiceNow, BlueCat and Infoblox. "Cloud Control Studio" lets partners build agents and skills. Pricing is not disclosed. Cisco also ships per-product **MCP servers** (§5.2) | [P] https://blogs.cisco.com/ai/cisco-cloud-control-us-general-availability |
| **NetBrain** | R12.3 (Feb) added agents. Jun 1 added "AI Path Doctor", **MCP and Agent Skills**. Sep 22 added an expanded "NetOps Harness" with change and assessment agents, exposed via an **MCP server** to ServiceNow, BigPanda, Cisco Cloud Control and "DIY agents built with Claude, Codex" | [S] BusinessWire, vmblog, channelinsider |
| **Forward Networks** | "Forward AI" (Jan 29) over its digital twin is exposed via MCP. GA was planned for Apr 2026 | [S] forwardnetworks.com blog, Computer Weekly |
| **IP Fabric** | **MCP server** launched 2026-04-22. It runs from the appliance UI, is opt-in, and serves "validated network intelligence" to Claude, Copilot and others | [S] helpnetsecurity |
| **Arista AVA** | The product brief says AVA "supports MCP" so outside agents can use its tools. There was a webinar on 2026-10-22 and no new release found | [S] |
| **Kentik** | AI Advisor **MCP server** with `ask_question`, `ask_followup` and `get_session_history` tools, at api.kentik.com/mcp. The post is undated ("8 months ago") | [P] new.kentik.com |
| **Itential** | FlowAI is reported GA. Its **FlowMCP Gateway** calls external MCP tools (NetBox, Selector), and its MCP server serves outside agents | [S] |
| **Juniper Marvis** | Agentic Mist features (heise; Futurum "MFD 11"). There is no dated post-Nov-24 item | [S] |

**Pattern.** Every estate-wide platform now exposes itself to agents **as an MCP server**. In practice the engineer's per-seat agent, such as Claude Code, Codex, an IDE, or a terminal that is an MCP client, has become the place where platform data, controller APIs and live CLI meet. This is the main structural change since the earlier doc.

---

## 5. Controller and device APIs (question 2)

### 5.1 In desktop or per-engineer terminal tools

| Tool | API use | How | Evidence |
|---|---|---|---|
| **Transit** | Controller REST: Meraki, UniFi, ACI, SD-WAN, Apstra, Aruba, NetBox | The human opens an API tab and sends requests. Exchanges go into a scrollback ring the agent reads through redaction. The agent may **propose a GET only**, from known endpoints, and it rides the human's session token, bound to the origin. Every request also passes the approval modal | [P] code and README |
| **NetStacks** | "REST quick actions" as MOP steps. NetBox, LibreNMS and Netdisco import. SNMP v2c polling for topology | Not detailed. The REST target and auth model are unknown | [P] site, [?] detail |
| **RTRGRD** | MCP Connectors (metered), so the agent can call external tools. No device APIs named | Unknown | [P] pricing page |
| NetCopilot, RSSH, Termius, Warp, SecureCRT, Netcatty | None found | – | [P]/[S] |

**No terminal-class tool reads devices over NETCONF, RESTCONF, gNMI, eAPI or NX-API.** All of them screen-scrape the CLI.

### 5.2 MCP servers that engineers run next to their own agent

| Server | Transport and API | Write? | Guardrails | Evidence |
|---|---|---|---|---|
| **Cisco Meraki MCP (official; "beta" per snippet [S])** | Dashboard API. Cisco-hosted at `mcp.meraki.com/mcp` or local stdio. Rate limit 10 req/s per org [S] | **Read-only** | It warns that the agent may call the Dashboard API directly with the same key, so it recommends a read-only key. The hosted server supports Meraki.com only | [P] README |
| **Cisco Catalyst Center MCP (OSS)** | Generated tool catalogue per Catalyst Center release, Docker, streamable HTTP on loopback | **Yes, potentially** | "does not add an authorization layer or enforce read-only access". It recommends a least-privilege account | [P] README (15 stars, pushed Nov 4) |
| **Juniper Junos MCP (official)** | **NETCONF over SSH** (PyEZ), pooled connections | Yes: `load_and_commit_config` | A `block.cfg` pattern check before commit, operational-command guardrails, and a token-authenticated HTTP mode | [P] README (115 stars, pushed Nov 2) |
| network-mcp-docker-suite (pamosima, on Cisco CodeExchange) | Meraki, Catalyst Center, IOS XE (SSH), ISE, ThousandEyes, Splunk, NetBox | Mixed | Not reviewed | [P] metadata (60 stars, pushed Dec 2) |
| eos-mcp (shigechika) | **Arista eAPI**. Show commands, running-config, configure session with **commit timer**, tech-support | Yes | Commit timer | [S] (0 stars) |
| aci_mcp (jim-coyne), aci-mcp-server (realpaul3907) | **APIC REST** | Yes | The second asks for confirmation before state changes | [S] |
| Palo-MCP (apius-tech), node804-panos-mcp | **PAN-OS / Panorama XML API**, 70+ tools | Yes | Unknown | [S] |
| fortinet-mcp-server (paoloamato2) | **FortiOS 7.6 REST** | Unknown | "not affiliated with Fortinet" | [S] |
| gNMIBuddy (jillesca, on Cisco CodeExchange) | **gNMI with OpenConfig models**, read collection, tested on XRd | Read | – | [P] metadata (14 stars), [S] detail |
| NX-API | **No MCP server found** | – | – | – |

There is also an IETF draft, `draft-yang-nmrg-mcp-nm-03` (Jul 2026), on MCP for network management [S].

### 5.3 What this means for Netaira

- **Commonality.** In terminals, controller APIs are rare: one tool, Transit. In the per-engineer agent ecosystem they are common and backed by vendors (Cisco and Juniper ship official servers). The honest rating is "rare in our class, but on trend".
- **Gaps in today's approach.** The MCP-server route has the same weaknesses AI Part 3 found in the netmiko servers:
  - read-only enforcement is up to the key or account the user picks (Meraki, Catalyst Center);
  - there is no approval UX;
  - there is no audit that joins API reads with CLI evidence;
  - there is no masking before the model sees controller JSON.

  Netaira's guard, egress log, masking and hash-chained audit could carry over to API evidence unchanged.
- **The in-scope version.** A **read-only API session** fits if it is:
  - per engineer, using the engineer's own key;
  - live, called during an investigation;
  - GET only, with each request approved or allow-listed per endpoint;
  - shown in a tab like a terminal, and audited and masked like CLI output.

  It is **out of scope** to sync inventory from Catalyst Center or Meraki, poll controllers on a schedule, or run org-wide compliance reports.
- **Structured device APIs.** eAPI, NX-API, RESTCONF and NETCONF `<get>` return parsed JSON or XML, which removes TextFSM fragility for the platforms that support them. This also fits scope as a second evidence path for the *same* device the engineer is on. No competitor offers it inside a terminal.

---

## 6. Feature gaps that fit a desktop, live, per-engineer tool (question 3)

"Seen in" counts the eight terminal-class AI tools: NetCopilot, RTRGRD, RSSH, Transit, NetStacks, Termius, Warp and Netcatty. Netaira's status comes from the guide and `git grep` of `origin/main -- apps`:

| Feature | Netaira status |
|---|---|
| Per-connection environment tags | Absent: no env tags in `apps` |
| MCP client or server | Absent: no MCP client or server code |
| Read-only mode | Global |
| Team policy blocklist | Can only add blocks, not allows |
| Device panel | Neighbors (one hop), Check, Watch |
| Audit log export | Markdown export exists |

### 6.1 Real gaps

| # | Feature | Seen in | Commonality | Value to Netaira users | Scope fit | Netaira today |
|---|---|---|---|---|---|---|
| G1 | **Per-connection environment** (Production/Staging/Lab) that drives policy: read-only lock, approval strictness, local-only model, Autopilot ban | NetCopilot (Prod/Staging/Lab; "Production never runs Autopilot"). Near misses: NetStacks sets autonomy per AI profile, not per connection; Termius tags are agent context only | 1 of 8 | **High.** Lets engineers allow changes on lab gear without leaving prod unlocked. Today read-only is one global switch | Fits | Absent. The sessions guide says read-only "cannot be overridden per host". This was a deliberate choice, so G1 means revisiting it with a design where tags can only *tighten* policy, or loosen it only for Lab |
| G2 | **Read-only controller API session** (Meraki, Catalyst Center, FortiOS REST, PAN-OS XML, APIC) with agent-proposed GETs | Transit; NetStacks (REST steps); the MCP ecosystem (§5.2) | 1–2 of 8, but vendor-backed in MCP | **Medium-high.** Cloud-managed estates (Meraki) often have no CLI to scrape, and FortiOS/PAN-OS diagnostics are richer over API | Fits if per-engineer, live and GET-only | Absent. The packet-capture guide even says "direct retrieval from the FortiOS Diagnostics API is not implemented" |
| G3 | **MCP server**: external agents (Claude Code, Codex) drive Netaira sessions through Netaira's classifier, approval and audit | RSSH (core feature since Nov), RTRGRD (MCP Server beta). Outside the eight: Tabby plugins (AI §1.7) | 2 of 8 (+1) | **Medium-high.** The DIY crowd already uses Claude Code with netmiko MCP. Making Netaira the *guarded* endpoint gains them rather than competing with them. Risk: a new ingress path, so it must stay loopback-only, opt-in and policy-lockable | Fits | Absent |
| G4 | **MCP client**: Aira calls user-configured MCP tools (NetBox, Meraki MCP, IP Fabric) | NetStacks [S], RTRGRD (Connectors), Warp. Outside the eight: NetClaw | 3 of 8 | **Medium.** Pulls platform context into a live investigation. It is a **new egress path**, which ROADMAP has avoided elsewhere (syslog audit forwarding), so it needs an owner decision, plus egress-log, masking and allowed-tool policy | Fits if read tools only and per-engineer | Absent |
| G5 | **Change policy**: maintenance window, or a written reason required outside it | NetCopilot 0.17 | 1 of 8 | **Medium.** Cheap. Regulated teams and auditors like it, and it slots into team policy and the audit record | Fits | Absent (a persona only *talks* about maintenance windows) |
| G6 | **User-authored change plan (MOP)** run through the same safety net, verify and rollback executor, exportable for the change ticket | User-authored: NetStacks (MOPs, `.mop.json`) only. Per-plan ticket export of AI plans: NetCopilot (Change History Markdown). RTRGRD amends AI plans | 1 of 8 authored; 2 of 8 export | **Medium-high.** Today only *assistant-proposed* changes get the armed safety net. Manual changes get only Check (diff). Engineers who don't want AI for changes still want `commit confirmed` arming | Fits per device. Multi-device plans need care to stay per-engineer | Partial |
| G7 | **Local document grounding**: attach runbooks, design docs or vendor guides, indexed locally, with cited passages | RTRGRD (RAG, Apex), NetStacks (docs next to the terminal). Outside the eight: NetClaw (local RAG with citations) | 2 of 8 (+1) | **Medium.** Turns "what does our standard say" into evidence that links to a source, which matches Netaira's evidence-first stance | Fits if it is a local index | Absent (notes never reach the assistant) |
| G11 | **Self-reverting safety net on Cisco IOS/IOS-XE** (`configure terminal revert timer N` + `configure confirm`, or `reload in N` when the management path is touched) | RTRGRD (IOS-XE `revert timer`), NetCopilot (IOS `reload in` when the management path is touched) | 2 of 8 | **High for a Cisco-first product.** Netaira's IOS-XE net is an `archive` snapshot with a *manual* `configure replace`, and NX-OS gets a checkpoint. If the change cuts off the management session, nothing reverts by itself, unlike Junos and EOS in Netaira | Fits | Absent: no `revert timer` or `reload in` in `apps/desktop/src` |
| G9 | **User-extensible command policy**: add read-only commands for a shipped platform or define a custom vendor; it can never override built-in blocks | Transit (YAML BYO policy), NetCopilot (user patterns) | 2 of 8 | **Medium.** Long-tail platforms (Nokia SR OS, MikroTik, ProCurve, F5) today fall back to unknown. Respects Netaira's no-bypass rule | Fits | Partial: policy can add blocks only |
| G10 | **Structured device-API evidence** (eAPI, NX-API, RESTCONF, NETCONF `<get>`) for the connected device | None in class. MCP servers: eos-mcp, Junos MCP, gNMIBuddy | 0 of 8 | **Medium.** Better parsing accuracy. Differentiates Netaira and pairs with "equivalents" | Fits | Absent |

### 6.2 Netaira already has it: competitor deltas worth a look

- **Topology.** RTRGRD and NetStacks draw multi-hop graphs; Netaira shows one hop on purpose. A "follow neighbor → open session → add to the investigation graph" view stays in scope only if it is built from sessions the engineer opened. SNMP or nmap sweeps (NetStacks) are **out of scope**.
- **Verifiable no-phone-home.** Transit's build-time binary scan for hosted hostnames is a cheap trust artefact. Netaira has update checks and opt-in crash reports, so its version would list the allowed hosts instead. This is a low-cost marketing item, not a feature gap.
- **Passive watcher** (NetCopilot Auto Watch, RTRGRD War Room severity, NetStacks next-step suggestions). Netaira decided against this in `docs/design/LIVENESS-AI.md` ("AI is one click away, never uninvited"). Instead, local regex detection shows an Explain · Fix error chip and a catch-up row with Summarize. This is a deliberate difference, not a gap.
- **Per-chat device scope** (Transit) and **"reject with feedback"**: Netaira's fleet scope and approval cards cover most of this.
- **Approved command runs in the user's existing session** (RSSH v1.0.13): Netaira already does this; it is the session host.
- **Confidence and grounding label per generated command** (RTRGRD): still open from AI §6.1. Netaira's evidence links cover findings, not commands.
- **ChatGPT-plan sign-in**: Transit offers it too, and notes Anthropic consumer-plan sign-in is not allowed for third-party apps. This is parity, and a reminder to keep checking provider terms.

### 6.3 Seen, but out of scope or deferred

- Ping/health dashboard across all connections (NetCopilot), SNMP polling and topology sweeps (NetStacks), and controller inventory sync: **estate-wide**.
- Fleet Python Builder with "fleet audit" (RTRGRD Apex-Py): **scheduled and fleet automation**.
- Mobile apps (RSSH, Termius, NetClaw), AWS SSM (RSSH) and Mosh (Netcatty): off-strategy for network gear.
- ZMODEM (NetCopilot 0.14): **deferred on purpose** (ROADMAP 1.5).
- Central audit, RBAC and SSO behind a server (the NetStacks Controller): this is estate-wide, so out of scope.
- Containerlab lab building from prose (NetPilot): adjacent. Netaira's simulator lab covers the demo need.

---

## 7. Pricing and licensing moves (question 4)

| Who | Move | When | Evidence |
|---|---|---|---|
| **Transit** | Proprietary subscription (AI from $9/mo; Operator tier with a 14-day trial) replaced by **free, Apache-2.0 Community Edition**. Annual plans ended Nov 5 with prorated refunds; **hosted AI shut down Nov 22**; users moved to BYO key, ChatGPT plan or local models | Announced 2026-10-21; wind-down through 2026-11-22 | [P] /open-source and repo; the homepage still shows old pricing (stale) |
| **RTRGRD** | Public tiers: **$0 / $15 / $35 per month**, MCP features gated to paid tiers, 15-day trial. Still "Private Beta" with a waitlist | Undated (first seen 2026-12-05) | [P] |
| **Warp** | Pricing page now leads with **Factories** (Start $0 + usage; Scale $250 per team + usage; agent-hour fees). Terminal plan prices unchanged | Between Nov 16 and 23 [S]; page confirmed Dec 5 [P] | [P]/[S] |
| **NetCopilot** | No change: BSL 1.1, "free", a commercial licence by email, a hosted-Claude licence with no public price | – | [P] README |
| **NetStacks** | Free individual desktop; commercial Controller for teams with no public price | Undated | [P] |
| **Termius** | Backfill: serial, host chains, proxy and agent forwarding moved to the free tier in 10.1.0. Nothing since | 2026-09-21 | [S] |
| **SecureCRT** | No change found (9.7.4) | – | [P] |
| **Cisco** | Cloud Control GA in the US; pricing "depends on … subscriptions", not disclosed. The Meraki MCP is free with a Dashboard API key, under "Cisco Networking MCP Server Terms" | GA 2026-08-25 | [P] |

**Read.** Free desktop client plus BYO model is now the default in this category: Transit, NetCopilot, NetStacks and Netaira all follow it. Transit's paid hosted AI did not last [?: my inference; Transit gives no reason, and RTRGRD still charges $15/$35]. The surviving monetisation paths are:
- a team server (NetStacks Controller);
- metered agent features (RTRGRD MCP and fleet builder);
- commercial licences on source-available code (NetCopilot BSL).

Netaira's Apache-2.0 plus BYO model is aligned with where the market landed. Its moat is depth and enforcement, not price.

---

## 8. Not found or uncertain

- **NetStacks** source repo and licence: the GitHub org returned 404 and the dev.to post has no year [?].
- **RTRGRD**: the changelog does not render, so tier and MCP dates are unknown and "Windows only" may no longer hold [?].
- **NetCopilot**: netcopilot.app returned no content, so licence prices are still unknown.
- **Termius** AI Agent status and plan tier: still unconfirmed.
- No dated post-11-24 announcements were found for Marvis, AVA, Itential, Selector or Kentik.
- **NX-API MCP server**: none found.
- **Community MCP servers** (eos-mcp, ACI, Palo-MCP, Fortinet): read from directory snippets only. Maintenance and security are unreviewed.

## 9. Ranked gaps worth building

The ranking weighs value to a working engineer, how common the feature is or how strongly the trend backs it, scope fit, and how much of Netaira's existing guard, audit and masking it reuses.

1. **G1 Per-connection environment tags.** Production, Staging and Lab drive the read-only lock, approval strictness and local-only model per session.
2. **G6 User-authored change plans.** They run through the existing safety net, verify and rollback executor, and export for the change ticket.
3. **G11 Self-reverting Cisco safety net.** `revert timer` / `configure confirm` on IOS-XE, and `reload in` when the management path is touched.
4. **G2 Read-only controller API sessions.** Start with Meraki and FortiOS/PAN-OS. Agent GETs are approved, masked and audited like CLI output.
5. **G3 MCP server.** Claude Code or Codex can drive Netaira sessions only through Netaira's classifier, approval and audit. It is loopback-only and can be locked by policy.
6. **G5 Change-window and written-reason policy**, in team policy and the audit record.
7. **G9 User-extensible command policy.** Users can add read-only commands or a custom platform, and can never override a built-in block.
8. **G10 Structured device-API evidence** (eAPI, NX-API, RESTCONF, NETCONF `<get>`) for the connected device.
9. **G7 Local document grounding** with cited passages.
10. **G4 MCP client** for read-only tools, with the egress log and an allowed-tool policy. This needs an owner decision because it is a new egress path.

The ranking rests on value and scope fit more than prevalence. G1 and G6 each appear in only one of the eight tools. G8 (passive watcher) is left out because LIVENESS-AI already decided against uninvited AI.

## Sources

- NetCopilot: https://github.com/AnasProgrammer2/netcopilot and its releases (gh api)
- RTRGRD: https://rtrgrd-website.pages.dev/, https://rtrgrd-website.pages.dev/features, https://rtrgrd-website.pages.dev/rag
- RSSH: https://github.com/rssh-org/rssh and its releases and commits (gh api)
- Transit: https://github.com/transit-community/transit, https://transitai.app/, https://transitai.app/open-source, https://winget.ragerworks.com/package/TransitAISoftware.Transit
- NetStacks: https://www.netstacks.net/, https://dev.to/viperbmw69/netstacks-an-open-source-ai-powered-ssh-terminal-that-thinks-with-you-58dl
- Netcatty: https://github.com/binaricat/Netcatty
- 69 AI Network Console: https://github.com/ikhsan-hdytllh/69ai-network-console
- NetPilot: https://www.netpilot.io/ai-for-network-engineers
- NetClaw: https://github.com/automateyournetwork/netclaw
- SecureCRT: https://www.vandyke.com/products/securecrt/history.txt, https://www.vandyke.com/products/beta/securecrt/history.txt
- Termius: https://docs.termius.com/changelog
- Warp: https://www.warp.dev/pricing, https://docs.warp.dev/changelog/2026.md, https://pricingsaas.com/companies/warp/diffs/2026W48
- Cisco: https://blogs.cisco.com/ai/cisco-cloud-control-us-general-availability, https://github.com/CiscoDevNet/cisco-meraki-mcp-official, https://github.com/cisco-en-programmability/catc-mcp-oss, https://developer.cisco.com/codeexchange/github/repo/pamosima/network-mcp-docker-suite/, https://developer.cisco.com/codeexchange/github/repo/jillesca/gNMIBuddy/
- Juniper: https://github.com/Juniper/junos-mcp-server
- Arista and community: https://raw.githubusercontent.com/shigechika/eos-mcp/HEAD/README.md, https://mcpservers.org/servers/jim-coyne/aci_mcp, https://github.com/apius-tech/Palo-MCP, https://mcpservers.org/servers/paoloamato2/fortinet-mcp-server, https://www.arista.com/assets/data/pdf/Arista-AVA-Product-Brief.pdf
- NetBrain: https://www.businesswire.com/news/home/20260210263958/en/, https://vmblog.com/news/netbrain-launches-a-full-team-of-governed-agentic-netops-agents-that-safely-act-on-the-live-network/
- Forward Networks: https://www.forwardnetworks.com/blog/2026/01/29/introducing-forward-ai/
- IP Fabric: https://www.helpnetsecurity.com/2026/04/23/ip-fabric-mcp-server/
- Kentik: https://new.kentik.com/ai-advisor-mcp-server-available-for-ai-agent-integrations-hLRn2
- Itential: https://docs.itential.com/itential-platform/flowai/overview
- IETF: https://datatracker.ietf.org/doc/html/draft-yang-nmrg-mcp-nm-03
