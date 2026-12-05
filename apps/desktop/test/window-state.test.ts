import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { displayKey, readStateFile, restoreBounds, withState, writeStateFile, type WindowState } from '../src/main/window-state'

/** Window placement remembered per display setup (src/main/window-state.ts). */

const MIN = { width: 900, height: 560 }
const laptop = { x: 0, y: 0, width: 1440, height: 875 }
const right = { x: 1440, y: 0, width: 2560, height: 1415 }
const state = (x: number, y: number, width: number, height: number, o: Partial<WindowState> = {}): WindowState => ({ bounds: { x, y, width, height }, maximized: false, zoom: 0, ...o })

describe('display setup key', () => {
  it('is the same whatever order the displays are listed in', () => {
    const a = displayKey([{ bounds: laptop }, { bounds: right }])
    expect(a).toBe(displayKey([{ bounds: right }, { bounds: laptop }]))
    expect(a).toBe('0,0,1440x875|1440,0,2560x1415')
  })

  it('differs when a display moves or changes size', () => {
    expect(displayKey([{ bounds: laptop }])).not.toBe(displayKey([{ bounds: { ...laptop, width: 1512 } }]))
  })
})

describe('restoring the window', () => {
  it('puts a window that fits back exactly, with its maximised state and zoom', () => {
    expect(restoreBounds(state(1600, 100, 1200, 800, { maximized: true, zoom: 1 }), [laptop, right], MIN)).toEqual(state(1600, 100, 1200, 800, { maximized: true, zoom: 1 }))
  })

  it('places it on the display it overlaps most, shrunk to that work area and moved inside it', () => {
    // Mostly on the right-hand display, hanging off its bottom-right corner: pulled back inside it.
    expect(restoreBounds(state(3000, 1000, 2000, 1000), [laptop, right], MIN)!.bounds).toEqual({ x: 2000, y: 415, width: 2000, height: 1000 })
    // Larger than the laptop screen: shrunk to fit it.
    expect(restoreBounds(state(-50, -20, 3000, 2000), [laptop], MIN)!.bounds).toEqual({ x: 0, y: 0, width: 1440, height: 875 })
  })

  it('grows a saved size below the minimum, but never past a small work area', () => {
    expect(restoreBounds(state(10, 10, 400, 300), [laptop], MIN)!.bounds).toMatchObject({ width: 900, height: 560 })
    const tiny = { x: 0, y: 0, width: 800, height: 500 }
    expect(restoreBounds(state(0, 0, 400, 300), [tiny], MIN)!.bounds).toEqual({ x: 0, y: 0, width: 800, height: 500 })
  })

  it('falls back to the default placement when the window would be (almost) off every display', () => {
    // The monitor it was on is gone: only a corner (10 × 75 px) overlaps the laptop.
    expect(restoreBounds(state(1430, 800, 1200, 800), [laptop], MIN)).toBeNull()
    // A strip of 20 × 800 px is enough to find it again: it comes back whole, inside the screen.
    expect(restoreBounds(state(1420, 0, 1200, 800), [laptop], MIN)!.bounds).toEqual({ x: 240, y: 0, width: 1200, height: 800 })
    expect(restoreBounds(state(5000, 5000, 1200, 800), [laptop], MIN)).toBeNull()
    expect(restoreBounds(undefined, [laptop], MIN)).toBeNull()
    expect(restoreBounds(state(0, 0, 1200, 800), [], MIN)).toBeNull()
  })
})

describe('the state file', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'netaira-winstate-'))

  it('starts fresh when the file is missing, not JSON, or the wrong shape', () => {
    const d = dir()
    expect(readStateFile(join(d, 'missing.json'))).toEqual({ v: 1, setups: {} })
    writeFileSync(join(d, 'bad.json'), '{not json')
    expect(readStateFile(join(d, 'bad.json'))).toEqual({ v: 1, setups: {} })
    writeFileSync(join(d, 'shape.json'), JSON.stringify({ v: 1, setups: { a: { ...state(0, 0, 10, 10), extra: true } } }))
    expect(readStateFile(join(d, 'shape.json'))).toEqual({ v: 1, setups: {} })
    writeFileSync(join(d, 'zoom.json'), JSON.stringify({ v: 1, setups: { a: state(0, 0, 10, 10, { zoom: 40 }) } }))
    expect(readStateFile(join(d, 'zoom.json'))).toEqual({ v: 1, setups: {} })
  })

  it('round-trips through write and read', async () => {
    const p = join(dir(), 'window.json')
    const file = withState({ v: 1, setups: {} }, 'k', state(1, 2, 300, 400, { zoom: -1 }))
    await writeStateFile(p, file)
    expect(readStateFile(p)).toEqual(file)
    expect(JSON.parse(readFileSync(p, 'utf8')).v).toBe(1)
  })

  it('puts the latest setup first and keeps the eight most recent', () => {
    let f = { v: 1 as const, setups: {} as Record<string, WindowState> }
    for (let i = 0; i < 10; i++) f = withState(f, `s${i}`, state(i, 0, 100, 100))
    expect(Object.keys(f.setups)).toEqual(['s9', 's8', 's7', 's6', 's5', 's4', 's3', 's2'])
    // Using an older setup again moves it to the front without duplicating it.
    f = withState(f, 's4', state(44, 0, 100, 100))
    expect(Object.keys(f.setups)).toEqual(['s4', 's9', 's8', 's7', 's6', 's5', 's3', 's2'])
    expect(f.setups['s4']!.bounds.x).toBe(44)
  })
})
