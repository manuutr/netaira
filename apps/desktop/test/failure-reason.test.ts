import { describe, expect, it } from 'vitest'
import { failureReason, wasConnected } from '../src/renderer/src/lib/failure'

const s = { name: 'core-sw1', host: '10.0.0.1', port: 22 }
describe('failureReason', () => {
  it('drops the session name and address the tab already shows', () => {
    expect(failureReason('core-sw1 (10.0.0.1:22): connection refused', s)).toBe('Connection refused')
    expect(failureReason('10.0.0.1:22: host name not found', s)).toBe('Host name not found')
    expect(failureReason('core-sw1:22: timed out connecting', s)).toBe('Timed out connecting')
    expect(failureReason('core-sw1 (10.0.0.1:22): timed out connecting', { ...s, port: null })).toBe('Timed out connecting')
  })
  it('keeps the name of another device: a jump host, or the path to this one', () => {
    expect(failureReason('jump1 (10.9.9.9:22): connection refused', s)).toBe('jump1 (10.9.9.9:22): connection refused')
    expect(failureReason('core-sw1 (10.0.0.1:22) via jump1: connection refused', s)).toBe('core-sw1 (10.0.0.1:22) via jump1: connection refused')
  })
  it('drops what a quick connect put before the reason: the user, or an IPv6 address in brackets', () => {
    expect(failureReason('admin@10.0.0.1:22: connection refused', s)).toBe('Connection refused')
    expect(failureReason('10.0.0.1:23: connection refused', { name: 'telnet://10.0.0.1', host: '10.0.0.1', port: 23 })).toBe('Connection refused')
    expect(failureReason('admin@[2001:db8::1] (2001:db8::1:22): connection refused', { name: 'admin@[2001:db8::1]', host: '2001:db8::1', port: 22 })).toBe('Connection refused')
    expect(failureReason('admin@10.9.9.9:22: connection refused', s)).toBe('admin@10.9.9.9:22: connection refused')
  })
  it('takes names with pattern characters as they are, and nothing for nothing', () => {
    expect(failureReason('sw(1)+ (fe80::1:22): connection refused', { name: 'sw(1)+', host: 'fe80::1', port: 22 })).toBe('Connection refused')
    expect(failureReason(undefined, s)).toBe('')
  })
})
it('wasConnected: the last step says whether the session was live', () => {
  expect(wasConnected(['Connecting to x', 'TCP open', 'SSH handshake', 'Authenticated as admin'])).toBe(true)
  expect(wasConnected(['Connecting to x', 'TCP open', 'SSH handshake'])).toBe(false)
  expect(wasConnected([])).toBe(false)
})
