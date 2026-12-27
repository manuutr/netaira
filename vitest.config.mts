import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  define: { __NETAIRA_DEV_LAB__: true },
  resolve: { alias: { '@shared': resolve(import.meta.dirname, 'apps/desktop/src/shared') } },
  test: { globalSetup: ['./scripts/test-temp.ts'], include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts', 'bench/*.test.ts'] }
})
