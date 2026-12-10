import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fmtTime, fmtWhen } from '../src/renderer/src/lib/time'

/** Round 2: one date helper, 24-hour clock, relative words for yesterday/today/tomorrow. */
describe('fmtWhen', () => {
  const now = new Date(2026, 10, 25, 12, 0, 0).getTime()
  const at = (d: number, h: number, m: number) => new Date(2026, 10, d, h, m).getTime()
  it('uses relative words around today, lower case unless capitalized', () => {
    expect(fmtWhen(at(25, 9, 5), { now })).toBe('today 09:05')
    expect(fmtWhen(at(24, 23, 59), { now })).toBe('yesterday 23:59')
    expect(fmtWhen(at(26, 2, 30), { now })).toBe('tomorrow 02:30')
    expect(fmtWhen(at(26, 2, 30), { now, cap: true })).toBe('Tomorrow 02:30')
  })
  it('is 24-hour, never AM/PM', () => {
    expect(fmtTime(at(25, 14, 5))).toBe('14:05')
    expect(fmtWhen(at(25, 0, 5), { now })).not.toMatch(/AM|PM/i)
  })
  it('shows a date beyond the relative window and the year only when it differs', () => {
    expect(fmtWhen(at(3, 14, 5), { now })).toMatch(/3/)
    expect(fmtWhen(at(3, 14, 5), { now })).toMatch(/14:05$/)
    expect(fmtWhen(new Date(2025, 0, 2, 8, 0).getTime(), { now })).toMatch(/2025/)
  })
  it('adds seconds on request', () => {
    expect(fmtTime(new Date(2026, 0, 1, 8, 9, 7).getTime(), true)).toBe('08:09:07')
  })
})

describe('one time format', () => {
  const now = new Date(2026, 11, 2, 23, 0, 0).getTime()
  it('the device panel and the strip read the same: 24-hour, seconds on request', () => {
    const read = new Date(2026, 11, 2, 22, 35, 15).getTime()
    expect(fmtTime(read, true)).toBe('22:35:15')
    expect(fmtWhen(read, { now })).toBe('today 22:35')
    expect(fmtWhen(read, { now, seconds: true, cap: true })).toBe('Today 22:35:15')
  })
  it('the coming week names the weekday; another year names the year', () => {
    expect(fmtWhen(new Date(2026, 11, 5, 8, 0).getTime(), { now })).toMatch(/^\S+.*08:00$/)
    expect(fmtWhen(new Date(2026, 11, 5, 8, 0).getTime(), { now })).not.toMatch(/today|tomorrow|yesterday/)
    expect(fmtWhen(new Date(2024, 5, 1, 8, 0).getTime(), { now })).toMatch(/2024/)
  })
  it('nothing in the renderer formats a clock time by hand (lib/time owns it)', () => {
    const src = join(__dirname, '../src/renderer/src')
    // The vendored Liquid Glass kit (components/liquid-glass) is never edited here.
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (f === 'liquid-glass' ? [] : statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) ? [join(d, f)] : []))
    const bad = walk(src).flatMap((f) => {
      const text = readFileSync(f, 'utf8')
      return [/toLocaleTimeString\(/, /toLocaleDateString\(/, /new Date\([^)]*\)\.toLocaleString\(/, /hour12/].filter((re) => re.test(text)).map((re) => `${relative(src, f)}: ${re}`)
    })
    expect(bad).toEqual([])
  })
})
