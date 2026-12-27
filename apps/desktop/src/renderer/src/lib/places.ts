import type { Session } from '@shared/types'
import { endpointOf } from '@shared/endpoint'
import { editedSince, viaJump } from './endpoint'
import { endpoint } from './quickconnect'

type FolderLike = { id: string; name: string; parentId: string | null }

/** "A / B / Core", from the top, as names. */
function pathOf(f: FolderLike, byId: ReadonlyMap<string, FolderLike>): string[] {
  const parts = [f.name]
  const seen = new Set([f.id])
  for (let p = f.parentId ? byId.get(f.parentId) : undefined; p && !seen.has(p.id); p = p.parentId ? byId.get(p.parentId) : undefined) {
    seen.add(p.id)
    parts.unshift(p.name)
  }
  return parts
}

const groupBy = <T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> => {
  const m = new Map<string, T[]>()
  for (const r of rows) {
    const k = key(r)
    const g = m.get(k)
    if (g) g.push(r)
    else m.set(k, [r])
  }
  return m
}

/** Once per list: the store replaces it on every change, and a picker draws a row for every folder. */
const labels = new WeakMap<readonly FolderLike[], Map<string, string>>()
function labelsOf(folders: readonly FolderLike[]): Map<string, string> {
  const known = labels.get(folders)
  if (known) return known
  const out = new Map<string, string>()
  const byId = new Map(folders.map((f) => [f.id, f]))
  for (const [name, same] of groupBy(folders, (f) => f.name)) {
    if (same.length === 1) {
      out.set(same[0]!.id, name)
      continue
    }
    const paths = same.map((f) => pathOf(f, byId))
    // How many folders end the same way, for every ending: the first ending only one has is its label.
    const ends = new Map<string, number>()
    const endOf = (p: string[], n: number) => JSON.stringify(p.slice(-n))
    for (const p of paths) for (let n = 1; n <= p.length; n++) ends.set(endOf(p, n), (ends.get(endOf(p, n)) ?? 0) + 1)
    same.forEach((f, i) => {
      const p = paths[i]!
      let n = 2
      while (n < p.length && ends.get(endOf(p, n))! > 1) n++
      out.set(f.id, p.length > 1 ? p.slice(-n).join(' / ') : `${name} (top level)`)
    })
  }
  labels.set(folders, out)
  return out
}

/** "Core", or "FRA1 / Core" when another folder has the same name: as much of the path as tells them apart. */
export const folderLabel = (f: FolderLike, folders: readonly FolderLike[]): string => labelsOf(folders).get(f.id) ?? f.name

const listed = new WeakMap<readonly FolderLike[], { id: string; label: string }[]>()
/** Every folder with its label, as the sidebar lists them (each under its parent, in the order set there): what a list of folders to pick from shows. */
export function folderOptions(folders: readonly FolderLike[]): { id: string; label: string }[] {
  const known = listed.get(folders)
  if (known) return known
  const ids = new Set(folders.map((f) => f.id))
  const under = groupBy(folders, (f) => (f.parentId && ids.has(f.parentId) ? f.parentId : ''))
  const rows: { id: string; label: string }[] = []
  const seen = new Set<string>()
  const add = (f: FolderLike): void => {
    if (seen.has(f.id)) return
    seen.add(f.id)
    rows.push({ id: f.id, label: folderLabel(f, folders) })
    for (const c of under.get(f.id) ?? []) add(c)
  }
  for (const f of under.get('') ?? []) add(f)
  // Only a loop of parents is left: still offered.
  for (const f of folders) add(f)
  listed.set(folders, rows)
  return rows
}

const places = new WeakMap<readonly Session[], { folders: readonly FolderLike[]; map: Map<string, string> }>()
/** Worked out once per list, for every name two sessions have. */
function placesOf(sessions: readonly Session[], folders: readonly FolderLike[]): Map<string, string> {
  const known = places.get(sessions)
  if (known?.folders === folders) return known.map
  const map = new Map<string, string>()
  const byId = new Map(folders.map((f) => [f.id, f]))
  // Each step only for those the step before left the same.
  const steps: ((s: Session) => string)[] = [
    (s) => { const f = s.folderId ? byId.get(s.folderId) : undefined; return f ? folderLabel(f, folders) : 'top level' },
    (s) => s.host,
    (s) => endpoint({ ...s, username: '' }),
    (s) => endpoint(s) + viaJump(s, sessions)
  ]
  const tell = (same: Session[], step: number): void => {
    for (const [text, still] of groupBy(same, steps[step]!)) {
      if (still.length > 1 && step + 1 < steps.length) tell(still, step + 1)
      else if (text) for (const s of still) map.set(s.id, text)
    }
  }
  for (const same of groupBy(sessions, (s) => s.name).values()) if (same.length > 1) tell(same, 0)
  places.set(sessions, { folders, map })
  return map
}

/**
 * Where a session is, when another has the same name: its folder; its address when they share that, with
 * the port, user or jump host when only those differ. `tab`: the open tab that is used, which may still be on the
 * address from before an edit; then that address, whatever the name. Else undefined.
 */
export function placeOf(id: string, sessions: readonly Session[], folders: readonly FolderLike[], tab?: { endpoint?: string }): string | undefined {
  const s = tab?.endpoint !== undefined ? sessions.find((x) => x.id === id) : undefined
  if (s && tab!.endpoint !== endpointOf(s)) return editedSince(tab!, s, sessions)?.from
  return placesOf(sessions, folders).get(id)
}
