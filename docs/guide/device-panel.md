# Device panel

The device panel docks to the right of the terminal and works on the session in the focused tab. It has five views:

- **Neighbors** lists the device's CDP and LLDP links: the local port, the neighbor, the neighbor's port, its platform and management address.
- **Check** takes a snapshot before you change the device by hand, then reads again and tells you what is different.
- **Watch** runs one show command again every few seconds and shows what changed between reads.
- **Find host** follows an IP or MAC address from this device, switch by switch, to the port the host is on.
- **Notes** keeps your notes for the session.

Open it from **Device** in the status bar, the **Session** menu (**CDP/LLDP neighbors**, **Change check…**, **Watch a show command…**, **Find host…**, **Session notes**), or the command palette. Neighbors, Check, Watch and Find host need a connected tab. When the panel is too narrow for the view names, they show as icons; hover one for its name.

These views send only read-only show commands. They go through the same guard as snippets and multi-device runs: each command is classified for the tab's platform and refused unless it is read-only, and the output is redacted. Each command is recorded in the audit log, labelled **neighbors**, **change check**, **watch** or **find host**. Neighbors and Check run on the tab you are looking at, so you see the commands and their output in the terminal, as if you had typed them.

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

## Find host

![Find host: 10.10.30.57 followed from core-sw1 through dist-eos1 to leaf1 Eth1/5 in VLAN 30, an access port](img/find-host.png)

Type an IPv4 address, an IPv6 address or a MAC address (`aabb.cc00.0230`, `aa:bb:cc:00:02:30` and the other usual notations) and choose **Find**. Starting from the device in the focused tab, Netaira does what you would do by hand:

1. For an IP address, it reads the ARP entry (`show ip arp 10.10.30.57`) to get the MAC address and VLAN. Start from the host's gateway, or enter the MAC address.
   - Not in the default VRF: it lists the VRFs (`show vrf`) and reads each one's ARP table (at most 16), or `show arp all-vrfs` on AOS-CX. The VRF that answered is shown next to the MAC address. The same address in two VRFs stops the search and names both: enter the MAC address of the one you mean.
   - For an IPv6 address, it reads the IPv6 neighbor table of the default VRF instead (`show ipv6 neighbors 2001:db8:30::57`). Link-local (`fe80::`) addresses repeat on every link, so they are refused: enter the host's global address or its MAC address.
2. It reads the MAC address table for that MAC (`show mac address-table address aabb.cc00.0230`) to get the port. A port-channel is resolved to its member ports (`show etherchannel summary`, or `show port-channel summary` on NX-OS and EOS).
3. It reads the CDP and LLDP neighbors (the same commands as **Neighbors**) and looks at the neighbor on that port.

The result is a path such as `core-sw1 Gi1/0/48 → dist-eos1 Et45 → leaf1 Eth1/5 (VLAN 30)` and one sentence on where it ended:

- **Access port**: no CDP or LLDP neighbor on the port, so the host is cabled there (or behind something that speaks neither, such as an unmanaged switch). If CDP is off or one table could not be read, the sentence says so. A neighbor table too large for Netaira to keep whole never counts as "no neighbor": the search stops and says why.
- **Leads to a device that is not saved** (an access point, a phone, a switch you have no session for): Netaira names it and does not connect to it.
- **Leads to a saved switch**: choose **Follow to dist-eos1** to read that switch next. With **Follow saved switches** ticked, Netaira goes on by itself. Before reading it, Netaira checks that the switch it reached answers with the name the previous switch's CDP or LLDP reported (domain, serial number and case aside). If the saved address now reaches another device, or the prompt shows no name, the search stops there and nothing is read on it.
- **Stopped**: the address is not in the table, a read failed (the panel says which device and why), or one of the rules below applies. **Stop** ends a search at any time; what was read so far stays.

Each device in the path opens to show the commands it ran and the line of output that answered. **Copy** puts the path, the result and those commands and lines on the clipboard as Markdown for a ticket.

Other switches are read over a background connection with the session's saved password or key, like [Run on many devices](productivity.md#run-on-many-devices), and closed when done. A neighbor is matched to your saved sessions the way the fleet topology walk does it: by name, then host, then a management address only one session has. Netaira follows a saved switch only when:

- it can sign in without asking (SSH with a saved password or key; Telnet and "ask every time" sessions are named and the search stops there);
- its host key is already stored: connect to it once first;
- it is not already in the path, and the path has fewer than 8 devices.

Find host stays inside the starting session's folder (and its subfolders) or tags. The first switch may be outside them, but then only your **Follow to …** goes on (**Follow saved switches** does not); past the first switch, a switch outside them ends the search. A spoofed neighbor name never takes it somewhere you did not choose.

| Platform | ARP | Other VRFs | IPv6 neighbors | MAC table | Port-channel members |
| --- | --- | --- | --- | --- | --- |
| IOS, IOS XE | `show ip arp <ip>` | `show vrf`, then `show ip arp vrf <vrf>` | `show ipv6 neighbors <ip>` | `show mac address-table address <mac>` | `show etherchannel summary` |
| NX-OS | `show ip arp <ip>` | `show vrf`, then `show ip arp <ip> vrf <vrf>` | `show ipv6 neighbor` | `show mac address-table address <mac>` | `show port-channel summary` |
| EOS | `show ip arp <ip>` | `show vrf`, then `show ip arp vrf <vrf> <ip>` | `show ipv6 neighbors <ip>` | `show mac address-table address <mac>` | `show port-channel summary` |
| AOS-CX | `show arp` | `show arp all-vrfs` | `show ipv6 neighbors` | `show mac-address-table` | `show lacp aggregates` |

Where a command has no address, the whole table is read and searched by Netaira. A table larger than Netaira keeps (64 KB) is reported as such, never as "not found". IPv6 addresses are looked up in the default VRF only. On AOS-CX, `show lacp aggregates` may not list a LAG without LACP; the search then stops at that LAG and says it could not read its members.

## Notes

Notes belong to a saved session: circuit IDs, the carrier's NOC number, the port you must not touch. Type in the **Notes** view and they save as you type (up to 4,000 characters). They are the same notes as in the session dialog, are stored on this computer with the session, go into exports and sync like the rest of the session, and are never sent to the assistant. A quick-connect session has no notes until you save it.
