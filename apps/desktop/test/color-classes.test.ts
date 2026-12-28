import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A color class whose name is not a color of the app draws nothing and says nothing: `bg-warning`
 * (the color is `warn`) left a notice without its amber. Every `bg-*`, and every color class with an
 * opacity (`border-warn/40`), names a color defined in the stylesheets. The glass kit brings its own
 * Tailwind colors and is left out.
 */
const root = join(__dirname, '../src/renderer/src')
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/'))
const css = files.filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(root, f), 'utf8')).join('\n')
const colors = new Set([...[...css.matchAll(/--color-([\w-]+)\s*:/g)].map((m) => m[1]!), 'transparent', 'current', 'inherit', 'white', 'black'])
/** `bg-*` and `text-*` that are not colors. */
const PLAIN = /^(?:cover|contain|center|none|fixed|local|scroll|repeat.*|no-repeat|clip-.*|origin-.*|blend-.*|gradient-.*|linear-.*|(?:xs|sm|base|lg|\d?xl|2xs|title))$/
const CLASS = /(?<![\w-])(?:bg-([a-z][a-z0-9-]*)(?![\w[-])|(?:text|border(?:-[trblxy])?|ring|fill|stroke|outline|from|via|to|decoration|divide)-([a-z][a-z0-9-]*)\/\d+)/g

const unknown = (source: string): string[] => [...source.matchAll(CLASS)].filter((m) => !colors.has((m[1] ?? m[2])!) && !PLAIN.test((m[1] ?? m[2])!)).map((m) => m[0])

describe('color classes name a color that exists', () => {
  it('finds a wrong name', () => {
    expect(colors.size).toBeGreaterThan(20)
    expect(unknown('border border-warning/40 bg-warning/10 bg-warn-soft/40 text-fg bg-cover bg-gradient-to-r text-sm/5')).toEqual(['border-warning/40', 'bg-warning'])
  })

  it('in every component', () => {
    const wrong = files
      .filter((f) => f.endsWith('.tsx') && !f.startsWith('components/liquid-glass/') && f !== 'design/GlassPreview.tsx')
      .flatMap((f) => unknown(readFileSync(join(root, f), 'utf8')).map((c) => `${f}: ${c}`))
    expect(wrong).toEqual([])
  })
})
