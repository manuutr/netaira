import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * One way to say something went wrong: "Could not save the theme". It names what did not happen;
 * the reason goes in the description. "Not approved" stays: on a change card the outcome is the message.
 */
const SRC = join(__dirname, '../src/renderer/src')
const files = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => /\.tsx?$/.test(f) && !/liquid-glass|GlassPreview/.test(f))
  .map((f) => ({ f, text: readFileSync(join(SRC, f), 'utf8') }))

describe('message style', () => {
  it('an error title says what could not be done, and to what', () => {
    const bad: string[] = []
    for (const { f, text } of files)
      for (const [, , title] of text.matchAll(/(?:notifyError|orSay)\((['"`])(.*?)\1/g))
        if (!/^(Could not \w+|Not approved$|Quick connect failed$|Read-only mode did not change$)/.test(title!)) bad.push(`${f}: ${title}`)
    expect(bad).toEqual([])
  })
})
