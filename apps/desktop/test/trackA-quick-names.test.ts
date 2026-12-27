import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '@shared/types'
import { promptState } from '@shared/cli'

const createEphemeral = vi.fn()
vi.stubGlobal('window', { netaira: { term: { close: vi.fn(async () => {}) }, sessions: { createEphemeral } }, addEventListener: () => {} })
vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })

const { useUi } = await import('../src/renderer/src/store')
const { quickConnect, savedFor } = await import('../src/renderer/src/lib/connect')
const { promptTitle, hostTitle, isAddressNamed } = await import('../src/renderer/src/lib/tab-title')

const saved = { id: 'core', name: 'core-sw1', host: '10.0.0.1', protocol: 'ssh', port: 22, username: 'admin', platform: 'iosxe' } as Session
const quick = (over: Partial<Session> = {}) => ({ id: 'quick-1', name: 'admin@10.0.0.9:2222', host: '10.0.0.9', protocol: 'ssh', port: 2222, username: 'admin', platform: 'auto', ephemeral: true, ...over }) as Session

describe('G6: quick-connect names', () => {
  beforeEach(() => {
    createEphemeral.mockReset()
    useUi.setState({ ...useUi.getInitialState(), sessions: [saved] })
  })

  it('takes the device hostname from an idle prompt, never from a half-typed line, a renamed tab or a login prompt', () => {
    const name = 'admin@10.0.0.9:2222'
    const p = (line: string) => promptState(line, 'auto')
    expect(promptTitle({ title: name }, name, p('edge-r7#'), [])).toBe('edge-r7')
    expect(promptTitle({ title: name }, name, p('edge-r7#'), ['edge-r7'])).toBe('edge-r7 · 2')
    expect(promptTitle({ title: name }, name, p('edge-r7#show ver'), [])).toBeNull()
    expect(promptTitle({ title: name }, name, p('Username:'), [])).toBeNull()
    expect(promptTitle({ title: 'my lab box' }, name, p('edge-r7#'), [])).toBeNull()
    expect(hostTitle('evil\u001b[31mname\u0007' + 'x'.repeat(100))).toBe('evil[31mname' + 'x'.repeat(52))
  })

  it('a quick connect to a saved host and port shows the saved name; others stay named by address until the prompt', async () => {
    createEphemeral.mockResolvedValueOnce(quick({ id: 'quick-a', name: 'admin@10.0.0.1', host: '10.0.0.1', port: null as never }))
    await quickConnect({ protocol: 'ssh', host: '10.0.0.1', username: 'admin', label: 'admin@10.0.0.1', platform: 'auto' } as never)
    expect(useUi.getState().tabs.at(-1)?.title).toBe('core-sw1')
    expect(isAddressNamed('quick-a')).toBe(false)

    createEphemeral.mockResolvedValueOnce(quick({ id: 'quick-b' }))
    await quickConnect({ protocol: 'ssh', host: '10.0.0.9', port: 2222, username: 'admin', label: 'admin@10.0.0.9:2222', platform: 'auto' } as never)
    expect(useUi.getState().tabs.at(-1)?.title).toBe('admin@10.0.0.9:2222')
    expect(isAddressNamed('quick-b')).toBe(true)
  })

  it('matches by protocol, host (any case) and port with defaults; never a serial port', () => {
    expect(savedFor([saved], { protocol: 'ssh', host: '10.0.0.1', port: 22 })?.id).toBe('core')
    expect(savedFor([{ ...saved, host: 'Core-SW1.lab' }], { protocol: 'ssh', host: 'core-sw1.LAB', port: null as never })?.id).toBe('core')
    expect(savedFor([saved], { protocol: 'ssh', host: '10.0.0.1', port: 2222 })).toBeUndefined()
    // Behind a jump host it is another network's 10.0.0.1: its name is not given to the one here.
    const far = { ...saved, id: 'far', options: { ssh: { jump: ['j1'] } } } as unknown as typeof saved
    expect(savedFor([far], { protocol: 'ssh', host: '10.0.0.1', port: 22 })).toBeUndefined()
    expect(savedFor([far, saved], { protocol: 'ssh', host: '10.0.0.1', port: 22 })?.id).toBe('core')
    expect(savedFor([saved], { protocol: 'telnet', host: '10.0.0.1', port: 22 })).toBeUndefined()
    expect(savedFor([{ ...saved, protocol: 'serial' }], { protocol: 'serial', host: '10.0.0.1', port: 22 })).toBeUndefined()
  })
})
