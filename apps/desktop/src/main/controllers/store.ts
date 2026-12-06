import { randomUUID } from 'node:crypto'
import { merakiHost, type ControllerInfo, type ControllerKind } from '@shared/controllers'

/**
 * Saved controllers: kind, name, host, port, the credential profile and the trusted certificate pin.
 * No secret is stored here: the password lives in the credential profile (vault or 1Password).
 */
const KEY = 'controllers'

interface SettingsRepo {
  getSetting(key: string): string | undefined
  setSetting(key: string, value: string | null): void
}

const KINDS: ControllerKind[] = ['catalyst-center', 'apic', 'meraki']

export class ControllerStore {
  constructor(private readonly repo: SettingsRepo) {}

  list(): ControllerInfo[] {
    const raw = this.repo.getSetting(KEY)
    if (!raw) return []
    try {
      const j = JSON.parse(raw) as unknown
      return Array.isArray(j) ? (j as ControllerInfo[]).filter((c) => c && KINDS.includes(c.kind) && typeof c.id === 'string' && (c.kind !== 'meraki' || (!!c.meraki && merakiHost(c.meraki.region) === c.host))) : []
    } catch {
      return []
    }
  }

  get(id: string): ControllerInfo | undefined {
    return this.list().find((c) => c.id === id)
  }

  save(c: Omit<ControllerInfo, 'id' | 'pinnedAt'> & { id?: string }, at = Date.now()): ControllerInfo {
    const all = this.list()
    const prev = c.id ? all.find((x) => x.id === c.id) : undefined
    const next: ControllerInfo = { ...c, id: prev?.id ?? randomUUID(), pinnedAt: prev && prev.pin === c.pin ? prev.pinnedAt : at }
    this.repo.setSetting(KEY, JSON.stringify(prev ? all.map((x) => (x.id === next.id ? next : x)) : [...all, next]))
    return next
  }

  remove(id: string): void {
    const all = this.list().filter((c) => c.id !== id)
    this.repo.setSetting(KEY, all.length ? JSON.stringify(all) : null)
  }
}
