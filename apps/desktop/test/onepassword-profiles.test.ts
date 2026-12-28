import { isProduction } from '../src/shared/environment'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { openDb } from '../src/main/db'
import { AuditLog } from '../src/main/db/audit'
import { Repo } from '../src/main/db/repo'
import { applyPayload, buildPayload } from '../src/main/backup/transfer'
import { OnePassword } from '../src/main/secrets/onepassword'
import { Vault } from '../src/main/vault/vault'

vi.mock('electron', () => ({ MessageChannelMain: class {}, utilityProcess: {}, app: { getPath: () => tmpdir() } }))

const FAST = { N: 2 ** 10, r: 8, p: 1 }
const REF = 'op://Network/Core switch/password'
const VALUE = 'Op-Resolved-Canary-5521'
const dir = mkdtempSync(join(tmpdir(), 'netaira-1p-'))
const dbs: ReturnType<typeof openDb>[] = []
afterAll(() => {
  for (const db of dbs) db.close()
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})
let n = 0

async function profile() {
  const file = join(dir, `p${n++}.db`)
  const db = openDb(file)
  dbs.push(db)
  const m = new Map<string, string>()
  const vault = new Vault({
    settings: { getSetting: (k) => m.get(k), setSetting: (k, v) => void (v === null ? m.delete(k) : m.set(k, v)) },
    keychain: { backend: () => 'fake', available: async () => true, seal: async (b) => Buffer.from(b), unseal: async (b) => Buffer.from(b) },
    kdf: FAST
  })
  await vault.init()
  return { db, file, repo: new Repo(db, vault.key) }
}

describe('a password profile that reads from 1Password', () => {
  it('keeps the reference encrypted in the vault, never as a password', async () => {
    const { db, repo } = await profile()
    const c = await repo.saveCredential({ name: 'Core admin', username: 'admin', kind: 'password', secretRef: REF })
    expect(c).toMatchObject({ kind: 'password', hasSecret: true, from1Password: true, keyType: null })
    expect(await repo.resolveCredential(c.id)).toEqual({ username: 'admin', kind: 'password', passphrase: undefined, secretRef: REF })
    const raw = db.prepare('SELECT secret_enc FROM credentials WHERE id = ?').get(c.id) as { secret_enc: Buffer }
    expect(raw.secret_enc.includes(Buffer.from('Core switch'))).toBe(false)
    // Saved again without a new password: still the reference.
    await repo.saveCredential({ id: c.id, name: 'Core admin 2', username: 'admin', kind: 'password' })
    expect(repo.getCredential(c.id)).toMatchObject({ from1Password: true, name: 'Core admin 2' })
    // A typed password replaces it, and so does "ask on connect".
    await repo.saveCredential({ id: c.id, name: 'x', username: 'admin', kind: 'password', secret: 'typed' })
    expect(repo.getCredential(c.id)).toMatchObject({ from1Password: false, hasSecret: true })
    expect((await repo.resolveCredential(c.id))?.secret).toBe('typed')
    await repo.saveCredential({ id: c.id, name: 'x', username: 'admin', kind: 'password', secretRef: REF })
    await repo.saveCredential({ id: c.id, name: 'x', username: 'admin', kind: 'password', secret: '' })
    expect(repo.getCredential(c.id)).toMatchObject({ from1Password: false, hasSecret: false })
  })

  it('"update saved passwords" and a session-only restart clear the marker with the secret', async () => {
    const { repo } = await profile()
    const a = await repo.saveCredential({ name: 'A', username: 'u', kind: 'password', secretRef: REF })
    expect(await repo.replacePasswords([a.id], 'new-pw')).toBe(1)
    expect(repo.getCredential(a.id)).toMatchObject({ from1Password: false, hasSecret: true })
    const b = await repo.saveCredential({ name: 'B', username: 'u', kind: 'password', secretRef: REF })
    repo.dropEphemeralSecrets()
    expect(repo.getCredential(b.id)).toMatchObject({ from1Password: false, hasSecret: false })
  })

  it('folder sync carries the reference; a file picked by hand does not', async () => {
    const a = await profile()
    const c = await a.repo.saveCredential({ name: 'Core admin', username: 'admin', kind: 'password', secretRef: REF })
    const payload = await buildPayload(a.repo, true)
    const synced = await profile()
    await applyPayload(synced.repo, payload, 'merge', { sync: true })
    expect(synced.repo.getCredential(c.id)).toMatchObject({ from1Password: true })
    expect((await synced.repo.resolveCredential(c.id))?.secretRef).toBe(REF)
    // A hostile .netaira file could otherwise point a new profile at any 1Password item.
    for (const mode of ['merge', 'replace'] as const) {
      const picked = await profile()
      await applyPayload(picked.repo, payload, mode)
      expect(picked.repo.getCredential(c.id), mode).toMatchObject({ from1Password: false, hasSecret: false })
      expect(await picked.repo.resolveCredential(c.id)).not.toHaveProperty('secretRef')
    }
    // A merge from a picked file keeps the reference this machine already has.
    await applyPayload(synced.repo, payload, 'merge')
    expect(synced.repo.getCredential(c.id)).toMatchObject({ from1Password: true })
  })
})

describe.skipIf(process.platform === 'win32')('connecting with a 1Password profile', () => {
  const session = (o: Record<string, unknown>) => ({ id: 's', name: 'core-sw1', host: '10.0.0.1', port: 22, protocol: 'ssh', platform: 'ios', username: '', credentialId: 'c1', logToFile: false, notes: '', options: {}, ...o })
  const settings = { get: () => ({ keepAliveSec: 0, autoReconnect: true, logDir: '/tmp', logTemplate: 'x', logTimestamps: false, logRotateDaily: false }) }

  async function client(script: string) {
    const bin = mkdtempSync(join(dir, 'op-'))
    writeFileSync(join(bin, 'op'), `#!/bin/sh\necho run >> "${bin}/runs"\n${script}\n`)
    chmodSync(join(bin, 'op'), 0o755)
    const { SessionHostClient } = await import('../src/main/host/client')
    const repo = {
      getSession: () => undefined,
      getCredential: () => ({ id: 'c1', name: 'Core admin' }),
      resolveCredential: async () => ({ username: 'admin', kind: 'password', secretRef: REF })
    }
    const c = new SessionHostClient(repo as never, settings as never, {} as never)
    c.onePassword = new OnePassword({ candidates: () => [join(bin, 'op')], env: { PATH: '/usr/bin:/bin' } })
    const audited: unknown[] = []
    c.onCredentialFrom1Password = (e) => audited.push(e)
    const runs = () => (readFileSync(join(bin, 'runs'), 'utf8').match(/run/g) ?? []).length
    return { c, audited, runs }
  }
  const specOf = (c: unknown, tab: unknown) => (c as { spec: (t: unknown) => Promise<{ auth: { password?: string; transient?: boolean } }> }).spec(tab)

  it('reads the password at connect time, marks it transient and audits the reference only', async () => {
    const { c, audited } = await client(`printf '${VALUE}\\n'`)
    const tab = { tabId: 't', session: session({}), cols: 80, rows: 24, wc: {}, generation: 0 }
    const spec = await specOf(c, tab)
    expect(spec.auth).toMatchObject({ username: 'admin', password: VALUE, transient: true })
    expect(audited).toHaveLength(1)
    expect(audited[0]).toMatchObject({ profile: 'Core admin', reference: REF, background: false })
    expect(JSON.stringify(audited)).not.toContain(VALUE)
    // Main keeps nothing for the next attempt.
    expect(JSON.stringify(tab)).not.toContain(VALUE)
  })

  it('the session host gets a fresh read for a reconnect; a typed password skips 1Password', async () => {
    const { c, runs } = await client(`printf '${VALUE}'`)
    const tabs = (c as unknown as { tabs: Map<string, unknown> }).tabs
    tabs.set('t', { tabId: 't', session: session({}), cols: 80, rows: 24, wc: null, generation: 0 })
    const ask = (c as unknown as { answerAsk: (m: unknown) => Promise<unknown> }).answerAsk.bind(c)
    expect(await ask({ t: 'ask', id: 1, tabId: 't', q: { kind: 'auth' } })).toMatchObject({ auth: { password: VALUE, transient: true }, jump: [] })
    // What waits for approval is tied to the user it signed in as (deviceAt): the credential's, not the session's.
    expect(c.get('t')).toMatchObject({ session: { username: '' }, login: 'admin' })
    expect(runs()).toBe(1)
    // Telnet is signed in to at the device's own prompt: a login Netaira does not use is not claimed.
    tabs.set('tel', { tabId: 'tel', session: session({ protocol: 'telnet' }), cols: 80, rows: 24, wc: null, generation: 0 })
    await ask({ t: 'ask', id: 9, tabId: 'tel', q: { kind: 'auth' } })
    expect(c.get('tel')).not.toHaveProperty('login')
    // Edited to another device since it connected: that device's password is not read, nor sent to the old one.
    const { endpointOf } = await import('../src/shared/endpoint')
    const at = endpointOf(session({}) as never)
    tabs.set('old', { tabId: 'old', session: session({ host: '10.9.9.9' }), cols: 80, rows: 24, wc: null, generation: 0, endpoint: at, hops: '' })
    expect(await ask({ t: 'ask', id: 3, tabId: 'old', q: { kind: 'auth' } })).toEqual({ error: expect.stringMatching(/edited/) })
    expect(runs()).toBe(1)
    // The same address through a jump host that moved: refused too.
    tabs.set('hop', { tabId: 'hop', session: session({}), cols: 80, rows: 24, wc: null, generation: 0, endpoint: at, hops: '10.0.0.250:22', password: 'typed' })
    expect(await ask({ t: 'ask', id: 4, tabId: 'hop', q: { kind: 'auth' } })).toEqual({ error: expect.stringMatching(/edited/) })
    tabs.set('t2', { tabId: 't2', session: session({}), cols: 80, rows: 24, wc: null, generation: 0, password: 'typed' })
    expect(await ask({ t: 'ask', id: 2, tabId: 't2', q: { kind: 'auth' } })).toMatchObject({ auth: { password: 'typed' } })
    expect(runs()).toBe(1)
  })

  it('a tab on the old address is handed out at that address, marked, and still kept from runs', async () => {
    const { c } = await client(`printf '${VALUE}'`)
    const { endpointOf } = await import('../src/shared/endpoint')
    const { auditBase } = await import('../src/main/agent/proposals')
    const old = session({}) as never as { host: string }
    const now = session({ host: '10.9.9.9', name: 'renamed' })
    const tabs = (c as unknown as { tabs: Map<string, unknown> }).tabs
    const wc = { id: 1 }
    const tab = { tabId: 'old', session: now, cols: 80, rows: 24, wc, generation: 0, endpoint: endpointOf(old as never) }
    tabs.set('old', tab)
    tabs.set('same', { ...tab, tabId: 'same', endpoint: endpointOf(now as never) })
    const got = c.get('old')!
    expect(got.moved).toBe(true)
    // The log names the device the command ran on, under the name it has now.
    expect(auditBase(got)).toMatchObject({ host: old.host, sessionName: 'renamed' })
    expect(c.get('same')).toMatchObject({ session: { host: '10.9.9.9' } })
    expect(c.get('same')!.moved).toBeUndefined()
    expect(got.savedHost).toBe('10.9.9.9')
    // Crash reports lose both addresses.
    expect(c.liveSessions().map((s) => s.host)).toEqual(expect.arrayContaining([old.host, '10.9.9.9']))
    // It was a Production device: read-only still, though the session's new device is not one.
    tabs.set('prod', { ...tab, tabId: 'prod', production: true })
    expect(isProduction(c.get('prod')!.session)).toBe(true)
    expect(isProduction(got.session)).toBe(false)
    expect(await c.exec(c.get('prod')!, 'configure terminal', 'config', { timeoutMs: 1, capBytes: 1 })).toMatchObject({ status: 'error', error: expect.stringContaining('tagged Production') })
    // The tag taken off, the address unchanged: the owner's own choice, at once.
    tabs.set('untagged', { ...tab, tabId: 'untagged', endpoint: endpointOf(now as never), production: true })
    expect(isProduction(c.get('untagged')!.session)).toBe(false)
    for (const id of ['prod', 'untagged']) tabs.delete(id)
    // Asked first or not, it still counts as moved: no run, backup or MCP client takes it for the session.
    expect(c.tabsOf((now as never as { id: string }).id).map((t) => t.tabId)).toEqual(['same'])
    expect(c.windowTabs().map((t) => t.tabId)).toEqual(['same'])
    expect((c as unknown as { tabs: Map<string, { session: { host: string } }> }).tabs.get('old')!.session.host).toBe('10.9.9.9')
  })

  it('a failure names the profile and why, with nothing op printed', async () => {
    const { c } = await client(`echo "[ERROR] You are not currently signed in. ${VALUE}" >&2\nexit 1`)
    const tab = { tabId: 't', session: session({}), cols: 80, rows: 24, wc: {}, generation: 0 }
    const e = await specOf(c, tab).catch((x) => x as Error)
    expect(e).toBeInstanceOf(Error)
    expect((e as Error).message).toMatch(/^Core admin: 1Password CLI is not signed in/)
    expect((e as Error).message).not.toContain(VALUE)
  })
})

describe('the audit row', () => {
  it('keeps the reference readable after redaction', async () => {
    const { db } = await profile()
    const audit = new AuditLog(db)
    audit.append({ sessionId: 's', sessionName: 'core-sw1', host: '10.0.0.1:22', source: 'app', command: '(credential from 1Password)', kind: 'credential', decision: 'executed', reason: `read the password of profile "Core admin" from 1Password (${REF})`, approver: null, durationMs: null, bytes: null, redactions: null })
    const row = db.prepare('SELECT command, reason FROM audit ORDER BY id DESC LIMIT 1').get() as { command: string; reason: string }
    expect(row.reason).toContain(REF)
    expect(row.command).toBe('(credential from 1Password)')
  })
})
