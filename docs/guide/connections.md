# Connections

Every connection runs in the **session host**, a separate process with flow control. If it crashes, Netaira restarts it with backoff and reconnects your tabs. A tab shows its state with a small dot; a dropped session shows a Disconnected strip with **Reconnect**.

Create a session with **New session…** (`Mod+N`), from the session tree's context menu, or connect once with **Quick connect** (`Mod+O`, see [Sessions](sessions.md#quick-connect)). The dialog's **Protocol** field picks SSH, Telnet, raw TCP or a serial console.

![The session dialog, SSH](img/session-dialog-ssh.png)

Common fields: **Name**, **Folder**, **Host**, **Port**, **Platform**, **Credentials** (a profile, or "Ask for password on connect"), **Tags**, **Color**, **Notes** and **Log session output to a file**.

**Platform** defaults to **Auto-detect**. On first connect Netaira reads the SSH server identification, the login banner and the prompt. Only if those are not decisive does it run the platform's version command once (twice at most), as an audited read marked "auto-detect", and only at an idle prompt. The result is saved with the version ("Detected Cisco IOS-XE 17.9.4a · Change"). A device that stays unidentified shows **Platform unknown — AI commands blocked · Set platform** in the status bar, the assistant panel and the tab, and every command Netaira would send for you is refused until you set the platform.

Supported platforms: Cisco IOS, IOS-XE, NX-OS, IOS-XR, ASA, FTD, Catalyst 9800, AireOS, Small Business and APIC (preview, read-only); Arista EOS; Juniper Junos; Palo Alto PAN-OS; Fortinet FortiOS; Aruba AOS-CX; Huawei VRP.

**Cisco APIC (preview).** An SSH session to an ACI controller is read-only for Aira: it can run `show` commands such as `show endpoints` and `show fabric membership`, `moquery` and `acidiag fnvread`/`avread`, and nothing else. The `apic1#` prompt is a Linux shell, so Netaira refuses shell syntax (`;`, `&&`, `$( )`, redirects), pipes to anything but `grep`, `egrep`, `head`, `tail` and `wc`, abbreviations (`sh` is a different program there), and every command it does not know, including `configure` and `icurl`. Put a moquery filter or a DN with brackets in single quotes: `moquery -c fvCEp -f 'fv.CEp.ip=="10.1.1.10"'`. This support is built from Cisco's documentation and has not been checked on a real APIC yet.

## SSH

### Signing in

A credential profile (see [Sessions › Credentials](sessions.md#credential-profiles-and-the-vault)) holds one of:

- a **password**;
- a **private key**: OpenSSH, PEM, or PuTTY PPK v2/v3. An encrypted key asks for its passphrase. Encrypted PPK v3 keys are converted to OpenSSH once when saved, so connecting does not stall on Argon2;
- the **SSH agent**: OpenSSH agent, Pageant or 1Password;
- **ask every time**.

**Use my SSH agent** (on the SSH tab) tries the agent before passwords. Keyboard-interactive authentication is always tried as well, so servers that ask for a one-time code or a second factor (MFA) prompt you in an in-app dialog. The dialog stays open while the device checks your answer ("Signing in…"); a wrong password is asked again in the same dialog, with how many attempts are left ("Wrong password. Try again (attempt 2 of 3).").

### Jump hosts

**Jump host** picks another saved SSH session to connect through ("via bastion (10.0.0.5:22)"). That session can have its own jump host, so chains of any length work. Each hop checks its own host key and prompts for its own credentials. Port forwards and SFTP go through the same chain.

### Agent forwarding

**Forward my agent to this device** forwards your local agent to the target only, never to the jump hosts in between.

### Legacy algorithms

**Allow legacy algorithms** (on by default) offers `diffie-hellman-group1`, `ssh-dss` and CBC ciphers after the modern ones. Old IOS images need them.

### Host keys

Netaira trusts a host's key the first time it connects (trust on first use) and remembers it. If the key changes later, Netaira stops before anything is sent and asks in a system dialog that shows the trusted and the offered fingerprints. **Cancel** is the default; **Replace key and connect** trusts the new key.

**Known hosts…** (command palette, or Settings › Connections) lists the keys you trust, lets you forget one, and imports an OpenSSH `known_hosts` file. Forgetting a key asks in a system dialog first: the next connection trusts whatever key the device offers. Every key trusted, replaced, refused or forgotten on a tab you opened is in the audit log.

A saved password or key goes only where you agreed it may go. Adding or changing a jump host counts as a new destination: Netaira asks before the session keeps its credential, and Cancel saves it without. Pointing a jump host at another address asks for every session with a saved credential that connects through it.

### Keep-alive and reconnect

SSH keep-alive runs every 30 s by default (0 turns it off). **Auto-reconnect** retries with backoff when a session drops, but not after an authentication or host-key error, and not after you type `exit`. Both can be set per folder or session with [overrides](sessions.md#per-host-overrides).

## Telnet and raw TCP

Telnet negotiates options per RFC 1143 and learns from the server whether it echoes. Raw TCP sends and receives bytes as they are, for console servers and odd devices. The Telnet escape (`Ctrl+]`) and every other control key go to the device.

You sign in to a Telnet device at its own prompt. That is also why Telnet sessions can't take part in background work (fleet investigations, and multi-device runs or backups of sessions without an open tab): a background connection can't type a sign-in.

## Serial consoles

Choose **Serial console** as the protocol, then the **Serial port** (with **Rescan serial ports**), **Baud rate**, **Data bits**, **Parity**, **Stop bits** and **Flow control**. The default is 9600 8N1 with no flow control, which suits Cisco and most other console ports.

- **Send break** (command palette) sends a BREAK, for ROMMON and password recovery. The status bar shows BREAK while it is sent.
- The status bar shows the port's **DTR** and **RTS** lines. Click one, or use **Toggle DTR** / **Toggle RTS** in the palette, to turn it on or off. It shows what the port really has: if the adapter refuses a change, the line stays as it was and Netaira says why.
- On Linux your user must be in the serial group: `sudo usermod -aG dialout $USER` (Debian, Ubuntu, Fedora) or `sudo usermod -aG uucp $USER` (Arch), then log out and back in. Netaira says so when a port is refused.
- On macOS use `/dev/cu.*`, not `/dev/tty.*`.

Quick connect takes serial URLs too: `serial:///dev/ttyUSB0?baud=115200`.

### XMODEM and YMODEM

To load an image onto a device that only has ROMMON or a bootloader, send it over the console itself. This works on Telnet, SSH and raw TCP tabs too, for example through a console server.

1. Start the receive on the device first. On a Cisco router in ROMMON that is `xmodem -c flash:c2900-universalk9-mz.SPA.157-3.M8.bin` (add `-y` for YMODEM). The device prints a line of `C` (or NAK) characters while it waits.
2. In Netaira choose **Send file with XMODEM…**, **Send file with XMODEM-1K…** or **Send file with YMODEM…** from the tab menu (**XMODEM / YMODEM**) or the command palette, then pick the file.

To copy a file off a device, start the send on the device, then choose **Receive with XMODEM…** or **Receive with YMODEM…**. The file goes to the Files download folder (you pick it the first time) under a name that is never already taken.

- **XMODEM** sends 128-byte blocks. The device chooses the check: CRC when it asks with `C`, the original 8-bit checksum when it asks with NAK. **XMODEM-1K** sends 1 KiB blocks with CRC, which is faster; a device that only knows checksums gets 128-byte blocks. **YMODEM** also sends the file name and size, so the device stores the exact length.
- XMODEM has no file length. The last block is padded with SUB (0x1A) bytes, and a received XMODEM file keeps that padding. Use YMODEM when the exact size matters.
- A transfer waits up to 60 s for the device to ask for the file, resends a block up to 10 times, and stops on CAN CAN from the device. A `C` or NAK only counts as the device asking when it stands alone, with a short quiet gap around it (or a steady run of them): a `C` inside a prompt or a log message never starts a send. A block only counts as received on a lone ACK, so a device that echoes what it gets never takes the file; the send stops with an error instead. A received file is limited to 256 MiB, and a YMODEM receive takes one file (a second one in the batch is refused).
- While a transfer runs, a strip under the connection strip shows blocks, bytes, rate and retries. The tab doesn't show or log the device's bytes, the assistant can't use the session, and your keys aren't sent. **Abort** on the strip, or Ctrl-C in the terminal, sends CAN CAN to the device.
- On Telnet, every 0xFF byte is doubled (IAC escaping) and the CR NUL line-end rules are switched off for the transfer. Netaira also asks the server for binary mode (RFC 856) and works without it.
- Software flow control (XON/XOFF) removes bytes from the file, so transfers are refused on a serial session set to it. Use **None** or **RTS/CTS**.
- A transfer only ever starts from your menu choice, never from what the device prints. ZMODEM is not supported.

Sending a file writes to the device, so sends are refused while [read-only mode](safety-and-audit.md#read-only-mode) is on. Every send and receive is in the audit log (source `transfer`) with the file name, size, blocks, retries, outcome and checksums; a send also records the bytes actually written to the device, including resent blocks and a send that failed. File contents are never logged.

## Port forwarding

SSH sessions can forward ports, like `ssh -L`, `-R` and `-D`:

- **Local (-L):** a port on this machine reaches an address on the device's side.
- **Remote (-R):** a port on the server reaches an address on this side. The server must allow it; Netaira says so when it refuses.
- **Dynamic (-D):** a SOCKS5 proxy on this machine.

Save forwards on the session (Edit session › SSH › Saved port forwards), or add one live from the tab menu › **Port forwarding…**. Each forward shows its status (listening, open and total connections, bytes, errors such as "port 8080 is already in use") and can be started and stopped live. A listening local forward has **Open**, which opens it in your browser.

![Port forwarding](img/port-forwards.png)

- Binds default to `127.0.0.1`. `localhost` binds `127.0.0.1`.
- A bind that is not loopback (`0.0.0.0`, `::`, `0`, a LAN address) shows a warning, and a saved one never starts by itself: you start it by hand.
- A remote forward, and any forward whose bind is not loopback, asks in a system dialog that shows the bind and the destination: when you start it, and when you save it on a session. Cancel starts nothing (or saves the session without it), and the refusal is in the audit log.
- Forwards come back after a reconnect: local listeners stay bound, remote forwards are requested again.
- Background connections (multi-device runs, backups, fleet workers) never start forwards.
- A remote forward bound to the server's loopback can still be reached by every user of that server. Treat it as exposed to that machine.
- At most 64 connections per forward; a SOCKS handshake must finish in 10 s.

Every start, stop and failure is in the audit log (source `forward`).

## Files: SFTP and SCP

Select **Files** in the status bar of a connected SSH session, or press `Mod+J`. To open the panel automatically and keep typing in the terminal, enable **Settings › Connections › Open Files on SSH connect**. SFTP runs as another channel on the tab's own connection, through the same jump chain, with no second login. If the device refuses a second channel, Netaira opens a second connection with the same credentials and says so.

![The files panel](img/files-panel.png)

- **Follow folder** appears in the SFTP toolbar when the SSH shell reports its working directory with OSC 7. Turn it on to follow directory changes in that tab. Browsing to another folder yourself switches it off. On devices with no directory reports, use the breadcrumbs.
- **Browse:** breadcrumbs, sorting, hidden files, permissions, new folder, rename (F2) and delete. A delete is confirmed in a system dialog that lists every path, one dialog for the whole selection. Arrows move, Enter opens a folder or downloads a file, Backspace goes up, Space selects. Esc returns to the terminal; a second Esc closes the panel.
- **Preview file** opens the selected UTF-8 text file up to 256 KiB. Press F3 in the SFTP list to open it. Netaira masks recognised secrets before showing the text and reads it directly from the SSH connection. Download larger or binary files.
- **Upload** from the file picker or by dropping files from the desktop onto the list. **Download** to a folder you choose once (Change at any time), or drag a finished download out to the desktop.
- **The transfer queue** shows progress, speed and time left, with cancel and retry. An SFTP retry resumes where it stopped. [XMODEM and YMODEM](#xmodem-and-ymodem) transfers show here too; to retry one, start it again on the device first.
- **If a file exists:** ask (Keep both, Skip, Replace, or Resume a shorter copy), or always keep both, skip or replace. The ask dialog focuses Skip.
- **Checksums:** every finished transfer shows the MD5 and SHA-256 computed while streaming, and the device's own verify command to copy, such as `verify /md5 flash:x <md5>` on IOS. Netaira never runs it for you.

**SCP for devices without SFTP** (IOS with `ip scp server enable`, NX-OS, EOS, Junos). Netaira detects the refused SFTP subsystem and offers **Preview**, **Download** and upload by full path, with presets for common filesystem roots. On IOS, IOS XE and Catalyst 9800, **Browse device directory** uses the read-only `dir` command on a separate SSH channel. Pick a folder to navigate or a file to preview. When the device or team policy prevents directory listing, enter the file path directly. Common device errors are explained: SCP server off, privilege, no space, no such file, permission. On devices whose SCP server parses the path itself (IOS, NX-OS, FortiOS), a path that would need quoting is refused. SCP to a Windows OpenSSH server whose shell is `cmd.exe` is not supported.

Uploads, new folders, renames and deletes are refused while [read-only mode](safety-and-audit.md#read-only-mode) is on. Local files are touched only by Netaira's main process, in folders you chose: names from the device are sanitised, nothing is written through a symlink, and nothing you did not agree to replace is overwritten. Every transfer, folder change, rename and delete is in the audit log (source `transfer`), with the remote path, size and both checksums.

## TFTP server

Many devices load an image or a config only over TFTP. Netaira can serve a folder over TFTP for a few minutes, so you don't need a separate server. Choose **File > TFTP server…**, or **Start TFTP server…** in the command palette. While it runs, the status bar shows `TFTP 10.20.0.5:69 · 12:41`; click it to see transfers, extend or stop.

1. **Address.** One of this computer's IPv4 addresses. When the active tab is a direct SSH, Telnet or raw TCP connection, the address your computer uses to reach that device is preselected.
2. **Port.** 69 by default.
3. **Folder.** Choose it with **Choose…** (the first suggestion is `~/Netaira TFTP`). The dialog lists the files it will serve. Subfolders, hidden files, links and names a device can't use safely are not served.
4. **Allowed devices.** 1 to 16 IPv4 addresses. Only they get an answer; every other packet is dropped and counted. The active tab's device is prefilled, but a device often sends TFTP from another interface or VRF, so check it.
5. **Let devices send files to this folder.** Off by default. When on, devices can create new files only (never replace one), up to 256 MB each and 1 GB per run. Files received in a run are never served back in that run.
6. **Stop after.** 5, 15 or 30 minutes, or 1 hour. **Extend 15 min** adds time while it runs, up to 2 hours in total.

**Start** shows a system confirmation with the address, folder, allowed devices and time limit. Nothing listens until you confirm it. The dialog shows the command to type on the device for its platform (for example `copy tftp://10.20.0.5/<file> flash:` on IOS), with **Copy**. Netaira never types it for you. Junos has no TFTP client: use [the Files panel](#files-sftp-and-scp) (SCP).

At the time limit the server stops accepting requests, and transfers already running get up to 30 more minutes. The server also stops when you click **Stop server**, quit, close the last window, or the computer sleeps. It winds down the same way as at the time limit when the screen or the vault locks. A vault that locks itself after being idle therefore ends the server too, even during a long transfer. Only one server runs at a time. To change the allowed devices or the receive setting, stop and start again.

Don't put anything in the folder you wouldn't hand to everyone on that network segment for the next few minutes. UDP source addresses can be forged, so the allowlist keeps casual traffic out but doesn't stop someone on the same network who is determined.

Every start, stop, extension, transfer (with its SHA-256) and refused request is in the audit log (source `tftp`). Dropped packets from addresses that aren't allowed are counted in the stop row, not logged one by one.

### Port 69 on Linux, macOS and Windows

- **Linux** lets only privileged programs listen on ports below 1024. Netaira never asks for root. Use a port above 1023 for devices that accept one (AOS-CX: `copy tftp://10.20.0.5:6969/<file> …`), or make port 69 usable once. When Linux refuses the port, the dialog offers **Use port 6969** and the `sysctl` command below with **Copy**. The ways to make port 69 usable:
  - Let every program use low ports. This is simple, but any program can then listen on ports 69–1023: `sudo sysctl -w net.ipv4.ip_unprivileged_port_start=69`. Add `net.ipv4.ip_unprivileged_port_start=69` to a file in `/etc/sysctl.d/` to keep it.
  - Redirect port 69 to a high port, for example 6969, on the server's address only, and start Netaira's server on 6969: `sudo nft add table ip netaira; sudo nft add chain ip netaira pre '{ type nat hook prerouting priority -100; }'; sudo nft add rule ip netaira pre ip daddr 10.20.0.5 udp dport 69 redirect to :6969`.
  - If a firewall is on, allow the device in. With ufw: `sudo ufw allow from 10.20.0.9 to any port 69 proto udp`. With firewalld: `sudo firewall-cmd --add-rich-rule='rule family=ipv4 source address=10.20.0.9 port port=69 protocol=udp accept'`.
- **macOS** allows port 69 only on all network interfaces at once, not on one address. When it refuses the address you chose, the dialog offers **Listen on all addresses**. With it, only the allowed devices are still answered, and receiving files is turned off. The choice is never remembered. If the macOS firewall is on, it may ask once to allow incoming connections.
- **Windows** has no privileged ports, but Windows Defender Firewall drops incoming TFTP until Netaira is allowed. Allowing it needs administrator rights. Until the first request arrives, the running view reminds you.
- **"Another program is using port 69"** means another TFTP server is running on that address. Stop it, or pick another address.
