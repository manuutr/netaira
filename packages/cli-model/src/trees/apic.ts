import { B, N, R, type Entry, type TreeSource } from '../dsl'
import type { ArgRule } from '../types'

/**
 * Cisco APIC (docs/research/cli-cisco-apic.md). The `apic1#` prompt is bash: `show`, `moquery`
 * and `acidiag` are programs, and every other word on the line is a program or its argument. The
 * profile is a `shell`: words match exactly (no abbreviations) and anything that is not one of the
 * reads below is blocked. There is no configuration tree: `configure` and the REST tools are out
 * of scope, and the session is read-only in Netaira.
 */

const blocked = (reason: string) => ({ risk: 'blocked' as const, reason })

/** REST query options moquery passes on `-x` (all GET parameters; none writes). */
const MOQUERY_OPTIONS = new Set([
  'query-target',
  'target-subtree-class',
  'query-target-filter',
  'rsp-subtree',
  'rsp-subtree-class',
  'rsp-subtree-filter',
  'rsp-subtree-include',
  'rsp-prop-include',
  'order-by',
  'page',
  'page-size',
  'time-range'
])

const OUTPUTS = new Set(['block', 'table', 'json', 'xml'])
const ATTRS = new Set(['config', 'all'])

/**
 * moquery's documented flags are -h, -i HOST, -p PORT, -d DN, -c CLASS, -f FILTER, -a ATTRS,
 * -o OUTPUT, -u USER and -x OPTIONS. Only the query flags against the local APIC are allowed:
 * another host, port or user (`-i`, `-p`, `-u`) would make moquery ask for a password or reach
 * another machine. Every token is checked; a value never starts with `-`.
 */
const moqueryRule: ArgRule = (args) => {
  if (!args.length) return blocked('moquery needs a class (-c) or a DN (-d)')
  let target = false
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]!
    const long = /^--(klass|dn|filter|attrs|output|options)=(.+)$/.exec(flag)
    const name = long ? { klass: '-c', dn: '-d', filter: '-f', attrs: '-a', output: '-o', options: '-x' }[long[1] as 'klass'] : ({ '--klass': '-c', '--dn': '-d', '--filter': '-f', '--attrs': '-a', '--output': '-o', '--options': '-x' } as Record<string, string>)[flag] ?? flag
    if (!['-c', '-d', '-f', '-a', '-o', '-x'].includes(name)) return blocked(`moquery "${flag}" is not a local query option (allowed: -c, -d, -f, -a, -o, -x)`)
    const values: string[] = []
    if (long) values.push(long[2]!)
    else while (i + 1 < args.length && !args[i + 1]!.startsWith('-') && (name === '-x' || values.length === 0)) values.push(args[++i]!)
    if (!values.length) return blocked(`moquery "${flag}" needs a value`)
    for (const v of values) {
      if (name === '-c' && !/^[A-Za-z][A-Za-z0-9]*(?:,[A-Za-z][A-Za-z0-9]*)*$/.test(v)) return blocked(`"${v}" is not an APIC class name`)
      if (name === '-d' && !/^[\w./:[\]()@+,-]+$/.test(v)) return blocked(`"${v}" is not an APIC DN`)
      if (name === '-o' && !OUTPUTS.has(v)) return blocked(`moquery output "${v}" is not block, table, json or xml`)
      if (name === '-a' && !ATTRS.has(v)) return blocked(`moquery attributes "${v}" are not config or all`)
      if (name === '-x') {
        for (const opt of v.split(/\s+/).filter(Boolean)) {
          const key = /^([a-z-]+)=/.exec(opt)?.[1]
          if (!key || !MOQUERY_OPTIONS.has(key)) return blocked(`moquery query option "${opt}" is not a read option Netaira knows`)
        }
      }
    }
    if (name === '-c' || name === '-d') target = true
  }
  if (!target) return blocked('moquery needs a class (-c) or a DN (-d)')
  return undefined
}

/** `grep`/`egrep` in a pipe: flags that only change matching, and exactly one pattern (a second word would be a file to read). */
const grepRule: ArgRule = (args) => {
  let pattern = 0
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (/^-[ivwcEnoFxl]+$/.test(a)) continue
    if (/^-[ABCm]$/.test(a)) {
      if (!/^\d{1,4}$/.test(args[i + 1] ?? '')) return blocked(`grep "${a}" needs a number`)
      i++
      continue
    }
    if (/^-[ABCm]\d{1,4}$/.test(a)) continue
    if (a.startsWith('-')) return blocked(`grep option "${a}" is not allowed in a pipe (it could read files or run long)`)
    pattern++
  }
  if (pattern !== 1) return blocked(pattern ? 'grep with more than one word reads files: give one pattern' : 'grep needs a pattern')
  return undefined
}

/** `head`/`tail`: a line count only. No file argument, no `-f` (follow never ends). */
const countRule: ArgRule = (args) => {
  if (!args.length) return undefined
  if (args.length === 1 && /^-\d{1,5}$/.test(args[0]!)) return undefined
  if (args.length === 2 && args[0] === '-n' && /^\d{1,5}$/.test(args[1]!)) return undefined
  return blocked('only a line count (-n N or -N) is allowed here')
}

const wcRule: ArgRule = (args) => (args.every((a) => /^-[lwc]$/.test(a)) ? undefined : blocked('wc takes only -l, -w or -c in a pipe'))

/**
 * `show` is a program too: its words are the NX-OS style keywords and object names. A word that
 * starts with `-` (a program option) or `/` (a file path) is not one of those, so it is refused.
 */
const showRule: ArgRule = (args) => {
  const odd = args.find((a) => a.startsWith('-') || a.startsWith('/') || a.startsWith('.'))
  return odd ? blocked(`"${odd}" looks like a program option or a file, not a show keyword`) : undefined
}

/** Read-only show families of the APIC NX-OS style CLI. Each takes options the device validates. */
const SHOWS = [
  'version',
  'controller',
  'fabric',
  'switch',
  'tenant',
  'bridge-domain',
  'epg',
  'vrf',
  'faults',
  'endpoints',
  'running-config',
  'health',
  'events',
  'audits',
  'interface',
  'vlan-domain',
  'external-l3',
  'firmware',
  'cluster-health',
  'clock',
  'users'
]

/** acidiag subcommands that only print (fnvread: fabric node vector, avread: appliance vector, rvread: replica vector). */
const ACIDIAG_READS = ['fnvread', 'avread', 'rvread', 'version', 'verifyapic']

/**
 * Programs refused with a named reason (an unmodelled word is blocked anyway; these say why).
 * Shells and interpreters, the REST client (icurl can POST), file tools, editors and pagers (shell
 * escapes), remote access, power and service control, and the APIC configuration and setup tools.
 */
const DENY: [string, string][] = [
  ...['bash', 'sh', 'zsh', 'ksh', 'csh', 'dash', 'python', 'python2', 'python3', 'perl', 'awk', 'sed', 'env', 'exec', 'eval', 'source', 'xargs', 'nohup', 'timeout', 'watch', 'sudo', 'su'].map(
    (h): [string, string] => [h, `"${h}" runs other commands`]
  ),
  ['icurl', '"icurl" sends REST requests to the APIC, including writes (POST and DELETE)'],
  ['curl', '"curl" sends requests to other hosts'],
  ['wget', '"wget" downloads files'],
  ...['ssh', 'scp', 'sftp', 'telnet', 'ftp', 'tftp', 'rsync', 'nc', 'ncat'].map((h): [string, string] => [h, `"${h}" reaches other hosts or copies files`]),
  ...['rm', 'mv', 'cp', 'dd', 'touch', 'mkdir', 'rmdir', 'chmod', 'chown', 'ln', 'tee', 'truncate', 'tar', 'gzip', 'zip', 'unzip'].map((h): [string, string] => [h, `"${h}" changes files`]),
  ...['vi', 'vim', 'nano', 'less', 'more', 'man', 'top', 'cat', 'ls', 'cd', 'find'].map((h): [string, string] => [h, `"${h}" reads files or is interactive; not a modelled read`]),
  ...['reboot', 'shutdown', 'halt', 'poweroff', 'init', 'systemctl', 'service', 'kill', 'pkill', 'killall'].map((h): [string, string] => [h, `"${h}" stops or restarts the controller or its services`]),
  ['configure', 'APIC configuration mode is not supported: Netaira keeps APIC sessions read-only'],
  ['setup', 'reruns the APIC setup dialog'],
  ['eraseconfig', 'erases the APIC configuration'],
  ['firmware', 'installs or changes controller and switch firmware'],
  ['trigger', 'starts a tech-support collection or another job on the fabric'],
  ['fabric', 'runs a command on fabric switches (not modelled yet)'],
  ['attach', 'opens a shell on a fabric switch'],
  ['ping', 'not modelled on APIC'],
  ['traceroute', 'not modelled on APIC']
]

const EXEC: Entry[] = [
  N('show', 'Show running system information', { container: true }),
  ...SHOWS.map((s) => R(`show ${s} ...`, undefined, { rule: showRule })),
  R('moquery ...', 'Query the APIC object model (read-only)', { rule: moqueryRule }),
  N('acidiag', 'APIC diagnostics', { container: true }),
  B('acidiag ...', undefined, { reason: 'acidiag has destructive subcommands (reboot, decommission, touch clean, restart); only fnvread, avread, rvread, version and verifyapic are allowed' }),
  ...ACIDIAG_READS.map((s) => R(`acidiag ${s}`)),
  ...DENY.map(([h, reason]) => B(`${h} ...`, undefined, { reason }))
]

const PIPE: Entry[] = [
  R('grep ...', 'Lines that match a pattern', { rule: grepRule }),
  R('egrep ...', 'Lines that match an extended pattern', { rule: grepRule }),
  R('head ...', 'The first lines', { rule: countRule }),
  R('tail ...', 'The last lines', { rule: countRule }),
  R('wc ...', 'Count lines, words or bytes', { rule: wcRule })
]

export const APIC_TREES = {
  exec: { entries: EXEC, help: {} },
  // No configuration commands: a line at an apic1(config)# prompt resolves to nothing (blocked).
  config: { entries: [], help: {} },
  pipe: { entries: PIPE, help: {} }
} satisfies Record<string, TreeSource>
