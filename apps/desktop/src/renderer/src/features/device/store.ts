import { create } from 'zustand'
import { addressNote, hostPath, type ChangeReport, type CheckId, type FindHostView, type NeighborView, type SnapshotSummary, type WatchEvent, type WatchInfo } from '@shared/device-reads'
import { useUi } from '../../store'
import { terminals } from '../../lib/terminals'
import { errorText } from '../../lib/errors'
import { announce } from '../a11y/LiveRegion'

export type DeviceView = 'neighbors' | 'check' | 'watch' | 'find' | 'notes'

/** A watch as the panel shows it: the reads so far (newest last), and why it ended. */
export interface WatchState {
  info: WatchInfo
  reads: WatchEvent[]
  ended?: string
}

/** Reads kept per watch in the panel. */
const MAX_READS = 60

export interface CheckPlan {
  platform: string
  checks: { id: CheckId; label: string; command: string }[]
  before: SnapshotSummary | null
}

const DRAW_KEY = 'hopline.neighbors.draw'
export type NeighborDraw = 'diagram' | 'list'
const readDraw = (): NeighborDraw => {
  try {
    return localStorage.getItem(DRAW_KEY) === 'list' ? 'list' : 'diagram'
  } catch {
    return 'diagram'
  }
}
/** The engineer picked Diagram or List (otherwise the panel's width decides, round 5). */
const readDrawChosen = (): boolean => {
  try {
    return localStorage.getItem(DRAW_KEY) !== null
  } catch {
    return false
  }
}
/** Diagram or list for the neighbours, remembered on this machine. */
export function setNeighborDraw(draw: NeighborDraw): void {
  useDevice.setState({ draw, drawChosen: true })
  try {
    localStorage.setItem(DRAW_KEY, draw)
  } catch {
    // Storage disabled: the choice holds until the window reloads.
  }
}

const FOLLOW_KEY = 'hopline.findHost.follow'
const readFollow = (): boolean => {
  try {
    return localStorage.getItem(FOLLOW_KEY) === '1'
  } catch {
    return false
  }
}
/** Find host: follow saved switches without asking at each hop (remembered on this machine). */
export function setFollow(follow: boolean): void {
  useDevice.setState({ follow })
  try {
    localStorage.setItem(FOLLOW_KEY, follow ? '1' : '0')
  } catch {
    // Storage disabled: the choice holds until the window reloads.
  }
}

const SKIP_KEY = 'hopline.changeCheck.skip'
/** Checks the user unticked, remembered on this machine (a big routing table is the usual one). */
function readSkip(): CheckId[] {
  try {
    const v = JSON.parse(localStorage.getItem(SKIP_KEY) ?? '[]') as unknown
    return Array.isArray(v) ? (v.filter((x) => typeof x === 'string') as CheckId[]) : []
  } catch {
    return []
  }
}

interface State {
  /** Checks left out of the next before snapshot. */
  skip: CheckId[]
  draw: NeighborDraw
  drawChosen: boolean
  /** Find host follows saved switches by itself. */
  follow: boolean
  /** Find host… was chosen: its view focuses the address field once. */
  focusFind: boolean
  open: boolean
  view: DeviceView
  /** The tab a read is running on, and what it is doing. */
  busy: { tabId: string; what: string } | null
  neighbors: Record<string, NeighborView>
  plans: Record<string, CheckPlan>
  reports: Record<string, ChangeReport>
  errors: Record<string, string>
  watches: Record<string, WatchState>
  finds: Record<string, FindHostView>
}

export const useDevice = create<State>(() => ({ skip: readSkip(), draw: readDraw(), drawChosen: readDrawChosen(), follow: readFollow(), focusFind: false, open: false, view: 'neighbors', busy: null, neighbors: {}, plans: {}, reports: {}, errors: {}, watches: {}, finds: {} }))

export function openDevice(view: DeviceView, tabId?: string): void {
  useDevice.setState({ open: true, view, ...(view === 'find' ? { focusFind: true } : {}) })
  if (!tabId) return
  const s = useDevice.getState()
  // Opening the neighbour view reads them once; Refresh reads again.
  if (view === 'neighbors' && !s.neighbors[tabId] && !s.busy) void loadNeighbors(tabId)
  if (view === 'check' && !s.plans[tabId]) void loadPlan(tabId)
}

/** Close the panel; focus inside it goes back to the terminal instead of being dropped on <body>. */
export function closeDevice(): void {
  const inside = !!document.activeElement?.closest('[data-device-panel]')
  useDevice.setState({ open: false })
  const id = useUi.getState().activeTabId
  if (inside && id) terminals.get(id)?.focus()
}

const setFor = <K extends 'neighbors' | 'plans' | 'reports' | 'errors' | 'watches' | 'finds'>(key: K, tabId: string, value: State[K][string] | undefined) =>
  useDevice.setState((s) => {
    const next = { ...s[key] } as Record<string, unknown>
    if (value === undefined) delete next[tabId]
    else next[tabId] = value
    return { [key]: next } as Partial<State>
  })

async function task<T>(tabId: string, what: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (useDevice.getState().busy) return undefined
  useDevice.setState({ busy: { tabId, what } })
  setFor('errors', tabId, undefined)
  try {
    return await fn()
  } catch (e) {
    setFor('errors', tabId, errorText(e))
    return undefined
  } finally {
    useDevice.setState({ busy: null })
  }
}

export function loadNeighbors(tabId: string): Promise<void> {
  return task(tabId, 'Reading CDP and LLDP neighbors…', async () => {
    const v = await window.netaira.device.neighbors(tabId)
    setFor('neighbors', tabId, v)
    announce(`${v.links.length} neighbor${v.links.length === 1 ? '' : 's'}`)
  }).then(() => undefined)
}

export function loadPlan(tabId: string): Promise<void> {
  return window.netaira.device.checkPlan(tabId).then(
    (p) => setFor('plans', tabId, p),
    (e: unknown) => setFor('errors', tabId, errorText(e))
  )
}

export function toggleCheck(id: CheckId, on: boolean): void {
  const skip = on ? useDevice.getState().skip.filter((x) => x !== id) : [...new Set([...useDevice.getState().skip, id])]
  useDevice.setState({ skip })
  try {
    localStorage.setItem(SKIP_KEY, JSON.stringify(skip))
  } catch {
    // Storage full or disabled: the choice holds until the window reloads.
  }
}

// ------------------------------------------------------------------ find host

/** What a screen reader hears when a search ends. */
const findAnnounce = (v: FindHostView): string => {
  const path = hostPath(v)
  return v.state === 'next' ? `${path}. Follow to ${v.next?.name ?? 'the next switch'}?` : [path, v.reason].filter(Boolean).join('. ')
}

export function findHost(tabId: string, query: string): Promise<void> {
  return task(tabId, `Finding ${query}…`, async () => {
    // A new search replaces the last one's result (it was about another address, or an older read).
    setFor('finds', tabId, undefined)
    const v = await window.netaira.device.findHost(tabId, query, useDevice.getState().follow)
    setFor('finds', tabId, v)
    announce(findAnnounce(v))
  }).then(() => undefined)
}

/** Go on to the saved switch the search stopped at. */
export function followHost(tabId: string): Promise<void> {
  const to = useDevice.getState().finds[tabId]?.next?.name
  return task(tabId, `Reading ${to ?? 'the next switch'}…`, async () => {
    const v = await window.netaira.device.followHost(tabId, useDevice.getState().follow)
    setFor('finds', tabId, v)
    announce(findAnnounce(v))
  }).then(() => undefined)
}

/** Stop the read running on the tab. */
export function stopRead(tabId: string): void {
  void window.netaira.device.cancel(tabId).catch(() => undefined)
}

export function takeBefore(tabId: string): Promise<void> {
  return task(tabId, 'Taking the before snapshot…', async () => {
    const plan = useDevice.getState().plans[tabId]
    const skip = useDevice.getState().skip
    const chosen = plan?.checks.map((c) => c.id).filter((id) => !skip.includes(id))
    const before = await window.netaira.device.checkBefore(tabId, chosen?.length ? chosen : undefined)
    if (plan) setFor('plans', tabId, { ...plan, before })
    else await loadPlan(tabId)
    setFor('reports', tabId, undefined)
    announce('Before snapshot taken')
  }).then(() => undefined)
}

export function compareNow(tabId: string): Promise<void> {
  return task(tabId, 'Reading again and comparing…', async () => {
    const r = await window.netaira.device.checkAfter(tabId)
    setFor('reports', tabId, r)
    const changed = r.checks.filter((c) => c.outcome === 'changed' || c.outcome === 'unreadable').length
    const said = changed ? `${changed} check${changed === 1 ? '' : 's'} differ from the before snapshot` : 'No change since the before snapshot'
    const moved = addressNote(r)
    announce(moved ? `${said}. ${moved}` : said)
  }).then(() => undefined)
}

export async function discardBefore(tabId: string): Promise<void> {
  await window.netaira.device.checkForget(tabId).catch(() => undefined)
  const plan = useDevice.getState().plans[tabId]
  if (plan) setFor('plans', tabId, { ...plan, before: null })
  setFor('reports', tabId, undefined)
}

/** A tab closed: drop what the panel shows for it (main keeps the snapshot by session until quit). */
export function forgetTab(tabId: string): void {
  for (const k of ['neighbors', 'plans', 'reports', 'errors', 'finds'] as const) setFor(k, tabId, undefined)
  // Main ends the watch of a closed tab; the panel forgets it.
  setFor('watches', tabId, undefined)
}

// ------------------------------------------------------------------ watch

let listening = false
/** Told when a watch read changed lines (the activity list's Finished row and tab dot). */
let onWatchChange: ((tabId: string) => void) | undefined
export const setWatchChangeListener = (f: (tabId: string) => void): void => void (onWatchChange = f)
/** Listen for watch reads once per window, and pick up watches that survived a reload. */
export function listenWatches(): void {
  if (listening) return
  listening = true
  window.netaira.watch.onEvent((e) => {
    const w = useDevice.getState().watches[e.tabId]
    if (!w || w.info.id !== e.id) return
    if (e.done) return setFor('watches', e.tabId, { ...w, ended: e.reason ?? 'stopped' })
    const info = { ...w.info, runs: e.run ?? w.info.runs }
    setFor('watches', e.tabId, { ...w, info, reads: [...w.reads, e].slice(-MAX_READS) })
    if (e.changedCount) {
      // With untilChange main ends the watch itself ("the output changed"), reload or not.
      announce(`${w.info.command}: ${e.changedCount} line${e.changedCount === 1 ? '' : 's'} changed${w.info.untilChange ? '. Watch stopped' : ''}`)
      onWatchChange?.(e.tabId)
    }
  })
  void window.netaira.watch.list().then((list) => {
    for (const info of list) if (!useDevice.getState().watches[info.tabId]) setFor('watches', info.tabId, { info, reads: [] })
  }, () => undefined)
}

export function startWatch(tabId: string, command: string, intervalSec: number, inTab = false, untilChange = false): Promise<void> {
  listenWatches()
  return task(tabId, 'Starting the watch…', async () => {
    const info = await window.netaira.watch.start({ tabId, command, intervalSec, ...(inTab ? { inTab } : {}), ...(untilChange ? { untilChange } : {}) })
    setFor('watches', tabId, { info, reads: [] })
  }).then(() => undefined)
}

export function stopWatch(tabId: string): void {
  const w = useDevice.getState().watches[tabId]
  if (w && !w.ended) void window.netaira.watch.stop(w.info.id).catch(() => undefined)
}

export const clearWatch = (tabId: string): void => setFor('watches', tabId, undefined)

// ------------------------------------------------------------------ notes

/** Notes on their way to main, per session: a save that starts meanwhile builds on them. */
const sending = new Map<string, string>()

/** Save a saved session's notes, edited from `from`, and update the session list in place. False: other notes were saved since, and are in the list now. */
export async function saveNotes(sessionId: string, notes: string, from: string): Promise<boolean> {
  const send = (base: string) => {
    const call = window.netaira.sessions.setNotes(sessionId, notes, base)
    sending.set(sessionId, notes)
    return call.finally(() => sending.get(sessionId) === notes && sending.delete(sessionId))
  }
  let saved = await send(sending.get(sessionId) ?? from)
  // Built on a save that failed after all: what is stored is still what this text was edited from.
  if (saved.notes !== notes && saved.notes === from) saved = await send(from)
  useUi.setState((s) => ({ sessions: s.sessions.map((x) => (x.id === saved.id ? saved : x)) }))
  return saved.notes === notes
}
