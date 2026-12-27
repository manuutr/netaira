import { createServer } from 'node:net'

/**
 * A free port for a device that goes away and comes back at the same address. Port 0 gives one from the
 * system's own range, where a test running beside this one can be given it in between (EADDRINUSE).
 */
export async function steadyPort(): Promise<number> {
  for (let i = 0; i < 50; i++) {
    // Below what Linux (32768), Windows and macOS (49152) hand out by themselves.
    const port = 20_000 + Math.floor(Math.random() * 10_000)
    const free = await new Promise<boolean>((done) => {
      const s = createServer()
      s.once('error', () => done(false))
      s.listen(port, '127.0.0.1', () => s.close(() => done(true)))
    })
    if (free) return port
  }
  throw new Error('No free port between 20000 and 29999')
}
