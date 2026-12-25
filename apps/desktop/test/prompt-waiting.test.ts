import type { PromptRequest } from '@shared/types'
import { expect, it } from 'vitest'
import { waitsForTab } from '../src/renderer/src/features/prompts/waiting'

const ask = (tabId?: string) => ({ id: 'p', tabId, attempt: 1, prompt: { kind: 'secret', secret: 'password', host: 'h', label: 'Password' } }) as unknown as PromptRequest
const tabs = [
  { tabId: 'a', state: 'connected' as const },
  { tabId: 'b', state: 'reconnecting' as const },
  { tabId: 'c', state: 'connecting' as const }
]

it('a background reconnect keeps its question until its tab is focused; anything just opened asks at once', () => {
  expect(waitsForTab(ask('b'), tabs, 'a')).toBe(true)
  expect(waitsForTab(ask('b'), tabs, 'b')).toBe(false)
  expect(waitsForTab(ask('c'), tabs, 'a')).toBe(false)
  // Not about a tab, or about one that is gone: nothing to wait for.
  expect(waitsForTab(ask(), tabs, 'a')).toBe(false)
  expect(waitsForTab(ask('gone'), tabs, 'a')).toBe(false)
})
