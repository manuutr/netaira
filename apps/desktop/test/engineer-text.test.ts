import { describe, expect, it } from 'vitest'
import { asConfig, expandInterface, foreignHostname, isProbeCommand, isSaveCommand, pastedHostnames, saveSucceeded } from '../src/renderer/src/lib/engineer-text'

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
})
