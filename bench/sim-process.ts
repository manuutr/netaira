/**
 * One bench-enabled simulator in its own process (lib.ts `isolate`): a flooding device must not take
 * event-loop time from the device being typed at, or from Playwright, as it would in one process.
 *   node bench/sim-process.ts ios|eos   → prints the port, runs until its stdin closes
 */
import { makeEosDevice, makeIosDevice, startSim } from '../packages/simulator/src/index.ts'

const sim = await startSim({ device: process.argv[2] === 'eos' ? makeEosDevice() : makeIosDevice(), port: 0, bench: true })
process.stdout.write(`port ${sim.port}\n`)
process.stdin.resume()
process.stdin.on('end', () => process.exit(0))
