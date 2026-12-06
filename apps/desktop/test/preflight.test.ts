import { describe, expect, it } from 'vitest'
import { preflight, preflightSummary } from '../src/renderer/src/lib/preflight'

describe('paste pre-flight', () => {
  it('walks into and out of configuration modes and marks each line', () => {
    const p = preflight('iosxe', ['configure terminal', 'interface Gi1/0/3', ' description uplink', ' shutdown', '!', 'exit', 'router bgp 65001', ' neighbor 10.0.0.2 shutdown', 'end', 'show ip interface brief', 'write erase'], 'exec')
    expect(p.lines.map((l) => l.kind)).toEqual(['config', 'config', 'config', 'disruptive', 'comment', 'config', 'config', 'disruptive', 'config', 'read', 'blocked'])
    expect(p.worst).toBe('blocked')
    expect(preflightSummary(p)).toBe('1 line Netaira would never send for you, 2 disruptive lines, 6 configuration lines, 1 read-only line.')
  })

  it('starts from the mode the prompt shows', () => {
    // At an interface prompt, a bare "shutdown" is the interface command.
    expect(preflight('iosxe', ['shutdown'], 'config-if').lines[0]!.kind).toBe('disruptive')
    expect(preflight('iosxe', ['show version', 'show clock'], null)).toMatchObject({ modeKnown: false, worst: 'read' })
  })

  it('leaves "@ai" lines to the assistant', () => {
    expect(preflight('iosxe', ['@ai which port is this?', 'show version'], 'exec').lines.map((l) => l.kind)).toEqual(['comment', 'read'])
  })

  it('says it cannot tell when the platform is not set', () => {
    const p = preflight('auto', ['reload'], 'exec')
    expect(p.supported).toBe(false)
    expect(preflightSummary(p)).toMatch(/cannot tell/)
  })

  it('reads Junos set lines in configuration mode', () => {
    expect(preflight('junos', ['set interfaces ge-0/0/0 disable', 'commit'], 'config').lines.map((l) => l.kind)).toEqual(['disruptive', 'config'])
  })

  it('config lines at an exec prompt without configure terminal need it (round 3)', () => {
    expect(preflight('iosxe', ['hostname dist-sw2', 'interface Gi1/0/4', ' no shutdown'], 'exec').needsConfigure).toBe(true)
    expect(preflight('iosxe', ['interface Gi1/0/4', ' no shutdown'], 'exec').needsConfigure).toBe(true)
    expect(preflight('iosxe', ['configure terminal', 'interface Gi1/0/4', ' no shutdown', 'end'], 'exec').needsConfigure).toBe(false)
    expect(preflight('iosxe', ['interface Gi1/0/4', ' no shutdown'], 'config').needsConfigure).toBe(false)
    expect(preflight('iosxe', ['show version'], 'exec').needsConfigure).toBe(false)
    // Ordinary exec lines are not config-only, whatever their risk class.
    for (const l of ['write memory', 'copy running-config startup-config', 'clear counters', 'clear ip bgp *', 'terminal length 0', 'debug ip packet'])
      expect(preflight('iosxe', [l], 'exec').needsConfigure, l).toBe(false)
    expect(preflight('eos', ['router bgp 65001'], 'exec').needsConfigure).toBe(true)
    expect(preflight('junos', ['set interfaces ge-0/0/0 description x'], 'exec').needsConfigure).toBe(false)
  })
})
