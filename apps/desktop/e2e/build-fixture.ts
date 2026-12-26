import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FullConfig } from '@playwright/test'
import pkg from '../package.json'
import testTemp from '../../../scripts/test-temp'

/** Fixtures own a separate Electron app. Packaging only ever consumes out/. */
export default function buildFixture(config: FullConfig): () => void {
  const desktop = join(__dirname, '..')
  // npm ci runs no install scripts (.npmrc), so Electron fetches its binary on first use. Fetch it
  // once here: parallel workers would each fetch it, and one spawning it mid-write fails (ETXTBSY).
  execFileSync(process.execPath, ['-e', "require('electron')"], { cwd: desktop, stdio: 'inherit' })
  const builds = join(desktop, 'out-test')
  mkdirSync(builds, { recursive: true })
  const out = mkdtempSync(join(builds, 'run-'))
  const vite = join(require.resolve('electron-vite/package.json'), '../bin/electron-vite.js')
  execFileSync(process.execPath, [vite, 'build', '--mode', 'test', '--outDir', out], { cwd: desktop, stdio: 'inherit' })
  writeFileSync(join(out, 'package.json'), JSON.stringify({ name: pkg.name, version: pkg.version, main: 'main/index.js' }))
  copyFileSync(join(desktop, 'dev-app-update.yml'), join(out, 'dev-app-update.yml'))
  process.env.NETAIRA_TEST_APP = out
  // The capture scripts leave their pictures in the temporary folder for the next step.
  const removeTemp = config.configFile?.includes('capture') ? () => {} : testTemp()
  return () => {
    removeTemp()
    rmSync(out, { recursive: true, force: true })
  }
}
