# Device panel

The device panel docks to the right of the terminal and works on the session in the focused tab. It has four views:

- **Neighbors** lists the device's CDP and LLDP links: the local port, the neighbor, the neighbor's port, its platform and management address.
- **Check** takes a snapshot before you change the device by hand, then reads again and tells you what is different.
- **Watch** runs one show command again every few seconds and shows what changed between reads.
- **Notes** keeps your notes for the session.

Open it from **Device** in the status bar, the **Session** menu (**CDP/LLDP neighbors**, **Change check…**, **Watch a show command…**, **Session notes**), or the command palette. Neighbors, Check and Watch need a connected tab.

These views send only read-only show commands. They go through the same guard as snippets and multi-device runs: each command is classified for the tab's platform and refused unless it is read-only, and the output is redacted. Each command is recorded in the audit log, labelled **neighbors**, **change check** or **watch**. Neighbors and Check run on the tab you are looking at, so you see the commands and their output in the terminal, as if you had typed them.

Apart from notes, nothing is saved to disk. The panel describes the device right now, for you; it is not an inventory, a map of the network or a change record.

Each view except Notes has **Copy**, which puts Markdown for a ticket on the clipboard: the device, the times, the findings and the evidence, with device text in literal blocks and recognised secrets masked.

## Neighbors

![The neighbor diagram beside the terminal: core-sw1 on the left, a line per cable to edge-r1, AP-3F-East and dist-eos1, with the local port above each line and the neighbor's port below](img/neighbors-panel.png)

Opening the view reads the neighbors once. **Refresh** reads them again. Choose **Diagram** or **List**; Netaira remembers the choice. Until you choose, a narrow device panel shows the list, so names and addresses are not cut.

- **Diagram** draws the device like a patch panel: this device on the left, one line per cable with your port above the line and the neighbor's port below it, and the neighbor on the right with its platform and address. Several cables to the same neighbor (port-channel members, for example) end on one box. Hover a line or box for the full text. It shows one hop, as read just now: the cabling of this device, not a map of the network.
- **List** has one row per link. When CDP and LLDP both report the same cable, the row shows **CDP + LLDP**. Two cables to the same switch are two rows.
- Ports use the usual short names (`Gi1/0/1`, `Te1/1/1`).
- When a neighbor looks like one of your saved sessions (by name, host or management address), its box (or row) has **Connect**, which opens that session; in the diagram, Tab to the box and press Enter. Other neighbors show **not saved**. Netaira never adds them to your sessions.
- If one of the commands fails (CDP disabled, for example), the panel says which one and why, and lists what the other command found.

Neighbor names come from the device and are shown as plain text, cut to 64 characters. They are never sent to the assistant from this view.

| Platform | Commands |
| --- | --- |
| IOS, IOS XE, Catalyst 9800, NX-OS, IOS XR | `show cdp neighbors detail`, `show lldp neighbors detail` |
| EOS | `show lldp neighbors detail` |
| Junos | `show lldp neighbors` |
| PAN-OS | `show lldp neighbors all` |
| AOS-CX | `show lldp neighbor-info detail` |
| VRP | `display lldp neighbor` |
| FortiOS | `diagnose lldprx neighbor summary`, or `diagnose lldp rx neighbor summary` (7.6.3 and later) when the first fails |

FortiGates receive LLDP only on interfaces with `set lldp-reception enable` (or the global default), so an empty list is normal until it is on. The FortiOS summary has no management address, and before 7.0.4 it gives the local interface index (`index 23`) instead of its name.

When a neighbor sends its MAC address as its port ID (access points often do), the port description (`eth0`) is shown instead.

Other platforms show "Netaira has no neighbor commands for this platform".

## Check

![A change check after shutting Gi1/0/3: Interfaces changed, the other checks unchanged](img/change-check.png)

1. Open **Check**, untick any check you do not need, and choose **Take before snapshot**. Netaira reads interfaces, BGP peers, OSPF neighbors and the routing table, plus high availability and IPsec tunnels where the platform has them (FortiOS `get system ha status` and `get vpn ipsec tunnel summary`; PAN-OS, ASA and Junos clusters too) and, on FortiOS, SD-WAN health checks (`diagnose sys sdwan health-check`), using each platform's own commands. Your choice of checks is remembered on this computer. **Stop** ends a read: the command running on the device is interrupted, the rest are not sent, and no snapshot is kept.
2. Make your change in the terminal. Leave configuration mode when you are done (`end`): show commands only run at the exec prompt, and the panel says so if you compare too early.
3. Choose **Compare now**. The findings at the top list what is gone, what changed and what is new, most important first. Each check below says **no change**, **changed**, **could not compare** or **not available**.

You can compare as often as you like; the before snapshot stays until you choose **Retake before** or **Discard**, or quit Netaira. It is kept in memory for the session, so it survives a window reload but not a restart.

How rows are compared:

- Rows are matched by what identifies them: the port, the BGP peer, the OSPF neighbor and interface, the prefix and length, the HA group, the IPsec tunnel name, or the SD-WAN health check and member. A failover shows as the primary and secondary units changing; a FortiOS tunnel whose selectors go down shows as changed, while its packet counters are ignored. An SD-WAN member going from alive to dead, or its SLA map changing, is a change; latency, jitter and packet loss are not. Routes with several next hops are compared as a group.
- Timers, message counters and queue depths are ignored. A BGP prefix count that moves while the peer stays up is noted but not counted as a change. A count that turns into `Idle` or `Active` is, and so is a peer whose uptime went down (it reset and came back) or whose flap count went up.
- For a prefix with several next hops, the finding names the paths that went and came.
- When no bundled template parses the output, the check compares the text with clocks and counters masked, and says **compared as text**.

Netaira never reports "no change" for something it could not read. A command that fails after the change, output larger than Netaira keeps (64 KB), or a check missing from one snapshot shows **could not compare**, at the top of the findings. A full routing table on a router with about 900 or more routes is too large to keep, so Netaira reads the route summary instead (`show ip route summary` on IOS, IOS-XE, NX-OS and EOS, `show route summary` on ASA, IOS-XR and Junos) and compares route counts per protocol: the before snapshot marks it **route counts**, and the result names each protocol whose count moved, such as `Routes from bgp 65000: 812 → 3`. If the table only grows past the limit after the change, the check shows **could not compare**: take a new before snapshot. On other platforms a table that is too large is marked **too large**, so discard and leave it out. A command that fails both times (for example `show ip bgp summary` on a device without BGP) shows **not available**.

If the prompt shows a different hostname than when the snapshot was taken (a nested SSH or Telnet hop), the comparison is refused.

To check several devices for one change window, use [Check these devices](productivity.md#check-these-devices).

## Watch

![Watching show interfaces status: the line for Gi1/0/5 changed from connected to disabled](img/watch-panel.png)

Type a show command (pipes are fine), choose how often (5 seconds to 5 minutes), and choose **Start watching**. The latest output is shown with the lines that are new since the previous read highlighted, and **Changes** lists each read that differed, newest first. Clocks, dates and uptimes are ignored when comparing; counters and rates are not, so `show interfaces Gi1/0/1 | include errors|rate` shows each read where an error counter rose or the rate moved. Filter the output to the lines you care about: on a full `show interfaces`, the counters change on every read, and [Rates](#rates) is the better view.

- The command must be read-only; anything else is refused before Netaira connects.
- The watch runs on a second connection to the same device, with the session's saved password or key, so your terminal stays quiet. If the session has no saved credential, choose **Watch in this tab**: the command then runs in your terminal and you see each read there.
- **Stop when the output changes** ends the watch at the first read that differs from the one before, so you can wait for something to happen: an interface coming up, a neighbor reaching Full, a route appearing. The change stays on screen and in **Changes**.
- One watch per tab. It stops after an hour, when you choose **Stop**, when the tab closes, or when the window closes. A refused command or a lost connection stops it too.

### Rates

Watch `show interfaces` (or `show interfaces Gi1/0/1` for one port) and the panel shows **Rates** instead of the raw output: per interface, input and output bits and packets per second, and how many input errors, CRC errors, output errors and drops were added. **Output** is one click away.

- Rates come from the counters of Netaira's own last two reads, divided by the time between them (shown, for example "Over 10.2 s between the last two reads"). They are not the device's 5-minute average, which lags; hover a rate to see the device's figure.
- The busiest interface is first. Choose **In**, **Out** or **Errors** to sort by that column; choose it again to go back.
- A port whose error counters rose is amber, and says which counters and by how much, for example "4 input errors, 4 CRC".
- The first read says "Waiting for a second read". A counter that went down (cleared, wrapped, the device reloaded) shows "counters cleared" for that read instead of a rate; the next read has rates again.
- Works with IOS and IOS-XE `show interfaces`, IOS-XR `show interfaces`, NX-OS `show interface`, EOS `show interfaces`, and Junos `show interfaces extensive`. A filter such as `| include errors` removes the counter lines, so the panel asks for the unfiltered command; on Junos, plain `show interfaces` has no byte counters, so it asks for `extensive`. The counter lines are from vendor documentation; not yet checked on a real device.
- **Copy watch for ticket** and **Explain changes** include the rates of the last read.
- Only the last read's counters are held, for the next difference; they are gone when the watch stops. Nothing is polled outside the watch.

## Notes

Notes belong to a saved session: circuit IDs, the carrier's NOC number, the port you must not touch. Type in the **Notes** view and they save as you type (up to 4,000 characters). They are the same notes as in the session dialog, are stored on this computer with the session, go into exports and sync like the rest of the session, and are never sent to the assistant. A quick-connect session has no notes until you save it.
