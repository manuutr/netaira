import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The design-system rules that are not colours (docs/design/VISUAL-DIRECTION.md): radius,
 * elevation, type and the button's disabled state. design-tokens.test.ts covers contrast.
 */
const src = join(__dirname, '../src/renderer/src')
// Tokens first (styles/tokens.css), then the rules that use them (styles.css).
const css = ['styles/tokens.css', 'styles.css'].map((f) => readFileSync(join(src, f), 'utf8')).join('\n')

/** The vendored Liquid Glass kit is checked upstream and never edited here (components/liquid-glass/SOURCE.md). */
function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f)
    if (f === 'liquid-glass') continue
    if (statSync(p).isDirectory()) files(p, out)
    else if (/\.(tsx?|css)$/.test(f)) out.push(p)
  }
  return out
}

/** Class tokens inside string literals (className strings, cva, cn args): never identifiers or comments. */
function classTokens(source: string): string[] {
  const out: string[] = []
  for (const line of source.split('\n')) {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue
    for (const m of line.matchAll(/(['"`])((?:(?!\1).)*)\1/g)) out.push(...m[2]!.split(/\s+/).filter(Boolean))
  }
  return out
}

const SIDES = '(?:t|b|l|r|s|e|tl|tr|bl|br|ss|se|es|ee)'
/** A radius class: bare `rounded`, `rounded-2xl`, `rounded-[Npx]` (any side, any variant prefix). */
const RAW_RADIUS = new RegExp(`(?:^|:)rounded(?:-${SIDES})?(?:-2xl|-\\[[^\\]]+\\])?$`)
const OK_RADIUS = new RegExp(`(?:^|:)rounded(?:-${SIDES})?-(?:sm|md|lg|xl|full|none)$`)
/** Persona avatars: the mascot tile's own corner at every size (VISUAL-DIRECTION.md, "Mascots"). */
const EXEMPT_RADIUS = /rounded-\[22%\]$/

/**
 * Files outside the design system (other batches of the 2026-12 premium pass, or not yet in one),
 * with the raw radii they had then. The
 * count may only go down: when a file reaches 0, drop it from this list.
 */
const RADIUS_ALLOWED: Record<string, number> = {
  'features/ai/AiPanel.tsx': 1,
  'features/ai/AssistantComposer.tsx': 1,
  'features/ai/ProposalCard.tsx': 1,
  'features/ai/StepRow.tsx': 1,
  'features/ai/Suggestions.tsx': 1,
  'features/backups/BackupsDialog.tsx': 1,
  'features/credentials/ReplacePasswordsDialog.tsx': 1,
  'features/device/DevicePanel.tsx': 1,
  'features/files/FilePreviewDialog.tsx': 1,
  'features/files/ScpDirectory.tsx': 2,
  'features/fleet/FleetView.tsx': 5,
  'features/inline/chip.tsx': 1,
  'features/layout/TabCycler.tsx': 1,
  'features/overrides/OverridesDialog.tsx': 1,
  'features/sessions/SessionTree.tsx': 3,
  'features/terminal/ConnectionStrip.tsx': 2,
  'features/terminal/TranscriptTools.tsx': 1,
  'features/themes/PaletteBrowser.tsx': 1,
  'features/themes/TerminalPreview.tsx': 2,
  'features/themes/ThemesPanel.tsx': 1,
  'features/trust/EgressDialog.tsx': 1,
  'features/workspace/WorkspaceTools.tsx': 3
}

describe('radius (VISUAL-DIRECTION.md, "Radius")', () => {
  it('the scale is 4 / 6 / 8 / 12, with 2xl only as a retired alias of xl', () => {
    const r = (k: string) => new RegExp(`--radius-${k}:\\s*([^;]+);`).exec(css)?.[1]
    expect([r('sm'), r('md'), r('lg'), r('xl')]).toEqual(['4px', '6px', '8px', '12px'])
    expect(r('2xl')).toBe('12px')
  })

  it('no bare `rounded`, `rounded-2xl` or `rounded-[Npx]` in renderer classes (other batches: ratchet)', () => {
    const over: string[] = []
    for (const file of files(src).filter((f) => /\.tsx?$/.test(f))) {
      const rel = relative(src, file).replaceAll('\\', '/')
      const raw = classTokens(readFileSync(file, 'utf8')).filter((t) => t.includes('rounded') && RAW_RADIUS.test(t) && !OK_RADIUS.test(t) && !EXEMPT_RADIUS.test(t))
      if (raw.length > (RADIUS_ALLOWED[rel] ?? 0)) over.push(`${rel}: ${raw.join(' ')}`)
    }
    expect(over).toEqual([])
  })

  it('the lint catches the shapes it bans', () => {
    const hits = ['rounded', 'rounded-2xl', 'rounded-[3px]', 'first:rounded-bl-[3px]', 'before:rounded-r', 'rounded-md', 'rounded-l-md', 'rounded-[22%]'].filter(
      (t) => RAW_RADIUS.test(t) && !OK_RADIUS.test(t) && !EXEMPT_RADIUS.test(t)
    )
    expect(hits).toEqual(['rounded', 'rounded-2xl', 'rounded-[3px]', 'first:rounded-bl-[3px]', 'before:rounded-r'])
  })

  it('stylesheets use radius tokens, never a raw pixel radius', () => {
    const raw: string[] = []
    for (const file of files(src).filter((f) => f.endsWith('.css')))
      for (const m of readFileSync(file, 'utf8').matchAll(/border-radius:\s*([^;]+);/g))
        if (!/var\(--(radius|panel-radius)|inherit|^0$|^50%$/.test(m[1]!.trim())) raw.push(`${relative(src, file)}: ${m[1]}`)
    expect(raw).toEqual([])
  })
})

describe('elevation (VISUAL-DIRECTION.md, "Elevation")', () => {
  it('e3, e4 and e5 exist; menu, dialog, toast and the retired overlay are aliases of them', () => {
    for (const k of ['e3', 'e4', 'e5']) expect(css).toMatch(new RegExp(`--shadow-${k}: `))
    expect(css).toContain('--shadow-menu: var(--shadow-e3);')
    expect(css).toContain('--shadow-dialog: var(--shadow-e4);')
    expect(css).toContain('--shadow-toast: var(--shadow-e5);')
    expect(css).toContain('--shadow-overlay: var(--shadow-e3);')
  })

  it('the design primitives and stylesheets use the e-levels, not the legacy names', () => {
    const legacy: string[] = []
    // tokens.css defines the legacy aliases; every other primitive and stylesheet uses the e-levels.
    for (const file of files(join(src, 'design')).concat(files(join(src, 'styles'))).filter((f) => !f.endsWith('tokens.css'))) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/shadow-(menu|dialog|toast|overlay)\b/g)) legacy.push(`${relative(src, file)}: ${m[0]}`)
    }
    expect(legacy).toEqual([])
  })

  it('one edge per surface: the terminal pill has no border under its ring', () => {
    const pill = /\.terminal-pill \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(pill).not.toMatch(/border:/)
    expect(pill).toMatch(/box-shadow: var\(--shadow-e3\)/)
  })
})

describe('type (VISUAL-DIRECTION.md, "Type")', () => {
  it('figures are proportional by default (tabular-nums is opt-in)', () => {
    const body = /body \{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(body).not.toMatch(/tnum/)
    expect(body).toMatch(/font-feature-settings: var\(--font-ui-features\)/)
  })

  it('the UI font follows the OS, with Inter as the fallback; tracking is Inter-only', () => {
    expect(css).toMatch(/--font-sans: var\(--font-ui\);/)
    expect(css).toMatch(/:root \{\n  --font-ui: 'Inter Variable'/)
    expect(css).toMatch(/:root\[data-os='darwin'\] \{\n  --font-ui: -apple-system, BlinkMacSystemFont, 'SF Pro Text'/)
    expect(css).toMatch(/:root\[data-os='win32'\] \{\n  --font-ui: 'Segoe UI Variable Text'/)
    expect(css).toMatch(/:root:is\(\[data-os='darwin'\], \[data-os='win32'\]\) \{[^}]*--track-sm: normal;/)
    const preload = readFileSync(join(__dirname, '../src/preload/index.ts'), 'utf8')
    expect(preload).toMatch(/root\.dataset\.os = process\.platform/)
  })

  it('the scale is 11 / 12 / 13 / 14 plus one 17 px title step', () => {
    const size = (k: string) => new RegExp(`--text-${k}:\\s*([^;]+);`).exec(css)?.[1]
    expect(['2xs', 'xs', 'sm', 'base', 'title'].map(size)).toEqual(['0.6875rem', '0.75rem', '0.8125rem', '0.875rem', '1.0625rem'])
    expect(css).toContain('--text-title--font-weight: 600;')
  })

  it('dialog titles are 14 px semibold (text-base)', () => {
    const dialog = readFileSync(join(src, 'design/Dialog.tsx'), 'utf8')
    expect([...dialog.matchAll(/<D\.Title className="([^"]+)"/g)].map((m) => m[1]).every((c) => c!.includes('text-base font-semibold'))).toBe(true)
  })
})

describe('buttons (VISUAL-DIRECTION.md, "Hover and press")', () => {
  const button = readFileSync(join(src, 'design/Button.tsx'), 'utf8')
  it('a disabled primary or danger button keeps a faint form of its variant', () => {
    expect(button).toMatch(/primary: '[^']*disabled:bg-accent\/20/)
    expect(button).toMatch(/'danger-solid': '[^']*disabled:bg-danger\/25/)
    expect(button).toMatch(/danger: '[^']*disabled:bg-danger-soft/)
    // No one-size disabled fill in the base class any more.
    expect(/const button = cva\(\n\s*'([^']*)'/.exec(button)?.[1]).not.toMatch(/disabled:bg-/)
  })

  it('destructive buttons never scale on press', () => {
    expect(button).toMatch(/danger: 'hop-press-flat /)
    expect(button).toMatch(/'danger-solid': 'hop-press-flat /)
    expect(css).toMatch(/\.hop-press:not\(:disabled, \.hop-press-flat\):active \{\n\s*scale: 0\.97;/)
  })

  it('disabledReason feeds the tooltip and aria-describedby', () => {
    expect(button).toMatch(/disabledReason\?: string/)
    expect(button).toMatch(/aria-describedby=\{[^}]*reasonId/)
    expect(button).toMatch(/<Tooltip label=\{disabledReason\}/)
  })
})

describe('one of each', () => {
  it('no batch markers are left: the tokens and props they waited for exist', () => {
    const left = files(src).filter((f) => /TODO\(batch\d\)/.test(readFileSync(f, 'utf8'))).map((f) => relative(src, f))
    expect(left).toEqual([])
  })
  it('there is one Disclosure: lib/disclosure re-exports design/Disclosure', () => {
    expect(readFileSync(join(src, 'lib/disclosure.tsx'), 'utf8')).toMatch(/export \{ Disclosure \} from '\.\.\/design\/Disclosure'/)
  })
})
