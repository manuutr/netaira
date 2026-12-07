import { create } from 'zustand'
import type { ChangeReport, CheckId, NeighborView, SnapshotSummary, WatchEvent, WatchInfo } from '@shared/device-reads'
import { useUi } from '../../store'
import { errorText } from '../../lib/errors'
import { announce } from '../a11y/LiveRegion'

export type DeviceView = 'neighbors' | 'check' | 'watch' | 'notes'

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
  open: boolean
  view: DeviceView
  /** The tab a read is running on, and what it is doing. */
  busy: { tabId: string; what: string } | null
  neighbors: Record<string, NeighborView>
  plans: Record<string, CheckPlan>
  reports: Record<string, ChangeReport>
  errors: Record<string, string>
  watches: Record<string, WatchState>
}

export const useDevice = create<State>(() => ({ skip: readSkip(), draw: readDraw(), drawChosen: readDrawChosen(), open: false, view: 'neighbors', busy: null, neighbors: {}, plans: {}, reports: {}, errors: {}, watches: {} }))

export function openDevice(view: DeviceView, tabId?: string): void {
  useDevice.setState({ open: true, view })
  if (!tabId) return
  const s = useDevice.getState()
  // Opening the neighbour view reads them once; Refresh reads again.
  if (view === 'neighbors' && !s.neighbors[tabId] && !s.busy) void loadNeighbors(tabId)
  if (view === 'check' && !s.plans[tabId]) void loadPlan(tabId)
}

export const closeDevice = (): void => useDevice.setState({ open: false })

const setFor = <K extends 'neighbors' | 'plans' | 'reports' | 'errors' | 'watches'>(key: K, tabId: string, value: State[K][string] | undefined) =>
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
    announce(changed ? `${changed} check${changed === 1 ? '' : 's'} differ from the before snapshot` : 'No change since the before snapshot')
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
  for (const k of ['neighbors', 'plans', 'reports', 'errors'] as const) setFor(k, tabId, undefined)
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

/** Save a saved session's notes and update the session list in place. */
export async function saveNotes(sessionId: string, notes: string): Promise<void> {
  const saved = await window.netaira.sessions.setNotes(sessionId, notes)
  useUi.setState((s) => ({ sessions: s.sessions.map((x) => (x.id === saved.id ? saved : x)) }))
}
