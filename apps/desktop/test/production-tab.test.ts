import { describe, expect, it } from 'vitest'
import type { Session } from '@shared/types'
import { endpointOf, productionTab } from '../src/renderer/src/lib/endpoint'

const session = (host: string, environment?: 'production' | 'lab'): Session =>
  ({ id: 's1', name: 'core-sw1', protocol: 'ssh', host, port: 22, username: 'admin', options: environment ? { environment } : {} }) as unknown as Session

describe('productionTab: what the window says is what main refuses', () => {
  const at = endpointOf(session('10.0.0.1'))
  it('the tag as saved now, while the tab is where the session points', () => {
    expect(productionTab({ endpoint: at, production: false }, session('10.0.0.1', 'production'))).toBe(true)
    // The tag was taken off and nothing else changed: the user's decision about this very device.
    expect(productionTab({ endpoint: at, production: true }, session('10.0.0.1'))).toBe(false)
  })
  it('a tab still on the Production device keeps it after the session moves', () => {
    expect(productionTab({ endpoint: at, production: true }, session('10.9.9.9'))).toBe(true)
    expect(productionTab({ endpoint: at, production: true }, session('10.9.9.9', 'lab'))).toBe(true)
    expect(productionTab({ endpoint: at, production: false }, session('10.9.9.9'))).toBe(false)
  })
  it('nothing without a tab or a session', () => {
    expect(productionTab(undefined, undefined)).toBe(false)
    expect(productionTab({ production: true }, null)).toBe(false)
  })
})
