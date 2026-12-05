/**
 * The TFTP server, main's side (docs/design/TFTP.md, review B1, B2, B7, B9): IPC abuse, the native
 * confirmation, one run at a time, the macOS token, lifetime (deadline, clock jumps, resume, kill
 * escalation), audit rows and sanitising, the host's environment and the policy locks.
 */
import { mkdtempSync, mkdirSync, promises as fs, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FAIL_CLOSED, locksOf, PolicySchema } from '../src/main/policy/policy'
import { TftpStart, TftpTabId } from '../src/main/ipc/schemas'
import { checkFolder, tftpHostEnv, TftpService, type TftpDeps, type TftpHostHandle } from '../src/main/tftp/service'
import { NO_LOCKS, type PolicyLocks } from '@shared/policy'
import type { MainToTftpHost, TftpHostToMain, TftpStartRequest, TftpStatus } from '@shared/tftp'
import type { AuditEntry } from '../src/main/db/audit'

class Clock {
  t = 1_000
  w = 1_700_000_000_000
  timers: { at: number; fn: () => void; id: number }[] = []
  private n = 0
  now = () => this.t
  wall = () => this.w
  setTimeout = (fn: () => void, ms: number) => {
    const id = ++this.n
    this.timers.push({ at: this.t + ms, fn, id })
    return id
  }
  clearTimeout = (h: unknown) => void (this.timers = this.timers.filter((x) => x.id !== h))
  advance(ms: number, wallToo = true) {
    const end = this.t + ms
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at)
      const next = this.timers[0]
      if (!next || next.at > end) break
      this.timers.shift()
      if (wallToo) this.w += next.at - this.t
      this.t = next.at
      next.fn()
    }
    if (wallToo) this.w += end - this.t
    this.t = end
  }
}

class FakeHost implements TftpHostHandle {
  posts: MainToTftpHost[] = []
  kills = 0
  forceKills = 0
  private msg: (m: TftpHostToMain) => void = () => {}
  private exit: () => void = () => {}
  post(m: MainToTftpHost) {
    this.posts.push(m)
  }
  onMessage(fn: (m: TftpHostToMain) => void) {
    this.msg = fn
  }
  onExit(fn: () => void) {
    this.exit = fn
  }
  kill() {
    this.kills++
  }
  forceKill() {
    this.forceKills++
  }
  send(m: TftpHostToMain) {
    this.msg(m)
  }
  die() {
    this.exit()
  }
}

let root: string
let folder: string
let t: ReturnType<typeof setup>

function setup(o: { platform?: NodeJS.Platform; locks?: Partial<PolicyLocks>; confirm?: boolean | (() => Promise<boolean>); owns?: boolean; screenLocked?: boolean; vaultLocked?: boolean } = {}) {
  const clock = new Clock()
  const hosts: FakeHost[] = []
  const audit: AuditEntry[] = []
  const statuses: TftpStatus[] = []
  const confirms: { message: string; detail: string }[] = []
  let peerCalls = 0
  const deps: TftpDeps<string> = {
    platform: o.platform ?? 'linux',
    interfaces: () => ({
      lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
      eth0: [
        { address: '10.20.0.5', netmask: '255.255.255.0', family: 'IPv4', mac: 'aa:bb:cc:dd:ee:ff', internal: false, cidr: '10.20.0.5/24' },
        { address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: 'aa:bb:cc:dd:ee:ff', internal: false, cidr: 'fe80::1/64', scopeid: 2 }
      ]
    }),
    ownsTab: (_tab, wc) => (o.owns ?? true) && wc === 'win1',
    peerOf: async () => {
      peerCalls++
      return { local: '::ffff:10.20.0.5', remote: '10.20.0.9' }
    },
    audit: { append: (e) => void audit.push(e) },
    locks: () => ({ ...NO_LOCKS, ...o.locks }),
    confirm: async (_wc, message, detail) => {
      confirms.push({ message, detail })
      return typeof o.confirm === 'function' ? o.confirm() : (o.confirm ?? true)
    },
    pickFolder: async () => folder,
    spawn: () => {
      const h = new FakeHost()
      hosts.push(h)
      return h
    },
    env: { PATH: '/usr/bin', HOME: '/home/me', ANTHROPIC_API_KEY: 'sk-ant-secret', OPENAI_API_KEY: 'sk-x', SSH_AUTH_SOCK: '/tmp/agent', LANG: 'C.UTF-8', NETAIRA_E2E: '1' },
    home: join(root, 'home'),
    userData: join(root, 'home', '.config', 'Netaira'),
    allowPort0: false,
    broadcast: (s) => void statuses.push(s),
    screenLocked: () => !!o.screenLocked,
    vaultLocked: () => !!o.vaultLocked,
    clock
  }
  const svc = new TftpService<string>(deps)
  return { svc, clock, hosts, audit, statuses, confirms, deps, peerCalls: () => peerCalls }
}

const REQ: TftpStartRequest = { iface: 'eth0', address: '10.20.0.5', port: 69, allow: ['10.20.0.9'], receive: false, minutes: 15 }

async function started(o: Parameters<typeof setup>[0] = {}, req: Partial<typeof REQ> = {}) {
  t = setup(o)
  await t.svc.chooseFolder('win1')
  const p = t.svc.start({ ...REQ, ...req }, 'win1')
  await spawned(0)
  t.hosts[0]!.send({ t: 'started', port: req.port ?? 69 })
  expect(await p).toEqual({ ok: true })
  return t
}
const flush = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
}
/** Wait until the n-th tftp-host was spawned (start does real file checks first). */
async function spawned(n: number): Promise<FakeHost> {
  for (let i = 0; i < 400; i++) {
    const h = t.hosts[n]
    if (h) return h
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`host ${n} never spawned`)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'netaira-tftp-svc-'))
  mkdirSync(join(root, 'home', '.config', 'Netaira'), { recursive: true })
  folder = join(root, 'home', 'Netaira TFTP')
  mkdirSync(folder)
  writeFileSync(join(folder, 'image.bin'), 'x')
})
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('TFTP IPC schemas (abuse cases)', () => {
  it('accepts a normal start and rejects a path field, a widened mode and out-of-range values', () => {
    expect(TftpStart.parse(REQ)).toEqual(REQ)
    const bad: unknown[] = [
      { ...REQ, folder: '/etc' },
      { ...REQ, path: '/' },
      { ...REQ, serve: true },
      { ...REQ, minutes: 120 },
      { ...REQ, minutes: 0 },
      { ...REQ, port: 70000 },
      { ...REQ, port: -1 },
      { ...REQ, allow: [] },
      { ...REQ, allow: Array.from({ length: 17 }, (_, i) => `10.0.0.${i + 1}`) },
      { ...REQ, allow: ['10.0.0.01'] },
      { ...REQ, allow: ['::ffff:10.0.0.1'] },
      { ...REQ, address: '0x0a.0.0.1' },
      { ...REQ, address: '10.20.0.5 ' },
      { ...REQ, receive: 'yes' },
      { ...REQ, wildcardToken: 'x' },
      { ...REQ, wildcard: true }
    ]
    for (const b of bad) expect(TftpStart.safeParse(b).success, JSON.stringify(b)).toBe(false)
    expect(TftpTabId.safeParse('').success).toBe(false)
  })
})

describe('TFTP start', () => {
  it('needs main’s native confirmation; Cancel spawns nothing', async () => {
    t = setup({ confirm: false })
    await t.svc.chooseFolder('win1')
    expect(await t.svc.start(REQ, 'win1')).toMatchObject({ ok: false, code: 'cancelled' })
    expect(t.hosts).toHaveLength(0)
    expect(t.confirms[0]!.message).toBe('Start a TFTP server on 10.20.0.5:69?')
    // The dialog names the real path (macOS /var is /private/var; Windows tmp may be an 8.3 alias).
    expect(t.confirms[0]!.detail).toContain(`Folder: ${realpathSync.native(folder)}`)
    expect(t.confirms[0]!.detail).toContain('Files served: 1')
    expect(t.confirms[0]!.detail).toContain('Devices allowed: 10.20.0.9')
    expect(t.confirms[0]!.detail).toContain('Receiving files: off')
    expect(t.confirms[0]!.detail).toContain('Stops after: 15 minutes')
  })

  it('refuses a second start while the confirmation is open, and while a run exists', async () => {
    let answer!: (v: boolean) => void
    t = setup({ confirm: () => new Promise<boolean>((r) => (answer = r)) })
    await t.svc.chooseFolder('win1')
    const first = t.svc.start(REQ, 'win1')
    for (let i = 0; i < 400 && !t.confirms.length; i++) await new Promise((r) => setTimeout(r, 5))
    expect(t.confirms).toHaveLength(1)
    expect(await t.svc.start(REQ, 'win1')).toMatchObject({ ok: false, error: 'A TFTP server is already running.' })
    answer(true)
    await spawned(0)
    t.hosts[0]!.send({ t: 'started', port: 69 })
    expect(await first).toEqual({ ok: true })
    expect(await t.svc.start(REQ, 'win1')).toMatchObject({ ok: false, error: 'A TFTP server is already running.' })
    expect(t.hosts).toHaveLength(1)
  })

  it('only binds an IPv4 address this machine has, on that interface', async () => {
    t = setup()
    await t.svc.chooseFolder('win1')
    for (const bad of [{ address: '0.0.0.0' }, { address: '10.20.0.6' }, { iface: 'lo', address: '10.20.0.5' }, { iface: 'eth0', address: '127.0.0.1' }]) {
      expect(await t.svc.start({ ...REQ, ...bad }, 'win1'), JSON.stringify(bad)).toMatchObject({ ok: false, code: 'refused' })
    }
    expect(await t.svc.start({ ...REQ, port: 0 }, 'win1')).toMatchObject({ ok: false, code: 'refused' })
    expect(t.confirms).toHaveLength(0)
    expect(t.svc.interfaces().map((i) => i.address)).toEqual(['10.20.0.5', '127.0.0.1'])
  })

  it('refuses the wildcard bind off macOS, without a token, or with receiving on', async () => {
    t = setup()
    await t.svc.chooseFolder('win1')
    expect(await t.svc.start({ ...REQ, wildcardToken: 'a'.repeat(32) }, 'win1')).toMatchObject({ ok: false, code: 'refused' })
    t = setup({ platform: 'darwin' })
    await t.svc.chooseFolder('win1')
    expect(await t.svc.start({ ...REQ, wildcardToken: 'a'.repeat(32) }, 'win1')).toMatchObject({ ok: false, code: 'refused' })
    expect(t.hosts).toHaveLength(0)
  })

  it('macOS: a token only after main saw EACCES for that exact bind; single use, serve only', async () => {
    t = setup({ platform: 'darwin' })
    await t.svc.chooseFolder('win1')
    const p = t.svc.start(REQ, 'win1')
    await spawned(0)
    t.hosts[0]!.send({ t: 'bind-error', code: 'EACCES', message: 'bind EACCES' })
    const r = await p
    if (r.ok || !r.wildcardToken) throw new Error('expected a token')
    t.hosts[0]!.die()
    // Not for another port, nor with receiving on.
    expect(await t.svc.start({ ...REQ, receive: true, wildcardToken: r.wildcardToken }, 'win1')).toMatchObject({ ok: false, code: 'refused' })
    // The token was spent by that attempt.
    expect(await t.svc.start({ ...REQ, wildcardToken: r.wildcardToken }, 'win1')).toMatchObject({ ok: false, code: 'refused' })
    // A fresh one works, once.
    const p2 = t.svc.start(REQ, 'win1')
    await spawned(1)
    t.hosts[1]!.send({ t: 'bind-error', code: 'EACCES', message: '' })
    const r2 = await p2
    if (r2.ok || !r2.wildcardToken) throw new Error('expected a token')
    t.hosts[1]!.die()
    const p3 = t.svc.start({ ...REQ, wildcardToken: r2.wildcardToken }, 'win1')
    await spawned(2)
    expect(t.hosts[2]!.posts[0]).toMatchObject({ t: 'start', wildcard: true, receive: false, bind: '10.20.0.5' })
    expect(t.confirms[t.confirms.length - 1]!.message).toBe('Start a TFTP server on all network interfaces, port 69?')
    t.hosts[2]!.send({ t: 'started', port: 69 })
    expect(await p3).toEqual({ ok: true })
  })

  it('a token expires after 2 minutes', async () => {
    t = setup({ platform: 'darwin' })
    await t.svc.chooseFolder('win1')
    const p = t.svc.start(REQ, 'win1')
    await spawned(0)
    t.hosts[0]!.send({ t: 'bind-error', code: 'EACCES', message: '' })
    const r = await p
    t.hosts[0]!.die()
    t.clock.advance(121_000)
    expect(await t.svc.start({ ...REQ, wildcardToken: (r as { wildcardToken: string }).wildcardToken }, 'win1')).toMatchObject({ ok: false, code: 'refused' })
  })

  it('honours the policy locks', async () => {
    t = setup({ locks: { tftpDisabled: true } })
    await t.svc.chooseFolder('win1')
    expect(await t.svc.start(REQ, 'win1')).toMatchObject({ ok: false, error: 'The TFTP server is turned off by your team policy.' })
    t = setup({ locks: { tftpReceiveDisabled: true } })
    await t.svc.chooseFolder('win1')
    expect(await t.svc.start({ ...REQ, receive: true }, 'win1')).toMatchObject({ ok: false, error: 'Receiving files is turned off by your team policy.' })
    expect(t.hosts).toHaveLength(0)
  })

  it('answers the peer only for a tab the window owns, and normalises v4-mapped addresses', async () => {
    t = setup()
    expect(await t.svc.peer('tab1', 'win2')).toBeNull()
    expect(t.peerCalls()).toBe(0)
    expect(await t.svc.peer('tab1', 'win1')).toEqual({ local: '10.20.0.5', remote: '10.20.0.9' })
  })

  it('probes links and cleans only its own part files when receiving', async () => {
    writeFileSync(join(folder, '.netaira-tftp-0123456789abcdef0123456789abcdef.netaira-part'), 'x')
    writeFileSync(join(folder, 'img.bin.netaira-part'), 'sftp')
    await started({}, { receive: true })
    expect((await fs.readdir(folder)).sort()).toEqual(['image.bin', 'img.bin.netaira-part'])
    expect(t.hosts[0]!.posts[0]).toMatchObject({ t: 'start', receive: true })
  })
})

describe('TFTP folder refusals (rerun on every start)', () => {
  const o = () => ({ home: join(root, 'home'), userData: join(root, 'home', '.config', 'Netaira'), platform: 'linux' as const })
  it('refuses the root, home, Netaira’s data and its ancestors, links and missing folders', async () => {
    expect(await checkFolder('/', o())).toHaveProperty('refusal')
    expect(await checkFolder(join(root, 'home'), o())).toHaveProperty('refusal')
    expect(await checkFolder(join(root, 'home', '.config'), o())).toHaveProperty('refusal')
    expect(await checkFolder(join(root, 'home', '.config', 'Netaira', 'x'), o())).toHaveProperty('refusal')
    symlinkSync(folder, join(root, 'link'))
    expect(await checkFolder(join(root, 'link'), o())).toHaveProperty('refusal')
    expect(await checkFolder(join(root, 'nope'), o())).toHaveProperty('refusal')
    expect(await checkFolder('relative/x', o())).toHaveProperty('refusal')
    expect(await checkFolder(folder, o())).toHaveProperty('spec')
  })

  it('resolves links in ancestors: home or Netaira data reached through a symlinked ancestor is refused', async () => {
    symlinkSync(root, join(root, 'up'))
    // Lexically none of these is home or the data folder; their real paths are.
    expect(await checkFolder(join(root, 'up', 'home'), o())).toEqual({ refusal: 'Choose a folder, not your home folder.' })
    expect(await checkFolder(join(root, 'up', 'home', '.config'), o())).toEqual({ refusal: "Netaira's own data folder can't be served." })
    expect(await checkFolder(join(root, 'up', 'home', '.config', 'Netaira'), o())).toEqual({ refusal: "Netaira's own data folder can't be served." })
    mkdirSync(join(root, 'home', '.config', 'Netaira', 'inner'))
    expect(await checkFolder(join(root, 'up', 'home', '.config', 'Netaira', 'inner'), o())).toHaveProperty('refusal')
    // And the other way round: home given through a link is resolved too.
    expect(await checkFolder(join(root, 'home'), { ...o(), home: join(root, 'up', 'home') })).toHaveProperty('refusal')
    // A fine folder behind a linked ancestor is pinned and sent by its real path.
    const ok = await checkFolder(join(root, 'up', 'home', 'Netaira TFTP'), o())
    expect(ok).toEqual({ spec: expect.objectContaining({ path: realpathSync.native(folder) }) })
  })

  it('the host is sent the real path', async () => {
    symlinkSync(root, join(root, 'up'))
    folder = join(root, 'up', 'home', 'Netaira TFTP')
    await started()
    expect(t.hosts[0]!.posts[0]).toMatchObject({ t: 'start', folder: { path: realpathSync.native(join(root, 'home', 'Netaira TFTP')) } })
  })

  it.runIf(process.platform === 'win32')('Windows: a junction as the folder is refused', async () => {
    symlinkSync(folder, join(root, 'junction'), 'junction')
    expect(await checkFolder(join(root, 'junction'), { ...o(), platform: 'win32' })).toHaveProperty('refusal')
  })

  it('a folder swapped for a link after it was chosen is refused at start', async () => {
    t = setup()
    await t.svc.chooseFolder('win1')
    await fs.rename(folder, join(root, 'real'))
    symlinkSync(join(root, 'real'), folder)
    expect(await t.svc.start(REQ, 'win1')).toMatchObject({ ok: false, error: 'The folder is a link. Choose the folder it points to.' })
    expect(t.confirms).toHaveLength(0)
  })
})

describe('TFTP lifetime', () => {
  it('extends by 15 minutes up to 120 in total, sending the remaining duration', async () => {
    await started({}, { minutes: 60 })
    t.clock.advance(10 * 60_000)
    expect(t.svc.extend()).toEqual({ ok: true })
    expect(t.hosts[0]!.posts.filter((p) => p.t === 'extend').pop()).toEqual({ t: 'extend', durationMs: 65 * 60_000 })
    expect(t.svc.extend().ok && t.svc.extend().ok && t.svc.extend().ok).toBe(true)
    expect(t.svc.extend()).toMatchObject({ ok: false })
    expect(t.svc.status()).toMatchObject({ totalMinutes: 120, canExtend: false })
  })

  it('an extension moves main’s backstop kill too', async () => {
    await started({}, { minutes: 60 })
    for (let i = 0; i < 4; i++) expect(t.svc.extend()).toEqual({ ok: true })
    // A silent host (never winds down): main must not stop it at the original 60 min, and gives it
    // no grace either: stopped just after the extended 120.
    t.clock.advance(119 * 60_000)
    expect(t.hosts[0]!.posts.some((p) => p.t === 'stop')).toBe(false)
    t.clock.advance(60_000 + 15_000)
    expect(t.hosts[0]!.posts.some((p) => p.t === 'stop' && p.reason === 'time limit')).toBe(true)
  })

  it('stop asks the host, then kills after 3 s, then SIGKILLs after 2 more', async () => {
    await started()
    t.svc.stop('user')
    expect(t.hosts[0]!.posts.pop()).toEqual({ t: 'stop', reason: 'user' })
    t.clock.advance(2999)
    expect(t.hosts[0]!.kills).toBe(0)
    t.clock.advance(1)
    expect(t.hosts[0]!.kills).toBe(1)
    t.clock.advance(2000)
    expect(t.hosts[0]!.forceKills).toBe(1)
    t.hosts[0]!.die()
    expect(t.svc.status()).toEqual({ state: 'idle', lastStop: 'user' })
  })

  it('a host that exits on stop is never killed', async () => {
    await started()
    t.svc.stop('user')
    t.hosts[0]!.send({ t: 'stopped', reason: 'user', drops: { packets: 0, distinct: 0, overflow: false, sources: [] }, rateDrops: 0 })
    t.hosts[0]!.die()
    t.clock.advance(10_000)
    expect(t.hosts[0]!.kills + t.hosts[0]!.forceKills).toBe(0)
  })

  it('stops when the wall clock jumps forward, or backward', async () => {
    await started()
    t.clock.w += 3 * 3600_000
    t.clock.advance(5000, false)
    expect(t.hosts[0]!.posts.some((p) => p.t === 'stop' && p.reason === 'the clock jumped')).toBe(true)
    await started()
    t.clock.w -= 3600_000
    t.svc.check('resume')
    expect(t.hosts[0]!.posts.some((p) => p.t === 'stop')).toBe(true)
  })

  it('a resume without a suspend event still ends the run once the time is up', async () => {
    await started({}, { minutes: 5 })
    // The machine slept for an hour; the monotonic clock did not move.
    t.clock.w += 3600_000
    t.svc.check('resume')
    expect(t.hosts[0]!.posts.some((p) => p.t === 'stop' && p.reason === 'the clock jumped')).toBe(true)
  })

  it('a locked screen seen on the tick winds the run down', async () => {
    await started({ screenLocked: true })
    t.clock.advance(5000)
    expect(t.hosts[0]!.posts).toContainEqual({ t: 'wind-down', reason: 'screen locked' })
  })

  it('pings every 2 s, and kills by grace + 5 s after the wind-down whatever the host does', async () => {
    await started({}, { minutes: 5 })
    t.clock.advance(4000)
    expect(t.hosts[0]!.posts.filter((p) => p.t === 'ping')).toHaveLength(2)
    t.hosts[0]!.send({ t: 'winding-down', reason: 'time limit' })
    t.clock.advance(5 * 60_000 + 30 * 60_000 + 5000 - 4000 + 3000)
    expect(t.hosts[0]!.kills).toBe(1)
  })

  it('refuses to start while the vault is locked', async () => {
    t = setup({ vaultLocked: true })
    await t.svc.chooseFolder('win1')
    expect(await t.svc.start(REQ, 'win1')).toMatchObject({ ok: false, error: 'Unlock the vault first: a locked vault ends the TFTP server.' })
    expect(t.confirms).toHaveLength(0)
  })

  it('a lock while the host is still starting is not lost', async () => {
    t = setup()
    await t.svc.chooseFolder('win1')
    const p = t.svc.start(REQ, 'win1')
    await spawned(0)
    t.svc.windDown('vault locked')
    expect(t.hosts[0]!.posts.some((m) => m.t === 'wind-down')).toBe(false)
    t.hosts[0]!.send({ t: 'started', port: 69 })
    expect(await p).toEqual({ ok: true })
    expect(t.hosts[0]!.posts).toContainEqual({ t: 'wind-down', reason: 'vault locked' })
  })

  it('an early wind-down re-arms the backstop to grace from now', async () => {
    await started({}, { minutes: 60 })
    t.clock.advance(60_000)
    t.svc.windDown('screen locked')
    t.hosts[0]!.send({ t: 'winding-down', reason: 'screen locked' })
    t.clock.advance(30 * 60_000 + 5000)
    expect(t.hosts[0]!.posts).toContainEqual({ t: 'stop', reason: 'screen locked; grace period over' })
  })

  it('the 30-minute grace applies only once winding down', async () => {
    await started({}, { minutes: 5 })
    // Wall time past the time box with no wind-down from the host (a paused monotonic clock):
    // stopped, without waiting for a grace it never entered.
    t.clock.w += 5 * 60_000 + 20_000
    t.svc.check('tick')
    expect(t.hosts[0]!.posts.some((p) => p.t === 'stop' && p.reason === 'the clock jumped')).toBe(true)
    // Winding down: the grace is measured from the wind-down.
    await started({}, { minutes: 5 })
    t.hosts[0]!.send({ t: 'winding-down', reason: 'time limit' })
    t.clock.w += 29 * 60_000
    t.svc.check('tick')
    expect(t.hosts[0]!.posts.some((p) => p.t === 'stop')).toBe(false)
    t.clock.w += 2 * 60_000
    t.svc.check('tick')
    expect(t.hosts[0]!.posts.some((p) => p.t === 'stop' && p.reason === 'the clock jumped')).toBe(true)
  })

  it('a malformed message from the host is dropped, never thrown', async () => {
    await started()
    const h = t.hosts[0]!
    const bad: unknown[] = [null, 42, 'x', {}, { t: 'nope' }, { t: 'transfer' }, { t: 'transfer', id: 'a', dir: 'get', client: '1.2.3.4', file: 'x'.repeat(10_000), bytes: 1, state: 'done', blksize: 512, durationMs: 1 }, { t: 'drops', drops: null, rateDrops: 0 }, { t: 'started', port: 'x' }, { t: 'refused', client: '1.2.3.4', dir: 'get', file: 'a', why: 'b', extra: 1 }]
    const before = t.audit.length
    for (const m of bad) expect(() => h.send(m as TftpHostToMain)).not.toThrow()
    expect(t.audit.length).toBe(before)
    expect(t.svc.status()).toMatchObject({ state: 'running' })
  })

  it('transfer rows are capped per run; the rest are counted in the stop row', async () => {
    await started()
    for (let i = 0; i < 250; i++) t.hosts[0]!.send({ t: 'transfer', id: `x${i}`, dir: 'get', client: '10.20.0.9', file: 'image.bin', bytes: 1, state: 'done', blksize: 512, durationMs: 1, sha256: 'ab'.repeat(32) })
    expect(t.audit.filter((r) => r.command === 'tftp get image.bin')).toHaveLength(200)
    t.svc.stop('user')
    t.hosts[0]!.die()
    expect(t.audit.pop()!.reason).toContain('250 transfers; 50 more transfers not logged one by one')
  })

  it('an unexpected exit is audited as an error', async () => {
    await started()
    t.hosts[0]!.die()
    expect(t.audit.pop()).toMatchObject({ command: 'tftp stop', decision: 'error', reason: expect.stringContaining('ended unexpectedly') })
  })
})

describe('TFTP audit', () => {
  it('records start, transfers, refusals (capped at 50) and a stop row with drops, all sanitised', async () => {
    await started()
    expect(t.audit[0]).toMatchObject({ source: 'tftp', command: 'tftp start 10.20.0.5:69', kind: 'server', decision: 'executed', reason: expect.stringContaining('allow 10.20.0.9') })
    const h = t.hosts[0]!
    h.send({ t: 'transfer', id: 'x1', dir: 'get', client: '10.20.0.9', file: '=HYPERLINK("x")\x1b[2J', bytes: 10, state: 'done', blksize: 1468, durationMs: 12, sha256: 'ab'.repeat(32) })
    h.send({ t: 'transfer', id: 'x2', dir: 'put', client: '10.20.0.9', file: 'c.txt', bytes: 3, state: 'error', blksize: 512, durationMs: 5, error: 'the device sent an error: \u202eevil' })
    for (let i = 0; i < 60; i++) h.send({ t: 'refused', client: '10.20.0.9', dir: 'get', file: `nope\n${i}`, why: 'not found' })
    h.send({ t: 'drops', drops: { packets: 9, distinct: 2, overflow: false, sources: [{ address: '10.0.0.66', count: 7 }, { address: '10.0.0.67', count: 2 }] }, rateDrops: 0 })
    t.svc.stop('user')
    h.die()
    const rows = t.audit
    const get = rows.find((r) => r.command.startsWith('tftp get ='))!
    expect(get).toMatchObject({ kind: 'read', decision: 'executed', bytes: 10, reason: `sha256 ${'ab'.repeat(32)}; blksize 1468`, host: '10.20.0.9' })
    expect(get.command).toBe('tftp get =HYPERLINK("x")?[2J')
    expect(rows.find((r) => r.command === 'tftp put c.txt')).toMatchObject({ decision: 'error', reason: 'the device sent an error: ?evil' })
    const refused = rows.filter((r) => r.decision === 'refused')
    expect(refused).toHaveLength(50)
    expect(refused[0]!.command).toBe('tftp get nope?0')
    for (const r of rows) for (const f of [r.command, r.reason, r.host]) expect(f).toMatch(/^[\x20-\x7e]*$/)
    // CSV export (Copy CSV, audit export): no TFTP cell can start a spreadsheet formula, because
    // every field starts with fixed text ("tftp get …", an address, a fixed reason).
    for (const r of rows) for (const f of [r.command, r.reason, r.host, r.kind, r.sessionName]) expect(f, f).not.toMatch(/^[=+\-@\t\r]/)
    expect(rows.pop()).toMatchObject({ command: 'tftp stop', decision: 'executed', reason: 'user; 1 transfer; dropped 9 packets from 2 addresses (10.0.0.66 (7), 10.0.0.67 (2)); refused 10 more requests' })
    // The window sees sanitised names too.
    const s = t.svc.status()
    expect(s.state).toBe('idle')
    const last = t.statuses.filter((x) => x.state !== 'idle').pop()!
    if (!('transfers' in last)) throw new Error('unreachable')
    for (const x of last.transfers) expect(x.file + (x.error ?? '')).toMatch(/^[\x20-\x7e]*$/)
  })
})

describe('TFTP host environment and policy', () => {
  it('the tftp-host gets a minimal environment with no secrets', () => {
    const env = { PATH: '/usr/bin', HOME: '/home/me', ANTHROPIC_API_KEY: 'sk-ant-x', OPENAI_API_KEY: 'sk', AWS_SECRET_ACCESS_KEY: 'a', SSH_AUTH_SOCK: '/s', GITHUB_TOKEN: 'g', LANG: 'C', NETAIRA_E2E: '1', SystemRoot: 'C:\\Windows', TEMP: 'C:\\T' }
    expect(tftpHostEnv(env, 'linux', false)).toEqual({ PATH: '/usr/bin', LANG: 'C' })
    expect(tftpHostEnv(env, 'linux', true)).toEqual({ PATH: '/usr/bin', LANG: 'C', NETAIRA_E2E: '1' })
    expect(tftpHostEnv({ Path: 'C:\\bin', SystemRoot: 'C:\\Windows', TEMP: 'C:\\T', USERPROFILE: 'C:\\u', OPENAI_API_KEY: 'x' }, 'win32', false)).toEqual({ PATH: 'C:\\bin', SystemRoot: 'C:\\Windows', TEMP: 'C:\\T' })
  })

  it('what spawn receives is that environment', async () => {
    let got: Record<string, string> = {}
    t = setup()
    const spawn = t.deps.spawn
    t.deps.spawn = (env) => ((got = env), spawn(env))
    await t.svc.chooseFolder('win1')
    void t.svc.start(REQ, 'win1')
    await spawned(0)
    expect(got).toEqual({ PATH: '/usr/bin', LANG: 'C.UTF-8' })
  })

  it('FAIL_CLOSED sets both TFTP locks explicitly (review B9)', () => {
    expect(FAIL_CLOSED.tftpDisabled).toBe(true)
    expect(FAIL_CLOSED.tftpReceiveDisabled).toBe(true)
    expect(NO_LOCKS.tftpDisabled).toBe(false)
    expect(locksOf(PolicySchema.parse({ version: 1, disableTftpServer: true }))).toMatchObject({ tftpDisabled: true, tftpReceiveDisabled: true })
    expect(locksOf(PolicySchema.parse({ version: 1, disableTftpReceive: true }))).toMatchObject({ tftpDisabled: false, tftpReceiveDisabled: true })
    expect(PolicySchema.safeParse({ version: 1, disableTftpServer: 'yes' }).success).toBe(false)
  })
})

describe('TFTP folder view', () => {
  it('answers Choose… with the checked path before listing; folder() then lists the files', async () => {
    writeFileSync(join(folder, 'image.bin'), 'img')
    t = setup()
    const chosen = await t.svc.chooseFolder('win1')
    expect(chosen).toEqual({ path: realpathSync.native(folder), files: [], skipped: 0, refusal: null, reading: true })
    const listed = await t.svc.folder()
    expect(listed.reading).toBeUndefined()
    expect(listed.files.map((f) => f.name)).toEqual(['image.bin'])
  })

  it('on Windows, a failed hidden-files lookup serves nothing and offers to try again', async () => {
    if (process.platform === 'win32') return // the real PowerShell answers there; files.test covers it
    writeFileSync(join(folder, 'image.bin'), 'img')
    t = setup({ platform: 'win32' })
    await t.svc.chooseFolder('win1')
    // No PowerShell on this machine: the lookup fails, closed.
    const v = await t.svc.folder()
    expect(v.files).toEqual([])
    expect(v.retry).toBe(true)
    expect(v.refusal).toMatch(/nothing is served/)
  })
})
