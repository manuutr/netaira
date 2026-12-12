# Sessions

A session is a saved device: its address, protocol, platform, credentials and options. Sessions live in a tree of folders in the session sidebar.

The sidebar stays visible when you connect. **Open connections** lists your terminal tabs above the saved devices. Select a row to switch terminals or use its × to close it. Hide or show the sidebar with `Mod+B` or the title-bar button.

![The session tree](img/session-tree.png)

![The session tree in the light theme](img/session-tree-light.png)

## The tree

- **Folders** nest to any depth. Drag sessions and folders to move them; a folder can never end up inside itself.
- **Tags** are free-form lowercase labels (`core`, `prod`, `dc1`). **Tags…** edits them as chips and offers the tags already in use. The chips above the tree filter by tag.
- **Colors** mark a session with a short dash in its connection row and a marker in the tree.
- **Favorites** and **Recent** sit at the top.
- **Search** filters by name, host and tag and highlights the matches. `#prod` matches tags only.
- **Multi-select** (Ctrl/⌘-click, Shift-click) opens **bulk edit**, and the context menu works on the whole selection: run on, send to, back up, investigate across devices.
- **Rename** inline with F2; **duplicate** from the context menu.
- The tree is a single Tab stop: arrow keys move, Enter connects, Delete deletes (with a confirmation).

Right-click a session for its menu: **Connect**, **Connect in split**, **Run a show command…**, **Edit…** and **Delete…**. **More** holds send to many devices, investigate across devices, back up, config history, rename, overrides, duplicate, favorite, tags and color. A folder's menu adds a new session or subfolder here, run on or send to the folder, back up the folder, schedule backups, import sessions here and overrides for the folder.

## Quick connect

Choose **Quick connect…** in the launcher or press `Mod+O` to connect without saving a session. Pick an example to fill the field and select the host or serial path for editing. Choosing an example leaves the connection closed until you press Enter in the field.

Use ↑ and ↓ to browse saved sessions, recent endpoints and examples. Enter opens a saved session directly. For a recent endpoint, Enter fills the address so you can review it first.

| Form | Example |
| --- | --- |
| `user@host:port` | `admin@10.0.0.1:2222` |
| `ssh://` | `ssh://admin@core-sw1` |
| `telnet://` | `telnet://10.0.0.1` |
| `raw://` | `raw://console-server:7001` |
| `serial://` | `serial:///dev/ttyUSB0?baud=115200` |

![Quick connect](img/quick-connect.png)

A broken address such as `admin@10.1.1.` is refused before connecting, and saved sessions and recent endpoints that start with what you type are listed below. The platform starts as Auto-detect. **Save as session** in the tab menu keeps it.

**Go to session or host…** (`Mod+P`) is the switcher: type part of a name or host to jump to an open tab or connect to a saved session.

The **+** in the title bar starts something new: a session, quick connect, a serial console, a fleet investigation, a packet capture, a saved layout or the workspace chat, each with its shortcut. **Customize this menu…** at its end reorders and hides items; a hidden item stays in the command palette. The order is kept on this machine.

## Import from other tools

**Import sessions…** (palette, the first-run steps, or Settings › Sync & export) reads:

- **SecureCRT**: a sessions folder or an XML export;
- **MobaXterm**: an `.mxtsessions` or `.mobaconf` export, or the bookmarks in `MobaXterm.ini`;
- **PuTTY**: a `.reg` export of its sessions;
- **ssh_config**: your OpenSSH config. `Host` entries become sessions and `ProxyJump` becomes a jump host chain; port forwards are kept in the notes only;
- **CSV**: one row per device. Headers are matched loosely: `ip`, `host`, `hostname` or `address` for the address; `name`, `device` or `label` for the name; `port`, `protocol`, `username`, `folder` (or `site`, `group`), `platform` (or `os`), `tags`, `notes`, `baud`. An address written as `host:port` or `[2001:db8::1]:port` is split into host and port; a port column, when filled, wins;
- **NetBox or Nautobot**: from the API, with a token kept in the vault.

![The import review](img/import-review.png)

The wizard shows what is **new**, what has **changed** (field by field) and what **conflicts** with an existing session, lets you set platforms in bulk, and applies everything in one transaction. Platforms the importer recognises are mapped; anything else is left on Auto-detect rather than guessed. **Passwords are never imported.**

If two imported folders contain the same session name and either could be the new location of a saved session, the preview flags both rows as conflicts. Check the folder and address before selecting either row. Selecting a conflict creates a separate session.

**Re-sync from NetBox** (or Nautobot) matches devices by ID. A replacement device with a new ID gets a separate session even if it reuses the old name. If a device loses its name or primary IP, the import skips it and keeps its saved session. Only devices missing from the source are eligible for removal, and you must tick each one to remove it.

If a fetch returns a missing or duplicate device ID, Netaira stops the import. Retry the fetch and check that the API returns a unique ID for each device across all pages.

A changed row that would send a saved password or key somewhere new (another host, port, protocol or jump chain, or a jump host that other sessions with a credential connect through) is not ticked, and says so. If you tick it, Netaira asks in a system dialog first: Cancel updates the session without its credential, or leaves the jump host as it is. So a crafted file or a changed NetBox record can't send your saved password to another host. In a `.netaira` file or folder sync, a session whose address or port forwards change loses its stored credential, and new sessions' forwards arrive switched off.

## Credential profiles and the vault

A **credential profile** is a username plus one of: a password, a private key, the SSH agent, or ask every time. Sessions point at a profile, so each linked session uses the saved password at its next sign-in. Profiles are managed in Settings › Credentials, or created inline from the session dialog's Credentials field.

After a password changes on your devices or identity provider, select **Settings › Credentials › Update saved passwords…**. Select up to 200 password profiles, review the number of linked sessions, enter the new password twice and choose **Update**. Netaira applies the whole selection together. Existing connections stay open.

Saved secrets are never sent back to the window. The dialog shows that a secret exists, never its value.

### Password from 1Password

A password profile can read its password from 1Password instead of the vault. In the profile, set **Password** to **From 1Password** and enter a secret reference such as `op://Network/core-sw admin/password` (`op://Vault/Item/field`, or `op://Vault/Item/section/field`). Copy it from the 1Password app with **Copy secret reference**. Names may contain letters, digits, spaces, `-`, `_` and `.`; for anything else, use the item's ID. **Test** reads the reference once and says only whether it worked.

Netaira runs the official 1Password CLI (`op read`) each time a session that uses the profile connects or reconnects, including background connections such as multi-device runs and backups. You need:

- 1Password CLI 2 ([install it](https://developer.1password.com/docs/cli/get-started/)), in your PATH or a usual install folder: Homebrew, `/usr/local/bin`, `/usr/bin`, WinGet, or `C:\Program Files\1Password CLI`;
- in the 1Password app, **Settings › Developer › Integrate with 1Password CLI** turned on, so 1Password asks you to approve with Touch ID, Windows Hello or your system password. A service account (`OP_SERVICE_ACCOUNT_TOKEN`) or `OP_ACCOUNT` in Netaira's environment work too.

The password goes from `op` to the device and nowhere else: it is not stored, logged, shown or kept after the connection attempt. Each read is in the audit log as **(credential from 1Password)** with the profile name and the reference. The reference itself is stored in the vault like a password: a session-only vault forgets it when Netaira quits. If 1Password is not installed, not signed in, does not find the item, or does not answer within 30 seconds, the tab stays disconnected and says which one. Fix it and choose **Reconnect**.

Saving a 1Password profile, or changing its reference, asks in a system dialog that names the reference and every session and address (with jump hosts) it would be sent to. Attaching the profile to a session at a new address asks again, naming the reference. Showing the reference needs the vault unlocked: Netaira asks you to unlock it first. Folder sync with secrets included carries the reference to your other machines; a `.netaira` file you import by hand does not (those profiles ask for the password on connect). **Update saved passwords** does not list 1Password profiles.

### The vault

One random data key encrypts every secret Netaira keeps: device passwords, private keys and passphrases, the API key, the NetBox token, the sync passphrase, saved scrollback, config backups and the egress log. The data key is protected in one of three ways (Settings › Security › Protection):

| Mode | How it unlocks |
| --- | --- |
| **OS keychain** | With your OS login: DPAPI on Windows, the macOS Keychain, libsecret or KWallet on Linux. The default where a keyring exists. |
| **Master password** | Asked at startup and after the auto-lock delay (scrypt). Works without a keyring. |
| **Session only** | The key lives in memory and every secret is forgotten when Netaira quits. |

On Linux without a keyring (common on WSL), the vault starts in session-only mode until you set a master password, and the status bar says so. Netaira never stores secrets with Electron's `basic_text` fallback.

**Auto-lock** locks the vault after 15 idle minutes by default, and when the machine sleeps or the screen locks. Locking drops the key from memory: open sessions keep running, and the next connect that needs a secret asks you to unlock. Changing the protection mode or the auto-lock needs the current master password.

## Encrypted export and folder sync

Settings › Sync & export:

- **Export** writes folders, sessions, credential profiles, portable settings and known hosts to one `.netaira` file, encrypted with a passphrase (scrypt and AES-256-GCM). Secrets are included only if you opt in. There is no recovery without the passphrase.
- **Import from a file** shows what will change before anything is written. A hand-imported file can't retarget a session that keeps its credential, attach a stored credential to a session, pre-trust host keys or change security settings.
- **Folder sync** keeps machines in step through a folder you pick: Dropbox, OneDrive, a Git checkout. Deletions travel as tombstones, so every machine converges. Symlinks are not followed and reads are size-capped.

Config backups are not part of the export; see [Productivity › Config backups](productivity.md#config-backups).

## Per-host overrides

Right-click a session › **More** › **Overrides…**, or a folder › **Overrides…** (also **Overrides for this session…** in the palette).

![The overrides dialog](img/overrides-dialog.png)

You can set: terminal theme, font, font size, line height, cursor, output highlighting, [highlight rule sets](terminal.md#your-own-highlight-rules), autocomplete, keep-alive, auto-reconnect, [paste pacing](terminal.md#copy-and-paste) (line delay, character delay, wait for the prompt), and (folders only) log to file.

- A folder's values apply to everything below it, unless a nearer folder or the session sets its own. The dialog shows where each inherited value comes from.
- Terminal settings apply to open tabs at once, paste pacing from the next paste, connection settings on the next connect.
- Overrides cannot turn off read-only mode, the egress log, budgets or anything a [team policy](team-policy.md) can lock. A session's [environment](#environment-production-staging-lab) can only make it stricter.

## Environment: Production, Staging, Lab

Set it under **Edit session › Environment**. To set it for many sessions at once, select them and use **Bulk edit**.

![The session dialog with Environment set to Production](img/environment-dialog.png)

| Environment | What it changes |
| --- | --- |
| **Production** | The session behaves as if read-only mode were on, even when it is off. Aira, snippets, Run on many devices and **Plan a change** send only show commands to it. Aira is told so, and gives you the lines to apply by hand instead of a card. The tree shows **PROD**, and the status bar shows **Production** while the session has focus. What you do yourself is not blocked: typing in the terminal, and uploading, renaming or deleting files in the Files panel. |
| **Staging**, **Lab** | Labels only. The tree shows **STG** or **LAB**, and Aira is told which environment it is working in. |

An environment only ever makes things stricter. It cannot allow changes while read-only mode is on.

The tag is read again on every send, so it applies to open tabs at once. If a change was approved before you tagged the session, Netaira refuses **Confirm** and **Roll back**, as it does in read-only mode, and says why. To finish the change, remove the tag. On Junos and EOS the device also rolls the change back by itself when its timer runs out.

Removing the Production tag asks for no confirmation, unlike turning read-only mode off. The tag is a label you set for yourself, not a lock. To lock changes for a team, use a [team policy](team-policy.md).
