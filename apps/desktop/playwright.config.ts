import { defineConfig } from '@playwright/test'
import { readdirSync, statSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

const ci = !!process.env['CI']

/**
 * Specs that measure wall-clock time or animation frames (a startup budget, paste pacing, a flood
 * kept responsive, spring motion, clip playback) or take a process-wide resource (the
 * single-instance lock). They run in a pass of their own, one at a time, after the parallel pool
 * has finished, so no other Electron instance competes with them for CPU.
 */
const SOLO = /(^|[\\/])(perf|paste-pacing|motion|workspace-motion|aira-clips|deep-link|summon|session-host)\.spec\.ts$/

/**
 * Every test launches its own Electron instance with a fresh profile and simulators on port 0, so
 * spec files run side by side: CI uses 3 workers (2 on macOS in ci.yml, 1 in release.yml), local runs half
 * the cores (at most 6); E2E_WORKERS overrides both. Tests inside one file stay in order.
 */
/**
 * CI splits the slowest OS across runners with E2E_SHARD=k/n. Playwright's own --shard runs a
 * project's dependencies whole in every shard, which would repeat the parallel pool before each
 * solo slice; here each shard takes its own spec files, pool and solo alike, assigned largest first
 * to the lightest shard (file size stands in for run time). The solo pass still follows the pool.
 */
function shardOf(env: string | undefined): { pool: RegExp; solo: RegExp } | null {
  const m = /^(\d+)\/(\d+)$/.exec(env ?? '')
  if (!m) return null
  const k = Number(m[1])
  const n = Number(m[2])
  if (n <= 1 || k < 1 || k > n) return null
  const dir = join(__dirname, 'e2e')
  const specs = readdirSync(dir)
    .filter((f) => f.endsWith('.spec.ts'))
    .map((f) => ({ f, size: statSync(join(dir, f)).size }))
    .sort((a, b) => b.size - a.size || a.f.localeCompare(b.f))
  const mine = (files: typeof specs) => {
    const load = Array.from({ length: n }, () => 0)
    const picked: string[] = []
    for (const { f, size } of files) {
      const i = load.indexOf(Math.min(...load))
      load[i]! += size
      if (i === k - 1) picked.push(f)
    }
    const esc = picked.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    return esc.length ? new RegExp(`(^|[\\\\/])(${esc.join('|')})$`) : /$^/
  }
  return { pool: mine(specs.filter((x) => !SOLO.test(x.f))), solo: mine(specs.filter((x) => SOLO.test(x.f))) }
}
const shard = shardOf(process.env['E2E_SHARD'])

const workers = Number(process.env['E2E_WORKERS']) || (ci ? 3 : Math.min(6, Math.max(1, Math.floor(availableParallelism() / 2))))

export default defineConfig({
  globalSetup: join(__dirname, 'e2e', 'build-fixture.ts'),
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers,
  // Locally a failure is a failure: no retry hides a flake. CI allows one retry, and every test
  // that needed it is reported as flaky (the list summary; flaky-reporter: a warning annotation,
  // the job summary and test-results/flaky.json). A flaky test is a bug to fix, not a pass.
  retries: ci ? 1 : 0,
  reporter: ci ? [['github'], ['list'], ['html', { open: 'never' }], ['./e2e/support/flaky-reporter.ts']] : 'list',
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'parallel', testIgnore: SOLO, ...(shard ? { testMatch: shard.pool } : {}) },
    // Runs after the pool. A test that fails outright in the pool skips this pass (the run is red
    // already). Naming a solo spec runs the pool first too: add --no-deps to run only it.
    { name: 'solo', testMatch: shard ? shard.solo : SOLO, workers: 1, dependencies: ['parallel'] }
  ]
})
