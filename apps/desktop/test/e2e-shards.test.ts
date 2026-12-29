import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** A spec no shard runs, or a shard no job runs, would leave every job green with tests missing. */
const root = join(__dirname, '..')

async function specsOf(shard: string): Promise<string[]> {
  vi.resetModules()
  vi.stubEnv('E2E_SHARD', shard)
  const { projects } = (await import('../playwright.config')).default as { projects: { testMatch?: RegExp; testIgnore?: RegExp }[] }
  const all = readdirSync(join(root, 'e2e'), { recursive: true }).map(String).filter((f) => f.endsWith('.spec.ts'))
  return projects.flatMap((p) => all.filter((f) => (!p.testMatch || p.testMatch.test(`/e2e/${f}`)) && !p.testIgnore?.test(`/e2e/${f}`)))
}

describe('app tests split over runners', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })

  for (const file of ['ci.yml', 'release.yml']) {
    it(`${file}: each system runs all of its shards, and together they run every spec once`, async () => {
      const text = readFileSync(join(root, '../../.github/workflows', file), 'utf8')
      const lines = [...text.matchAll(/- \{ os: (\S+), shard: (\d+), shards: (\d+) \}/g)].map((m) => ({ os: m[1]!, shard: Number(m[2]), shards: Number(m[3]) }))
      expect(new Set(lines.map((l) => l.os))).toEqual(new Set(['ubuntu-latest', 'windows-latest', 'macos-latest']))
      const every = (await specsOf('')).sort()
      expect(every.length).toBeGreaterThan(100)
      for (const os of new Set(lines.map((l) => l.os))) {
        const mine = lines.filter((l) => l.os === os)
        expect(mine.map((l) => l.shard).sort(), os).toEqual(Array.from({ length: mine[0]!.shards }, (_, i) => i + 1))
        expect(new Set(mine.map((l) => l.shards)).size, os).toBe(1)
        const run: string[] = []
        for (const l of mine) run.push(...(await specsOf(`${l.shard}/${l.shards}`)))
        expect(run.sort(), os).toEqual(every)
      }
    })
  }
})
