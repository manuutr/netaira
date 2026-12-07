import { describe, expect, it } from 'vitest'
import { asConfig, expandInterface, foreignHostname, isProbeCommand, isSaveCommand, pastedHostnames, saveCommandFor, saveEffect, saveSucceeded, shortCommand } from '../src/renderer/src/lib/engineer-text'

describe('paste: whose config is this', () => {
  it('finds hostname lines and prompts the paste carries', () => {
    expect(pastedHostnames(['hostname dist-eos1', 'interface Gi1/0/1'])).toEqual(['dist-eos1'])
    expect(pastedHostnames(['core-sw2(config-if)#description x', 'core-sw2#show run'])).toEqual(['core-sw2'])
    expect(pastedHostnames(['interface Gi1/0/1', ' no shutdown'])).toEqual([])
  })
  it('names the other device, never this one, case-insensitively', () => {
    expect(foreignHostname(['hostname CORE-SW1'], 'core-sw1')).toBeNull()
    expect(foreignHostname(['hostname core-sw2'], 'core-sw1')).toBe('core-sw2')
    expect(foreignHostname(['hostname core-sw2'], undefined)).toBeNull()
    // A prompt cut short, or a paste with the FQDN: the same device.
    expect(foreignHostname(['hostname core-sw1.dc1.example.net'], 'core-sw1')).toBeNull()
  })
})

describe('running and startup', () => {
  it.each(['wr', 'write', 'wr mem', 'write memory', 'copy run start', 'copy running-config startup-config', 'do wr'])('%s saves', (c) => {
    expect(isSaveCommand(c)).toBe(true)
  })
  it.each(['w', 'write terminal', 'copy run tftp:', 'show run', 'co run start'])('%s does not save', (c) => {
    expect(isSaveCommand(c)).toBe(false)
  })
  it('reads the device saying it saved', () => {
    expect(saveSucceeded('Building configuration...\r\n[OK]\r\n')).toBe(true)
    expect(saveSucceeded('[########################################] 100%\r\nCopy complete.')).toBe(true)
    expect(saveSucceeded('% Invalid input detected')).toBe(false)
  })
})

describe('what a block did to startup', () => {
  // A stand-in for the grammar: `host(config…)#cmd` is config, `host#cmd` is exec.
  const read = (line: string) => {
    const m = /^[\w-]+(?:\((config[\w-]*)\))?#(.*)$/.exec(line)
    return m ? { config: !!m[1], mode: m[1] ?? 'exec', command: m[2]! } : null
  }
  const enters = (mode: string, c: string) => mode === 'config' && /^(?:interface|router)\s/i.test(c)
  const run = (prompt: string, command: string, ...out: string[]) => saveEffect(prompt, command, out.join('\n'), read, enters)

  it('a configuration line marks it; moving into a sub-mode does not', () => {
    expect(run('R1(config-if)#', 'shutdown')).toBe('unsaved')
    expect(run('R1(config)#', 'interface Gi1/0/3')).toBeNull()
    expect(run('R1(config-if)#', 'end')).toBeNull()
    expect(run('R1(config)#', 'do show ip int brief', 'Interface  IP-Address')).toBeNull()
  })
  it('a rejected line changes nothing', () => {
    expect(run('R1(config-if)#', 'descriptionn x', '                   ^', "% Invalid input detected at '^' marker.")).toBeNull()
  })
  it('reads every prompt of a typed-ahead or pasted block', () => {
    expect(run('R1#', 'configure terminal', 'Enter configuration commands, one per line.  End with CNTL/Z.', 'R1(config)#interface Gi1/0/3', 'R1(config-if)#shutdown', 'R1(config-if)#end')).toBe('unsaved')
    expect(run('R1#', 'configure terminal', 'R1(config)#interface Gi1/0/3', 'R1(config-if)#end')).toBeNull()
  })
  it('a confirmed save after the change wins; an unconfirmed one does not', () => {
    expect(run('R1(config-if)#', 'shutdown', 'R1(config-if)#end', 'R1#write memory', 'Building configuration...', '[OK]')).toBe('saved')
    expect(run('R1#', 'write memory', '% Error opening nvram:startup-config')).toBeNull()
  })
})

describe('ping and traceroute', () => {
  it.each(['ping 10.0.0.1', 'pi 8.8.8.8', 'traceroute 10.0.0.2', 'tra 1.1.1.1', 'do ping 1.1.1.1'])('%s runs until stopped', (c) => {
    expect(isProbeCommand(c)).toBe(true)
  })
  it.each(['show ip route', 'p', 'tr'])('%s is not a probe', (c) => {
    expect(isProbeCommand(c)).toBe(false)
  })
})

describe('interface names', () => {
  it('expands abbreviations', () => {
    expect(expandInterface('Gi1/0/3')).toBe('GigabitEthernet1/0/3')
    expect(expandInterface('Te1/1/1')).toBe('TenGigabitEthernet1/1/1')
    expect(expandInterface('Po10')).toBe('Port-channel10')
    expect(expandInterface('Eth1/49')).toBe('Ethernet1/49')
    expect(expandInterface('Vl10')).toBe('Vlan10')
  })
  it('leaves full names and other words alone', () => {
    expect(expandInterface('GigabitEthernet1/0/3')).toBeNull()
    expect(expandInterface('Vlan10')).toBeNull()
    expect(expandInterface('up')).toBeNull()
  })
})

describe('copy as config', () => {
  it('strips prompts, pager residue and banners', () => {
    const text = [
      'core-sw1#show running-config interface Gi1/0/2',
      'Building configuration...',
      '',
      'Current configuration : 137 bytes',
      '!',
      'interface GigabitEthernet1/0/2',
      ' description uplink',
      ' --More-- \b\b\b\b\b\b\b\b\b\b          \b\b\b\b\b\b\b\b\b\b no switchport',
      'end',
      '',
      'core-sw1#'
    ].join('\r\n')
    expect(asConfig(text)).toBe(['!', 'interface GigabitEthernet1/0/2', ' description uplink', ' no switchport', 'end'].join('\n'))
  })
  it('keeps commands typed at a config prompt', () => {
    expect(asConfig('core-sw1(config)#interface Gi1/0/2\ncore-sw1(config-if)#no shutdown\ncore-sw1(config-if)#end')).toBe('interface Gi1/0/2\nno shutdown')
  })
  it('keeps exit-address-family and drops do show at a prompt', () => {
    const typed = ['R1(config-router-af)#exit-address-family', 'R1(config-router)#do show ip bgp summary', 'R1(config-router)#do sh run', 'R1(config-router)#exit', 'R1(config)#write', 'R1(config)#endpoint x']
    expect(asConfig(typed.join('\n'))).toBe('exit-address-family\nendpoint x')
  })
})

describe('the save to type', () => {
  it('per platform and mode', () => {
    expect(saveCommandFor('iosxe', false)).toBe('write memory')
    expect(saveCommandFor('ios', true)).toBe('do write memory')
    expect(saveCommandFor('nxos', true)).toBe('copy running-config startup-config')
    expect(saveCommandFor('eos', true)).toBe('write memory')
  })
})

describe('the run timer command beside the break hint (A28, round 5)', () => {
  it('cuts at a word, never inside an address', () => {
    expect(shortCommand('ping 10.0.0.2 repeat 200')).toBe('ping 10.0.0.2 …')
    expect(shortCommand('traceroute 192.168.100.200 source Loopback0')).toBe('traceroute …')
    expect(shortCommand('ping 10.0.0.2')).toBe('ping 10.0.0.2')
  })
})
