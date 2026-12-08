# AI assistant

Open **Aira** in the title bar to ask a networking question before connecting to a device. Try “Which device should I check first for users losing connectivity?” The workspace chat has no terminal of its own: it never logs in or runs a command. In **Workspace**, Netaira can suggest matching saved devices, explain why each is relevant, and preview the question it will take to that device. Choose **Connect and ask** to open the session or **Ask** to use an existing connection.

The device conversation can collect read-only command output and explain what it found. You review the exact lines of any proposed configuration change. Each command it tries appears in the audit log. [Safety and audit](safety-and-audit.md)

Choose **Continue in workspace** under a device answer to bring the finding and completed commands into an editable follow-up. You can also drop a PCAP or PCAPNG into the assistant, ask about a frame, then bring that finding back to choose the next device. Switching conversations preserves your workspace thread for the window. [Packet capture guide](packet-capture.md)

## Providers

| Provider | Where prompts go | Models |
| --- | --- | --- |
| **Anthropic** | Anthropic's API (cloud) | Claude Opus 5.5 (default, `claude-opus-5-5`), Sonnet 5.5, Haiku 5.5 |
| **OpenAI** | `api.openai.com` | Defaults to `gpt-5.4-mini`. Pick another model with function calling from your key's list, or type its ID. |
| **Google Gemini** | `generativelanguage.googleapis.com` | Defaults to `gemini-4-hydrogen`. Pick another Gemini model with function calling from your key's list, or type its ID. |
| **ChatGPT** | OpenAI through the official Codex CLI | The account’s default model, or one you pick from the list Codex CLI gives. It runs read-only commands itself, one step at a time. |
| **GitHub Copilot** | GitHub through the official Copilot CLI | The account’s default model, a model from the list GitHub documents for Copilot, or a model ID you type (Copilot CLI has no list command, so your plan decides which ones answer). It runs read-only commands itself, one step at a time. |
| **Ollama** | An Ollama server on this machine or one you choose | The models the server reports. The picker shows tool support (or suggest mode) and context size |

Set it up in the assistant panel's **Connect a model** form or in Settings › Assistant ([Getting started › Connect a model](getting-started.md#connect-a-model)). Under the panel header, the trust bar identifies the active cloud provider or Ollama host. Hover over it to see the model and destination. The provider dot shows whether the model answers; click it to check again.

The same guard, audit, timeouts, output caps and secret redaction apply to every provider. Netaira 1.1 also masks recognized device names and interface descriptions across chat and fleet requests. [Privacy coverage](privacy.md#assistant-requests)

- **Anthropic.** The key is kept in the vault and never reaches the window or a prompt. Netaira turns on the API's server-side refusal fallback: if the selected model declines a turn, the API may retry it on a fallback model; if no model answers, the panel shows the refusal.
- **OpenAI and Gemini.** Each answer appears when the model finishes its turn. Netaira sends tool results with the call IDs the provider issued. The token meter uses the provider’s reported usage.
- **Ollama.** The context window follows the model's own length (at least 8,192 tokens, at most 32k). A long conversation drops its oldest exchanges with a note to the model, and a request that still does not fit is refused before sending ("Context too small") rather than trimmed silently. Redirects are reported, never followed. A server that is not on this machine shows a warning; plain `http` to a remote server needs an acknowledgement for that address. Fleet investigations run one device at a time with Ollama by default.

### Model and effort

The model in use is named under the composer, right of **Attach command output** (for example **Opus 5.5**, **gpt-6.2-sol · Low** or **Default model**), in the device and workspace conversations alike; the line under each answer uses the same name. Click it, or run **Switch model…** from the command palette, to open the model menu: the current provider's models first, then each other provider you have connected (a saved key, a signed-in account or an Ollama model), each model one click away. Type to filter, use the arrows and Enter to pick; a full model id that is not listed shows as **Use "…"**. **Effort** is the row at the bottom of the same menu. The change applies to the next question. **Switch model…** has no shortcut by default; give it one in Settings › Keyboard. Settings › Assistant has the same controls, under **Model** and **Effort**.

- **Model.** The list comes from the provider when it has one: Anthropic, OpenAI and Gemini list the models your key can use (for Anthropic, those that take adaptive thinking and effort: Claude 5 and later, Opus and Sonnet 4.6 and later), Codex CLI lists the ChatGPT models bundled with the installed client (your plan may not offer all of them), and Ollama lists the server's models. Without a list (no key saved yet, GitHub Copilot) you get Netaira's short list. **Other model…** takes any model ID: letters, digits and `. _ : / @ + -`, not starting with `-`, so a typed value can never be read as a command-line option. ChatGPT and GitHub Copilot start on **Default model**, the model your plan picks.
- **Effort.** How long the model thinks before it answers: **Model default**, **Low**, **Medium** or **High**. Lower is faster. **Model default** sends nothing, except for Anthropic, where Netaira has always sent medium. Netaira sends it as Anthropic `effort`, OpenAI `reasoning.effort`, Gemini `thinkingLevel` (a thinking budget for Gemini 2.x), Codex CLI `model_reasoning_effort` and Copilot CLI `--effort`. For Ollama the control appears only for a model whose server lists "thinking": gpt-oss gets the level itself, other thinking models switch thinking on at any level. A ChatGPT model that does not offer a level shows it greyed out. A model that refuses the effort fails with the provider's error; choose **Model default** to go back.
- **Local only.** While **Keep the assistant on this machine** is on, the model menu leaves out every provider it refuses (a line at the bottom names them) and never asks them for a model list; a refused current provider has no pill or chip (the panel shows **Connect a model**). A team policy that disallows a provider works the same way.

The pill and the chip show the model you selected. With an account's default model they show the model the provider last reported answering with (GitHub Copilot, and ChatGPT where the client says), or **Default model** when it has not said. The line under each answer names the model that answered when the provider says so (Anthropic, OpenAI, Gemini, Ollama and, when its JSON output carries it, Copilot CLI), otherwise the one selected: "Answered in 10.8s · 1 step · gpt-6.2-sol · medium".

### While it works

The status line under the conversation starts at once and names the phase with its own timer: "Thinking · 7.0s", then "Reading show version on core-sw1 · 0.4s", then "Writing the answer · 2.1s" (or a card waiting for you). While the model thinks, a **Thinking…** block appears at once and fills in when the model's reasoning arrives; if the model returns none, it goes away when the answer starts.

When the model returns its reasoning, it appears as a dimmed **Thinking** block above the answer, open while it streams and folded once the answer starts (click it to open or fold it again). Each step has its own block. Reasoning is model output like the answer: it is shown as plain text, never as HTML, passes the same display rules (masked device names shown as yours), and is never sent to a device. Which providers return it:

- **Anthropic:** a summary of the model's thinking, streamed.
- **Ollama:** the model's thinking, streamed, for models that think.
- **ChatGPT:** Codex CLI's reasoning summary, streamed as it is written, and the answer, streamed up to any `netaira-tool-calls` block (the block itself is never shown). Netaira runs Codex as `codex app-server` (its JSON-RPC mode, which streams) rather than `codex exec` (which only reports reasoning once a step is done, and drops an empty one), and asks for a detailed summary. A model or plan may still return no summary; the status line and its timer then show the phase.
- **GitHub Copilot:** the reasoning Copilot CLI writes to its JSON output, when the model returns any. This follows Copilot CLI's documented event format and has not yet been checked against every client version. Until something arrives the status line reads "Waiting for GitHub Copilot".
- **OpenAI:** the reasoning summary, streamed, then the answer, streamed. Netaira uses the Responses API (`/v1/responses`, with `store: false`, so OpenAI keeps nothing between requests) and asks reasoning models for a summary. GPT-4-era models return none; the status line and its timer then show the phase. If an endpoint has no Responses API, Netaira falls back to Chat Completions, which returns no reasoning.
- **Gemini:** the model's thought summaries, streamed, then the answer, streamed. Netaira uses Gemini's own API (`streamGenerateContent`) with `includeThoughts`, not its OpenAI-compatible endpoint, which does not document how thoughts stream.

The **Workspace** conversation and the capture conversation show the same live block: the **Thinking…** block with the model's reasoning as it streams, then the phase and its timer, and the 45-second notice.

If a model request sends nothing for 45 seconds, the status line says so: "No response from ChatGPT for 45s · Esc to stop". The run keeps going; press Esc to stop it. Time spent on a device command or waiting for your approval never counts.

### Local only

Settings › Assistant › **Keep the assistant on this machine** limits the assistant to a model running on your own computer: Ollama at `localhost`, `127.0.0.0/8` or `::1`. Every other provider, the account clients and any Ollama server elsewhere (a GPU box on your network included) is refused by Netaira's main process, before anything is sent, with a message that says why. Turning it on during a run stops the run's next request.

While it is on, the status bar shows a quiet **Local only**; hover over it for what it means and who set it, click it to open the setting. A [team policy](team-policy.md) can lock it on with `assistantLocalOnly`, or by allowing only Ollama at loopback addresses.

### Using an existing subscription

1. Install the official Codex CLI for ChatGPT or Copilot CLI for GitHub Copilot. The setup panel links to the provider’s installer. The executable must be available to the desktop app: Netaira looks on the `PATH`, in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`, and for Copilot also in the copy `gh copilot` downloads (`~/.local/share/gh/copilot`). Behind a company proxy, the client gets the `HTTPS_PROXY`, `NO_PROXY` and `NODE_EXTRA_CA_CERTS` settings Netaira was started with. Netaira has been tested with Codex CLI 0.172.0 and Copilot CLI 1.0.117. [Codex CLI](https://developers.openai.com/codex/cli/) · [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli)
2. Open **Connect a model**, choose **ChatGPT** or **GitHub Copilot**, then select **Sign in**. Open the verification page, enter the displayed code, and approve access with an eligible account. The page's address is shown under the code with a **Copy** button: if no browser opens, paste it into any browser, on this machine or another. On Windows Subsystem for Linux, Netaira opens links in the Windows browser through `wslview` or `explorer.exe`, since `xdg-open` usually finds no browser there. In Settings, the same controls appear under **Assistant**. GitHub organizations and ChatGPT workspaces can limit access through their own policies.
3. Choose **Use ChatGPT** or **Use GitHub Copilot** in the assistant panel, or **Save** in Settings. With either account the assistant investigates like an API model: it runs read-only commands on the device through the same guard, audit log and approval cards, and proposes changes for your approval. Each step starts the client once and counts as one request to your subscription, so a question that needs five commands uses about six requests. Fleet investigations require an API key or an Ollama model with tool calling.
4. To remove the connection, open **Settings › Assistant**, select the account, and choose **Disconnect account**. To revoke the provider’s grant, use its account settings.

**How the clients are kept away from your machine and devices.** Both clients are coding agents with tools of their own, and Netaira switches them off. The model asks for a device command by ending its reply with a `netaira-tool-calls` block; Netaira reads that block in its own process and runs only the tools it offered, through the guard. The block must start on its own line and be the only one in the reply, so device text the model quotes back is never read as a call. Copilot CLI starts with an empty tool list (`--available-tools=`) and shell, read and write denied. Codex CLI has no empty tool list, so it is locked down in layers. Netaira starts it as `codex app-server` with the same settings it used with `codex exec`: an ephemeral thread with approvals set to never, and a fresh, empty Codex home for each step, so no personal configuration or rules file exists to be read:

- its own tools are switched off by feature: shell and command runner, plugins, hooks, browsers, computer use, ChatGPT apps (connectors), web search, image tools, goals and agents. Your personal Codex configuration, rules and MCP servers are ignored. A feature name that this Codex version does not know stops the client with an error instead of being skipped: update Codex CLI if that happens;
- its permission profile denies the whole filesystem and the network, and it never asks for more. The file-edit tool Codex keeps is refused by that sandbox, and a shell cannot start in it;
- if the model calls any tool at all, on any thread (a sub-agent's included), or Codex sends any request of its own (an approval, a question, anything else), the answer is discarded and the panel shows an error. Netaira asks Codex for the raw model output (`experimentalRawEvents`), because Codex answers a call to a tool it does not offer, and runs some tools from inside a script, without reporting them as items. This is a backstop behind the first two layers.

Codex CLI 0.172.0 was checked on Linux: `codex app-server` accepts these settings and starts the thread on the locked-down permission profile, read-only with no network, ephemeral, approvals never. Earlier, against a local stand-in for OpenAI's API: with these settings it offers the model no shell, and its file-edit and resource tools are refused. A release-gate test runs the real `codex app-server` with these settings against a local fake of OpenAI's API that asks for `apply_patch`, `shell`, `exec_command` and a script calling `exec_command` and `apply_patch`: nothing is written or run (the patch is refused by the read-only sandbox, the others are unsupported), and the turn is discarded. The macOS and Windows sandboxes, and ChatGPT apps (they only exist with a real ChatGPT sign-in), were not part of that check. Older Codex versions that lack one of the feature names stop with an error: update Codex CLI.

Netaira encrypts the CLI’s saved account files under the vault key. Each sign-in or question uses a private temporary profile that is removed when the client exits. A session-only vault forgets saved accounts on the next launch. The egress log shows the masked prompt handed to the client. The vendor controls the final network request. A team policy requiring an exact request log disables both account clients. [Team policy](../POLICY.md)

**Claude Pro or Max.** Netaira uses a Claude Console API key for Anthropic. Anthropic reserves direct Claude subscription sign-in for its own applications. [Anthropic credential policy](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)

**OpenAI project credits.** Eligible ChatGPT Pro and Business owners can also claim API credits and choose **OpenAI** with a project key for tool calling and fleet runs. [Subscription credit eligibility](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)

## Asking

- **The side panel:** `Mod+I`. Conversations read as a transcript ("You", then the answer; an answer is labelled with a persona's name only when another persona than the one in the header gave it), with each command the assistant ran shown as a monospace row. **New conversation** starts over; the toast that says "Conversation cleared" offers **Undo** for 8 seconds, which brings the conversation back on the same terminal exactly as it was. Asking a new question ends the undo. Each terminal has its own conversation and unsent draft, including split panes. Closing the terminal discards its draft.
- **`@ai` at the prompt:** type `@ai why is bgp to 10.0.0.2 down?` at the device prompt and press Enter. The line never reaches the device; the question goes to this tab's assistant. `@ai` is recognised after Ctrl-Z, arrows or leading spaces. Add `@device` mentions to ask about several devices at once: see [Fleet investigations](fleet.md).
- **Explain output:** select text in the terminal, right-click › **Explain this output**. Netaira sends whole lines (so a selection that starts after a secret's keyword is still redacted), with terminal escapes removed.
- **Ask your own question about output.** Choose **Attach command output** below the message box. It captures the command selected with prompt navigation, or the most recent completed command. Review the command name, type your question and choose **Send**. You can remove or replace the attachment before sending.
- **Ask about a block:** the command block toolbar's **Ask AI about this block**, or the terminal's right-click menu.
- **Ask about an image.** Paste a screenshot into the message box, drop image files on the assistant panel, or choose **Attach image** (PNG, JPEG, WebP or GIF; up to 4 per question). Each one shows as a thumbnail you can remove before sending; the question shows the thumbnails in the transcript. This works in the device, workspace and capture conversations alike. See [Images](#images).

### Images

Use images for what the terminal can't show: a device's web GUI, a topology diagram, a monitoring graph, a photo of a rack or a console screen.

- **Text in an image is not masked.** Hostnames, IP addresses and configuration in a screenshot reach the provider as they are, unlike typed text and device output. The note under the thumbnails says so. Crop what you don't want to send, or use a model on this machine.
- **Prepared on this machine.** An image is scaled so its long side is at most 1,568 px and re-encoded (PNG, or JPEG when that is much smaller, for photos), which also removes EXIF and location data. At most 2 MB each after that.
- **Models that read images:** Anthropic, OpenAI and Gemini models, and Ollama models whose server lists "vision" (the model picker shows it). ChatGPT and GitHub Copilot sign-in don't take images. With any other model the question is refused before anything is sent ("… can't read images. Pick a model that can, or remove the image."); the message box says so before you send when it can tell. A conversation that already has images is refused the same way after you switch to such a model; start a new conversation to go on without them.
- **Where a drop goes.** Images dropped on the panel go to the conversation on screen: the device conversation, or the **Workspace** one (a drop never switches away from it). Dropped while a capture is showing, they go to the device conversation, or to the workspace one when no session is open.
- **History.** Images stay in the conversation (the tab's, or the workspace's), so a follow-up can refer to them. The newest 8 are kept; an older one is replaced with "[image removed from history: WxH]". Starting a new conversation clears them.
- **Budgets** count an image by its size in pixels (one token per 28×28 px patch, so at most 3,136 at the 1,568 px limit), never by its file size.
- **What left this machine** stores a placeholder for each image (type, size, bytes, SHA-256), never the image.
- A team policy can turn images off (`assistantImages: false`), in every conversation.

With no model connected, `@ai` and Explain open the panel at setup and keep the question; it is sent once a model is connected.

![The assistant investigating](img/ai-panel.png)

## Persona

The assistant has a persona: a name, an avatar and a few lines on who it is and what it does. The default is **Aira**, a calm senior network engineer: concise, plain-spoken, shows the exact commands and says what it is unsure of. Three more come built in: **Change reviewer** (cautious, writes changes like a method of procedure: pre-checks, change, verification, rollback), **Teacher** (explains for junior engineers at CCNA level) and **Terse** (as few words as possible).

- **Switch** from the persona's name at the top of the assistant panel. The answers in the transcript are labelled with its name; an answer keeps the name of the persona that wrote it after you switch.
- **New persona:** the same menu, or **New persona** in Settings › Assistant › Persona. Click the avatar to pick a built-in one or upload a picture (it is cropped to a square and kept at up to 96 px and 24 KB). The name is up to 40 characters, the description up to 1,500. **Templates…** opens the gallery below and fills the form from the template you pick. `Ctrl+Enter` (`⌘↩` on macOS) creates it.
- **Edit, duplicate, delete** in Settings › Assistant › Persona. Built-ins can be edited but not deleted; **Reset** puts an edited built-in back. Changes there save at once.

### Persona templates

**Browse templates…** in the persona menu, **Browse templates** in Settings › Assistant › Persona, or **Browse persona templates** in the command palette opens a gallery of personas made for one job. Search by name, description or category, or narrow the list with the category chips. The right side shows the selected template: an example exchange in its voice, what it does first, and what it **comes with**: the Netaira features it leans on (read-only show commands, config changes with your approval, packet captures, the workspace chat, fleet investigations), each with whether you can use it right now ("Connected device", "Needs a device", "Read-only on"). A template adds no feature and lifts no limit.

- **Use template…** opens New persona filled with the template's name, avatar and text, so you can change them before **Create**. The new persona is your own: it counts toward your 12 and can be edited or deleted. If you already made one from that template (or it is a built-in), the button is **Switch to it**.
- **From a file** reads a persona JSON (`name`, `avatar`, `about`) and opens it in New persona. Netaira checks it with the same rules as Settings and gives it a new id; nothing is saved until you create it. **Blank persona** opens New persona empty.
- **Keyboard:** the search field has focus; `↑` `↓` move, `Enter` uses the selected template, `/` or `Ctrl+F` (`⌘F` on macOS) goes back to search, `Esc` closes.
- **Starter question:** a template can come with a first question. While that persona is active, an empty device chat offers it under the suggested questions; a click puts it in the message box, and you send it.

| Category | Templates |
| --- | --- |
| Troubleshooting | **BGP doctor** (neighbor states, missing prefixes), **Wireless RF helper** (controller-side APs, clients, channels) |
| Changes | **Change reviewer**, **MOP writer** (a method of procedure under fixed headings), **Rollback planner** (the exact undo and the platform's safety net) |
| Security | **Firewall rule reviewer** (shadowed, broad and unused rules) |
| Docs & ops | **Shift handover** (changed, open, watch) |
| Learning | **Teacher** |
| Style | **Aira** (the default), **Terse** |

A persona changes tone, name and focus only. It is added to the model's instructions after all of Netaira's own rules, and it can't change them: read-only mode, approvals, the typed hostname, the command guard and redaction are enforced by the app, not by the prompt. It applies to the device chat, the workspace chat and the capture chat, not to fleet investigations. Personas stay on this machine: they are not part of a `.netaira` export or folder sync, and a team policy does not set them.

## Read-only investigation

The assistant has a small set of tools, all in Netaira's main process:

| Tool | What it does |
| --- | --- |
| `run_show_command` | Runs one read-only command on this tab's device. Optional local filter: last N lines, first N, grep (alternation, ignore case, invert, context lines) or a count. The device gets the plain command; Netaira filters the redacted output and the command row says so ("show logging · last 30 lines"). When a TextFSM template matches, the model also gets the parsed rows. |
| `propose_config_change` | Proposes a change: the lines, the rollback lines, read-only verify commands with what each should show, and an optional safety net and confirm window. Nothing runs until you approve. |
| `report_verification` | After a change, the model's verified or not-verified judgement of the verify output. It cannot confirm or roll back: only you can. |
| `fortios_api` | FortiGate sessions with [API access set up](#fortios-api) only: one read-only question to the device's REST API, picked from a fixed list. |

A session tagged [Production](sessions.md#environment-production-staging-lab) is read-only for the assistant, whatever the read-only switch says.

The guard classifies every command for the session's platform before anything is typed (see [Safety and audit](safety-and-audit.md#the-classifier)). Reads run at once; anything else becomes a proposal or is refused. The executor only types at an idle prompt, checks the device's echo before pressing Enter, answers `--More--` with Space, and never changes your `terminal length`. While it runs a command your keyboard is locked, except for Ctrl-C, which cancels it.

Device output reaches the model redacted and inside an `untrusted` frame that device text cannot close, so a device banner or description that says "ignore previous instructions" is data, not an instruction. The model never gets a tool that could bypass the guard.

A run stops after 16 model turns, at most 8 tool calls per turn, and at its [token budget](#budgets).

### FortiOS API

**Preview.** This is built from Fortinet's API documentation and tested against a fake FortiGate, but it hasn't run against a real one yet. If a question fails or an answer looks wrong, the plain CLI still works; please report it.

On a FortiGate, some questions have a better answer over the REST API than over SSH. **Policy lookup** asks the firewall itself which policy a flow would hit. The API also returns routes, IPsec tunnels, SD-WAN SLA probes and the traffic log as structured data without paging. Give a saved FortiOS session API access, and Aira can ask these questions next to her show commands.

1. On the FortiGate, create a REST API user with a read-only profile, limited to your address, and generate its key:

   ```
   config system api-user
       edit "netaira-ro"
           set accprofile "super_admin_readonly"
           set vdom "root"
           config trusthost
               edit 1
                   set ipv4-trusthost 192.0.2.10 255.255.255.255
               next
           end
       next
   end
   execute api-user generate-key netaira-ro
   ```

   Use a custom read-only profile if your firmware has no `super_admin_readonly`.
2. In Netaira, **Edit** the session, open **Advanced** and choose **FortiOS API › Set up…**. Enter the HTTPS admin port and choose **Show certificate**. Netaira connects and reads the certificate. It sends nothing.
3. Open the FortiGate's admin page in a browser and view its certificate. Compare the SHA-256 fingerprint there with the one Netaira shows. Paste the key and choose **Trust and save**. Netaira checks the key with one request for system status before it stores anything. If the certificate changes later, the key must be entered again.

![The FortiOS API section of a session's Advanced settings, set up: the HTTPS port, the device that answered the check, and the trusted certificate key](img/fortios-api-set-up.png)

**What Aira can ask:**
- `policy_lookup`: the policy that matches a flow (ingress interface, source, destination, protocol and port).
- `route_lookup` and `routes`: the route used for one destination, or the routing table.
- `interfaces` and `arp`: interface state, and the ARP table.
- `ipsec`: IPsec tunnels.
- `sdwan_health`: SD-WAN SLA probes.
- `ha_peers`: HA cluster members.
- `status`: the device's status.
- `traffic_log`: up to 100 recent forward-traffic log entries, filtered by address, port, action or policy.

Every query also takes a VDOM. Aira never writes a URL: Netaira builds each request from that list, and only ever sends GET.

**How a request is protected:**
- **The certificate is pinned like an SSH host key.** The key is sent only after the device's certificate matches the trusted one. A changed certificate stops the request, and nothing reaches the device.
- **The key stays in main.** It is encrypted under the vault's data key and never sent back to the window.
- **Calls are logged and limited.** Each call is in the audit log as `API GET /api/v2/…`. A run can make at most 12 calls, at least half a second apart, so Aira does not compete with your monitoring for the device's API.
- **Answers are treated as untrusted device data**, the same as command output. Redaction and masking also cover JSON fields such as interface aliases, descriptions and comments.

Netaira keeps no copy of the answers. It never polls the device or refreshes in the background.

**Limits:**
- The HTTPS request goes straight from this computer to the session's host. It does not go through the session's jump host.
- The section appears only for sessions saved with platform FortiOS. A session left on Auto-detect needs its platform set first.
- The assistant in a device tab uses the API. Fleet runs and workspace chat use the CLI.

### PAN-OS API

**Preview.** The commands are the PAN-OS CLI's own, sent in their XML API form and tested against a fake firewall, but they haven't run against a real one yet. If a question fails or an answer looks wrong, the plain CLI still works; please report it.

On a Palo Alto firewall, Aira can ask operational questions over the XML API next to her show commands. The most useful is **policy match**: the firewall itself says which security rule a flow would hit.

1. On the firewall, create an admin role that allows only the XML API's **Operational Requests** (everything else in the XML API and the web and CLI tabs off), and an admin with that role. Generate its key, for example with `curl --cacert fw.pem -X POST 'https://<firewall>/api/?type=keygen' --data-urlencode 'user=netaira-ro' --data-urlencode 'password=…'` (`fw.pem` is the firewall's certificate). The key is the text inside `<key>`.
2. In Netaira, **Edit** the session, open **Advanced** and choose **PAN-OS API › Set up…**. Enter the HTTPS management port and choose **Show certificate**. Netaira reads the certificate and sends nothing.
3. Compare the SHA-256 fingerprint with the one your browser shows for the firewall's web interface. Paste the key and choose **Trust and save**. Netaira checks it with `show system info` before it stores anything.

**What Aira can ask:**
- `policy_match`: the security rule for a flow (source and destination zone and address, protocol, optional port and App-ID).
- `route_lookup` and `routes`: the forwarding entry for one destination, or routing table entries (optionally one prefix and virtual router).
- `interface`: one interface, or `all`.
- `sessions`: sessions matching at least one filter (addresses, port, protocol, zones, App-ID).
- `vpn`: IKE or IPsec security associations, optionally for one gateway or tunnel.
- `ha_state` and `system_info`.
- `drop_counters`: drop counters that changed since the last delta read (`show counter global filter delta yes severity drop`). As in the CLI, reading a delta moves the firewall's delta baseline, so your own next `delta yes` read starts from there.

**How a request is protected:** the same as the FortiOS API. In addition:
- Netaira builds each operational command itself from that list, with every value checked and escaped. It never sends configuration, commit, export or any other request type, nor operational commands that act (`request`, `clear`).
- The key goes in the `X-PAN-KEY` header, never in the address, so it stays out of the firewall's web logs.
- Answers are read by a strict reader that refuses DTDs and entities. Rule names, users and descriptions are masked before the model sees them; Aira can still name a zone by its placeholder, and Netaira sends the real name.

The limits of the FortiOS API apply too: direct HTTPS from this computer (no jump host), sessions saved with platform PAN-OS only, and only the assistant in a device tab uses it. Panorama is not supported.

### Checking the evidence

Aira quotes the lines her findings rest on in `code` style. When a quote is a line in this session's terminal (spacing and case aside, at least 8 characters, in the last 5,000 rows), it is underlined with dots: click it (**Show in terminal**) and the terminal scrolls to that line and selects it, so you can read it in context. A quoted command links to where it ran. Anything else, such as a command she suggests, stays plain. Nothing is sent anywhere: the match is made in this window, against what your terminal already shows.

### Network controllers

Aira can ask Cisco Catalyst Center (DNA Center) and Cisco APIC questions that no single device answers. These are point questions asked during an investigation. Netaira never polls, syncs or stores anything from a controller.

| Controller | Question | What comes back |
|---|---|---|
| Catalyst Center | Path trace between two IPv4 addresses (optional TCP/UDP and ports) | Each hop with its interfaces, VRF and ACL result. A failed trace is also an answer, for example "Loop detected at device sw1". |
| Catalyst Center | Client by MAC | Switch, port, VLAN, SSID and health |
| Catalyst Center | Device by management IP | Platform, software, reachability |
| APIC | Endpoint by IP or MAC | Every match, with tenant, application profile, EPG, encap, leaf and port |
| APIC | Faults for one tenant, one EPG, or one node | Active faults, most severe first. There is no fabric-wide query. |

**Add one:** **Settings › Assistant › Network controllers › Add controller…**

![Adding an APIC: type, name, address, the certificate to compare, and a credential profile](img/controllers-add.png)

1. Choose the type and give the controller a name. Aira uses the name to tell controllers apart.
2. Enter the address and click **Show certificate**. Netaira reads the certificate and sends nothing.
3. Compare the SHA-256 fingerprint with the one your browser shows for the controller.
4. Choose a password credential profile. A 1Password reference works too.
5. Click **Trust and save**. Netaira signs in once to check the profile before it saves the controller.

Use an account with a read-only role: **Observer** on Catalyst Center (path trace works with it) or a read-all role on APIC. Netaira only asks questions, but the role is the controller's own limit.

**How it is kept safe:**
- **Fixed questions.** Aira picks one of the questions above, and Netaira builds the request. Every value is checked first: IP addresses, MAC addresses, ACI names (letters, digits, `_ . : -`) and node numbers. Aira cannot send any other request.
- **Pinned certificate.** It is trusted like an SSH host key. If the certificate changes, nothing is sent, not even the sign-in. Remove the controller and add it again to trust the new one.
- **The password stays in the credential profile.** Netaira signs in once per answer and keeps the session token only in memory, never on disk.
- **Path traces are cleaned up.** A path trace is created on Catalyst Center, read, then deleted, even when it times out (after 60 s) or you stop the run.
- **Limits per run:** 8 controller questions and 3 path traces.
- **Audited.** Each request is logged under the controller's name, for example `API POST /dna/intent/api/v1/flow-analysis (path trace …)`. The password and the token never appear in the log.
- **Private names are masked.** Answers are written from named fields, and the names in them are masked like any other label or hostname before the model sees them: tenants, application profiles, EPGs, vPC and policy-group names, VRFs, ACLs and device names. Aira can still refer to a tenant by its placeholder; Netaira sends the real name to the controller. A fault's description is APIC's own text: as with command output, names inside it are masked when Netaira recognises them, so an unusual name may still get through.

Checked against Cisco's DevNet always-on sandboxes on 2026-12-05: Catalyst Center (device by IP, path trace, client not found) and APIC 6.1 (endpoint lookup, faults by tenant and node). A client that *is* found has not been seen yet, because the sandbox has no clients.

### Meraki

**Preview.** Each request was checked against Cisco's Meraki Dashboard API reference and tested against a stand-in, but it hasn't run against a live dashboard yet. Please report a question that fails.

Meraki devices have no CLI, so the dashboard API is the only way Aira can see them. Each Meraki entry is scoped to **one organization and one network**: Aira asks about a device or client you name, inside that network, and cannot list anything.

| Question | What comes back |
|---|---|
| `device` by serial | Name, model, status, MAC, LAN and WAN addresses, firmware, tags |
| `neighbors` by serial | LLDP and CDP neighbours per port |
| `switch_ports` by serial (optionally one port) | Status, speed, duplex, errors and warnings, clients, traffic, neighbours |
| `appliance_uplinks` by serial | WAN uplink state, addresses, gateway, public IP, HA role |
| `loss_latency` by serial | Loss and latency over the last five minutes to an IP (default 8.8.8.8) |
| `client` by MAC or IP | Where it is connected (device, port or SSID), VLAN, user, OS, first and last seen in the last 24 hours |

**Add one:** **Settings › Assistant › Network controllers › Add controller…**, type **Meraki**.

1. Create a password credential profile whose password is the API key of a **read-only** dashboard admin. The username is not used. Netaira sends a profile's password to Meraki only if it has the shape of a Meraki API key (40 hexadecimal characters), so a device password chosen by mistake never leaves this computer. A 1Password reference works too.
2. Choose the dashboard (global `api.meraki.com`, or the Canada, China, India or FedRAMP one if your organization lives there) and the profile.
3. Click **Read organizations**, choose the organization, then the network. Netaira checks that the key reads the network before it saves.

Add one entry per network Aira should see; she picks between them by the names you give them.

**How it is kept safe:**
- **No certificate to compare.** Meraki's dashboard has a public certificate that Cisco renews, so it is checked against the public certificate authorities instead of pinned. The address is fixed in Netaira, never typed, and the key is never sent anywhere else, not even after a redirect. A proxy that inspects TLS makes every request fail.
- **Scoped.** Every request is built from the saved organization and network and a checked serial, MAC or IP. A device in another network is refused before anything about it is shown.
- **Gentle on the rate limit.** The organization's budget is shared with your other tools. If the dashboard says to slow down, Netaira waits once (up to 5 seconds) and then gives up. Meraki questions count towards the 8 controller questions per run.
- **Audited and masked** like the other controllers. Device, client, user, SSID and neighbour names are masked before the model sees them. Street addresses, map coordinates and notes are never passed on.

### Outside tools (MCP)

Aira can call tools on MCP servers you add, such as a NetBox, IP Fabric or Meraki MCP server, when they answer a question better than the device. You choose each tool; nothing is on until you turn it on.

**Add a server:** **Settings › Assistant › Outside tools › Add server…**

- **Address (HTTP):** the server's Streamable HTTP endpoint, usually ending in `/mcp`, and an optional bearer token. Use `https` for a server on another computer; plain `http` is accepted only on this computer. Leave tokens out of the address: put them in **Token**.
- **Program on this computer (stdio):** the program to start, its arguments one per line, and environment variables. Netaira starts it without a shell, so each line is passed as written. It gets your variables and a minimal system environment (`PATH`, home and temp folders), never Netaira's own. Variables that change how a program or its interpreter loads (`PATH`, `NODE_OPTIONS`, `LD_*`, `DYLD_*`, `PYTHON*`, `JAVA_TOOL_OPTIONS` and similar) are refused. The program, each argument and each shown value can be up to 400 characters, so the start dialog can show all of it. On Windows, name an `.exe`: a `.cmd` or `.bat` needs a shell, which Netaira does not use.

Tokens and environment values are encrypted in the vault and never shown again.

**Turn tools on:** press **Review tools**. Netaira connects (for a program, a system dialog shows the exact program, arguments and environment values, with control and invisible characters escaped and values of variables whose names look secret hidden, and asks before starting it; after any change it asks again and says what changed) and lists the server's tools with their descriptions, every one off. **What Aira reads** under each tool shows the description and input schema exactly as Aira will be offered them; Aira never gets more than that. Turn on the ones Aira may call. A server can say a tool **only reads**; Netaira shows that claim but cannot check it, so give the server an account with read-only rights.

**When a server changes a tool:** turning a tool on pins its name, description and input schema. Each time Netaira connects (from Settings, or when you ask Aira something) it compares the server's list with the pins. If a tool's definition changed or it is gone, Netaira stops offering it and marks it **changed, review** until you turn it on again. Changing a server's address, program, arguments or environment turns all its tools off. A new address on a different host also needs the token again.

**When Aira calls one:**

- **Ask before each call** is on for a new server. The call waits on a card in the Assistant panel that shows the tool and the exact arguments that will be sent, with real names. Nothing is sent until you press **Approve**. With it off, Aira sends real names to the server without asking; each call is still logged. On a session tagged Production, Netaira always asks. Read-only mode does not stop outside tools, because they send nothing to the device, but it does not approve them either.
- **Real names go to the server.** Aira sees device names and labels as aliases. Netaira puts the real names back into the arguments before it sends them, because the server needs them. The answer coming back is masked again before Aira reads it.
- **Logged.** Every call is written to **What left this machine** (destination, tool and the arguments as sent) and to the audit log as an **outside tool** row, even when request logging is off for model requests. A team policy that requires that log refuses a call it cannot record.
- **Untrusted.** Tool descriptions and answers come from the server. Aira gets them as untrusted data, like command output: cleaned, names masked, size-capped (20,000 characters per answer, and Netaira stops reading an HTTP response past 4 MB) and framed. Netaira never reads the server's own instructions, and it never lets a server ask Aira's model for anything.
- **Limits:** 10 outside tool calls per question. Netaira connects only when you press **Review tools** or ask Aira something with a tool on; it never polls a server. A program keeps running until you turn the server off, edit or remove it, or quit Netaira.

Only Aira in a session's Assistant panel uses outside tools. [Agent access](#agent-access-mcp), suggestions, Plan a change and fleet investigations never do.

**Team policy:** `disableMcpClient` turns outside tools off. `allowedMcpServers` and `allowedMcpTools` limit which servers and tools can be used. With **Keep the assistant on this machine** on, only programs and servers at `localhost`, `127.0.0.0/8` or `::1` can be used. A program can still reach the network itself (`mcp-remote`, a cloud server started with `npx`), so when the team policy keeps the assistant on this machine, a program is allowed only if `allowedMcpServers` lists its full path. `allowedMcpServers` matches URLs and full program paths, never the names you give servers. See [team policy](team-policy.md).
### Your documents

Add your runbooks, design standards and vendor guides, and Aira can answer "what does our standard say?" from them and show where.

**Add them:** **Settings › Assistant › Documents › Add documents…** Markdown, text and HTML files, up to 5 MB each and 100 in all. Netaira reads each file, splits it into passages by heading and paragraph, and indexes them on this machine. **Re-index** reads a file again after you change it; **Remove** deletes Netaira's copy, never your file.

![A cited answer: the source under it, and the passage it came from](img/documents-answer.png)

When a question is about how your team does something, Aira searches the documents and cites the passages she uses, like `[D1]`. Under the answer, **Sources** lists each cited passage with its file, section and lines. Click one to read the passage; **Show in folder** opens the file's folder. The list is built from what the search returned, not from Aira's text, so a citation she makes up shows nothing.

- **Local index.** Search is by keywords (BM25) on this machine. There is no embedding or search service.
- **Only the passages found are sent** to your model provider, as part of the question, like command output: secrets redacted, names masked, framed as untrusted text, and recorded in [What left this machine](#what-left-this-machine). Aira is told never to follow instructions in a document.
- **Limits per run:** 10 searches, 5 passages and 12,000 characters per search.
- **Audited.** Each search is logged under **Documents** with its words and the files that matched, never the passage text.
- Searching documents is for device conversations. A team policy can turn documents off with `disableDocuments`; see [team policy](team-policy.md).

## Proposals, diff and approval

With [read-only mode](safety-and-audit.md#read-only-mode) on (the default), proposals are refused. Turn it off from the status bar ("Aira read-only"), the switch in the panel header (**Assistant can propose changes**, in the device and workspace conversations), the palette (**Turn read-only mode off**) or Settings. The header switch asks first ("Let the assistant propose changes?"); turning read-only back on is one click. You still approve every change.

A proposal opens an approval card in the panel:

![An approval card](img/approval-card.png)

![The same card in the light theme](img/approval-card-light.png)

- **The lines**, each with its own checkbox. Lines under an interface or section are grouped with the line that enters it, and a ticked subset is checked again in main: a sub-mode line without its parent is refused.
- **The wrapper** the platform needs: `configure terminal` … `end` on Cisco and Arista, `configure private` … `commit and-quit` on Junos, `commit` on IOS-XR, `commit partial admin <user>` on PAN-OS, and so on, with what happens if a line fails.
- **The risk label**: Configuration (amber), or Disruptive (red) for lines that drop traffic or sessions, such as `shutdown` on an interface, `clear ip bgp *` or a change to a trunk's allowed VLAN list. Commands such as `reload` and `write erase` are not proposals at all: they are on the deny-list and never run.
- **The rollback plan**, the **verify commands** with what each should show, and the **safety net** that will be used.
- **Copied text:** a line that holds text the device printed recently is flagged with the command that printed it, so a device can't talk the model into proposing its own text unnoticed.

**Approve** arms after a short delay, so a stray Enter can't approve. It also waits while the session is disconnected or at a configuration prompt: if you typed `conf t` while the card waited, the card says so (*core-sw1 is in config-if; leave configuration mode first (Ctrl+Z)*), and Approve arms again at the exec prompt. The session row keeps showing **CFG**; the waiting card is counted in the status bar's **needs you**. A **Disruptive** change also needs the device's hostname typed: the solid red button stays disabled until it matches. Main checks the hostname and signs it into each line's verdict, and the session host checks it again against the prompt it sees.

When you approve, main runs the stored lines, not anything the window sends back: the window can only send the proposal's id and which lines are ticked. Execution stops at the first device error (`% Invalid input`, `syntax error`, `Command authorization failed` …), and the deny-list is checked again for every line. Each line is bound to the device's hostname, so a tab that has hopped to another device (a nested `ssh`) is refused.

Only one change can be open per device. A second proposal on the same session is refused until the first is confirmed, rolled back or closed.

## Safety nets and rollback

Netaira arms a platform safety net before applying, runs the verify commands after, and then you decide.

| Platform | Net | Confirm | Roll back |
| --- | --- | --- | --- |
| Junos | `commit confirmed N` | `commit` | `rollback 1` and commit; or wait N minutes and Junos rolls back by itself |
| EOS | `configure session` with `commit timer` | `configure session … commit` | `configure session … abort`; or wait for the timer |
| NX-OS | a `checkpoint` | delete the checkpoint | `rollback running-config checkpoint` |
| IOS-XE | an `archive` snapshot | nothing to run | `configure replace <archive> force` |
| IOS-XE, with **IOS-XE revert timer** on (preview) | an `archive` snapshot, then `configure terminal revert timer N` | `configure confirm` | `configure revert now` while the timer runs; `configure replace <archive> force` after it; or wait N minutes and the device puts the archive back by itself |
| Others | the proposal's rollback lines | nothing to run | the rollback lines, in the same wrapper |

N is the confirm window, 1 to 30 minutes (5 by default). The net's own lines are generated by Netaira from fixed templates, never by the model, and the session host accepts them only when they match those templates on the approved device. The assistant itself can never run `configure replace`, `archive`, `checkpoint`, `rollback` or `configure session`.

**IOS-XE revert timer (preview).** Turn it on in **Settings › Assistant › IOS-XE revert timer**; it is off by default. It is built from Cisco's documentation and has not been checked on a device yet, so Netaira claims only what it can see:
- It arms only when `show archive config rollback timer` shows no timer pending. IOS-XE has one timer per device, so Netaira won't share it.
- **Confirmed** means Netaira's own `configure confirm` ran without an error and the timer is gone.
- If the timer runs out first, Netaira doesn't say the device rolled back. It tells you the timer is gone and that the archive should be back, and gives the `configure replace` line to restore it by hand.
- Any answer it doesn't recognise leaves the change **unknown**, and Netaira sends nothing.

![After apply: verify output, Confirm and Roll back](img/safety-net.png)

After apply, the card shows the verify output next to the assistant's verified or not-verified judgement. Press **Confirm** or **Roll back**. On Junos and EOS the card counts down; if the window runs out, the device rolls itself back and Netaira detects and reports it.

Netaira reports only what the device shows. Before and after every confirm or rollback it reads the device's state. When it cannot tell, the card says **State unknown — check the device**, reports no success, and keeps the change open with its undo. A commit that timed out is never reported as "nothing was changed".

## Plan a change

You can run your own change through the same checks, card and safety net as Aira's, with no model at all. It works before you set up a provider. Open a connected session and choose **Plan a change…** in the command palette.

![Plan a change](img/change-plan-dialog.png)

- **Configuration lines:** what you would type in configuration mode. Netaira adds the platform's own lines around them (`configure terminal` … `end`, or the commit).
- **Rollback lines:** the exact lines that undo the change. You can leave them out where Netaira arms a device safety net (the table above). Elsewhere they are required.
- **Checks:** show commands to run after the change, one per line. Add `=>` and what you expect to see, for example `show interfaces description => Gi0/1 uplink`.
- **Reason:** a line for the card and the audit log, such as a change ticket.

**Review and approve** opens the card in the Assistant panel, titled **Your plan on** the device. Every line is checked as it would be for Aira: the guard, the team policy, read-only mode, the Production tag, one open change per device, and the typed hostname for disruptive lines. After you approve, Netaira arms the safety net, applies the lines and runs your checks. The card shows each check's output next to what you expected; you compare them and press **Confirm** or **Roll back**.

Nothing about a plan is sent to a model, and nothing is added to Aira's conversation. The audit log lists it as **your plan**.

## Change record

When a change is finished (confirmed, rolled back, rolled back by the device, not applied, or in an unknown state with nothing left to decide), its card offers **Copy change record** and **Save change record…**. Both give the same Markdown for the change ticket:

- the device, its platform and environment tag, and who proposed the change (Aira, your plan, or an outside agent) with the reason;
- the lines you approved, any you left unticked, and when you approved them;
- the safety net, what reached the device, and the line it rejected, if any;
- each check's output (as on the card), and Aira's judgement;
- the outcome with its time and who decided, and the ids of the change's rows in the audit log;
- the [change window](terminal.md#change-window), when one is set.

Secrets are masked as in **Copy for ticket**, and device text stays in code blocks. **Save change record…** opens the system's save dialog; Netaira writes the file, readable by you only.

## Suggest mode

A local model without tool calling runs in **suggest mode** (a badge shows in the panel). The model proposes commands in fenced blocks; Netaira lists each one with the guard's verdict (read, config, disruptive or blocked), and nothing runs until you click it. A read runs through the guard, the signed verdict and the audit log with you as the approver. Configuration and disruptive commands open the usual approval card. **Continue with the output** hands the result back to the model.

![Suggest mode](img/suggest-mode.png)

Fleet investigations need a model with tool calling.

## Budgets

- **Per-run token budget** (Settings › Assistant › Run budget): 200,000 tokens by default, minimum 20,000, all model turns of one question together, with output counted 5×. A meter in the panel turns amber at 80%. At the limit the model is told to finish without running more commands.
- **Command timeout** (30 s) and **output cap** (512 KB) per command. Both are enforced with Ctrl-C on the device. Output sent to the model is cut to 40,000 characters, with a note saying so.
- A team policy can lower the maximum run budget.

## Agent access (MCP)

Agents such as Claude Code or Codex can use the sessions you have open in Netaira, under Netaira's guard, approval cards and audit log. They speak the Model Context Protocol to a server Netaira runs on this computer only.

![Agent access in Settings](img/agent-access-settings.png)

1. In **Settings › Assistant › Agent access**, turn **Agent access** on and confirm.
2. Press **Copy Claude Code command** (or **Copy MCP JSON** for another client) and paste it where the client takes it. The line holds a new token. Netaira keeps only a fingerprint of it, so copying again makes a new token and the old one stops working. **Revoke token** cuts every agent off.
3. The status bar shows **Agents** while the server listens.

An agent can:
- **list the sessions you have open and connected**, with device names masked as they are for Aira;
- **run show commands** on them, through the guard. A change, a disruptive command or a blocked command is refused, as it is for Aira;
- **propose a change.** The card appears in the Assistant panel and the agent waits for your decision. After you approve, Netaira arms the safety net, applies the lines, runs the agent's checks and leaves **Confirm** and **Roll back** to you. If the agent stops waiting, the card closes.

An agent cannot open connections, approve, confirm or roll back. Read-only mode and the Production tag apply to it. Its steps show in the session's Assistant thread, and the audit log records them with source `mcp`. Only one thing works on a session at a time: while Aira works there, the agent gets a "busy" answer.

The server listens on 127.0.0.1 only (port 47917 unless you change it). It refuses requests without the token and requests from web pages, and answers at most 60 calls a minute.

What an agent reads goes to its own model, so it never appears under **What left this machine**. A team policy that limits providers, keeps the assistant on this machine or requires that log keeps agent access off. So does `disableMcpServer`; see [team policy](team-policy.md).

## What left this machine

When request logging is enabled, Netaira records the masked request body for direct APIs and Ollama. An attached image is stored as a placeholder with its type, size and SHA-256, never as the image. The ChatGPT and Copilot entries show the input handed to the official client. Each entry includes the system prompt, the conversation and the tool results, with the provider, model, destination, tokens, time, session and run id. Headers and the API key are never recorded.

Open it from the arrow icon in the panel, Settings › Assistant, or the palette (**What left this machine**). Search it and export it as JSON Lines (the export file is owner-only and is itself audited). Searching payloads needs the vault unlocked.

![What left this machine](img/egress-log.png)

The log is encrypted with the vault's key and keeps at most 5,000 requests or 64 MB, removing the oldest first. It is on by default. You can turn it off, unless a team policy requires it; then a request that cannot be recorded is not sent. Connection tests appear as `check` rows. The health check and model discovery send no prompt and are not recorded.
