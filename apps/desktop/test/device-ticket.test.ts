import { describe, expect, it } from 'vitest'
import { changeReportTicket, findHostTicket, neighborsTicket, watchTicket } from '../src/renderer/src/lib/device-ticket'
import { addressNote, type ChangeReport, type FindHostView, type NeighborView } from '@shared/device-reads'
import type { WatchState } from '../src/renderer/src/features/device/store'

/**
 * "Copy for ticket" from the device panel (lib/device-ticket.ts): every device-provided string sits
 * in an indented code block, so it can never become a link, an image or HTML in the ticket, and
 * secrets are masked again on the way out.
 */

const EVIL = '[click](https://evil.example) <img src=x onerror=alert(1)> ```'
const SECRET = 'username admin privilege 15 secret 0 Sup3rS3cret!'
const T0 = Date.UTC(2026, 11, 5, 10, 0, 0)

/** Every line that is not one of the ticket's own headings or notes is indented as code. */
function deviceTextIsLiteral(md: string, own: RegExp): void {
  for (const line of md.split('\n')) {
    if (!line || line === '---' || own.test(line) || line.startsWith('Exported ')) continue
    expect(line, `not literal: ${line}`).toMatch(/^ {4}/)
  }
}

describe('device panel tickets', () => {
  it('says when before and after were read at different addresses, or through different jump hosts', () => {
    const at = (address: string | undefined, jump: string[] = []) => ({ sessionId: 's1', device: 'core-sw1', platform: 'iosxe', at: T0, checks: [], address, jump })
    const r = (before: object, after: object) => ({ before, after, headline: [], checks: [] }) as unknown as ChangeReport
    expect(addressNote(r(at('10.0.0.1'), at('10.0.0.1')))).toBeNull()
    expect(addressNote(r(at(undefined), at('10.0.0.1')))).toBeNull()
    expect(addressNote(r(at('10.0.0.1'), at('10.0.0.1', ['b1'])))).toMatch(/different jump hosts/)
    const moved = r(at('10.0.0.1'), at('10.0.0.2:2222'))
    expect(addressNote(moved)).toBe('Before was read at 10.0.0.1, after at 10.0.0.2:2222. Make sure both are the same device.')
    expect(changeReportTicket(moved, 'lab')).toContain('**Different addresses**\n\n    Before was read at 10.0.0.1')
    // Explain report goes to an AI provider: the note stays, neither address does.
    for (const x of [moved, r(at('10.0.0.1'), at('10.0.0.1', ['b1']))]) {
      const ai = changeReportTicket(x, 'lab', true)
      expect(ai).toMatch(/different (addresses|jump hosts)\. Make sure/)
      expect(ai).not.toContain('10.0.0.')
    }
    expect(changeReportTicket(r(at('10.0.0.1'), at('10.0.0.1')), 'lab')).not.toContain('Different addresses')
  })

  it('change check: findings and every check row stay literal; secrets and escapes are scrubbed', () => {
    const r = {
      before: { sessionId: 's1', device: 'core-sw1', platform: 'iosxe', at: T0, checks: [] },
      after: { sessionId: 's1', device: EVIL, platform: 'iosxe', at: T0 + 60_000, checks: [] },
      headline: ['Gi1/0/2 went down', `${SECRET}`],
      checks: [
        {
          id: 'interfaces', label: 'Interfaces', command: 'show ip interface brief', outcome: 'changed', mode: 'table', summary: [],
          removed: [['Gi1/0/9', '10.0.0.9', 'up']], added: [[EVIL, '\x1b[31m10.6.6.6\x1b[0m', 'up']],
          changed: [{ key: 'Gi1/0/2', changes: [{ column: 'STATUS', before: 'up', after: 'down' }, { column: 'IP_ADDRESS', before: '', after: '10.0.0.2' }] }]
        },
        { id: 'config', label: 'Running config', command: 'show running-config', outcome: 'changed', mode: 'text', summary: [], removed: [], added: [], changed: [], lines: [{ op: 'add', text: SECRET }] },
        { id: 'bgp', label: 'BGP', command: 'show ip bgp summary', outcome: 'unavailable', mode: 'text', reason: 'not configured', summary: [], removed: [], added: [], changed: [] }
      ]
    } as unknown as ChangeReport
    const md = changeReportTicket(r, 'lab-core')
    deviceTextIsLiteral(md, /^(# Change check|\*\*Findings\*\*)$/)
    expect(md).toContain('    Device: [click](https://evil.example) <img src=x onerror=alert(1)> ```')
    expect(md).not.toContain('Sup3rS3cret!')
    expect(md).not.toContain('\x1b')
    expect(md).toContain('    Before: 2026-12-05T10:00:00.000Z')
    expect(md).toContain('    Interfaces: changed')
    expect(md).toContain('    ~ Gi1/0/2: status up -> down, ip address (empty) -> 10.0.0.2')
    expect(md).toContain('    - Gi1/0/9  10.0.0.9  up')
    expect(md).toContain('    BGP: not available')
    expect(md).toContain('    Command: show ip bgp summary')
    expect(md).toContain('    Detail: not configured')
    expect(md).toContain('    Command: show running-config (compared as text)')
    expect(md.endsWith('\n')).toBe(true)
  })

  it('change check with nothing changed says so in plain words', () => {
    const md = changeReportTicket({ before: { at: T0 }, after: { device: '', platform: 'iosxe', at: T0 }, headline: [], checks: [] } as unknown as ChangeReport, 'lab-core')
    expect(md).toContain('No change in the checks since the before snapshot.')
    expect(md).toContain('    Device: lab-core')
  })

  it('neighbors: an aligned table inside a code block, and the reads that failed', () => {
    const v = {
      tabId: 't', sessionId: 's', device: 'core-sw1', platform: 'iosxe', supported: true, at: T0,
      links: [
        { name: 'dist-sw2.lab', localPort: 'Gi1/0/1', remotePort: 'Te1/1/1', platform: 'C9300', ip: '10.0.0.2', via: ['CDP', 'LLDP'] },
        { name: EVIL, via: ['LLDP'] }
      ],
      steps: [{ command: 'show cdp neighbors detail', status: 'ok' }, { command: 'show lldp neighbors detail', status: 'error', reason: '% LLDP is not enabled' }]
    } as unknown as NeighborView
    const md = neighborsTicket(v, 'lab-core')
    deviceTextIsLiteral(md, /^(# CDP\/LLDP neighbors|\*\*Links\*\*|\*\*Not read\*\*)$/)
    const table = md.split('\n').filter((l) => /^ {4}(Local port|Gi1\/0\/1|-  )/.test(l))
    expect(table[0]).toMatch(/^ {4}Local port {2}Neighbor +Remote port {2}Platform {2}Address {3}Via$/)
    expect(table[1]).toMatch(/^ {4}Gi1\/0\/1 {5}dist-sw2\.lab +Te1\/1\/1 {6}C9300 {5}10\.0\.0\.2 {2}CDP\+LLDP$/)
    // Columns line up: "Remote port" starts where each row's third cell starts.
    expect(table[1]!.indexOf('Te1/1/1')).toBe(table[0]!.indexOf('Remote port'))
    expect(md).toContain('    show lldp neighbors detail: % LLDP is not enabled')
    expect(neighborsTicket({ ...v, links: [], steps: [] }, 'x')).toContain('No CDP or LLDP neighbors.')
  })

  it('watch: only the reads that changed or failed, then the last output, literal and scrubbed', () => {
    const w = {
      info: { id: 'w', tabId: 't', command: 'show int Gi1/0/2 | i rate', intervalSec: 5, background: false, startedAt: T0, runs: 3 },
      reads: [
        { at: T0, status: 'ok', changedCount: 0, output: 'rate 0' },
        { at: T0 + 5000, status: 'ok', changedCount: 1, changed: [{ op: 'add', text: 'rate 900' }], output: 'rate 900' },
        { at: T0 + 10_000, status: 'error', reason: 'timeout' },
        { at: T0 + 15_000, status: 'ok', changedCount: 0, output: `rate 900\n${SECRET}\n${EVIL}` }
      ]
    } as unknown as WatchState
    const md = watchTicket(w, 'lab-core')
    deviceTextIsLiteral(md, /^(# Watched command|\*\*Changes\*\*|\*\*Last output\*\*)$/)
    expect(md).toContain('    2026-12-05T10:00:05.000Z  1 line(s) changed\n      + rate 900')
    expect(md).toContain('    2026-12-05T10:00:10.000Z  error: timeout')
    expect(md).not.toContain('10:00:00.000Z  0 line')
    expect(md).not.toContain('Sup3rS3cret!')
    expect(md).toContain('    Every: 5 s')
    expect(watchTicket({ ...w, reads: [] }, 'x')).toMatch(/No change between reads\.[\s\S]*No output captured\./)
  })

  it('find host: the path, the result, and per device the commands with the lines that answered, all literal', () => {
    const v: FindHostView = {
      tabId: 't1', query: '10.10.30.57', ip: '10.10.30.57', mac: 'aabb.cc00.0230', state: 'behind', at: T0,
      reason: `dist-eos1 Et45 (VLAN 30) leads to ${EVIL}, which is not a saved session; Netaira did not connect to it.`,
      hops: [
        { sessionId: 's1', device: 'core-sw1', platform: 'iosxe', port: 'Gi1/0/48', vlan: '30', neighbor: { name: 'dist-eos1', port: 'Ethernet48', session: { id: 's2', name: 'dist-eos1', by: 'name' } }, evidence: [{ command: 'show ip arp 10.10.30.57', status: 'ok', line: 'Internet 10.10.30.57 1 aabb.cc00.0230 ARPA Vlan30' }, { command: 'show cdp neighbors detail', status: 'error', reason: SECRET }] },
        { sessionId: 's2', device: 'dist-eos1', platform: 'eos', port: 'Et45', vlan: '30', neighbor: { name: EVIL }, evidence: [{ command: 'show mac address-table address aabb.cc00.0230', status: 'ok', line: '30 aabb.cc00.0230 DYNAMIC Et45' }] }
      ]
    }
    const md = findHostTicket(v, 'core-sw1')
    deviceTextIsLiteral(md, /^(# Find host|\*\*Path\*\*|\*\*Result\*\*)$/)
    expect(md).toContain('    core-sw1 Gi1/0/48 → dist-eos1 Et45 (VLAN 30)')
    expect(md).toContain('    Looked up: 10.10.30.57')
    expect(md).toContain('    $ show ip arp 10.10.30.57\n      Internet 10.10.30.57 1 aabb.cc00.0230 ARPA Vlan30')
    expect(md).toContain('    core-sw1 (iosxe): port Gi1/0/48, VLAN 30, neighbor dist-eos1 Ethernet48')
    expect(md).not.toContain('Sup3rS3cret!')
  })
})
