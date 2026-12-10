import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * One button per role (VISUAL-DIRECTION.md, "Buttons"):
 *   reject / cancel a change → secondary (a safe action is never red, never a bare ghost)
 *   approve / confirm a change → primary; a disruptive run → danger-solid (after the typed hostname)
 *   red (danger) only for what destroys or disrupts.
 */
const src = join(__dirname, '../src/renderer/src')
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx$/.test(f) ? [join(d, f)] : []))
const read = (f: string) => readFileSync(join(src, f), 'utf8')
/** Every <Button …>label</Button> with its opening tag and the start of its label. */
const buttons = walk(src).flatMap((f) =>
  [...readFileSync(f, 'utf8').matchAll(/<(?:Button|ArmedButton)\b([^>]*)>\s*((?:<[A-Z]\w* \/>\s*)?[^<{]*)/g)].map((m) => ({ f: relative(src, f), attrs: m[1]!, label: m[2]!.replace(/<[^>]*>/g, '').trim() }))
)

describe('button roles', () => {
  it('Cancel and Reject are secondary everywhere', () => {
    const bad = buttons.filter((b) => /^(Cancel|Reject)$/.test(b.label) && /variant=/.test(b.attrs) && !/variant="secondary"/.test(b.attrs)).map((b) => `${b.f}: ${b.label} ${b.attrs.trim().slice(0, 60)}`)
    expect(bad).toEqual([])
  })

  it('approving a proposal is primary, a disruptive one solid red, and Reject never changes colour with risk', () => {
    const card = read('features/ai/ProposalCard.tsx')
    expect(card).toMatch(/variant=\{d \? 'danger-solid' : 'primary'\}/)
    expect(card).not.toMatch(/variant=\{d \? 'secondary' : 'danger'\}/)
    expect(card).not.toMatch(/variant="ok"/)
  })

  it('the snippet and send-to-many confirmations use the same approve styles', () => {
    // Config: a primary Apply. Disruptive: a slide whose fill is the danger red (no red button to click).
    const snippet = read('features/snippets/SnippetDialogs.tsx')
    expect(snippet).toMatch(/<Button ref=\{approve\} variant="primary"/)
    expect(snippet).toMatch(/<GlassSlideToConfirm[\s\S]*fillClassName="bg-danger text-white"/)
    expect(read('features/multi/MultiDialog.tsx')).not.toMatch(/needsConfirm \? 'danger'/)
  })

  it('safe go-aheads in the confirm dialog are not red', () => {
    expect(read('features/sessions/SessionTree.tsx')).toMatch(/'Connect all', \{ tone: 'primary' \}/)
    expect(read('features/ai/CodeExcerpt.tsx')).toMatch(/'Insert line', \{ tone: 'primary'/)
  })
})
