# Privacy

Netaira has no account and no analytics. These features can contact an external service.

| What | When | Default | Where it goes |
| --- | --- | --- | --- |
| **Update checks** | Every six hours, and when you press Check now | On | GitHub sees your IP address and the requested release. The 1.0.1 updater also sends a random per-install rollout ID. Netaira 1.1 keeps that ID local. **Update** downloads the installer and `SHA256SUMS.txt` from the same GitHub release, only when you press it. |
| **Subscription sign-in** | When you start sign-in, the official client requests a device code and checks for approval | Off until you choose Sign in | OpenAI for ChatGPT or GitHub for Copilot |
| **Assistant requests** | When you configure or test a connection, or ask the assistant a question | Off until you set up a provider | Your selected cloud API, the signed-in ChatGPT or Copilot client, or the Ollama server you chose |
| **Outside tools** | When Aira calls an MCP tool you turned on (Settings › Assistant › Outside tools), and when you press Review tools | Off until you add a server and turn a tool on | The server you added. The arguments carry real device names and labels. |
| **Crash reports** | Only after you turn them on | Off | The release's built-in Sentry or GlitchTip DSN, your own, or your team's |

The first-run screen ("Before you start") asks about update checks and crash reports before anything is sent, and you can change both any time in Settings › Updates & privacy. A [team policy](team-policy.md) can turn update checks and crash reports off for everyone, and an invalid policy turns them off too.

Connections to your devices, SFTP transfers and port forwards go where you point them, of course. A credential profile set to read its password from 1Password runs the 1Password CLI (`op read`) on this machine when a session connects; what `op` contacts is between it and your 1Password account. [Password from 1Password](sessions.md#password-from-1password) Folder sync writes to a folder you chose; what happens to it next is up to the tool that syncs that folder.

## Assistant requests

After you configure a provider and ask a question, the main process masks recognized secrets before it builds the provider request. Netaira 1.1 also masks network labels in the same request.

When you ask which device to check, workspace chat matches your words against the saved inventory on this machine. The provider receives the relevant candidates’ temporary aliases, configured platforms and inferred roles. A request to list inventory includes the total number of saved sessions and up to 16 candidates. **Continue in workspace** puts a device or capture finding into your draft so you can review it before sending.

Netaira assigns temporary aliases to the saved session name, its management host and tags, and to hostnames or descriptions it recognizes in CLI prompts, configuration, neighbor detail (including LLDP port descriptions), BGP peer descriptions, SNMP locations, static `ip host` entries, PAN-OS interface comments, interface tables, the Junos LLDP **System Name** column, the `<hostname> uptime is` line of `show version`, and VLAN names (`show vlan`, Junos `show vlans`, `vlan` stanzas and `set vlans`). On a Cisco APIC session it also masks tenant, application, EPG, bridge-domain, VRF and vPC names and switch names from `moquery`, `show endpoints`, the APIC tables and the configuration, including inside DNs (`uni/tn-label-1-a194ef/ap-label-2-a194ef`). Stock VLAN names such as `default` or `VLAN0030`, and one-word role names such as `Voice` or `Management`, stay as they are: aliasing them would change that word in every line and hide nothing about you. Neither is a description that is only an interface name, such as `GigabitEthernet1/0/1`, `ge-0/0/3` or `1/1/1`, which neighbor port descriptions often are: aliasing it would rename that interface in every line. A connection label such as `branch-07` might become `device-1-a194ef`, and `Acme payroll uplink` might become `label-3-a194ef`. The same value gets the same alias across a chat or a fleet investigation. Clearing the chat or starting a new fleet investigation creates a fresh dictionary. The dictionary stays in main-process memory.

This applies to the question, selected lines, system context, tool output, and conversation history sent to any provider. The terminal and local session inventory retain their original labels. Netaira can resolve a fleet device alias only against sessions in the selected scope. Device commands containing a placeholder are refused.

With ChatGPT or GitHub Copilot, the local official client receives a masked prompt and sends its own network request. Netaira records that handoff when logging is enabled. The client runs in a private temporary profile. Netaira seals saved account files in the vault and removes the temporary profile after each run. [Sign-in and disconnect](ai-assistant.md#using-an-existing-subscription)

**Your documents.** Runbooks and standards you add under Settings › Assistant › **Documents** are read and indexed on this machine; there is no embedding or search service. When Aira searches them, only the passages found (at most five per search, 12,000 characters in all) go to your model provider, in the same request as any tool result: secrets redacted, names masked as above, and recorded in **What left this machine**. The audit log records each search's words and the files that matched, not the passages. [Your documents](ai-assistant.md#your-documents)

**Images are not masked.** An image you attach (a screenshot of a device GUI, a topology diagram, a photo of a rack or a console) is sent to the provider as it is: text inside it, such as hostnames, IP addresses or configuration, can't be redacted or replaced with aliases, because masking works on text only. The composer says so under every attached image. Netaira decodes, scales (at most 1,568 px on the long side) and re-encodes each image before it is sent, which drops EXIF and location metadata, and main checks its type, size and dimensions again. Only models that read images get them; any other model is refused before anything is sent. The **What left this machine** log stores a placeholder for each image (type, size in pixels and bytes, SHA-256), never its bytes. A team policy can turn image attachments off (`assistantImages: false`), and **Keep the assistant on this machine** keeps images on this machine too.

**What can still identify a network?** IP addresses other than recognized management hosts, route prefixes, MAC addresses, interface identifiers, VLAN and VRF values, timestamps, and free-form text can remain visible. A partial selection or an unfamiliar format can lose the context needed to recognize a sensitive label. Automatic masking supports a troubleshooting conversation. For data that must stay local, choose an on-device Ollama endpoint.

With request logging enabled, **What left this machine** shows the masked request body sent to a direct API or Ollama, or the prompt handed to the official subscription client. Entries identify the provider, model, destination, time, session and run, with token counts when available. Local log metadata still identifies the real session, so review an export before sharing it. Headers and the API key are never recorded. The log is encrypted on this machine with the vault's key, keeps at most 5,000 requests or 64 MB, and is on by default. [View and export the request log](ai-assistant.md#what-left-this-machine)

**Outside tools send real names.** Aira sees aliases, but an outside MCP server (a NetBox or IP Fabric server, say) needs the real names, so Netaira puts them back into a tool's arguments before it sends them. Every call is written to **What left this machine**, with the server, the tool and the arguments as sent, even when request logging is off for model requests. The answer is masked before Aira reads it, by the same recognition as command output: names in fields Netaira knows (host names, descriptions, aliases) and anything already in the conversation's dictionary. A name in an unfamiliar field of a server's answer can reach the model as it is. With **Keep the assistant on this machine** on, only programs on this computer and servers at a loopback address can be used; a program can still reach the network itself, so under the team policy's version only programs the policy lists by full path are allowed. [Outside tools](ai-assistant.md#outside-tools-mcp)

What a provider does with a request is governed by its own terms. To keep inference on this machine, choose a loopback Ollama endpoint and a model that runs locally, and turn on Settings › Assistant › **Keep the assistant on this machine**. With it on, main refuses every cloud provider, account client and Ollama server that is not at `localhost`, `127.0.0.0/8` or `::1`, and the status bar shows **Local only**. A [team policy](team-policy.md) can lock it on (`assistantLocalOnly`).

## Crash reports

Crash reports are off by default. If you turn them on, each report is rebuilt from an allow-list before it is sent:

- **kept:** the error type, a scrubbed message and app-relative stack frames;
- **removed:** host names, IP and MAC addresses, user names, session and folder names, prompts and CLI lines, quoted values, file paths, keys and tokens;
- **never collected:** breadcrumbs, the machine name and user details.

**Send a test crash** sends a made-up error through the same pipeline; nothing crashes.

**Native crash dumps** are different: a dump is a copy of a Netaira process's memory and cannot be scrubbed. It can hold terminal output, commands, host names, a typed password or a decrypted credential. So:

- the native crash handler starts only after you turn crash reports on, and never uploads anything itself;
- each dump is sent only from Settings › Updates & privacy, after its own confirmation that names the destination and warns that a dump is raw memory;
- dumps are kept in an owner-only folder in your profile, deleted after 7 days, and all deleted when you turn crash reports off; **Delete all** removes them at once.

Every report and dump sent adds a metadata-only row to What left this machine (destination, size, status; never the content).

## Data on this machine

Netaira keeps its data in your user profile:

- the database: sessions, folders, credential profiles (secrets encrypted), settings, known hosts, the audit log, config backups and the egress log (both encrypted);
- encrypted scrollback for **Restore history**;
- the text and search index of [documents](ai-assistant.md#your-documents) you added (owner-only files in `documents/`, not encrypted: they are copies of files that sit unencrypted beside them already; **Remove** deletes the copy);
- session logs, only where you turned logging on, in the log folder you chose (plain text, as the device printed it).

Every secret is encrypted with one data key, protected by the OS keychain, a master password or nothing at all (session only). See [Sessions › The vault](sessions.md#the-vault). Uninstalling Netaira does not delete your profile.
