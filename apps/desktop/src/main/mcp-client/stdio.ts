import { spawn, type ChildProcess } from 'node:child_process'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js'

/**
 * The stdio transport for an outside MCP server: a local program the engineer named in Settings.
 *
 * Written here instead of the SDK's, which goes through cross-spawn (on Windows a `.cmd` runs
 * through cmd.exe) and passes on a default set of the app's environment variables:
 * - `spawn` with `shell: false`, always: the command and its arguments are passed as they are, and
 *   nothing in them is interpreted by a shell. On Windows Node refuses `.cmd`/`.bat` without one;
 *   the error says to name the `.exe` (node.exe and the script, for example).
 * - The environment is a short base (PATH and the variables a program needs to find its home and
 *   temp folders) plus the engineer's own variables: no API key or token of the app leaks into it.
 * - stderr is read and dropped (bounded), never inherited into the app's console or shown.
 * - `close()` ends stdin, then kills the process; `kill()` does it at once (app quit).
 */

const BASE_ENV =
  process.platform === 'win32'
    ? ['APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'PATH', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'TMP', 'USERNAME', 'USERPROFILE', 'PROGRAMFILES', 'WINDIR', 'COMSPEC']
    : ['HOME', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'USER', 'TMPDIR', 'LANG']

export function baseEnv(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of BASE_ENV) {
    const v = process.env[k]
    if (v !== undefined && !v.startsWith('()')) out[k] = v
  }
  return out
}

/** Messages one line may hold before the stream is treated as broken. */
const MAX_LINE = 8 * 1024 * 1024

export class StdioTransport implements Transport {
  private child: ChildProcess | null = null
  private buf = new ReadBuffer({ maxBufferSize: MAX_LINE })
  onclose?: () => void
  onerror?: (e: Error) => void
  onmessage?: <T extends JSONRPCMessage>(m: T) => void

  constructor(private readonly p: { command: string; args: string[]; env: Record<string, string> }) {}

  start(): Promise<void> {
    if (this.child) throw new Error('already started')
    return new Promise((resolve, reject) => {
      let child: ChildProcess
      try {
        child = spawn(this.p.command, this.p.args, { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...baseEnv(), ...this.p.env } })
      } catch (e) {
        reject(launchError(this.p.command, e))
        return
      }
      this.child = child
      child.once('error', (e) => {
        reject(launchError(this.p.command, e))
        this.onerror?.(launchError(this.p.command, e))
      })
      child.once('spawn', () => resolve())
      child.once('close', () => {
        this.child = null
        this.onclose?.()
      })
      child.stdout!.on('data', (chunk: Buffer) => {
        try {
          this.buf.append(chunk)
          for (let m = this.buf.readMessage(); m; m = this.buf.readMessage()) this.onmessage?.(m)
        } catch (e) {
          this.onerror?.(e instanceof Error ? e : new Error(String(e)))
          this.kill()
        }
      })
      child.stdout!.on('error', (e) => this.onerror?.(e))
      // Drained and dropped: a chatty server must not block on a full pipe.
      child.stderr!.on('data', () => undefined)
      child.stdin!.on('error', (e) => this.onerror?.(e))
    })
  }

  send(message: JSONRPCMessage): Promise<void> {
    return new Promise((resolve, reject) => {
      const stdin = this.child?.stdin
      if (!stdin) return reject(new Error('The program is not running'))
      if (stdin.write(serializeMessage(message))) resolve()
      else stdin.once('drain', () => resolve())
    })
  }

  async close(): Promise<void> {
    const child = this.child
    if (!child) return
    child.stdin?.end()
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        child.kill('SIGKILL')
        resolve()
      }, 2_000)
      child.once('close', () => {
        clearTimeout(t)
        resolve()
      })
      child.kill()
    })
    this.buf.clear()
  }

  /** Synchronous: app quit does not wait. */
  kill(): void {
    try {
      this.child?.kill('SIGKILL')
    } catch {
      /* already gone */
    }
  }

  get pid(): number | undefined {
    return this.child?.pid
  }
}

function launchError(command: string, e: unknown): Error {
  const code = (e as NodeJS.ErrnoException)?.code
  if (code === 'ENOENT') return new Error(`Could not start ${command}: no such program (give its full path, or one on PATH)`)
  if (code === 'EACCES') return new Error(`Could not start ${command}: it is not executable`)
  if (code === 'EINVAL' && process.platform === 'win32') return new Error(`Could not start ${command}: Netaira starts programs without a shell, so a .cmd or .bat cannot run. Name the .exe (for example node.exe and the script's path)`)
  return new Error(`Could not start ${command}${code ? ` (${code})` : ''}`)
}
