# Vendor / controller APIs for Netaira: research note

Date: 2026-12-05. Scope: whether vendor controller and device APIs could help Netaira
(desktop, live, ad hoc, per-engineer), without becoming an estate-wide system
(estate inventory, polling, backups, compliance, persisted topology, approval-gated runs).

How to read the source tags:
- **[doc]**: I fetched and read the vendor page.
- **[search]**: taken from a search-result summary or a community/forum post, not read in full.
- **[?]**: unverified. Either it comes from memory or the sources disagree. Check it before building on it.

Credentials for public sandboxes are linked, not copied.

---

## 0. TL;DR

- **Best value per effort:** a read-only "controller question" tool for the AI, plus a manual
  "Ask controller" palette. Start with **FortiOS monitor API**, then **Catalyst Center** (Path Trace, client
  detail, device by IP), then **APIC** (endpoint lookup, faults). Each is one HTTPS GET, or a
  POST-then-poll, against a box the engineer already has credentials for, and the result is
  structured JSON instead of screen-scraped text.
- **Meraki** is the only case where the API is the *only* way in, because there is no CLI. Its
  Live Tools endpoints (ARP, MAC table, routing table, ping, cable test) are close to a
  terminal session for cloud-managed gear.
- **On-box JSON APIs** (Arista eAPI, NX-API) add little. **Netaira already uses JSON over SSH.**
  `packages/cli-model/src/profiles.ts` defines `structured` suffixes for NX-OS and EOS (`| json`) and for Junos
  (`| display json`), and the guard's pipe allow-lists include `json`. HTTPS eAPI/NX-API would
  only duplicate this. The remaining work is coverage (more `structured:` entries), not a new transport.
- **Things to avoid:** controller-wide device sync, issue feeds, any polling, and
  Catalyst Center Command Runner used as a "run on N devices" fan-out. That fan-out is estate-wide collection, which is out of scope.
- **Risk to design around:** one controller token covers the whole estate. Use read-only roles,
  keep the token in the OS keychain, run every controller call through the guard, and treat API
  payloads as untrusted text for the AI.

---

## 1. Cisco ACI: APIC REST API

### 1.1 Auth
- **Login:** `POST /api/aaaLogin.json` with `{"aaaUser":{"attributes":{"name":..,"pwd":..}}}`.
  The token comes back both as a cookie and as a `token` attribute. Later requests send cookie
  `APIC-cookie=<token>`. For multiple login domains, the username is written `apic:<domain>\<user>`.
  `aaaListDomains` can be called without login. [doc]
  ([APIC REST API config guide, "Using the REST API"](https://www.cisco.com/c/en/us/td/docs/dcn/aci/apic/all/apic-rest-api-configuration-guide/cisco-apic-rest-api-configuration-guide-42x-and-later/m_using_the_rest_api.html))
- **Session timeout:** 600 s by default. The login response carries `refreshTimeoutSeconds`.
  `aaaRefresh` is a GET with no body, or a POST with the login body, sent inside the window. It
  returns a **new** token every time. `aaaLogout` is a POST with the user name. [doc] (same page)
- **Optional challenge token:** login with `?gui-token-request=yes`, then send the
  `APIC-challenge` header or the `challenge` URI param. [doc] (same page)
- **Signature-based auth:**
  - You attach an X.509 cert to the local user, and each request is signed with the private key.
    The signature travels in cookie `APIC-Request-Signature` [search], with certificate DN, algorithm and
    fingerprint cookies alongside it (`APIC-Certificate-DN/-Algorithm/-Fingerprint` [?]). No session is involved.
    ([community Postman guide](https://community.cisco.com/t5/data-center-documents/cisco-apic-signature-based-transactions-rest-api-using-postman/m-p/3388216),
    [403 text naming APIC-Request-Signature](https://community.cisco.com/t5/controllers/not-able-to-access-apic-rest-apis-with-web-token/m-p/3462770)).
    The official guide section I read does not cover it.
  - Community reports say this bypasses the aaaLogin rate limit.
    [search] ([aci_rest thread](https://community.cisco.com/t5/controllers/help-aci-rest-ansible-module-and-token-apic-cookie/m-p/4289180/highlight/true))
  - For Netaira, password plus refresh is enough for an interactive desktop session. Signature auth
    adds cert management for little gain. Skip it in v1.

### 1.2 Query model [doc]
Same guide as 1.1.
- **URL forms:** `https://apic/api/mo/<dn>.json` for one object, and `https://apic/api/class/<class>.json` for every
  instance of a class. `/api/node/...` is an alias. The suffix picks JSON or XML; Accept headers are ignored.
- **Options:**
  - `query-target=self|children|subtree`
  - `target-subtree-class`
  - `query-target-filter`
  - `rsp-subtree=no|children|full`
  - `rsp-subtree-class`, `rsp-subtree-filter`, `rsp-subtree-include` (e.g. `faults`, `health`, `required`)
  - `rsp-prop-include`
  - `order-by`
  - `page`, `page-size` (0-based)
  - `time-range` (log records only)
- **Filter operators:** `eq ne lt gt le ge bw not and or xor wcard anybit allbits ...`. At most 20 expressions per scoping filter.
- **Limits:**
  - Results over 100,000 objects return a "too big" error.
  - Requests time out after **90 s**, and Cisco advises 3–5 retries and tighter filters.
  - POST bodies are limited to 1 MB.
  - Request throttling can be configured on the APIC (`throttle 1-100` req/s).
  - Subscriptions (websocket) must be refreshed every 60 s. That is irrelevant here because we don't subscribe.

### 1.3 Read-only queries that help mid-incident
| Question | Query | Confidence |
|---|---|---|
| Where is IP x? (leaf, port, EPG, tenant) | `/api/class/fvCEp.json?rsp-subtree=full&query-target=children&query-target-filter=eq(fvIp.addr,"x")`. Older form `eq(fvCEp.ip,"x")` fails on 5.2(5e), so filter on `fvIp.addr`. Same idea for MAC: `eq(fvCEp.mac,"AA:BB:..")`. | [search] ([thread](https://community.cisco.com/t5/application-centric-infrastructure/construct-api-query-to-find-specific-ip-endpoint/m-p/5038543/highlight/true)). Exact form varies by release; test on the sandbox. |
| Active faults (scoped or fabric) | `/api/class/faultInst.json?query-target-filter=and(ne(faultInst.severity,"cleared"),...)&order-by=faultInst.created\|desc&page-size=50`. For one object: `/api/mo/<dn>.json?rsp-subtree-include=faults,no-scoped,subtree`. Fault history: `rsp-subtree-include=fault-records`. | class name [search] ([port-track TN](https://www.cisco.com/c/en/us/support/docs/switches/application-centric-infrastructure-virtual-edge/226057-troubleshoot-aci-fabric-port-track.pdf)); options [doc] |
| Health of a tenant / node | `/api/class/fvTenant.json?rsp-subtree-include=health` and `/api/class/topSystem.json?rsp-subtree-include=health,required` | [search] ([site24x7 KB](https://support.site24x7.com/portal/en/kb/articles/api-used-for-cisco-aci-monitoring)) |
| Interfaces not up | `ethpmPhysIf` filtered on `operSt` (plus `l1PhysIf` for admin state). Parent and child attributes can't be filtered in one query. | [search] ([thread](https://community.cisco.com/t5/application-centric-infrastructure/how-to-check-the-down-status-of-all-leaf-interfaces-in-apic/m-p/5164289)) |
| Contracts / zoning rules between EPGs | `actrlRule` on the leaf (equivalent of `show zoning-rule`) | class name [?]; not confirmed in any source I read |
| Endpoint move history ("EP Tracker") | The GUI EP Tracker exists. I did not find a documented REST class for its history. The Enhanced Endpoint Tracker app is a separate app with its own API. | [?] ([EnhancedEPTracker docs](https://aci-enhancedendpointtracker.readthedocs.io/en/latest/usage.html)) |

### 1.4 Read-only roles
- **Visore:** the official guide notes Visore works with a read-only account. [doc]
- **Typical "auditor" user:** security domain `all` + role `read-all` with read privilege. Forum reports
  say some REST/interface-stat reads and leaf SSH also need role `admin` **with readPriv**.
  Domain `all` exposes every tenant. [search]
  ([thread 1](https://community.cisco.com/t5/application-centric-infrastructure/cisco-aci-read-access-to-rest-apis-using-non-admin-user/m-p/4034818),
  [thread 2](https://community.cisco.com/t5/application-centric-infrastructure/how-can-i-allow-read-only-user-to-ssh-into-aci-leafs-and-spine/td-p/3822053)).
  Check this against the APIC Security Config Guide for the target release. [?]

### 1.5 CLI vs API in ACI (what a terminal app should care about)
- **APIC CLI:** the APIC has an SSH CLI with an NX-OS-style command set (`show endpoints ip <x>`,
  `show faults leaf <id>`) and `moquery` (`moquery -c faultInst -f '...'`).
  [search] ([Cisco Live lab](https://aci-lab.ciscolive.com/lab/pod5/aci/aci-trouble),
  [baseline-health TN](https://www.cisco.com/c/en/us/support/docs/cloud-systems-management/application-policy-infrastructure-controller-apic/225960-troubleshoot-aci-switch-baseline-health.pdf))
- **Leaf CLI:** leafs run an NX-OS-like CLI over SSH (`show system internal epm endpoint ip <x>`,
  `show zoning-rule`, `show interface`). [search]
  ([ACI troubleshooting lab](https://aci-troubleshooting-lab.readthedocs.io/en/latest/ep-learning.html))
- **Verdict:** an engineer in Netaira can already SSH to the APIC and run `moquery`/`show endpoints`.
  The API adds JSON (no text parser), filtering on the server, and the AI can ask "where is
  10.1.2.3" without knowing which leaf to SSH to. That is real, but smaller than for Catalyst
  Center, where the controller computes things (path trace) that no single device CLI can.
  **The cheapest ACI win is a parser pack for APIC `show endpoints`/`moquery` output plus leaf
  `show system internal epm endpoint`**. The REST tool comes second.

---

## 2. Cisco Catalyst Center (ex-DNA Center) Intent API

### 2.1 Auth and versions
- **Token:** `POST /dna/system/api/v1/auth/token` with HTTP Basic auth returns `{"Token": "..."}`. Send it as
  header `X-Auth-Token` on later requests. Path prefixes are `/dna/intent/api/`, `/dna/data/api/` and `/dna/system/api/`. [doc]
  ([Getting Started](https://developer.cisco.com/docs/catalyst-center/getting-started/))
- **Token lifetime:** not stated on the page. Commonly 1 h. [?]
- **TLS:** Cisco's own guides tell you to disable TLS verification for self-signed certificates in labs. [doc]
- **API releases:** **3.1.6 (2025-12-18)**, 3.1.5, 2.3.7.10, 3.1.3, 2.3.7.9, 2.3.7.6, ... So "2.3.x" is
  no longer current; field deployments are a mix of 2.3.7.x and 3.1.x. [doc]
  ([API changelog](https://developer.cisco.com/docs/catalyst-center/api-changelog/))
- **Changelog notes:**
  - The new `/dna/data/api/v1/clients` family arrived in 2.3.7.6.
  - The v1 role endpoints are sunset in 3.1.5.
  - `GET /dna/intent/api/v1/network-device-config` is deprecated in 3.1.3. [doc] (same page)

### 2.2 Endpoints useful mid-incident
| Need | Call | Notes |
|---|---|---|
| **Path trace A→B** | `POST /dna/intent/api/v1/flow-analysis` with `{sourceIP, destIP, protocol?, sourcePort? [?], destPort? [?], inclusions:["INTERFACE-STATS","DEVICE-STATS","ACL-TRACE","QOS-STATS"]}` returns `response.flowAnalysisId`. Then `GET /dna/intent/api/v1/flow-analysis/{id}` until done, and `DELETE` it afterwards. | Asynchronous. Cisco's sample just sleeps 10 s; poll properly. ACL-TRACE answers "which ACL drops this". [doc] ([Path Trace guide 2.3.7.4](https://developer.cisco.com/docs/catalyst-center/2-3-7-4/path-trace/)) |
| **Where is this client** (by MAC) | `GET /dna/intent/api/v1/client-detail?macAddress=..&timestamp=<epoch ms>` returns the connected device, port/AP, VLAN, health and onboarding. | `timestamp` is optional (defaults to now). Traffic stats cover the 5-minute window ending at the timestamp. [search] ([API ref](https://developer.cisco.com/docs/catalyst-center/get-client-detail/), [thread](https://community.cisco.com/t5/controllers/a-question-about-catalyst-center-api-get-client-detail/m-p/5268368)) |
| Client by IP / filtered list | `GET /dna/data/api/v1/clients?...` (2.3.7.6+) | Added in 2.3.7.6 [doc]. IP filter parameter name not confirmed [?]. One report of `clients/query` returning nothing for MAC: [thread](https://community.cisco.com/t5/controllers/cisco-dnac-dna-data-api-v1-clients-query-no-results-for/m-p/5253146) [search]. |
| Device by management IP | `GET /dna/intent/api/v1/network-device/ip-address/{ip}` and `GET /dna/intent/api/v1/network-device?managementIpAddress=..&hostname=..` | [search] ([API quickstart](https://developer.cisco.com/docs/dna-center/api-quick-start/)); list endpoint [doc] (Path Trace guide) |
| **Command Runner** (show commands via controller) | `POST /dna/intent/api/v1/network-device-poller/cli/read-request` with `{commands:[..], deviceUuids:[..], timeout}` returns `taskId`. Then `GET /dna/intent/api/v1/task/{taskId}`, where `progress` is a JSON string holding `fileId`. Then `GET /dna/intent/api/v1/file/{fileId}`, which gives one entry per device with `commandResponses.{SUCCESS,FAILURE,BLACKLISTED}`. Allowed keywords: `GET .../cli/legit-reads`. | "Command runner supports Read-only commands and not configuration ones." [doc] ([Command Runner guide](https://developer.cisco.com/docs/catalyst-center/command-runner/)) |
| Assurance issues for a device | `GET /dna/data/api/v1/assuranceIssues?...`, `GET /dna/data/api/v1/assuranceIssues/{id}` (details and suggested actions) | Paths confirmed in SDK source for 2.3.7.9 [doc] ([SDK issues module](https://catalystcentersdk.readthedocs.io/en/latest/_modules/catalystcentersdk/api/v2_3_7_9/issues.html)). Legacy `GET /dna/intent/api/v1/issues` on older releases [?]. |
| One-shot device import | `GET /dna/intent/api/v1/network-device`, which returns hostname, managementIpAddress, platformId (family, softwareType, paging [?]) | Endpoint [doc] (Path Trace and Command Runner guides use it); field list [search] ([get device list](https://developer.cisco.com/docs/catalyst-center/get-device-list/)) |

### 2.3 Roles and limits
- **Default roles:** `SUPER-ADMIN-ROLE`, `NETWORK-ADMIN-ROLE` and `OBSERVER-ROLE` (view-only; "cannot access any
  functions that configure or control"). [search] ([manual mirror](https://manuals.plus/cisco/catalyst-center-manual))
- **API access may need a custom role:** a community answer says API use needs super-admin or a custom role with API access. [search]
  ([thread](https://community.cisco.com/t5/cisco-catalyst-center/dnac-user-role-for-api-site-operations/td-p/4730616))
- **Open question: can Observer run Path Trace or Command Runner?** Both are POSTs that create
  tasks. I found no source saying Observer can call them. If it can't, "use a read-only
  account" is not enough, and the engineer needs a custom role (Assurance read, plus Path Trace,
  plus Command Runner). That role must not include Provision or Design write. [?] **Test this on the sandbox first.**
- **Observer RBAC CVE:** CVE-2025-20346 was an RBAC flaw where an **Observer** account could modify
  admin-only policy config. So "read-only role" is a control, not a guarantee. [search]
  ([CVE record](https://cve.circl.lu/vuln/fkie_cve-2025-20346))
- **Rate limits:** Cisco documents no official figure. 429 bodies seen in the field show per-API
  budgets, e.g. Get Client Detail at 100/min, and older reports of 5/min on client health. Handle 429 with backoff. [search]
  ([thread](https://community.cisco.com/t5/controllers/rate-limit-exceeded-dna-center-api/m-p/5022553),
  [thread](https://community.cisco.com/t5/cisco-catalyst-center/dnac-api-limits/td-p/5132437))

### 2.4 Why this one matters for a terminal app
Path Trace and client-detail are computed by the controller from estate-wide state. No
single `show` command on one device answers "which hop drops 10.1.1.5 → 10.9.9.9:443" or
"which switch port is this MAC on, across 400 switches". This is the strongest "ask the
controller" case. It stays per-engineer and ad hoc: Netaira asks one question during one
investigation and stores nothing.

---

## 3. Fortinet FortiOS REST API

### 3.1 Auth and setup
- **API user:** `config system api-user` → `edit <name>` → `set accprofile <profile>`, `set vdom <vdom>`, and
  `config trusthost` entries (IPv4/IPv6; `0.0.0.0/0` is **not** allowed). The token comes from
  `execute api-user generate-key <name>`. It is **shown once**. [doc]
  ([REST API administrator, 7.4.0](https://docs.fortinet.com/document/fortigate/7.4.0/administration-guide/399023))
- **Who and which profile:** only a `super_admin` can create one. Fortinet recommends least privilege and suggests
  `super_admin_readonly` or a custom profile for read-only use. [doc] (same page)
- **Before 7.4.1:** an API user's trusthost also had to match a system admin's trusthost. That requirement was dropped from 7.4.1. [search]
  ([KB](https://community.fortinet.com/fortigate-3/technical-tip-system-admin-s-trusthost-setting-takes-precedence-over-system-api-user-s-trusthost-98727))
- **Using the token:** send header `Authorization: Bearer <token>`. A URL parameter (`access_token=`) still
  works, but Fortinet "strongly recommends" the header and asks apps to migrate off the URL form. [doc]
  ([Using APIs, 7.4.6](https://docs.fortinet.com/document/fortigate/7.4.6/administration-guide/940602))
- **Hardening and transport:**
  - Optional hardening: trusted hosts, a CORS allow-origin (don't use `*`), and a **PKI group**, which requires a client cert *and*
    the token.
  - HTTPS only.
  - Fortinet's own curl examples use `--insecure`, because the default cert is self-signed. [doc] (same page)
- **Full endpoint reference:** lives on **FNDN (Fortinet Developer Network), which requires a
  subscription**. That makes the endpoint list harder to verify publicly. [doc] (same page)

### 3.2 CMDB vs monitor vs log
- **The three trees:**
  - `/api/v2/cmdb/...` is configuration objects (GET/POST/PUT/DELETE).
  - `/api/v2/monitor/...` is runtime state and actions.
  - `/api/v2/log/{memory|disk|fortianalyzer?}/...` is logs. [doc]/[search]
- **Common params:** `vdom=<name>` (default `root`), `format=a|b` (field selection), `filter=field==value` (also `=@`
  contains), `start`/`count`/`rows`. Filtering and paging on monitor arrived in 6.4.2. [doc]/[search]
  ([Using APIs](https://docs.fortinet.com/document/fortigate/7.4.6/administration-guide/940602),
  [Ansible monitor_fact](https://docs.ansible.com/ansible/latest/collections/fortinet/fortios/fortios_monitor_fact_module.html))
- **Read-only:** everything below is a GET. Whether a read-only accprofile covers every monitor and log read is not confirmed [?].
  Some monitor paths are *actions* (`vpn/ipsec/tunnel_up`, `tunnel_reset_stats`, `system/config/backup`), and the
  guard must deny those.

### 3.3 Monitor endpoints for troubleshooting
Names are from the Ansible `fortios_monitor_fact` selector list [doc], mapped to paths with `_` → `/`. Parameters are noted where sourced.
| Selector / path | Use | Notes |
|---|---|---|
| `firewall/policy-lookup` | "Which policy would match src→dst?" FortiOS builds a dummy packet and asks the kernel. | Params: `srcintf`, `sourceip`, `protocol`, `dest` required; optional `sourceport`, `destport`, `icmptype`, `icmpcode`, `ipv6`, ... [search] ([hfortix ref](https://hfortix.readthedocs.io/en/stable/fortios/api-reference/monitor/firewall/policy_lookup.html)). **Top-value endpoint.** |
| `router/ipv4`, `router/lookup` | RIB dump; best route for a destination | [doc] selector names |
| `firewall/session` | Live sessions | **KB: `filter=` has no effect on firewall/session; it returns all sessions** (7.4/7.6) [search] ([KB](https://community.fortinet.com/fortigate-3/troubleshooting-tip-not-able-to-use-formatting-filter-for-firewall-session-lists-224183)). Use session-specific params or filter on the client side [?]. |
| `vpn/ipsec` | Tunnel and phase-2 state, counters | Same tree holds tunnel_up/down/reset **actions**; block them. |
| `system/ha-peer`, `system/ha-checksums` [?] | HA state and sync | `ha-peer` [doc] |
| `system/interface` | Link, speed, counters | [doc] |
| `virtual-wan/health-check` | SD-WAN SLA probes (latency, jitter, loss per member) | [doc] |
| `network/arp` | ARP table (not `system/arp`) | [doc] |
| Log search: `/api/v2/log/memory/traffic/forward?filter=srcip==..&rows=N`, `/api/v2/log/disk/event/system`, ... | "Was this flow denied in the last hour?" | ~400 rows by default; raise with `rows`. Filters include `_metadata.timestamp>=<ms>`. [search] ([KB event logs](https://community.fortinet.com/fortigate-3/technical-tip-retrieve-event-logs-using-an-api-get-request-with-specific-filters-178377), [forum](https://community.fortinet.com/support-forum-92/how-to-get-all-trafic-logs-by-rest-api-192777)) |

### 3.4 What the API gives over CLI-over-SSH
- **Structured JSON:** every result is an envelope (`results`, `vdom`, `status`, `http_status`, `matched_count`), with
  no `--More--`, no `config system console / set output standard`, and no text parsing. [doc]
- **Policy lookup:** `diagnose firewall iprope lookup` exists in the CLI, but its output is awkward. The
  API returns the matched policy id as JSON. [?] for the CLI equivalence.
- **VDOM scoping:** VDOM is a query param, with no `config vdom` / `edit` context switching that would
  change shell state under the user's feet.
- **Downside:** a second credential type (token) and a second trust path (HTTPS cert) next to SSH.

---

## 4. Other platforms (brief)

### 4.1 Cisco Meraki Dashboard API: the strongest "API is the only way" case
- **No CLI:** Meraki MX/MS/MR have no customer SSH CLI, so Netaira can do nothing for them without the API. [?] on
  "no CLI at all". There is no supported CLI; the local status page is minimal.
- **Auth:** `Authorization: Bearer <key>`. Meraki docs (per search summary) say a bad key returns 404, not 403 [?].
  My unauthenticated probe of `GET /api/v1/organizations` got **401**. Handle both. The key inherits the generating admin's
  permissions, so a "read-only key" needs a read-only admin. [search]
  ([Meraki docs](https://documentation.meraki.com/Platform_Management/Dashboard_Administration/Operate_and_Maintain/How-Tos/How_to_Use_the_Cisco_Meraki_Dashboard_API))
- **Rate limits:** **10 req/s per org** (with a burst of +10 in the first second) and **100 req/s per source IP**. A 429 comes with
  `Retry-After`. The budget is shared by every app on the org, so a desktop tool competes with the
  customer's other integrations. [doc] ([rate limit](https://developer.cisco.com/meraki/api-v1/rate-limit/))
- **Live Tools** match what an engineer does in a terminal. API pages exist for
  ARP table, MAC table and routing table [search]
  ([ARP](https://developer.cisco.com/meraki/api-v1/get-device-live-tools-arp-table/),
  [MAC](https://developer.cisco.com/meraki/api-v1/get-device-live-tools-mac-table/),
  [routing](https://developer.cisco.com/meraki/api-v1/get-device-live-tools-routing-table/)).
  Ping, traceroute and cable test also exist as dashboard tools; their API operation names are not confirmed [?].
  These are create-job-then-poll calls.

### 4.2 Palo Alto PAN-OS XML API
- **API key:** `type=keygen` with admin credentials. Send the key as header `X-PAN-KEY` (preferred) or `key=` param.
  [search] ([Get your API key](https://docs.paloaltonetworks.com/pan-os/10-0/pan-os-panorama-api/get-started-with-the-pan-os-xml-api/get-your-api-key),
  [Explore the XML API](https://docs.paloaltonetworks.com/ngfw/api/getting-started/explore-xmlapi))
- **Operational commands:** `type=op&cmd=<show><system><info/></system></show>`. Any CLI op command maps to an XML
  tree. `debug cli on` in the PAN-OS CLI shows the XML; the on-box `/api` browser also helps.
  `show routing route` → `<show><routing><route/></routing></show>` by pattern [?].
- **TLS:** the cert is self-signed by default. [search]
- **Read-only:** admin role profiles can restrict XML API access, including op-only. [?]
- **Fit:** "test security-policy-match" via op is the Palo Alto equivalent of FortiOS policy-lookup [?].

### 4.3 Arista eAPI and Cisco NX-API: JSON show output from the device itself
- **eAPI:**
  - JSON-RPC 2.0, `POST https://<sw>/command-api`, method `runCmds` with `{version:1, cmds:[...], format:"json"}`.
  - Browsable docs at `/eapi`.
  - Can also run over SSH.
  - Enabled with `management api http-commands` → `no shutdown` [?].
  - [search] ([Arista eAPI whitepaper](https://arista.com/assets/data/pdf/Whitepapers/Arista_eAPI_FINAL.pdf))
- **NX-API CLI:**
  - Enabled with `feature nxapi`.
  - `POST /ins` with `{"ins_api":{"type":"cli_show","input":"show ...","output_format":"json"}}`.
  - Cisco publishes per-command JSON schemas.
  - [search] ([Working with NX-API CLI](https://developer.cisco.com/docs/nx-os/working-with-nx-api-cli/),
    [N9K NX-API CLI ref](https://developer.cisco.com/docs/cisco-nexus-9000-series-nx-api-cli-reference/latest/version-commands))
- **SSH shortcut:** on NX-OS, `show ... | json` works over plain SSH. It is an XML-to-JSON conversion and is sometimes awkward.
  [search] ([ipspace.net](https://blog.ipspace.net/2021/01/xml-json-cisco-nexus/))
  **Netaira already does this.** `packages/cli-model/src/profiles.ts` gives NX-OS and EOS
  `structured: { suffix: '| json' }`, with per-fact `structured` commands (interfaces, vlans, vrfs, bgp, ...),
  and `json` is in their guard pipe allow-lists. eAPI/NX-API over HTTPS would add a second credential for
  the same data. Not worth it.

### 4.4 IOS-XE RESTCONF / NETCONF
- **Enable:** `restconf` plus `ip http secure-server`. The user typically needs priv 15. YANG oper models (e.g.
  `Cisco-IOS-XE-interfaces-oper`) give structured state. Model coverage varies by release and platform. [search]
  ([DevNet RESTCONF guide](https://developer.cisco.com/site/odp/documents/user-guide-restconf/),
  [NetworkLessons](https://notes.networklessons.com/security-aaa-for-restconf))
- **Fit:** low. It is often disabled in production, needs priv 15, and the YANG paths are verbose. IOS-XE
  has no `| json`, so text parsing (already in Netaira) remains the practical path.

### 4.5 Juniper Junos
- **`| display json`:** works on operational commands in the CLI (e.g. `show chassis hardware | display json`), and
  compact JSON is available. Some legacy commands that just dump shell output don't support it. [search]
  ([Juniper: Map command output to JSON](https://www.juniper.net/documentation/us/en/software/junos/junos-xml-protocol/topics/task/junos-xml-protocol-command-output-mapping-to-json.html))
- **Fit:** already used. The Junos profile in `packages/cli-model/src/profiles.ts` has `structured: { suffix: '| display json' }`.

---

## 5. Test environments (probed 2026-12-05 18:57 UTC)

| Target | Where | Status today | Credentials |
|---|---|---|---|
| **APIC (ACI Simulator, always-on)** | `https://sandboxapicdc.cisco.com`. Catalog via [ACI Sandboxes](https://developer.cisco.com/docs/aci/sandbox). There is also a reservable ACI Simulator (up to 5 days) and an NDO sandbox. | `GET /api/aaaListDomains.json` → **HTTP 200** (reachable). History of outages and abuse; no SLA. [search] ([thread](https://community.cisco.com/t5/devnet-sandbox/aci-simulator-always-on/m-p/5352860)) | Published on the DevNet sandbox page, but they rotate often and users get forced password-change prompts. Read them from the catalog, not from forum posts. [search] |
| **Catalyst Center always-on** (re-checked 2026-12-05 19:30 UTC: `/dna/data/api/v1/clients` answers, so the release is newer than the 2.3.3.6 the docs list; Path Trace POST works for `devnetuser`) | `https://sandboxdnac.cisco.com` (**2.3.3.6**, read-only); reservable **2.3.7.9** sandbox. [doc] ([Catalyst Center sandboxes](https://developer.cisco.com/docs/catalyst-center/sandboxes/)) | `/` → **200**; `/dna/system/api/v1/auth/token` GET → 405 (expected; it needs POST). Users report occasional login failures from shared-password resets. [search] ([thread](https://community.cisco.com/t5/devnet-sandbox/catalyst-center-always-on/m-p/5350839)) | Published (a `devnetuser` account) in Cisco staff forum replies. The docs page lists none, and the catalog link redirects. Described as read-only, so **whether it accepts the `flow-analysis` / `read-request` POSTs is unknown [?]**. The fallback is the reservable 2.3.7.9. Note that **2.3.3.6 predates the `/dna/data/api/v1/clients` and `assuranceIssues` APIs**, so test those on the reservable 2.3.7.9. |
| **Meraki always-on** | `https://api.meraki.com/api/v1` with the DevNet "demo read-only" key; org "DevNet Sandbox". | `GET /organizations` without a key → 401 (API up). The key itself is not tested. | Published on developer.cisco.com/meraki. Users can regenerate it, so it sometimes breaks. GET only. [search] ([thread](https://community.cisco.com/t5/devnet-sandbox/wrong-api-key-in-sandbox-for-meraki-dashboard/m-p/4500222)) |
| **FortiGate VM** | Permanent trial license (FortiOS ≥ 7.2.1). One per FortiCare account. Doesn't expire. Max 1 vCPU / 2 GB. Low encryption only, with an exception for GUI management (7.2.7+/7.4.6 docs). Max 3 interfaces/policies/routes. No FortiGuard. [search] ([7.4.6 admin guide](https://docs.fortinet.com/document/fortigate/7.4.6/administration-guide/441460)) | Runs locally (KVM/VMware/Hyper-V). | Self-provisioned. **Unclear whether the REST API on the trial negotiates a modern TLS cipher**; older docs said "no HTTPS admin access". Test this before promising FortiOS CI coverage. [?] |
| **DevNet catalog links** | `devnetsandbox.cisco.com/DevNet/catalog/...` now **301 → `https://developer.cisco.com/sandbox`**. Doc pages carry stale links. | | |
| **Palo Alto** | VM-Series needs a license/eval through PANW. No public always-on API sandbox known [?]. | | |
| **Arista** | cEOS-lab / vEOS-lab images are free with an Arista account, so eAPI runs in containerlab [?]. | | |
| **NX-OS** | DevNet "Open NX-OS" / Nexus 9000v sandboxes, plus the NX-API developer sandbox UI on-box [?]. | | |

**Practical plan for testing without hardware:**
1. Record real responses from the sandboxes once as fixtures.
2. Run unit tests against those fixtures, using the same pattern as `packages/importers` (NetBox, injectable `fetch`).
3. Extend `packages/simulator` with a tiny HTTPS mock for each controller, serving the recorded JSON, so the e2e suite never depends on DevNet uptime.

---

## 6. Security considerations

1. **Blast radius:** a Catalyst Center, APIC or Meraki credential is an *estate* credential. Even read-only,
   it can enumerate every device, client, MAC and IP. Command Runner can run show
   commands on every managed device from a single token. That is a much bigger secret than one
   device's SSH password.
   - Store it in the OS keychain only (Electron `safeStorage` or equivalent). I did not check how Netaira stores SSH secrets today; match that.
   - Never put it in session export files, AI context, logs or crash reports.
   - Redact `X-Auth-Token`, `APIC-cookie`, `Authorization` and `X-PAN-KEY` in any debug capture. Extend `packages/guard/src/redact.ts`.
2. **Read-only by design, enforced locally:**
   - Ask for read-only roles: ACI `read-all`, Catalyst Center Observer or a custom read role, FortiOS
     `super_admin_readonly` or a custom profile, a Meraki read-only admin.
   - **Also enforce it in Netaira's guard.** Allowlist HTTP method + path per vendor:
     - GET only, except Catalyst Center `flow-analysis` and `cli/read-request`, which are POSTs.
     - Deny FortiOS monitor action paths (`tunnel_up/down/reset`, `config/backup`, `restart`, `shutdown`).
   - Reason: roles get misconfigured, and CVE-2025-20346 shows an "Observer" can be over-privileged.
3. **TLS:**
   - Controllers and firewalls ship self-signed certificates, and every vendor guide says `--insecure`.
   - Don't silently skip verification. Use trust-on-first-use with an SPKI pin per host (the same mental model as SSH
     host keys, which Netaira users already understand), and show the fingerprint on first connect and on change.
   - Optionally import a corporate CA.
4. **Token lifecycle:**
   - APIC tokens are 10-minute rolling and rotate on every refresh.
   - Catalyst Center tokens are short-lived [?].
   - FortiOS and Meraki keys are long-lived static bearer tokens. Prefer the FortiOS trusthost and PKI options.
   - Netaira should never auto-refresh in the background after the investigation tab closes. That keeps the product ad hoc, not polling.
5. **Prompt injection from API data:**
   - Hostnames, interface descriptions, EPG names, client hostnames, Meraki
     network names, Fortinet policy comments and Catalyst Center issue text are all attacker-influenced
     strings (DHCP hostnames come from end users).
   - Feed them to the AI as quoted, delimited data, never as instructions. Apply the same treatment as device CLI output (not re-checked for this note).
   - Cap response sizes. APIC can return up to 100k objects; truncate and summarise.
   - Never let API text trigger a write. Proposed changes still go through the existing review flow.
6. **Rate limits are shared:** Meraki's org budget and APIC throttling are shared with the customer's
   production integrations. A chatty AI loop could cause 429s for their NMS. Netaira needs per-controller
   client-side limits (e.g. ≤1 req/s, with a hard cap per AI turn).
7. **Trusthost / source IP:** a FortiOS API user with trusthost set will fail from a laptop on VPN with a
   different IP. Show a clear error instead of retry noise.

---

## 7. Fit for Netaira: ranked

Scoring is 1–5, higher is better. Value = to an engineer mid-incident. Boundary = fit with the desktop/live/ad hoc rule.
Cost = 5 means cheap. Testability = 5 means no hardware needed.

| # | Feature | Value | Boundary | Cost | Testability | Verdict |
|---|---|---|---|---|---|---|
| 1 | **JSON-over-SSH**: `\| json` (NX-OS/EOS), `\| display json` (Junos) | 3 | 5 | 5 | 5 | **Already shipped** (`cli-model` `structured` suffixes plus guard pipe allow-lists). Only extend `structured:` coverage as parsers need it. Not a new feature; listed so nobody builds eAPI/NX-API for it. |
| 2 | **FortiOS read-only API tool**: policy-lookup, route lookup, ipsec status, SD-WAN health-check, interface, ARP, log search (bounded rows) | 5 | 5 | 4 | 3 (FortiGate VM trial; TLS caveat; FNDN paywall) | **Do.** Policy-lookup + log search answer "why is this flow dropped" faster than any CLI dance. One device, one token, firmly per-engineer. |
| 3 | **Catalyst Center Path Trace + client-detail + device-by-IP** as AI tools and a palette action ("trace 10.1.1.5 → 10.9.9.9:443") | 5 | 4 | 3 (async polling, role question) | 3 (always-on 2.3.3.6 is read-only; POST acceptance unknown [?]; reservable 2.3.7.9 as fallback) | **Do, after FortiOS.** Unique value: the controller computes cross-device answers no terminal can. Present results as a transient card in the investigation; never persist them. |
| 4 | **APIC endpoint lookup + scoped faults/health** ("where is 10.1.2.3 / which faults on this EPG/leaf now") | 4 | 5 | 4 (cookie auth, simple GETs) | 4 (always-on simulator reachable today) | **Do, with item 3.** Pair it with a parser pack for APIC `show endpoints`/`moquery` and leaf `show system internal epm endpoint`. Many ACI engineers will just SSH, and Netaira should be great at that too. |
| 5 | **Meraki Live Tools + device lookup** | 4 for Meraki shops, 0 otherwise | 4 (cloud API, but per-engineer key) | 3 | 4 (sandbox with published read-only key) | **Later / demand-driven.** This is the only way Netaira can touch Meraki at all, but it is a different product surface (no terminal). Revisit if users ask. |
| 6 | **One-shot device import from Catalyst Center / APIC / Meraki** into the session list (same UX as NetBox import: user clicks, pulls once, diff, done) | 3 | 3 if one-shot; **1 if it re-syncs** | 4 (reuse `packages/importers` diff planner) | 5 (fixtures) | **Do, strictly one-shot and user-initiated.** No scheduled refresh and no "keep in sync" toggle. Estate inventory is out of scope. The existing NetBox "re-sync" semantics should *not* be copied for controllers. |
| 7 | PAN-OS op-command tool (`test security-policy-match`, `show routing route`) | 4 | 5 | 3 (XML) | 2 (no free sandbox) | **Later.** The value is similar to FortiOS but harder to test, so do it after FortiOS proves the pattern. |
| 8 | Catalyst Center **Command Runner** | 2 | **2** | 3 | 3 | **Don't (as a fan-out).** Netaira already runs guarded show commands over its own SSH session. Command Runner's only extra is reaching N devices through one estate token, which is estate-wide collection, which is out of scope. Acceptable only as a fallback for exactly one device the engineer can't SSH to (jump-host gaps), capped at one device per call. |
| 9 | Assurance issues feed / ACI fault dashboard / FortiOS session tables over time | 2 | **1** | 3 | 3 | **Don't.** These are monitoring. A point query scoped to the device in the current tab ("open issues for *this* device right now") is fine as part of item 3. Anything listing estate-wide or refreshing is not. |
| 10 | RESTCONF/NETCONF on IOS-XE | 2 | 5 | 2 | 3 | **Don't.** Often disabled and needs priv 15. Text parsers already cover it. |

**Shape it as one feature, not five:**
- One "controller" connection type in the session list (vendor + URL + keychain credential + TLS pin).
- One guarded `query_controller` AI tool with a per-vendor allowlist of read paths and response-size caps.
- A palette with 4–6 canned questions per vendor.
- Everything lives only in the current investigation: no cache across restarts, no background refresh.
- It is the same mental model as "SSH to the box and ask", which keeps it on the Netaira side of the line.

**Order:** (2) FortiOS tool → (3)+(4) Catalyst Center + APIC tools, sharing the connection type →
(6) one-shot import → (5)/(7) on demand. Item (1) is already in place; extend it opportunistically.

**Open questions to resolve on the sandboxes before committing:**
- Can Observer run flow-analysis / read-request? Does the read-only always-on sandbox accept those POSTs?
- Does the FortiGate VM trial's REST API work with Node's default TLS ciphers?
- What is the exact APIC fvCEp/fvIp filter that works on 5.x/6.x?
- Is there a REST class behind EP Tracker history?
