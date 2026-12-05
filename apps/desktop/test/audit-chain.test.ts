import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { REDACT_RULESET_VERSION } from '@netaira/guard'
import Database from 'better-sqlite3'
import { migrate, MIGRATIONS, openDb, type DB } from '../src/main/db'
import {
  AUDIT_CHAIN_GENESIS_SETTING,
  AUDIT_CHAIN_VERSION,
  AUDIT_REDACTION_SETTING,
  AuditLog,
  chainHash,
  exportAuditLog,
  GENESIS_HASH,
  mdCell,
  redactAuditLog,
  verifyAuditChain,
  type AuditEntry
} from '../src/main/db/audit'
import { trustHandlers } from '../src/main/ipc/trust'
import { PolicyService } from '../src/main/policy/policy'
import type { AuditExportResult } from '@shared/types'
// Database migrations on a Windows runner have taken 10-12 s (CI, 2026-12-05); the default is 5 s.
if (process.platform === 'win32') vi.setConfig({ testTimeout: 30_000 })

/** 1.5: the audit log is a hash chain (db/audit.ts, docs/guide/safety-and-audit.md). */

const entry = (command: string, over: Partial<AuditEntry> = {}): AuditEntry => ({
  sessionId: 's1',
  sessionName: 'core-sw1',
  host: '10.0.0.1',
  source: 'agent',
  command,
  kind: 'read',
  decision: 'executed',
  reason: 'ok',
  approver: 'ops',
  durationMs: 12,
  bytes: 340,
  redactions: null,
  ...over
})

type Raw = { id: number; host: string; command: string; prev_hash: string | null; row_hash: string | null }
const raw = (db: DB) => db.prepare('SELECT id, host, command, prev_hash, row_hash FROM audit ORDER BY id').all() as Raw[]
const triggerSql = (db: DB) => db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit' ORDER BY name`).all()

/** Bypass the append-only triggers the way someone editing the file with sqlite3 would. */
function tamper(db: DB, sql: string, ...args: unknown[]): void {
  db.exec('DROP TRIGGER audit_no_update; DROP TRIGGER audit_no_delete;')
  db.prepare(sql).run(...args)
}

function filled(n = 5): { db: DB; audit: AuditLog } {
  const db = openDb(':memory:')
  const audit = new AuditLog(db)
  for (let i = 1; i <= n; i++) audit.append(entry(`show interface Gi0/${i}`, { ts: 1_700_000_000_000 + i, host: `10.0.0.${i}` }))
  return { db, audit }
}

describe('chain construction', () => {
  it('links each row to the previous one by hash, from 64 zeros', async () => {
    const { db, audit } = filled(3)
    const rows = raw(db)
    expect(rows[0]!.prev_hash).toBe(GENESIS_HASH)
    expect(rows[1]!.prev_hash).toBe(rows[0]!.row_hash)
    expect(rows[2]!.prev_hash).toBe(rows[1]!.row_hash)
    for (const r of rows) expect(r.row_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await audit.verify()).toEqual({ ok: true, rows: 3, head: rows[2]!.row_hash, lastId: rows[2]!.id, genesis: null })
  })

  it('hashes the documented record: sha256(prev + "\\n" + compact JSON of the immutable fields)', () => {
    const { db } = filled(1)
    const r = db.prepare('SELECT * FROM audit').get() as Record<string, unknown>
    const record = JSON.stringify([AUDIT_CHAIN_VERSION, r.ts, r.session_id, r.session_name, r.host, r.source, r.kind, r.decision, r.approver, r.duration_ms, r.bytes, r.run_id, r.lane, r.command_hmac])
    expect(r.row_hash).toBe(createHash('sha256').update(`${GENESIS_HASH}\n${record}`).digest('hex'))
  })

  it('never hashes the unredacted command (only the keyed HMAC column)', () => {
    const { db, audit } = filled(0)
    audit.append(entry('username ops secret 0 S3cr3t!'))
    const r = db.prepare('SELECT * FROM audit').get() as Record<string, string>
    // The row hash does not change with the raw command: it is not an input.
    expect(r.row_hash).toBe(chainHash(GENESIS_HASH, r as never))
    expect(JSON.stringify(r)).not.toContain('S3cr3t!')
  })

  it('values SQLite would change on the way in (a lone surrogate, NaN, a NUL) do not cause a false break', async () => {
    const { audit } = filled(1)
    audit.append(entry('show clock', { sessionName: 'core-\ud83d', host: '\udc00h', approver: 'a\u0000b', lane: 'x\ud83d\ude00' }))
    audit.append(entry('show clock', { durationMs: Number.NaN, bytes: Number.POSITIVE_INFINITY }))
    audit.append(entry('show clock', { durationMs: 1.25, bytes: 2 ** 40 }))
    expect(await audit.verify()).toMatchObject({ ok: true, rows: 4 })
  })

  it('two AuditLogs on one database share one chain (the head is read from the table)', async () => {
    const db = openDb(':memory:')
    new AuditLog(db).append(entry('a'))
    new AuditLog(db).append(entry('b'))
    expect(await new AuditLog(db).verify()).toMatchObject({ ok: true, rows: 2 })
  })
})

describe('Verify integrity', () => {
  it('an empty log is intact, with the genesis hash as head', async () => {
    expect(await new AuditLog(openDb(':memory:')).verify()).toEqual({ ok: true, rows: 0, head: GENESIS_HASH, lastId: null, genesis: null })
  })

  it('a changed field in a middle row breaks the chain at that row', async () => {
    const { db, audit } = filled(5)
    tamper(db, 'UPDATE audit SET host = ? WHERE id = 3', '192.0.2.66')
    expect(await audit.verify()).toMatchObject({ ok: false, rows: 2, brokenId: 3, problem: expect.stringMatching(/changed/) })
  })

  it('a changed decision or approver is detected too', async () => {
    const { db, audit } = filled(4)
    tamper(db, "UPDATE audit SET decision = 'blocked', approver = 'someone-else' WHERE id = 2")
    expect(await audit.verify()).toMatchObject({ ok: false, brokenId: 2 })
  })

  it('a deleted middle row breaks the chain at the row after it', async () => {
    const { db, audit } = filled(5)
    tamper(db, 'DELETE FROM audit WHERE id = 3')
    expect(await audit.verify()).toMatchObject({ ok: false, rows: 2, brokenId: 4, problem: expect.stringMatching(/deleted/) })
  })

  it('deleted first rows are detected: the oldest row left does not start from genesis', async () => {
    const { db, audit } = filled(4)
    tamper(db, 'DELETE FROM audit WHERE id <= 2')
    expect(await audit.verify()).toMatchObject({ ok: false, rows: 0, brokenId: 3, problem: expect.stringMatching(/earlier rows/) })
  })

  it('a row recomputed in isolation still breaks at the next row', async () => {
    const { db, audit } = filled(4)
    const r2 = db.prepare('SELECT * FROM audit WHERE id = 2').get() as Record<string, string>
    const forged = chainHash(r2.prev_hash!, { ...r2, host: '192.0.2.66' } as never)
    tamper(db, 'UPDATE audit SET host = ?, row_hash = ? WHERE id = 2', '192.0.2.66', forged)
    expect(await audit.verify()).toMatchObject({ ok: false, brokenId: 3 })
  })

  it('a row inserted outside Netaira (no hash) is reported', async () => {
    const { db, audit } = filled(2)
    db.prepare(`INSERT INTO audit (ts, session_name, host, source, command, kind, decision, reason) VALUES (1, 'x', 'h', 'agent', 'show clock', 'read', 'executed', 'ok')`).run()
    expect(await audit.verify()).toMatchObject({ ok: false, rows: 2, brokenId: 3, problem: expect.stringMatching(/no hash/) })
  })

  it('documented limit: an edit to only the command text is not detected by the chain', async () => {
    const { db, audit } = filled(3)
    tamper(db, "UPDATE audit SET command = 'show version' WHERE id = 2")
    expect((await audit.verify()).ok).toBe(true)
  })

  it('walks in batches and yields between them; rows appended meanwhile wait for the next run', async () => {
    const { db, audit } = filled(7)
    let yields = 0
    const r = await verifyAuditChain(db, {
      batch: 2,
      yieldFn: async () => {
        yields++
        if (yields === 1) audit.append(entry('appended during verify'))
      }
    })
    expect(yields).toBe(4)
    expect(r).toMatchObject({ ok: true, rows: 7, lastId: 7 })
    expect(await audit.verify()).toMatchObject({ ok: true, rows: 8 })
  })
})

describe('re-redaction keeps the chain', () => {
  it('rewriting command, reason and redactions (a new ruleset) leaves the chain and the head unchanged', async () => {
    const { db, audit } = filled(4)
    const before = await audit.verify()
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(AUDIT_REDACTION_SETTING, '0')
    const changed = redactAuditLog(db, { redactFn: (t) => (t.includes('Gi0/2') || t === 'ok' ? { text: '<redacted>', count: 1 } : { text: t, count: 0 }) as never })
    expect(changed).toBe(4)
    expect(raw(db)[1]!.command).toBe('<redacted>')
    expect(await audit.verify()).toEqual(before)
    expect(db.prepare('SELECT value FROM settings WHERE key = ?').get(AUDIT_REDACTION_SETTING)).toEqual({ value: String(REDACT_RULESET_VERSION) })
  })
})

describe('the chain migration', () => {
  const chainStep = MIGRATIONS.findIndex((m) => m.includes('ADD COLUMN row_hash'))

  it('is the last migration', () => {
    expect(chainStep).toBe(MIGRATIONS.length - 1)
  })

  it('chains a populated log from before 1.5 once, in id order, and restores the triggers exactly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'netaira-chain-'))
    const file = join(dir, 'hopline.db')
    const old = new Database(file)
    migrate(old, chainStep)
    expect(old.prepare("SELECT 1 FROM pragma_table_info('audit') WHERE name = 'row_hash'").get()).toBeUndefined()
    // Written by 1.4: AuditLog.append without the chain columns.
    const ins = old.prepare(
      `INSERT INTO audit (ts, session_id, session_name, host, source, command, kind, decision, reason, approver, duration_ms, bytes, redactions, run_id, lane, command_hmac)
       VALUES (?, NULL, 'core-sw1', '10.0.0.1', 'agent', ?, 'read', 'executed', 'ok', 'ops', 5, 10, NULL, NULL, NULL, NULL)`
    )
    for (let i = 1; i <= 12; i++) ins.run(1_600_000_000_000 + i, `show run | section ${i}`)
    const triggersBefore = triggerSql(old)
    old.close()

    const db = openDb(file)
    expect(triggerSql(db)).toEqual(triggersBefore)
    expect(() => db.prepare("UPDATE audit SET host = 'x' WHERE id = 1").run()).toThrow(/append-only/)
    expect(() => db.prepare('DELETE FROM audit WHERE id = 1').run()).toThrow(/append-only/)
    const rows = raw(db)
    expect(rows).toHaveLength(12)
    expect(rows[0]!.prev_hash).toBe(GENESIS_HASH)
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.prev_hash).toBe(rows[i - 1]!.row_hash)
    const genesis = JSON.parse((db.prepare('SELECT value FROM settings WHERE key = ?').get(AUDIT_CHAIN_GENESIS_SETTING) as { value: string }).value)
    expect(genesis).toMatchObject({ rows: 12, lastId: 12 })
    const audit = new AuditLog(db)
    expect(await audit.verify()).toMatchObject({ ok: true, rows: 12, genesis })
    // New rows continue the chain from the upgrade's head.
    audit.append(entry('show clock'))
    expect(raw(db)[12]!.prev_hash).toBe(rows[11]!.row_hash)
    expect(await audit.verify()).toMatchObject({ ok: true, rows: 13 })
    db.close()
    // Reopening does not chain again.
    const again = openDb(file)
    expect(raw(again)[0]!.row_hash).toBe(rows[0]!.row_hash)
    again.close()
  })

  it('an empty log records no genesis', () => {
    const db = openDb(':memory:')
    expect(db.prepare('SELECT 1 FROM settings WHERE key = ?').get(AUDIT_CHAIN_GENESIS_SETTING)).toBeUndefined()
  })

  it('a failure while chaining rolls back the whole step, triggers included', () => {
    const db = new Database(':memory:')
    migrate(db, chainStep)
    db.prepare(`INSERT INTO audit (ts, session_name, host, source, command, kind, decision, reason) VALUES (1, 'x', 'h', 'agent', 'c', 'read', 'executed', 'ok')`).run()
    const before = triggerSql(db)
    // No settings table: recording the genesis throws after the rows were hashed.
    db.exec('ALTER TABLE settings RENAME TO settings_gone')
    expect(() => migrate(db)).toThrow()
    expect(db.pragma('user_version', { simple: true })).toBe(chainStep)
    expect(triggerSql(db)).toEqual(before)
    expect(db.prepare("SELECT 1 FROM pragma_table_info('audit') WHERE name = 'row_hash'").get()).toBeUndefined()
  })
})

describe('export', () => {
  it('JSON Lines: every row with its hashes, then a head record; the chain can be checked from the file alone', async () => {
    const { db } = filled(4)
    const out = await exportAuditLog(db, 'jsonl', { now: Date.UTC(2026, 11, 1), batch: 3 })
    let text = ''
    for await (const c of out.chunks) text += c
    const lines = text.trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
    expect(lines).toHaveLength(5)
    const head = lines.at(-1)!
    expect(head).toMatchObject({ type: 'head', chain: AUDIT_CHAIN_VERSION, rows: 4, lastId: 4, verified: true, exportedAt: '2026-12-01T00:00:00.000Z' })
    // The verification recipe in the guide, applied to the export.
    let prev = GENESIS_HASH
    for (const r of lines.slice(0, -1)) {
      expect(r.type).toBe('row')
      expect(r.prevHash).toBe(prev)
      const rec = JSON.stringify([r.chain ?? AUDIT_CHAIN_VERSION, r.ts, r.sessionId, r.sessionName, r.host, r.source, r.kind, r.decision, r.approver, r.durationMs, r.bytes, r.runId, r.lane, r.commandHmac])
      prev = createHash('sha256').update(`${prev}\n${rec}`).digest('hex')
      expect(r.rowHash).toBe(prev)
    }
    expect(head.head).toBe(prev)
  })

  it('a broken chain is exported with the verdict', async () => {
    const { db } = filled(3)
    tamper(db, "UPDATE audit SET kind = 'config' WHERE id = 2")
    const out = await exportAuditLog(db, 'jsonl')
    let text = ''
    for await (const c of out.chunks) text += c
    expect(JSON.parse(text.trimEnd().split('\n').at(-1)!)).toMatchObject({ verified: false, brokenId: 2 })
  })

  it('Markdown: head hash, verdict, one escaped row per line', async () => {
    const { db, audit } = filled(2)
    audit.append(entry('show run | include <script>', { reason: 'line one\nline two' }))
    const out = await exportAuditLog(db, 'md')
    let text = ''
    for await (const c of out.chunks) text += c
    expect(text).toContain('# Netaira audit log')
    expect(text).toContain('Chain intact')
    expect(text).toContain(`\`${out.head}\``)
    expect(text).toContain('show run \\| include &lt;script&gt;')
    expect(text).toContain('line one line two')
    expect(text.split('\n').filter((l) => l.startsWith('| 3 |'))).toHaveLength(1)
    expect(mdCell(null)).toBe('—')
  })

  it('audit:export saves through the save dialog (0o600), audits itself, and the new row continues the chain', async () => {
    const { db, audit } = filled(3)
    const dir = mkdtempSync(join(tmpdir(), 'netaira-audit-export-'))
    let asked = ''
    const h = trustHandlers({ egress: {} as never, policy: PolicyService.none(), audit, saveFile: async (name) => ((asked = name), join(dir, name)) })
    const r = (await h['audit:export']!.fn('jsonl' as never, {} as never)) as AuditExportResult
    expect(asked).toMatch(/^netaira-audit-\d{4}-\d{2}-\d{2}\.jsonl$/)
    expect(r).toMatchObject({ file: join(dir, asked), rows: 3, verified: true })
    expect(readFileSync(r.file!, 'utf8').trimEnd().split('\n')).toHaveLength(4)
    if (process.platform !== 'win32') expect(statSync(r.file!).mode & 0o777).toBe(0o600)
    const last = audit.list(1)[0]!
    expect(last).toMatchObject({ command: 'export audit log', kind: 'export', source: 'user' })
    expect(raw(db).at(-1)!.prev_hash).toBe(r.head)
    expect(await audit.verify()).toMatchObject({ ok: true, rows: 4 })
    expect(() => h['audit:export']!.schema.parse('csv')).toThrow()
    // Cancelled: nothing written, nothing audited.
    const h2 = trustHandlers({ egress: {} as never, policy: PolicyService.none(), audit, saveFile: async () => null })
    expect(await h2['audit:export']!.fn('md' as never, {} as never)).toEqual({ file: null, rows: 0, head: null, verified: false })
    expect(audit.list().length).toBe(4)
  })
})
