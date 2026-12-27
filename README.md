<h1><img src="docs/media/netaira-wordmark.svg" alt="Netaira" width="100%"></h1>

**A desktop workbench for network engineers.** Connect to routers, switches and firewalls over SSH, Telnet or serial. Compare the same check across vendors, inspect a packet capture offline, or ask an optional assistant to gather evidence. Each finding stays with the device, command or frame that produced it.

[Download 1.9.11](https://github.com/manuutr/netaira/releases/tag/v1.9.11) · [Try an example](#try-an-example) · [Build it yourself](#build-it-yourself) · [Operator guide](docs/guide/) · [Contribute](CONTRIBUTING.md)

[![Netaira showing a border switch's interface and BGP tables beside the assistant's answer about an idle peer](docs/examples/circuit-rollback/01-investigation.png)](docs/examples/circuit-rollback/README.md)

*One BGP peer is idle and its uplink is administratively down. Follow the circuit investigation by opening the screenshot.*

## Features

| | What you can do |
| --- | --- |
| **Terminal workspace** | Keep two devices visible in split panes, search across connections, and reopen saved sessions. Import inventories from OpenSSH, PuTTY, SecureCRT, MobaXterm, CSV or NetBox. [Sessions and imports](docs/guide/sessions.md) |
| **Network CLI tables** | Parse supported show commands into rows. Run one check across platforms, preview the native commands, compare results by device and copy matching rows into a ticket. [Productivity guide](docs/guide/productivity.md) |
| **Device panel** | See neighbors as a diagram, compare interfaces, BGP, OSPF and routes before and after your change, watch a command for changes, or follow an IP or MAC address to its switch port. [Device panel](docs/guide/device-panel.md) |
| **Packet analysis** | Open a PCAP or PCAPNG, apply Wireshark display filters and inspect individual frames. The decoder runs locally. [Packet capture](docs/guide/packet-capture.md) |
| **Optional assistant** | Start a workspace conversation, choose a saved device, and bring its findings back for a follow-up. Use Ollama, an Anthropic, OpenAI or Gemini API key, or sign in with ChatGPT or GitHub Copilot. [Assistant guide](docs/guide/ai-assistant.md) |
| **More evidence for the assistant** | Let it cite your own runbooks and standards, or ask Catalyst Center, APIC and Meraki a point question. Coding agents can use your open sessions through a local MCP server, under the same approvals. [Documents](docs/guide/ai-assistant.md#your-documents) · [Controllers](docs/guide/ai-assistant.md#network-controllers) · [Agent access](docs/guide/ai-assistant.md#agent-access-mcp) |
| **Change review** | Inspect the exact commands, rollback plan and verification checks before approving a change, whether the assistant proposed it or you planned it yourself. Look up what ran and what was refused in the audit log. [Safety and audit](docs/guide/safety-and-audit.md) |

## Try an example

**Start with two packets.** Open the synthetic DNS capture and filter for `dns.flags.rcode > 0`. Frame 2 shows the resolver answered with NXDOMAIN. You can reproduce the finding with a fresh install, offline, without a device or model account. [Download the sample and follow the steps](docs/examples/dns-failure/README.md)

| Incident | Evidence to look for |
| --- | --- |
| [The VPN is up, but the client times out](docs/examples/vpn-return-path/README.md) | The specific return route exists in a different VRF from the server. |
| [BGP is stuck in Active](docs/examples/bgp-peer-auth/README.md) | Both peers reject the other's TCP digest. Ask the assistant to check both ends, or search the two logs yourself. |
| [OSPF is stuck in ExStart](docs/examples/ospf-mtu/README.md) | Compare the IPv4 MTU on each end of the link in split terminals. |
| [A new circuit fails its acceptance checks](docs/examples/circuit-rollback/README.md) | Review the proposed change and the rollback. After approval, the port still has no carrier and the peer stays Active. |

The four device walkthroughs use reconstructed incidents over loopback SSH. The assistant replies in the screenshots are scripted so contributors can reproduce them. [Browse the screenshots](docs/examples/README.md)

## Install

| Platform | Netaira 1.9.11 |
| --- | --- |
| Windows 10/11 x64 | [Windows installer](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-win-x64.exe) |
| Windows 11 on Arm | [Windows installer (Arm)](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-win-arm64.exe) |
| Linux x86-64 | [AppImage](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-linux-x86_64.AppImage) · [Debian package](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-linux-amd64.deb) · [RPM package](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-linux-x86_64.rpm) |
| Linux arm64 | [AppImage](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-linux-arm64.AppImage) · [Debian package](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-linux-arm64.deb) · [RPM package](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-linux-aarch64.rpm) |
| macOS | [Apple Silicon DMG](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-mac-arm64.dmg) · [Intel DMG](https://github.com/manuutr/netaira/releases/download/v1.9.11/Netaira-1.9.11-mac-x64.dmg) |

The Mac apps are signed with an Apple Developer ID and notarized. The Windows installers are not signed yet (signing through SignPath Foundation is in progress), and the Linux packages are unsigned. Compare your file with the release checksum before opening it. [SHA-256 checksums](https://github.com/manuutr/netaira/releases/download/v1.9.11/SHA256SUMS.txt) · [Verification and updates](docs/guide/getting-started.md#check-the-download)

Windows code signing will be provided by [SignPath.io](https://about.signpath.io), with a certificate by the [SignPath Foundation](https://signpath.org).

A fresh install opens with an empty inventory. Choose **New session…** in the launcher, enter a device you manage, and verify its SSH host key when you connect. [First connection](docs/guide/getting-started.md)

## Build it yourself

Install Git, Node.js 24.11 or later, and npm 11. To build the same source as the release, open a shell on the OS you want to package for and run the following.

```sh
git clone --branch v1.9.11 https://github.com/manuutr/netaira.git
cd netaira
npm ci
npm run build
```

`npm run build` writes the production app to `apps/desktop/out/`. The first desktop launch fetches the pinned Electron runtime. Run `npm run preview -w @netaira/desktop -- --skipBuild` to open it, or use one of these commands to create an installer in `apps/desktop/release/`.

| Build machine | Command | Output |
| --- | --- | --- |
| Windows x64 | `npm run dist:win -w @netaira/desktop` | NSIS installer |
| Windows on Arm (arm64) | `npm run dist:win:arm64 -w @netaira/desktop` | NSIS installer |
| Linux x86-64 | `npm run dist:linux -w @netaira/desktop` | AppImage |
| Linux arm64 | `npm run dist:linux:all:arm64 -w @netaira/desktop` | AppImage, deb and rpm (needs `rpmbuild`) |
| macOS with Xcode command-line tools | `npm run dist:mac -w @netaira/desktop` | Apple Silicon and Intel DMG and ZIP files |

For development, clone the default branch and use `npm run dev` after `npm ci`. Choose **Open the simulator lab** from the command palette to try a local device. [Platform setup and tests](docs/contributing/development.md) · [Signing credentials](docs/SIGNING.md)

## What reaches the model

Netaira replaces recognized device identities and interface descriptions with temporary aliases. For example, `Gi0/1  up  up  Acme payroll uplink` can reach the model as `Gi0/1  up  up  label-3-a194ef`. Interface IDs, route prefixes and link state stay useful for diagnosis. Other addresses and unfamiliar output can still identify a network. Choose an on-device model for investigations that must stay on the machine. With request logging enabled, **What left this machine** shows the provider payload. [Privacy guide](docs/guide/privacy.md#assistant-requests)

## Contribute

A synthetic command transcript with the original columns and spacing makes a good first contribution. Include the platform, command and rows that show the problem. Report vulnerabilities through the private channel in the security policy. [How to contribute](CONTRIBUTING.md) · [Share a CLI fixture](https://github.com/manuutr/netaira/issues/new?template=cli-output.yml) · [Security policy](SECURITY.md)

Netaira’s own code uses Apache 2.0. The bundled Wiregasm decoder uses GPL-2.0-or-later. [Decoder source, license and build instructions](third_party/wiregasm/README.md) · The glass controls come from Liquid Glass UI, which uses MIT. [Liquid Glass UI notices](third_party/liquid-glass/README.md)

[Documentation index](docs/README.md) · [Architecture](docs/contributing/architecture.md) · [Release notes](CHANGELOG.md) · [Roadmap](docs/ROADMAP.md) · [Apache 2.0 license](LICENSE)
