/**
 * The renderer's only way to the clipboard. In an e2e run (dev build, `netaira.testMode`) it is an
 * in-memory stand-in, so tests never read or overwrite the user's real clipboard (on WSLg it is
 * shared with Windows). Tests set and read it through `__netairaTest.clipboard`.
 */
let mem: string | null = null
let refuse = false
let slow = 0
const testMode = (): boolean => !!(window as { netaira?: { testMode?: boolean } }).netaira?.testMode

export function readClipboard(): Promise<string> {
  if (testMode()) return new Promise((r) => (slow ? setTimeout(() => r(mem ?? ''), slow) : r(mem ?? '')))
  return navigator.clipboard.readText()
}

export function writeClipboard(text: string): Promise<void> {
  if (testMode()) {
    if (refuse) return Promise.reject(new Error('Write permission denied.'))
    mem = text
    return Promise.resolve()
  }
  return navigator.clipboard.writeText(text)
}

/** e2e only: the stand-in clipboard. Absent outside test mode. */
export const testClipboard = {
  get: (): string => mem ?? '',
  set: (text: string): void => {
    if (testMode()) mem = text
  },
  /** Answer reads late, as a remote desktop can. */
  slow: (ms: number): void => void (slow = ms),
  /** Refuse writes, as the system can. */
  refuse: (on: boolean): void => void (refuse = on)
}
