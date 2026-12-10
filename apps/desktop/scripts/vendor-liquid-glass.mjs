// Copies the Liquid Glass kit (https://github.com/bilalgursen/liquid-glass, MIT) into
// src/renderer/src/components/liquid-glass byte for byte, with one line added on top of each
// TypeScript file: `// @ts-nocheck`. The kit is written without our `noUncheckedIndexedAccess`,
// and its look depends on its exact source, so we do not edit it; the line only stops our compiler
// from reporting errors inside it (types it exports are still checked where we use them).
//
// Usage: node scripts/vendor-liquid-glass.mjs <path to a clone of the kit> <commit sha>
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [src, sha] = process.argv.slice(2)
if (!src || !sha) throw new Error('usage: vendor-liquid-glass.mjs <kit clone> <commit sha>')
const from = resolve(src, 'src/components/liquid-glass')
const to = resolve(import.meta.dirname, '../src/renderer/src/components/liquid-glass')
const keep = ['SOURCE.md']
const saved = keep.map((f) => [f, readFileSync(join(to, f), 'utf8')])
rmSync(to, { recursive: true, force: true })
cpSync(from, to, { recursive: true })
cpSync(resolve(src, 'LICENSE'), join(to, 'LICENSE'))
for (const [f, body] of saved) writeFileSync(join(to, f), body.replace(/at commit [0-9a-f]{40}/, `at commit ${sha}`))
const HEADER = '// @ts-nocheck -- vendored Liquid Glass kit, see SOURCE.md\n'
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.tsx?$/.test(name)) writeFileSync(p, HEADER + readFileSync(p, 'utf8'))
  }
}
walk(to)
