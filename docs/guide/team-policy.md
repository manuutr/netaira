# Team policy

An administrator can fix Netaira's safety settings for every user of a machine with a JSON policy file. Users cannot turn these settings off; Settings shows them as **Managed by policy**, with the policy's name and an optional message. The full reference is [docs/POLICY.md](../POLICY.md).

The policy is enforced in Netaira's main process and, for blocked commands, again in the session host. A modified window or a crafted IPC call cannot get around it.

## Where Netaira looks

The file is read once at start; restart Netaira after changing it.

| OS | Path |
| --- | --- |
| Linux | `/etc/netaira/policy.json` |
| macOS | `/Library/Application Support/Netaira/policy.json` |
| Windows | `C:\ProgramData\Netaira\policy.json` (the machine's Common AppData folder, read from the registry) |

A file at the admin location always wins. Otherwise the `NETAIRA_POLICY` environment variable can name a file. Make the file writable only by administrators.

## What it can set

| Key | Effect |
| --- | --- |
| `version` | Required, `1` |
| `name`, `message` | Shown in Settings next to "Managed by policy" |
| `readOnly` | `true` locks [read-only mode](safety-and-audit.md#read-only-mode) on |
| `blockedCommands` | Extra commands to refuse, for `all` platforms or per platform. They add to the built-in deny-list and never allow anything |
| `allowedProviders` | A list of allowed provider IDs. Choose from `anthropic`, `openai`, `gemini`, `ollama`, `chatgpt`, and `copilot`. An empty list turns off the assistant. |
| `allowedOllamaEndpoints` | The Ollama servers that may be used |
| `assistantLocalOnly` | `true` keeps the assistant on each user's own machine: only Ollama at `localhost`, `127.0.0.0/8` or `::1`. Cloud providers, account clients and remote Ollama servers are refused, and the status bar shows **Local only** |
| `assistantImages` | `false` turns off image attachments in the assistant (text in an image can't be masked) |
| `personas` | `"builtin"` allows only the built-in personas, as shipped (no personas of your own, edits or imports) |
| `fleet.maxConcurrency`, `fleet.maxTokenBudget` | Caps for fleet investigations |
| `maxRunTokenBudget` | Cap for the assistant's per-question budget |
| `requireEgressLog` | The "what left this machine" log is always on, and a request that cannot be recorded is not sent |
| `disableUpdates`, `updateChannel` | Turn update checks off, or fix the channel |
| `disableCrashReports`, `crashReportDsn` | Forbid crash reports, or send them to your own server. A policy can never turn crash reports on for a user |
| `disableTftpServer`, `disableTftpReceive` | Turn the built-in [TFTP server](connections.md#tftp-server) off, or let it serve but never receive. Read-only mode does not cover it |
| `disableMcpServer` | Keep [agent access](ai-assistant.md#agent-access-mcp) (outside agents through the local MCP server) off. Policies with `assistantLocalOnly`, `allowedProviders` or `requireEgressLog` keep it off too |
| `disableMcpClient` | Turn [outside tools](ai-assistant.md#outside-tools-mcp) off: Aira calls no MCP server and no local MCP program is started |
| `allowedMcpServers`, `allowedMcpTools` | Limit outside tools to these servers (URL or full program path patterns; names never match) and these `server/tool` patterns (the server part is the user's name for it, so it binds only together with `allowedMcpServers`). `*` matches anything. With `assistantLocalOnly`, only loopback servers and programs listed by full path in `allowedMcpServers` can be used |
| `disableDocuments` | Turn off [local documents](ai-assistant.md#your-documents): none can be added, and the assistant never searches them |

A policy whose `allowedProviders` is `["ollama"]` and whose `allowedOllamaEndpoints` are all loopback addresses is local only too, without the key. Users can choose the same restriction for themselves: Settings › Assistant › **Keep the assistant on this machine**. Details in [POLICY.md › Local only](../POLICY.md#local-only).

A policy with an unknown key fails closed, so deploy one that uses `disableTftpServer` or `disableTftpReceive` only once every machine runs 1.5 or later, and one that uses `assistantImages` only once every machine runs 1.8 or later, and one that uses `personas` only once every machine runs 1.8.2 or later, and one that uses `disableMcpServer`, `disableMcpClient`, `allowedMcpServers`, `allowedMcpTools` or `disableDocuments` only once every machine runs the release after 1.8.5.

Blocked commands apply to everything Netaira sends for the user (the assistant, suggest mode, fleet workers, snippets, send to many, multi-device runs, config backups and the auto-detect probe), never to what the user types. Blocking one command that prints the configuration blocks the platform's other ways of printing it too (`show running-config`, `show startup-config`, `show configuration` …).

## Example

```json
{
  "version": 1,
  "name": "ACME NetOps",
  "message": "Questions: #netops-tools. Changes go through the change board.",
  "readOnly": true,
  "allowedProviders": ["ollama"],
  "allowedOllamaEndpoints": ["http://gpu01.lab.acme.net:11434"],
  "requireEgressLog": true
}
```

More examples, including an air-gapped setup and "no AI at all", are in [docs/POLICY.md › Examples](../POLICY.md#examples).

## Fails closed

If the file can't be read, isn't valid JSON, has an unknown or duplicate key, or a value out of range, Netaira treats the whole policy as hostile: read-only mode is locked on, every command Netaira would send for you is refused (what you type is unaffected), the assistant and fleet are off, update checks stop, crash reports can't be turned on, and a red banner names the file and the first problem. Fix the file and restart.

To check a policy, start Netaira with it in place (or with `NETAIRA_POLICY=/path/to/policy.json`) and open Settings › Assistant › Permissions and limits.
