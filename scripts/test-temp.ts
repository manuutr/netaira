import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * One temporary folder per test run, removed at its end: many tests make folders under tmpdir() and
 * a failed one never gets to remove its own. The name is short because Unix socket paths are limited
 * (about 104 characters). Runs before the workers start, which inherit the environment.
 */
export default function testTemp(): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'nt-'))
  const names = ['TMPDIR', 'TEMP', 'TMP'] as const
  const before = names.map((n) => process.env[n])
  for (const n of names) process.env[n] = dir
  return () => {
    names.forEach((n, i) => {
      if (before[i] === undefined) delete process.env[n]
      else process.env[n] = before[i]
    })
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch (e) {
      console.warn(`The temporary test folder could not be removed: ${dir}`, e) // a file still open on Windows
    }
  }
}
