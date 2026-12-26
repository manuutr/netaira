import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { errorText } from '../src/renderer/src/lib/errors'

describe('errorText', () => {
  it('keeps the sentence and drops what Electron and JavaScript put in front', () => {
    const remote = (rest: string) => new Error(`Error invoking remote method 'term:reconnect': ${rest}`)
    expect(errorText(remote('Error: The session host stopped.'))).toBe('The session host stopped.')
    expect(errorText(remote('TypeError: no such tab'))).toBe('no such tab')
    expect(errorText(remote('no reply'))).toBe('no reply')
    expect(errorText(new Error('Too large.'))).toBe('Too large.')
    expect(errorText('plain')).toBe('plain')
  })

  it('is the only place that does it', () => {
    const src = join(__dirname, '../src/renderer/src')
    const own = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && readFileSync(join(src, f), 'utf8').includes('Error invoking remote'))
    expect(own.map((f) => f.replaceAll('\\', '/'))).toEqual(['lib/errors.ts'])
  })
})
