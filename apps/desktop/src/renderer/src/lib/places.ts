import { natural } from './natural'

type FolderLike = { id: string; name: string; parentId: string | null }
type SessionLike = { id: string; name: string; host: string; folderId: string | null }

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
/** Every folder with its label, in the order they read: what a list of folders to pick from shows. */
export function folderOptions(folders: readonly FolderLike[]): { id: string; label: string }[] {
  let rows = listed.get(folders)
  if (!rows) listed.set(folders, (rows = folders.map((f) => ({ id: f.id, label: folderLabel(f, folders) })).sort((a, b) => natural(a.label, b.label))))
  return rows
}

const repeated = new WeakMap<readonly SessionLike[], Map<string, SessionLike[]>>()
/** Where a session is, when another has the same name: its folder, or its address when they share that too. Else undefined. */
export function placeOf(id: string, sessions: readonly SessionLike[], folders: readonly FolderLike[]): string | undefined {
  let map = repeated.get(sessions)
  if (!map) {
    map = new Map()
    for (const same of groupBy(sessions, (s) => s.name).values()) if (same.length > 1) for (const s of same) map.set(s.id, same)
    repeated.set(sessions, map)
  }
  const same = map.get(id)
  if (!same) return undefined
  const s = same.find((x) => x.id === id)!
  if (same.some((x) => x.id !== id && x.folderId === s.folderId)) return s.host || undefined
  const f = folders.find((x) => x.id === s.folderId)
  return f ? folderLabel(f, folders) : 'top level'
}
