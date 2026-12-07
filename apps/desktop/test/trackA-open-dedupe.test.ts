import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '@shared/types'

vi.stubGlobal('window', { netaira: { term: { close: vi.fn(async () => {}) } }, addEventListener: () => {} })

const { useUi } = await import('../src/renderer/src/store')
const { openSession, openAnother, openInSplit } = await import('../src/renderer/src/lib/connect')
const { uniqueTitle, splitTitle, baseTitle, connectionCount, connectionName } = await import('../src/renderer/src/lib/tab-title')
const { panes } = await import('../src/renderer/src/lib/layout')

const core = { id: 'core', name: 'core-sw1', host: '10.0.0.1', protocol: 'ssh', port: 22, username: 'admin', platform: 'iosxe' } as Session
const dist = { id: 'dist', name: 'dist-eos1', host: '10.0.0.2', protocol: 'ssh', port: 22, username: 'admin', platform: 'eos' } as Session

describe('tab titles', () => {
  it('numbers a second connection by the shown name, smallest free number first', () => {
    expect(uniqueTitle('core-sw1', [])).toBe('core-sw1')
    expect(uniqueTitle('core-sw1', ['core-sw1'])).toBe('core-sw1 · 2')
    expect(uniqueTitle('core-sw1', ['core-sw1', 'core-sw1 · 3'])).toBe('core-sw1 · 2')
    expect(uniqueTitle('core-sw1', ['core-sw1', 'core-sw1 · 2'])).toBe('core-sw1 · 3')
    expect(baseTitle('core-sw1 · 2')).toBe('core-sw1')
    expect(baseTitle('core-sw1 · 1')).toBe('core-sw1 · 1')
  })

  it('titles a split from all its panes, each once, in reading order', () => {
    expect(splitTitle(['core-sw1'])).toBe('core-sw1')
    expect(splitTitle(['core-sw1', 'dist-eos1'])).toBe('core-sw1 + dist-eos1')
    expect(splitTitle(['core-sw1', '', 'core-sw1'])).toBe('core-sw1')
    expect(splitTitle([])).toBe('')
    // Round 5 (D03): two connections to one device count, so no name is cut.
    expect(splitTitle(['core-sw1 · 2', 'core-sw1 · 3'])).toBe('core-sw1 ×2')
    expect(splitTitle(['core-sw1', 'core-sw1 · 2', 'dist-eos1'])).toBe('core-sw1 ×2 + dist-eos1')
    expect(splitTitle(['dist-eos1', 'core-sw1 · 2'])).toBe('dist-eos1 + core-sw1 · 2')
  })

  it('names one of several connections to a session by its number (round 5, D03/D04)', () => {
    expect(connectionName('core-sw1 · 2', 'core-sw1', 2)).toBe('core-sw1 · 2')
    expect(connectionName('core-sw1', 'core-sw1', 2)).toBe('core-sw1')
    // The others closed: just the session's name.
    expect(connectionName('core-sw1 · 2', 'core-sw1', 1)).toBe('core-sw1')
    // A title from the device prompt is not a number of this session.
    expect(connectionName('edge-r9', 'core-sw1', 2)).toBe('core-sw1')
  })
})

describe('openSession (G1): one tab per saved session unless asked', () => {
  beforeEach(() => useUi.setState({ ...useUi.getInitialState(), sessions: [core, dist] }))

  it('focuses the open tab instead of opening a copy', () => {
    openSession(core)
    openSession(dist)
    expect(useUi.getState().tabs).toHaveLength(2)
    openSession(core)
    const s = useUi.getState()
    expect(s.tabs).toHaveLength(2)
    expect(s.tabs.find((t) => t.tabId === s.activeTabId)?.sessionId).toBe('core')
  })

  it('finds the session in a split pane too, and focuses that pane', () => {
    openSession(core)
    openInSplit(dist)
    openSession(dist)
    openSession(core)
    const s = useUi.getState()
    expect(s.workspaces).toHaveLength(1)
    expect(s.tabs.map((t) => t.title)).toEqual(['core-sw1', 'dist-eos1'])
    expect(s.tabs.find((t) => t.tabId === s.activeTabId)?.sessionId).toBe('core')
  })

  it('a down tab is focused, not doubled', () => {
    openSession(core)
    const id = useUi.getState().tabs[0]!.tabId
    useUi.getState().updateTab({ tabId: id, state: 'down' })
    openSession(dist)
    openSession(core)
    expect(useUi.getState().tabs.filter((t) => t.sessionId === 'core')).toHaveLength(1)
    expect(useUi.getState().activeTabId).toBe(id)
  })

  it('a tab opened before the session was edited to point elsewhere is not reused', () => {
    openSession(core)
    const stale = useUi.getState().tabs[0]!.tabId
    for (const edit of [{ host: '10.0.0.9' }, { port: 2222 }, { username: 'ops' }, { protocol: 'telnet' }, { options: { ssh: { jump: ['bastion'] } } }] as Partial<Session>[]) {
      useUi.setState({ ...useUi.getInitialState(), sessions: [core] })
      openSession(core)
      const old = useUi.getState().tabs[0]!.tabId
      const edited = { ...core, ...edit }
      useUi.setState({ sessions: [edited] })
      openSession(edited)
      const s = useUi.getState()
      expect(s.tabs).toHaveLength(2)
      expect(s.activeTabId).not.toBe(old)
      // The new tab matches the edited session: opening again focuses it, not a third tab.
      openSession(edited)
      expect(useUi.getState().tabs).toHaveLength(2)
    }
    expect(stale).toBeTruthy()
    // An unrelated edit (name, notes) keeps the tab.
    useUi.setState({ ...useUi.getInitialState(), sessions: [core] })
    openSession(core)
    openSession({ ...core, name: 'core-sw1-renamed', notes: 'x' } as Session)
    expect(useUi.getState().tabs).toHaveLength(1)
  })

  it('openAnother opens a numbered copy on purpose', () => {
    openSession(core)
    openAnother(core)
    openAnother(core)
    expect(useUi.getState().tabs.map((t) => t.title)).toEqual(['core-sw1', 'core-sw1 · 2', 'core-sw1 · 3'])
  })

  it('G17: the Open connections count counts connections, not rows', () => {
    openSession(core)
    openInSplit(dist)
    useUi.getState().split('column')
    openAnother(core)
    const s = useUi.getState()
    expect(s.workspaces).toHaveLength(2)
    expect(connectionCount(s.workspaces)).toBe(3)
  })

  it('a copy opened in a split pane is numbered too, so Mod+P never lists two identical rows', () => {
    openSession(core)
    openInSplit(core)
    const s = useUi.getState()
    expect(s.tabs.map((t) => t.title)).toEqual(['core-sw1', 'core-sw1 · 2'])
    expect(panes(s.workspaces[0]!.root)).toHaveLength(2)
  })

  it('reopening a closed copy and opening layouts keep titles unique', () => {
    openSession(core)
    openAnother(core)
    useUi.getState().closeTab(useUi.getState().tabs[1]!.tabId)
    useUi.getState().reopenClosed()
    expect(useUi.getState().tabs.map((t) => t.title)).toEqual(['core-sw1', 'core-sw1 · 2'])
    useUi.getState().openLayout([{ tree: { pane: 'core' }, focusSession: null }, { tree: { split: 'row', sizes: [50, 50], children: [{ pane: 'core' }, { pane: 'dist' }] }, focusSession: null }], 0)
    expect(useUi.getState().tabs.map((t) => t.title)).toEqual(['core-sw1', 'core-sw1 · 2', 'core-sw1 · 3', 'core-sw1 · 4', 'dist-eos1'])
  })
})
