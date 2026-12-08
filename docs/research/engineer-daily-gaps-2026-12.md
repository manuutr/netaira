# What network engineers lack day to day, and what Netaira can add

Research date: 2026-12-08. The question is: what do network engineers still lack in their day-to-day work, and which of those gaps can Netaira close? The [competitor update](competitors-2026-12.md) started from other tools. This document starts from the engineers' pain and maps each item to what Netaira does today.

## How to read this document

- **[P] Primary.** I read the source myself: the page, or the survey slide.
- **[S] Secondary.** The claim comes from a repost, a press summary or a search snippet. It informs the ranking but is never the only basis for it.
- **[?]** Inferred or uncertain.
- **The scope filter is the same as everywhere else.** A feature must be live, local and for the engineer at the keyboard, never a system of record ([ROADMAP, Vendor APIs](../ROADMAP.md#vendor-apis-decided-2026-12-05)). Pains that only an estate-wide system can fix are listed once, in §5, and not turned into features.
- **"Netaira today" was checked against `origin/main` at #163.** It covers the guides, `docs/BACKLOG.md` and `git grep` over `apps/` and `packages/` (parsers, `cli-model`). A keyword miss alone was not taken as proof of absence: the guide sections were read too.

---

## 1. Summary

**Troubleshooting is one of the jobs engineers most want help with, and one of the least automated.** The Network Automation Forum's 2025 survey charts appear to show troubleshooting fully automated for 13% of respondents and partly automated for 32%. 65% wanted it automated, the second-highest answer after device deployment. The chart labels are inferred (§2.1). Netaira's core (evidence gathering, parsed tables, comparisons across devices, Aira) is aimed at exactly this gap. The remaining gaps are narrower: steps engineers still do by hand inside an investigation or a change window.

Top five additions, ranked for a Cisco-first, per-engineer product:

1. **Find a host.** Follow an IP or MAC address hop by hop to its access port: ARP, then the MAC table, then CDP/LLDP to the next saved switch, and so on. Today this is the most-repeated manual chase in the forums, and Netaira only covers it one hop at a time (§3, E1).
2. **Before/after across the change window's devices.** Take the existing device **Check** snapshot on the 2–32 devices the engineer is about to touch, then compare them all at once. Failures go in a rerun list. Today Check covers one device at a time, and Run on many devices takes no before snapshot (E2).
3. **Reading traceroute and ping correctly.** The traceroute and ping templates already turn the output into rows. Add the reading: loss at a middle hop but none at the destination means that hop rate-limits ICMP, not that packets are lost there (E3).
4. **Change record and window clock.** Export a finished change as Markdown for the ticket (already a BACKLOG item), and show a "decide by" time for the rollback (E6).
5. **Rates now, from counters.** Watch already rereads a command. Make it compute bps, pps and error deltas per interface between reads, so "is this link busy right now" doesn't need a monitoring system (E4).

**Finish first: the IOS-XE revert timer.** It is built but in preview, and taking it out of preview needs one IOS-XE device. Remote lockout is the change-window fear, and Cisco is where Netaira's self-reverting net is weakest (E7).

**Already covered: the AI-trust ask.** The approval card already marks a command the platform's tree doesn't know ("Netaira doesn't recognise this command"), and read-only mode refuses it (E5).

---

## 2. What the evidence says

### 2.1 Automation survey: troubleshooting is the gap [P]

Source: the Network Automation Forum's "2025 State of Network Automation Survey Results", presented at NANOG 95 (October 2025). These are the slide images from [the published deck](https://storage.googleapis.com/site-media-prod/meetings/NANOG95/5509/20251025_Grundemann_The_2025_State_v1.pdf). The question titles of three charts are on separate slides that weren't readable, so the labels "fully", "partly" and "want" below are inferred from the chart sets and their answer options [?].

| Task | Fully automated | Partly automated | Want automated |
|---|---|---|---|
| Device deployment | 34.7% | 42.0% | 67.1% |
| **Troubleshooting** | **13.2%** | 32.4% | **65.5%** |
| Software upgrades | 27.9% | 35.0% | 62.2% |
| Firewall rules | 18.5% | 24.2% | 54.0% |
| Backups | 61.0% | 19.5% | 52.1% |

Other figures from the same deck:
- **Overall automation.** 46% say 10–30% of their network lifecycle is automated, and 9% say none of it is. Fewer than 1% are fully automated.
- **What they use.** 82% use homebrew scripts, 73% open-source tools without paid support, 46% commercial products and 28% open source with paid support. Ansible, Python, Netmiko, Nornir, NetBox and Oxidized dominate the word clouds.
- **Who builds it.** 92% say "network engineers with automation skills".
- **Barriers.** Skills challenges 27%, organisational 20%, cultural 14%, technical 10%.
- **Self-rated knowledge.** The largest group rates its networking knowledge as advanced (42.6%) and its automation knowledge as intermediate (32.2%).
- **Sample size.** "681 respondents in 58 countries" comes from press coverage. The per-question counts visible on the slides (for example 210 + 127 + 74 + 39 + 4 = 454 on Q13) are lower, so each question had fewer answers.
- **Cross-check.** A dev.to write-up of the NANOG talk gives "troubleshooting 44%, deployment 78%, backups 88%" as automated. The first two match fully plus partly above (45.5% and 76.8%); backups does not (80.5%). This supports the inferred labels, with one unexplained difference.

**Read.** Backups are a solved problem: they are the most automated task and among the least wanted. Troubleshooting is the opposite: rarely automated, and almost the most wanted. The people doing it are strong network engineers, not programmers, and they rely on home-made scripts. A tool that automates the *mechanical* part of troubleshooting without asking the engineer to program fits the largest gap in this data.

### 2.2 Where troubleshooting time goes [S, dated]

- **Gathering takes most of the time.** NetBrain (2017, more than 200 respondents) estimates that engineers spend about 80% of troubleshooting time collecting data and 20% analysing it. 43% said troubleshooting "takes too much time using CLI", and 71% use the CLI as their primary troubleshooting tool. These are old vendor numbers: they set the direction but are not a basis for ranking.
- **Manual changes cause the problems.** A repost of EMA's Network Management Megatrends 2026 (352 respondents) says manual errors cause 28% of network problems, and that only 37% of monitoring alerts point at a real problem. EMA's own text was not read. The 2024 edition reported "nearly 30%", which is consistent.

### 2.3 What practitioners actually describe [P]

From Tony Mattke, ["Building the tools I wished I had"](https://routerjockey.com/building-the-tools-i-wished-i-had/), linked from ipSpace on 2026-06-02:
- **Remote cabling during a migration.** He traced MACs and IPs on a network he didn't build, while local staff read switch output back over a call: "like trying to do network engineering with one of those long-handled grabber things."
- **Traceroute misreading.** "Hop 4 shows 60% packet loss, but the destination is perfectly fine". Then he has to explain ICMP rate limiting to whoever pulled up the trace.
- **Mapping an unfamiliar network.** "SSH into the core, check CDP neighbors, SSH into those, repeat, and keep a spreadsheet open the whole time."
- **Interface traffic now.** "Right now, not after I configure a Grafana dashboard and wait for the next polling cycle."
- **Mac SSH clients.** They are legacy apps or rentals, and Apple's SSH stack lacks the legacy ciphers an ASA or a 2960X needs. Netaira already supports legacy algorithms.

From ["I turned a three-hour network maintenance check into three minutes with Python"](https://hackernoon.com/i-turned-a-three-hour-network-maintenance-check-into-three-minutes-with-python):
- **Post-change checking by hand.** At 3 a.m. after a switch upgrade, about 200 devices, the engineer was "copying the output, and comparing it with the state we had recorded before the change". "A missed route or inactive interface can turn into a morning outage ticket."
- **The workflow they built.** A per-command error must not end the device's run, they want one log per device, and "a separate failure list for reruns". Their wishes for the next version are automatic pre/post comparison of chosen values and per-environment concurrency.

From Cisco Community threads and how-to pages on locating a host (for example [this thread](https://community.cisco.com/t5/switching/how-to-find-which-device-is-connected-to-the-switch-port-using/td-p/4043261) and [this comparison across vendors](https://netcrosswalk.com/t/mac-address-table)) [S]:
- The routine is `show ip arp`, then `show mac address-table address`, then `show cdp neighbors` on that port. If the port is an uplink, you go to the next switch and repeat.
- How-to pages describe it as reliable but slow. A Cisco Community poster hit an old CatOS hop that needed different commands, and a cross-vendor page notes that SonicOS has no Cisco-style MAC-to-port table.

From change-window guides [S]:
- **Vague rollback plans fail.** Agree the rollback triggers and a decision deadline before the window opens. For example, if restoring takes 45 minutes and the window ends at 22:00, decide by 21:15.
- **Verify after a rollback too.** Run the same checks after a rollback as after the change.
- **Out-of-band access.** A remote change with no out-of-band path can turn into a site visit.

### 2.4 Trust in AI [S]

- **Distrust is the main challenge.** In a newsletter poll of 700 network and DevOps engineers, 64% named "don't trust AI output for production networks" as their biggest AI challenge (anecdotal).
- **Wrong answers are common, and engineers are the most sceptical.** EMA reported that 96% had seen AI tools produce false or mistaken recommendations, and that network-engineering staff were more sceptical than other groups.
- **Deployment is rare.** NAF 2025 (via devops.com; the slide was not read) puts AI in production at 3%, and 45% have no plans for it.
- **Trust sets the pace.** The Cisco/Omdia agentic survey of leaders says trust, not capability, sets how far autonomy goes, and that "showing their work" matters.

**Read.** Netaira's evidence-first, approval-gated design already answers this better than most tools. What it lacks is a visible signal on the *one* artefact engineers fear: a generated command that looks right but isn't real for this platform.

---

## 3. Enhancements, one per pain

Each entry gives the pain, the evidence, what Netaira does today, the proposal, the scope fit, a rough size and the hardware needed.

### E1. Find a host: IP or MAC to access port, hop by hop

- **Pain.** The ARP → MAC → CDP → next-switch chase is repeated per switch, by hand, and often under outage pressure. Remote staff read output back over a call. [P] routerjockey, [S] Cisco Community.
- **Netaira today: partial.**
  - Neighbors shows one hop, with Connect to a saved neighbour.
  - Fleet can walk CDP/LLDP 1–2 hops, but only to build a scope.
  - Controllers answer it where one exists: Catalyst Center client by MAC, APIC endpoint, Meraki client.
  - Aira can do it as a free-form investigation, but not deterministically.
  - No `mac-trace` or host-locate code exists in `apps/`.
- **Proposal.** **Find host…** (palette and Device panel) takes an IP or a MAC.
  1. On the current device, read ARP (or the IPv6 neighbour table) to get the MAC.
  2. Read the MAC table to get the port.
  3. If the port has a CDP/LLDP neighbour that matches a saved session, offer **Follow to <switch>**, or follow automatically when the engineer ticks "follow saved switches".
  4. Stop at an access port: a single MAC and no switch neighbour.
  5. Show the result as a short path, for example `core-sw1 Gi1/0/48 → dist-2 Te1/1/1 → acc-3F Gi1/0/17 (VLAN 30)`, with **Copy for ticket**.
- **Rules.** Every read goes through the guard and the audit log. Background connections use stored credentials, as Run on many devices does. Matching follows fleet's rules: the walk never leaves the seed's folder or tags after the first hop, it has a hop cap, and an unsaved neighbour is named but never contacted. Port-channels resolve to their members. When a controller is configured for the device, its client lookup is offered as a shortcut.
- **Platforms first.** IOS/IOS-XE, NX-OS and EOS, then AOS-CX, Junos and VRP. The bundled templates already parse ARP and the MAC table on IOS, NX-OS, EOS, AOS-CX and ASA (`cisco_ios_show_ip_arp`, `cisco_ios_show_mac-address-table`, `cisco_nxos_show_mac_address-table`, `arista_eos_show_mac_address-table`, …), and the neighbour parsing is Neighbors'. The new work is the walk and the view.
- **Scope fit: yes.** It is one live question, answered from the engineer's own sessions, and nothing is stored.
- **Size:** M. **Hardware:** the simulator can model it. A real check on a 3-switch Cisco chain is wanted before release.

### E2. Before/after across a change window's devices

- **Pain.** After a window, the engineer compares each device's state with what was recorded before. This is done by hand, at night, across many devices. [P] hackernoon. Change guides add "run the same checks after a rollback" [S].
- **Netaira today: partial.**
  - Device **Check** is a strong single-device before/after. It covers interfaces, BGP, OSPF, routes, HA, IPsec and SD-WAN, matches rows by identity and never says "no change" for something it couldn't read.
  - **Run on many devices** runs one command once. Its Compare view is against a baseline device, not against an earlier time.
- **Proposal.** **Check these devices…** applies the existing Check engine to the selected sessions (the same selection as Run on many devices, at most 32).
  1. **Take before** runs the snapshot on each device over background connections.
  2. **Compare all** produces one findings list grouped by device, ordered worst first.
  3. Devices that could not be read go into a **Retry these** list. That is the "failure list for reruns" from the source.
  4. **Copy for ticket** gives a Markdown summary.

  The snapshots stay in memory, as Check's do today.
- **Scope fit: yes, with the boundary stated.** *Governed* change runs, firmware upgrades with pre/post checks and scheduled collection belong to estate-wide systems. This is the engineer's own hand-typed window: started by hand, in memory, never scheduled, the same 32-device cap as fleet, and nothing applied. The ROADMAP records this line.
- **Size:** M. The Check engine and the background connections exist; the work is the multi-device runner and the view. **Hardware:** the simulator lab.

### E3. Reading traceroute and ping

- **Pain.** Loss shown at a middle hop is ICMP rate limiting, not real loss, and engineers have to explain this again and again. ECMP makes traces look inconsistent. [P] routerjockey.
- **Netaira today: partial.** The bundled templates parse traceroute (`cisco_ios_traceroute`, `fortinet_execute_traceroute`) and ping (IOS, ASA, IOS-XR, FortiOS), so a block can already be shown as a table. The guard limits probes, and the Ctrl+Shift+6 hint helps stop a long one. Nothing *reads* the result.
- **Proposal.** Add the reading on top of the existing tables:
  - several addresses on one hop are shown as ECMP;
  - a local, deterministic note when a middle hop shows `*` or loss but a later hop or the destination answers: *"Hop 4 doesn't answer every probe, but later hops do. That is usually ICMP rate limiting on hop 4, not loss through it."*;
  - for ping, a one-line result: success rate, min/avg/max, and the IOS `!.!!.` pattern read aloud.

  No model is involved. **Ask Aira** remains available, as for any block.
- **Platforms.** First the formats that already parse (IOS/IOS-XE, FortiOS), then templates for NX-OS, IOS-XR, EOS and Junos traceroute.
- **Scope fit: yes. Size:** S. **Hardware:** fixtures from real traces. The simulator can fake the formats.

### E4. Rates now, from counters

- **Pain.** "Is this link busy *right now*?" should not need a monitoring dashboard and a polling cycle. [P] routerjockey.
- **Netaira today: partial.** Watch rereads a command every 5 seconds to 5 minutes and highlights changed lines, but it does not do arithmetic. Device rates such as `5 minute input rate` are averages that lag, and the BACKLOG lists "per-column highlighting for tabular output" as an idea.
- **Proposal.** When Watch reads `show interfaces` (or the platform equivalent) and the parser recognises it, add a **Rates** view: input/output bps and pps, and error and discard deltas per interface. These are computed from counter differences between Netaira's own reads, with the interval shown. Counter wraps and clears are detected and shown as a gap, never as a spike. Sorting by rate answers "which port is hot".
- **Scope fit: yes.** One device and one live watch, which stops when the tab closes. It is not a polling system: no history is kept after the watch ends.
- **Size:** M. **Hardware:** the simulator, plus one real device to confirm counter fields.

### E5. Trust in Aira's commands: mostly built already

- **Pain.** Engineers distrust AI output for production, and they are the most sceptical group (§2.4). The failure they describe is a plausible command that does not exist on this platform or version.
- **Netaira today: built.**
  - Every command is classified against the platform's command tree in `cli-model`.
  - A line the tree doesn't know is default-deny `config`, and the approval card says "Netaira doesn't recognise this command".
  - Read-only mode and fleet runs refuse unknown commands.
  - Evidence links tie findings to terminal lines.
- **What is left is small.** The trees are deliberately not complete ("a missing suggestion does not mean the device rejects the command"), so the card cannot tell *a real command Netaira doesn't model* from *a made-up one*. One option: when the device has answered `?` at that point of the line in this session, say which word the device itself did not list. This is a follow-up to the existing card, not a new feature, and it is not ranked.

### E6. Change window clock and record

- **Pain.** Rollback plans are vague, the decision to roll back comes too late, and the paperwork happens afterwards. [S] change guides; NetCopilot's change history export (competitor update §2.1).
- **Netaira today: partial.**
  - Change plans, safety nets and Confirm/Roll back are built.
  - **Not built** (BACKLOG, Plan a change follow-ups): saving plans as files, and exporting a finished change as Markdown.
  - The change-window and written-reason policy is ROADMAP "Next" item 7.
- **Proposal.** Ship the BACKLOG export first (one Markdown file: plan, approval, applied lines, Check before/after, outcome). Then add an optional **window clock** per session: the engineer enters the window end and how long a rollback takes, and the connection strip shows *"Decide by 21:15"*, turning warn 10 minutes before. It is a reminder only, and nothing is enforced; enforcement stays with ROADMAP item 7.
- **Scope fit: yes. Size:** S for the export, S for the clock.

### E7. Remote lockout during a change

- **Pain.** A remote change with no out-of-band path becomes a site visit [S], and Cisco is the platform where Netaira's self-reverting net is weakest.
- **Netaira today: built, but in preview.** The IOS-XE revert timer is off by default and built from documentation only (BACKLOG lists the captures it needs).
- **Proposal.** No new feature. Get one IOS-XE device (a CML node or a Catalyst 8000v image should do, but that is not yet confirmed [?]) and record the BACKLOG captures, so the timer can leave preview and become the default net on IOS-XE. In the evidence, this is the most valuable hour of hardware time.
- **Scope fit: yes. Size:** S once a device exists.

### E8. On-device capture beyond IOS-XE

- **Pain.** Embedded capture works, but the export step fails in its own ways: TFTP export errors, missing packets from punt policers, and settings lost on reload. [S] Cisco Community and TAC documents.
- **Netaira today: partial.** **IOS XE capture** sets up, runs, removes and transfers a capture end to end. Other platforms use **Existing device file**.
- **Proposal.** The same guided flow for the next Cisco platforms:
  - ASA: `capture … match`, then `copy /pcap capture:` over SCP or the built-in TFTP server;
  - NX-OS: `ethanalyzer local interface … write bootflash:`, with the documented warning about leaving SPAN-to-CPU sessions on.

  The flow keeps the preview of exact commands, the hostname confirmation and the audit.
- **Scope fit: yes. Size:** M per platform. **Hardware:** a real ASA or NX-OS device is needed; the simulator cannot prove capture behaviour.

### E9. Notes and local knowledge in the investigation

- **Pain.** Diagnosis depends on tribal knowledge such as circuit IDs, known quirks and "this port always flaps". 58% say diagrams go stale as soon as the network changes. [S] NetBrain 2017.
- **Netaira today: partial.** Session **Notes** exist but never reach Aira. **Documents** cover runbooks and standards. The BACKLOG already proposes an explicit per-session "share notes with the assistant" switch, which first needs redaction and a privacy-page entry.
- **Proposal.** Promote that BACKLOG item: opt-in per session, notes masked like device output, and cited like document passages (`N1`), so an answer that uses a note says so.
- **Scope fit: yes.** These are the engineer's own notes on this machine. **Size:** S–M.

---

## 4. Ranking

The ranking weighs how strong and how primary the evidence is, the Cisco-first direction, size, and whether it can be built without hardware the owner lacks.

**Finish first:** E7, taking the revert timer out of preview. It is already built; the work is one IOS-XE device and an hour of captures.

New work, ranked:

| Rank | Item | Evidence | Size | Hardware needed |
|---|---|---|---|---|
| 1 | E1 Find a host | [P] + many [S] | M | Simulator; one real chain before release |
| 2 | E2 Before/after across the window | [P] | M | Simulator |
| 3 | E3 Traceroute and ping reading | [P] | S | Real trace fixtures |
| 4 | E6 Change record export and window clock | [S] + BACKLOG | S | None |
| 5 | E4 Rates from counters | [P] | M | Simulator + one device |
| 6 | E9 Notes to Aira (opt-in) | [S], dated | S–M | None |
| 7 | E8 Capture on ASA and NX-OS | [S] | M each | **Real ASA / NX-OS** |

Not ranked: E5, which is already built (see its entry).

E1, E2 and E3 directly cut the "collect data by hand" share of troubleshooting, which the survey suggests is one of the largest unmet wants (§2.1).

---

## 5. Real pains that are not Netaira's to fix

These show up in every survey, but only an estate-wide system can fix them. They stay with estate-wide platforms and monitoring tools:

- **Monitoring and alerts:** tool sprawl, alert noise (only 37% of alerts are real [S]) and hybrid or multi-cloud visibility.
- **Records across the estate:** configuration drift, compliance, golden configs, and inventory or documentation kept as a system of record.
- **Lifecycle across the estate:** CVE, PSIRT and end-of-life tracking, firmware upgrades across a fleet, and scheduled backups at scale.
- **People:** staffing and skills shortages (the top barrier in both NAF and EMA). Netaira can make one engineer faster, but it can't hire.

Also seen and left out:
- **A shared read-only view of a terminal** for remote hands or a colleague (routerjockey's migration story). It would be a new ingress path and a collaboration server. Out unless the owner asks.
- **Subnet, wildcard and ACL-match calculators.** No code exists for them, but this research found no evidence that their absence hurts. They are cheap, but they wait for a user request.

## Sources

- Network Automation Forum, 2025 State of Network Automation Survey, NANOG 95 slides: https://storage.googleapis.com/site-media-prod/meetings/NANOG95/5509/20251025_Grundemann_The_2025_State_v1.pdf
- NAF survey coverage: https://devops.com/netdevops-isnt-stalled-its-stuck-on-the-wrong-problem/ (403 when fetched; snippet only)
- T. Mattke, Building the tools I wished I had: https://routerjockey.com/building-the-tools-i-wished-i-had/ · ipSpace pointer: https://blog.ipspace.net/2026/06/worth-reading-os-net-tools/
- Three-hour maintenance check: https://hackernoon.com/i-turned-a-three-hour-network-maintenance-check-into-three-minutes-with-python
- Cisco Community, locating a host by MAC: https://community.cisco.com/t5/switching/how-to-find-which-device-is-connected-to-the-switch-port-using/td-p/4043261 · cross-vendor MAC table page: https://netcrosswalk.com/t/mac-address-table
- dev.to write-up of the NANOG 95 talk: https://dev.to/firstpasslab/why-82-of-network-automation-projects-fail-and-what-the-18-do-differently-31ol
- EMA Network Management Megatrends 2026 coverage: https://www.prnewswire.com/news-releases/ema-research-identifies-key-network-operations-challenges-in-the-era-of-ai-and-hybrid-cloud-302768470.html · https://www.netscout.com/blog/key-takeaways-ema-network-management-megatrends-2026 · https://www.kentik.com/blog/what-do-network-teams-really-care-about-in-2024
- NetBrain 2017 State of the Network Engineer: https://businesswire.com/news/home/20170613005215/en/NetBrain-Technologies-Survey-Reveals-Efficiency-Collaboration-Challenges · https://www.apmdigest.com/challenges-facing-todays-network-engineers
- AI trust: https://theainetworkengineer.substack.com/p/why-network-engineers-dont-trust · https://docs.broadcom.com/doc/ema-ai-driven-netops-study · https://blogs.cisco.com/news/netops-is-already-deploying-autonomy-trust-will-decide-how-far-it-goes?utm_id=cc003711
- Change windows: https://www.networkworld.com/article/4195689/routine-maintenance-as-a-failure-vector-in-modern-networks.html · https://www.bacsit.com/blog/network-upgrade-checklist/
- Embedded capture: https://www.cisco.com/c/en/us/products/ios-nx-os-software/ios-embedded-packet-capture/index.html · https://cisco.com/c/en/us/support/docs/troubleshooting/222712-troubleshoot-missing-packets-in-a-packet.pdf
- Industry surveys (context only): https://www.inoc.com/guide/state-of-it-and-network-operations-report · https://networkobservability.broadcom.com/hubfs/BROADCOM_State%20of%20NetOps%20Report%202026%20(2).pdf
