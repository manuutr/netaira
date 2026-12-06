# Cisco APIC CLI notes

Short notes behind `packages/cli-model/src/trees/apic.ts`, the `apic` profile in `profiles-cisco.ts`, the APIC parsers in `packages/parsers/src/native.ts` and the simulator in `packages/simulator/src/vendors/apic/`. Written 2026-12-05.

**Status: preview.** Nothing here was checked on a real APIC. The DevNet always-on APIC sandbox (`sandboxapicdc.cisco.com`) answered HTTPS on 2026-12-05, but its SSH port did not (`nc -vz sandboxapicdc.cisco.com 22`: "Connection timed out"), so there are no real captures. Layouts come from Cisco documentation and community transcripts; every transcript below is synthetic (lab names, the shape of the documented output) and `[unverified]`. The captures still needed are listed in `docs/BACKLOG.md`.

## The shell

- An SSH login to an APIC lands at `apic1#`. That prompt is **bash**: the NX-OS style commands (`show …`, `moquery`, `acidiag`, `icurl`) are programs on the controller's Linux system, and the line is parsed by the shell before any of them runs. Community transcripts pipe APIC output through `grep`, `egrep`, `sed`, `awk`, `sort` and `uniq` at that prompt, and run `cd /data/techsupport` there. The `moquery` man page shows the same tools at an `admin@apic1:~>` prompt (after `bash`). `[unverified on gear]`
- So `;`, `&&`, `||`, `>`, `<`, backticks, `$( )`, `$VAR`, globs and pipes to any program are interpreted. **Netaira assumes the worst case**: the guard refuses `;`, `&`, `<`, `>`, backticks, `$(`, `${` and `?` everywhere (the shared set), and on APIC also any `$` or `\`, and, outside single quotes, double quotes and `! * [ ] { } ( ) ~ #`. Double quotes are refused because bash still expands `!` inside them, and a `'` inside them is literal. A moquery filter or a DN with brackets must be in single quotes, where bash expands nothing.
- Words are program names, so they are matched exactly: `sh version` is the Bourne shell reading a file called `version`, not `show version`. Netaira never abbreviates on APIC (`show ver` is refused too, even if the `show` program would accept it).
- Unbalanced quotes are refused (bash would wait for the rest of the line, and the next thing typed would become part of the command).
- `configure` enters the APIC configuration mode (`apic1(config)#`). Out of scope: every line there is refused.

## Prompts
- Shell: `apic1#` (the controller name). Configuration mode: `apic1(config)#`, `apic1(config-tenant)#`. After `bash`: `admin@apic1:~>`, which Netaira does not treat as a prompt (the executor never types into a raw shell).

## Pager
- The shell does not page. Some `show` commands may page through `--More--` on some releases `[unverified]`; the profile answers `--More--` and never sends a pager command.

## Errors
- Unknown program: `bash: shwo: command not found`. `show` errors: `Error: Invalid command`, `Error: Ambiguous command`, `Error: Incomplete command` `[unverified wording]`. moquery: `usage: …` and `moquery: error: …` (argparse).

```
apic1# shwo version
bash: shwo: command not found
apic1# 
```

## Pipes
- Any program can follow `|`. Netaira allows only `grep`/`egrep` (flags `-i -v -w -c -E -n -o -F -x -l`, `-A/-B/-C/-m N`, exactly one pattern: a second word would be a file to read), `head`/`tail` (a line count only; no `-f`, which never ends) and `wc` (`-l -w -c`). Quotes, `\` and `=` are refused in a pipe stage. `less`, `more`, `sort` (`-o FILE` writes), `uniq` (writes its second argument), `tee`, `awk`, `sed`, `xargs` and everything else are refused.

## moquery
- `moquery --help` (from the man page): `-h`, `-i HOST`, `-p PORT`, `-d DN`, `-c KLASS` (comma-separated classes), `-f FILTER`, `-a {config,all}`, `-o {xml,json,block,table}`, `-u USER`, `-x OPTIONS` (REST query options, may repeat). It only reads.
- Netaira allows `-c`, `-d`, `-f`, `-a`, `-o` and `-x` (and their long forms). `-i`, `-p` and `-u` (another host, port or user) are refused. `-x` takes only the REST read options `query-target`, `target-subtree-class`, `query-target-filter`, `rsp-subtree`, `rsp-subtree-class`, `rsp-subtree-filter`, `rsp-subtree-include`, `rsp-prop-include`, `order-by`, `page`, `page-size`, `time-range`.
- Filters: `-f 'fv.Tenant.name=="Acme"'` (class with a dot after the package prefix, `==`, `!=`, and `*` for contains).
- Default output is the block format: `Total Objects shown: N`, a blank line, then per object a `# pkg.Class` line and `key : value` lines with the colons aligned. Empty values print the key and the colon only.

```
apic1# moquery -c fvTenant -f 'fv.Tenant.name=="Acme"'
Total Objects shown: 1

# fv.Tenant
name        : Acme
annotation  :
childAction :
descr       : Acme production
dn          : uni/tn-Acme
monPolDn    : uni/tn-common/monepg-default
ownerKey    :
ownerTag    :
extMngdBy   :
lcOwn       : local
modTs       : 2026-11-20T09:14:02.118+00:00
nameAlias   :
rn          : tn-Acme
status      :
uid         : 15374
apic1# 
```

```
apic1# moquery -c fvCEp -f 'fv.CEp.mac=="00:50:56:A1:20:01"'
Total Objects shown: 1

# fv.CEp
name         : 00:50:56:A1:20:01
annotation   :
childAction  :
contName     :
dn           : uni/tn-Acme/ap-shop/epg-db/cep-00:50:56:A1:20:01
encap        : vlan-120
extMngdBy    :
fabricPathDn : topology/pod-1/paths-102/pathep-[eth1/7]
id           : 0
idepdn       :
ip           : 10.1.20.21
lcC          : learned
lcOwn        : local
mac          : 00:50:56:A1:20:01
mcastAddr    : not-applicable
modTs        : 2026-11-20T09:14:02.118+00:00
monPolDn     : uni/tn-common/monepg-default
nameAlias    :
rn           : cep-00:50:56:A1:20:01
status       :
uid          : 0
uuid         :
vmmSrc       :
apic1# 
```

## show endpoints
- Legends, then `Dynamic Endpoints:` and, per tenant, application and EPG, a `Tenant : / Application : / AEPg :` block and a table: End Point MAC, IP Address, Source, Node, Interface, Encap. More IP addresses of one MAC continue on the next lines with an empty MAC cell. `show endpoints ip A` and `show endpoints mac M` filter it. `[unverified layout]`

```
apic1# show endpoints
Legends:
(P):Primary VLAN
(S):Secondary VLAN


Dynamic Endpoints:
Tenant      : Acme
Application : shop
AEPg        : web

 End Point MAC      IP Address                              Source        Node        Interface   Encap
 -----------------  --------------------------------------  ------------  ----------  ----------  ---------------
 00:50:56:A1:10:01  10.1.10.11                              learned       101         eth1/3      vlan-110
 00:50:56:A1:10:02  10.1.10.12                              learned       101 102     vpc-esx1    vlan-110
                    10.1.10.13

Tenant      : Acme
Application : shop
AEPg        : db

 End Point MAC      IP Address                              Source        Node        Interface   Encap
 -----------------  --------------------------------------  ------------  ----------  ----------  ---------------
 00:50:56:A1:20:01  10.1.20.21                              learned       102         eth1/7      vlan-120

Tenant      : Lab
Application : tools
AEPg        : jump

 End Point MAC      IP Address                              Source        Node        Interface   Encap
 -----------------  --------------------------------------  ------------  ----------  ----------  ---------------
 00:50:56:A3:00:05  10.3.0.5                                learned       101         eth1/12     vlan-300

Total Dynamic Endpoints: 4
Total Static Endpoints: 0
apic1# 
```

## Read-only daily commands
`show version`, `show controller`, `show fabric membership`, `show switch`, `show tenant [NAME]`, `show bridge-domain`, `show epg`, `show vrf`, `show faults …`, `show endpoints [ip A | mac M]`, `show running-config …`, `moquery …`, `acidiag fnvread`, `acidiag avread`, `acidiag rvread`, `acidiag version`, `acidiag verifyapic`.

```
apic1# show fabric membership
 Serial Number  Node ID  Name       Model            Role        State   Pod  Address       Version
 -------------  -------  ---------  ---------------  ----------  ------  ---  ------------  ---------------
 FDO21120AAA    101      leaf101    N9K-C93180YC-FX  leaf        active  1    10.0.72.64    n9000-16.0(2h)
 FDO21120AAB    102      leaf102    N9K-C93180YC-FX  leaf        active  1    10.0.72.65    n9000-16.0(2h)
 FDO21130AAA    201      spine201   N9K-C9332C       spine       active  1    10.0.72.66    n9000-16.0(2h)
apic1# 
```

```
apic1# acidiag fnvread
      ID   Pod ID                 Name    Serial Number         IP Address    Role        State   LastUpdMsgId
--------------------------------------------------------------------------------------------------------------
     101        1              leaf101      FDO21120AAA      10.0.72.64/32     leaf       active   0
     102        1              leaf102      FDO21120AAB      10.0.72.65/32     leaf       active   0
     201        1             spine201      FDO21130AAA      10.0.72.66/32    spine       active   0

Total 3 nodes
apic1# 
```

Other `show` families (`health`, `events`, `audits`, `interface` …) are left out until their layout is known, so that names in them can be masked.

## Dangerous commands (guard)
- Blocked by name: shells and interpreters (`bash`, `sh`, `python`, `awk`, `sed`, `env`, `xargs`, `sudo` …), `icurl` (the local REST client: it can POST and DELETE), `curl`, `wget`, remote access and copies (`ssh`, `scp`, `sftp`, `telnet`, `ftp`, `tftp`, `rsync`, `nc`), file changes (`rm`, `mv`, `cp`, `dd`, `touch`, `tee` …), file readers and interactive tools (`cat`, `ls`, `less`, `more`, `vi` …), power and services (`reboot`, `shutdown`, `systemctl`, `kill` …), `configure`, `setup`, `eraseconfig`, `firmware`, `trigger`, `fabric <nodes> …` (runs commands on switches; not modelled yet), `attach`.
- `acidiag`: only `fnvread`, `avread`, `rvread`, `version` and `verifyapic`. Everything else (`reboot`, `decommission`, `touch clean`, `touch setup`, `restart`, `stop`, `start`, `installer`, `bootx` …) is refused.
- Any other line is refused, never offered for approval: an unknown word on APIC is an arbitrary program.

## Fingerprint
- `show version` is a fabric table whose controller rows carry the APIC release, like `6.0(2h)`. The prompt `apic1#` has the IOS shape and decides nothing on its own. The SSH login banner says "Application Policy Infrastructure Controller" `[unverified]`.

```
apic1# show version
 Role        Pod         Node        Name                      Version
 ----------  ----------  ----------  ------------------------  --------------------
 controller  1           1           apic1                     6.0(2h)
 controller  1           2           apic2                     6.0(2h)
 controller  1           3           apic3                     6.0(2h)
 leaf        1           101         leaf101                   n9000-16.0(2h)
 leaf        1           102         leaf102                   n9000-16.0(2h)
 spine       1           201         spine201                  n9000-16.0(2h)
apic1# 
```
