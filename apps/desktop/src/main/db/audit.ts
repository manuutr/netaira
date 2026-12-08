import { createHash, createHmac, hkdfSync } from 'node:crypto'
import { redact, REDACT_RULESET_VERSION } from '@netaira/guard'
import type { AuditChainGenesis, AuditExportFormat, AuditRow, AuditVerifyResult } from '@shared/types'
import type { DataKey } from '../vault/datakey'
import type { DB } from '.'

export type AuditEntry = Omit<AuditRow, 'id' | 'ts'> & { sessionId: string | null; ts?: number }

/** HKDF `info` for the command-correlation key. Changing it orphans every stored hash. */
const HMAC_INFO = 'hopline:audit-command-hmac:v1'

/**
 * Append-only audit log of every command the AI attempted, including blocked and refused ones.
 *
 * Phase 8 review M5 / D-M2: the table is unencrypted and rows can never be deleted, so a secret in
 * a command line (a snippet, a send-to-many line, an approved config change) would stay there in
 * clear for ever. `append` therefore stores `redact(command)` and `redact(reason)` (the reason can
 * quote a device error), whoever calls it, and adds the number of secrets removed to `redactions`.
 *
 * For correlation ("was this the same command?") each row also carries `command_hmac`, an
 * HMAC-SHA256 of the original, unredacted command. A plain hash would not do: a short secret line
 * like `enable secret X` is brute-forced from its hash in seconds. The key is derived from the
 * vault's data key (DEK) with HKDF-SHA256 (info `hopline:audit-command-hmac:v1`), so it needs no
 * storage of its own, never leaves main, and an attacker with the database but not the DEK cannot
 * test guesses against it.
 *
 * Decision, locked vault: `append` is synchronous and must never wait for an unlock or fail an
 * audit row, so the derived key is cached in memory while the vault is unlocked (`prime`, called at
 * startup and on every unlock) and dropped on lock (`forget`). A row written while the key is not
 * in memory (vault locked, keychain not loaded yet, or no DataKey at all) gets `command_hmac` NULL;
 * the redacted command is stored either way. Consequences, accepted: hashes only correlate within
 * one DEK (a session-only vault makes a new DEK every run), and rows written before this change, or
 * rewritten by `redactAuditLog`, have a NULL hash because their raw command is gone.
 *
 * 1.5: every row is also linked into a hash chain (`prev_hash`, `row_hash`; see "Tamper-evident
 * chain" below), written in the same transaction as the row.
 */
export class AuditLog {
  private hmacKey: Buffer | null = null
  private keyGeneration = 0
  private priming: Promise<void> | null = null

  constructor(
    private readonly db: DB,
    private readonly key?: DataKey
  ) {}

  /** Derive and cache the correlation key if the vault is unlocked. Never throws. */
  prime(): Promise<void> {
    if (this.hmacKey || !this.key?.unlocked) return Promise.resolve()
    const generation = this.keyGeneration
    this.priming ??= (async () => {
      try {
        const dek = await this.key!.raw()
        try {
          if (generation === this.keyGeneration) this.hmacKey = Buffer.from(hkdfSync('sha256', dek, Buffer.alloc(0), HMAC_INFO, 32))
        } finally {
          dek.fill(0)
        }
      } catch {
        // Locked or the keychain failed: rows keep a NULL hash until the next prime.
      } finally {
        if (generation === this.keyGeneration) this.priming = null
      }
    })()
    return this.priming
  }

  /** Drop the correlation key (vault locked). */
  forget(): void {
    this.keyGeneration++
    this.priming = null
    this.hmacKey?.fill(0)
    this.hmacKey = null
  }

  /** HMAC-SHA256 (hex) of a command under the cached key, or null while it is not in memory. */
  commandHmac(command: string): string | null {
    return this.hmacKey ? createHmac('sha256', this.hmacKey).update(command, 'utf8').digest('hex') : null
  }

  append(e: AuditEntry): void {
    const hmac = this.commandHmac(e.command)
    if (!hmac && this.key?.unlocked) void this.prime()
    const cmd = redact(e.command)
    const reason = redact(e.reason)
    const removed = cmd.count + reason.count
    // Exactly the values bound below: the hash is computed from them, and verify recomputes it from
    // what SQLite gives back, so each value is first put in the form SQLite returns (`storable`).
    const chained: ChainedFields = storable({
      ts: e.ts ?? Date.now(),
      session_id: e.sessionId ?? null,
      session_name: e.sessionName,
      host: e.host,
      source: e.source,
      kind: e.kind,
      decision: e.decision,
      approver: e.approver ?? null,
      duration_ms: e.durationMs ?? null,
      bytes: e.bytes ?? null,
      run_id: e.runId ?? null,
      lane: e.lane ?? null,
      command_hmac: hmac
    })
    // Read the head and insert in one transaction: the head is never cached, so two AuditLogs on one
    // database (tests, and nothing else) still chain correctly.
    this.db.transaction(() => {
      const prev = headHash(this.db)
      this.db
        .prepare(
          `INSERT INTO audit (ts, session_id, session_name, host, source, command, kind, decision, reason, approver, duration_ms, bytes, redactions, run_id, lane, command_hmac, prev_hash, row_hash)
           VALUES (@ts, @session_id, @session_name, @host, @source, @command, @kind, @decision, @reason, @approver, @duration_ms, @bytes, @redactions, @run_id, @lane, @command_hmac, @prev_hash, @row_hash)`
        )
        .run({
          ...chained,
          command: cmd.text,
          reason: reason.text,
          redactions: removed ? (e.redactions ?? 0) + removed : (e.redactions ?? null),
          prev_hash: prev,
          row_hash: chainHash(prev, chained)
        })
    })()
  }

  /**
   * The id of the newest row (0 when empty). `append` is synchronous, so the rows a synchronous call
   * wrote are the ids between `lastId()` before and after it (a change record lists them).
   */
  lastId(): number {
    const r = this.db.prepare('SELECT MAX(id) AS id FROM audit').get() as { id: number | null } | undefined
    return r?.id ?? 0
  }

  /** Walk the whole chain (in batches, yielding between them). */
  verify(): Promise<AuditVerifyResult> {
    return verifyAuditChain(this.db)
  }

  /** The whole log, verified, as JSON Lines or Markdown chunks (see `exportAuditLog`). */
  export(format: AuditExportFormat): Promise<AuditExport> {
    return exportAuditLog(this.db, format)
  }

  list(limit = 500): AuditRow[] {
    return this.db
      .prepare(
        `SELECT id, ts, session_name AS sessionName, host, source, command, kind, decision, reason, approver,
                duration_ms AS durationMs, bytes, redactions, run_id AS runId, lane
         FROM audit ORDER BY id DESC LIMIT ?`
      )
      .all(Math.min(Math.max(limit, 1), 5000)) as AuditRow[]
  }
}

/** Settings key: the redaction ruleset version the stored audit rows were last redacted with. */
export const AUDIT_REDACTION_SETTING = 'audit_redaction_v'
const UPDATE_TRIGGER = 'audit_no_update'
const UPDATE_TRIGGER_SQL = `CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END`

/**
 * Redact the command and reason of rows written before `append` redacted them (M5), or with an
 * older ruleset. Runs on startup (`openDb`) and does nothing once the stored version is current.
 *
 * The table is append-only: a trigger aborts every UPDATE. This is the one deliberate exception, in
 * a single transaction: drop the UPDATE trigger, rewrite only the rows whose redacted text differs,
 * record the ruleset version, recreate the trigger from its stored SQL. If anything throws, the
 * transaction rolls back and the trigger, the rows and the version are as they were. The DELETE
 * trigger is never touched. Returns the number of rows rewritten.
 */
export function redactAuditLog(db: DB, opts: { redactFn?: typeof redact } = {}): number {
  const red = opts.redactFn ?? redact
  const done = Number((db.prepare('SELECT value FROM settings WHERE key = ?').get(AUDIT_REDACTION_SETTING) as { value: string } | undefined)?.value ?? 0)
  if (done >= REDACT_RULESET_VERSION) return 0
  // An empty log has nothing to rewrite (new rows are redacted by `append`); no version is recorded.
  if (!db.prepare('SELECT 1 FROM audit LIMIT 1').get()) return 0
  return db.transaction(() => {
    const changes: { id: number; command: string; reason: string; n: number }[] = []
    for (const row of db.prepare('SELECT id, command, reason FROM audit').iterate() as Iterable<{ id: number; command: string; reason: string }>) {
      const c = red(row.command)
      const r = red(row.reason)
      if (c.text !== row.command || r.text !== row.reason) changes.push({ id: row.id, command: c.text, reason: r.text, n: c.count + r.count })
    }
    if (changes.length) {
      const sql = (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?`).get(UPDATE_TRIGGER) as { sql: string } | undefined)?.sql ?? UPDATE_TRIGGER_SQL
      db.exec(`DROP TRIGGER IF EXISTS ${UPDATE_TRIGGER}`)
      const upd = db.prepare('UPDATE audit SET command = ?, reason = ?, redactions = COALESCE(redactions, 0) + ? WHERE id = ?')
      for (const c of changes) upd.run(c.command, c.reason, c.n, c.id)
      db.exec(sql)
    }
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(AUDIT_REDACTION_SETTING, String(REDACT_RULESET_VERSION))
    return changes.length
  })()
}

/*
 * Tamper-evident chain (1.5).
 *
 * Each row stores `prev_hash` (the previous row's `row_hash`; 64 zeros for the first row) and
 * `row_hash = sha256(prev_hash + "\n" + JSON.stringify([AUDIT_CHAIN_VERSION, ...CHAINED_COLUMNS]))`,
 * hex, over the values in `CHAINED_COLUMNS` order (compact JSON, NULL as null). Changing a chained
 * field of a row, or deleting any row but the last, breaks the chain at that row or the next one.
 *
 * Unkeyed on purpose. A key from the vault would be missing while the vault is locked (and `append`
 * is synchronous: it cannot wait for an unlock), and different on every run of a session-only vault,
 * so a keyed chain would have holes; an unkeyed one can also be checked by anyone from an export.
 * The flip side, documented in the guide: whoever can rewrite the whole file can recompute the whole
 * chain. The chain catches accidental and partial edits and a deleted middle; the head hash, exported
 * and kept somewhere else (a ticket), is the real anchor.
 *
 * Which fields: only those that never change after the insert. `command`, `reason` and `redactions`
 * are NOT chained, because a new redaction ruleset (`REDACT_RULESET_VERSION`) rewrites them once at
 * startup (`redactAuditLog`), and that must not break the chain or the anchors already exported.
 * The alternative (re-chain on re-redaction) would invalidate every head hash anyone had saved.
 * `command_hmac`, the keyed hash of the original command, IS chained (verify cannot compare it with
 * the redacted text: that needs the key and the original). Consequence, stated in the guide: an edit
 * to only the command or reason text of a row is not detected by the chain. The raw
 * command is never hashed unkeyed (it would be brute-forceable from `row_hash`, see `command_hmac`).
 *
 * Rows written before the chain existed are chained once by the migration (`chainExistingAuditRows`),
 * in id order: they are protected from the upgrade on, not from their creation. The settings key
 * `audit_chain_genesis` records when, and how many.
 */

/** Part of every hashed record, so a later format can't be mistaken for this one. */
export const AUDIT_CHAIN_VERSION = 'hopline-audit-chain/v1'
/** `prev_hash` of the first row. */
export const GENESIS_HASH = '0'.repeat(64)
/** The columns a row's hash covers, in hashing order. Never reorder: every stored hash depends on it. */
export const CHAINED_COLUMNS = ['ts', 'session_id', 'session_name', 'host', 'source', 'kind', 'decision', 'approver', 'duration_ms', 'bytes', 'run_id', 'lane', 'command_hmac'] as const
type ChainedFields = Record<(typeof CHAINED_COLUMNS)[number], string | number | null>
/** Settings key: `{ at, rows, lastId }` of the one-time chaining of rows from before 1.5. */
export const AUDIT_CHAIN_GENESIS_SETTING = 'audit_chain_genesis'

/**
 * A value as SQLite gives it back. Without this a row could fail verification the moment it was
 * written, and an append-only row can never be repaired: a lone UTF-16 surrogate (a cut emoji in a
 * session name) is stored as U+FFFD, and NaN is stored as NULL. (Infinity survives as REAL, and
 * JSON writes both as null anyway; integers are exact up to 2^53.)
 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
function storable(row: ChainedFields): ChainedFields {
  const out = { ...row }
  for (const c of CHAINED_COLUMNS) {
    const v = out[c]
    if (typeof v === 'string') out[c] = v.replace(LONE_SURROGATE, '\uFFFD')
    else if (typeof v === 'number' && Number.isNaN(v)) out[c] = null
  }
  return out
}

export function chainHash(prev: string, row: ChainedFields): string {
  const record = JSON.stringify([AUDIT_CHAIN_VERSION, ...CHAINED_COLUMNS.map((c) => row[c] ?? null)])
  return createHash('sha256').update(`${prev}\n${record}`, 'utf8').digest('hex')
}

/** The newest row's hash (GENESIS_HASH for an empty log). A row without one chains as if it had none. */
function headHash(db: DB): string {
  const r = db.prepare('SELECT row_hash FROM audit ORDER BY id DESC LIMIT 1').get() as { row_hash: string | null } | undefined
  return r ? (r.row_hash ?? GENESIS_HASH) : GENESIS_HASH
}

const CHAIN_SELECT = `SELECT id, prev_hash, row_hash, ${CHAINED_COLUMNS.join(', ')} FROM audit WHERE id > ? AND id <= ? ORDER BY id LIMIT ?`
type ChainRow = ChainedFields & { id: number; prev_hash: string | null; row_hash: string | null }

/**
 * Chain every existing row, in id order (the chain migration; runs inside its transaction). The
 * table is append-only, so like `redactAuditLog` this drops the UPDATE trigger, writes only
 * `prev_hash` and `row_hash`, and recreates the trigger from its stored SQL. The DELETE trigger is
 * never touched. Returns the number of rows chained.
 */
export function chainExistingAuditRows(db: DB, now = Date.now()): number {
  if (!db.prepare('SELECT 1 FROM audit LIMIT 1').get()) return 0
  const sql = (db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?`).get(UPDATE_TRIGGER) as { sql: string } | undefined)?.sql ?? UPDATE_TRIGGER_SQL
  db.exec(`DROP TRIGGER IF EXISTS ${UPDATE_TRIGGER}`)
  const page = db.prepare(CHAIN_SELECT)
  const upd = db.prepare('UPDATE audit SET prev_hash = ?, row_hash = ? WHERE id = ?')
  let prev = GENESIS_HASH
  let last = 0
  let rows = 0
  for (;;) {
    // `.all()`, not `.iterate()`: better-sqlite3 refuses a write while a read is still open.
    const batch = page.all(last, Number.MAX_SAFE_INTEGER, 5000) as ChainRow[]
    if (!batch.length) break
    for (const r of batch) {
      const h = chainHash(prev, r)
      upd.run(prev, h, r.id)
      prev = h
      last = r.id
      rows++
    }
  }
  db.exec(sql)
  const genesis: AuditChainGenesis = { at: now, rows, lastId: last }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(AUDIT_CHAIN_GENESIS_SETTING, JSON.stringify(genesis))
  return rows
}

function chainGenesis(db: DB): AuditChainGenesis | null {
  const v = (db.prepare('SELECT value FROM settings WHERE key = ?').get(AUDIT_CHAIN_GENESIS_SETTING) as { value: string } | undefined)?.value
  if (!v) return null
  try {
    const g = JSON.parse(v) as AuditChainGenesis
    return typeof g.at === 'number' && typeof g.rows === 'number' && typeof g.lastId === 'number' ? g : null
  } catch {
    return null
  }
}

const nextTick = () => new Promise<void>((resolve) => setImmediate(resolve))

export interface VerifyOptions {
  /** Rows per batch; main yields to the event loop between batches. */
  batch?: number
  /** Check rows up to this id (default: the newest at the start; rows appended meanwhile wait for the next run). */
  upTo?: number
  yieldFn?: () => Promise<void>
}

/**
 * Recompute the chain from the first row. Reads in keyset batches and yields between them
 * (`setImmediate`), so a log of a million rows never blocks the main process for long.
 */
export async function verifyAuditChain(db: DB, o: VerifyOptions = {}): Promise<AuditVerifyResult> {
  const batch = o.batch ?? 2000
  const pause = o.yieldFn ?? nextTick
  const upTo = o.upTo ?? ((db.prepare('SELECT MAX(id) AS m FROM audit').get() as { m: number | null }).m ?? 0)
  const page = db.prepare(CHAIN_SELECT)
  const genesis = chainGenesis(db)
  let prev = GENESIS_HASH
  let last = 0
  let rows = 0
  for (;;) {
    const list = page.all(last, upTo, batch) as ChainRow[]
    if (!list.length) break
    for (const r of list) {
      let problem: string | null = null
      if (r.row_hash === null || r.prev_hash === null) problem = 'the row has no hash: it was written outside Netaira'
      else if (r.prev_hash !== prev) problem = rows === 0 ? 'the first row does not start the chain: earlier rows were deleted' : 'the row does not follow the one before it: a row was deleted or changed'
      else if (chainHash(prev, r) !== r.row_hash) problem = 'the row does not match its hash: it was changed'
      if (problem) return { ok: false, rows, brokenId: r.id, problem, genesis }
      prev = r.row_hash!
      last = r.id
      rows++
    }
    await pause()
  }
  return { ok: true, rows, head: prev, lastId: rows ? last : null, genesis }
}

/** One row as exported: every column, including the chain's. */
interface ExportRow {
  id: number
  ts: number
  session_id: string | null
  session_name: string
  host: string
  source: string
  command: string
  kind: string
  decision: string
  reason: string
  approver: string | null
  duration_ms: number | null
  bytes: number | null
  redactions: number | null
  run_id: string | null
  lane: string | null
  command_hmac: string | null
  prev_hash: string | null
  row_hash: string | null
}

const iso = (ts: number) => {
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? String(ts) : d.toISOString()
}

/** A Markdown table cell: one line, no table break, nothing a renderer would turn into markup or HTML. */
export const mdCell = (v: unknown): string =>
  (v === null || v === undefined || v === '' ? '—' : String(v))
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]|#~]/g, (c) => `\\${c}`)

export interface AuditExport {
  verify: AuditVerifyResult
  rows: number
  lastId: number | null
  head: string
  chunks: AsyncIterable<string>
}

/**
 * The whole log (never a filtered subset: a subset can't be verified) up to the newest row at the
 * start, after verifying it. JSON Lines: one object per row with every column (camelCase), then one
 * `{"type":"head", ...}` record. Markdown: a header with the verdict and the head hash, then a table.
 */
export async function exportAuditLog(db: DB, format: AuditExportFormat, o: { now?: number; batch?: number } = {}): Promise<AuditExport> {
  const upTo = (db.prepare('SELECT MAX(id) AS m FROM audit').get() as { m: number | null }).m ?? 0
  const verify = await verifyAuditChain(db, { upTo, batch: o.batch })
  const rows = (db.prepare('SELECT COUNT(*) AS n FROM audit WHERE id <= ?').get(upTo) as { n: number }).n
  const headRow = db.prepare('SELECT id, row_hash FROM audit WHERE id <= ? ORDER BY id DESC LIMIT 1').get(upTo) as { id: number; row_hash: string | null } | undefined
  const head = headRow ? (headRow.row_hash ?? '') : GENESIS_HASH
  const lastId = headRow?.id ?? null
  const exportedAt = iso(o.now ?? Date.now())
  const batch = o.batch ?? 2000
  const page = db.prepare('SELECT * FROM audit WHERE id > ? AND id <= ? ORDER BY id LIMIT ?')
  const verdict = verify.ok ? 'Chain intact' : `Chain broken at row ${verify.brokenId}: ${verify.problem}`
  async function* chunks(): AsyncGenerator<string> {
    if (format === 'md') {
      yield `# Netaira audit log\n\nExported ${exportedAt}. ${rows.toLocaleString('en-US')} row${rows === 1 ? '' : 's'}. ${verdict}.\n\n`
      yield `Head hash${lastId !== null ? ` (row ${lastId})` : ''}: \`${head}\`\n\n`
      yield 'Keep the head hash somewhere other than this machine (a ticket, an email). The chain shows that the log was not partly edited or cut in the middle; only a head hash kept elsewhere shows that it was not rewritten as a whole. Commands and reasons are stored redacted and are not covered by the chain.\n\n'
      if (verify.genesis) yield `Rows up to ${verify.genesis.lastId} were written before the chain existed and were chained when Netaira was upgraded, on ${iso(verify.genesis.at)}.\n\n`
      yield '| Row | Time (UTC) | Device | Host | Source | Command | Kind | Decision | Approver | Reason | Redacted | Row hash |\n|---|---|---|---|---|---|---|---|---|---|---|---|\n'
    }
    let last = 0
    for (;;) {
      const list = page.all(last, upTo, batch) as ExportRow[]
      if (!list.length) break
      let out = ''
      for (const r of list) {
        last = r.id
        if (format === 'jsonl') {
          out += JSON.stringify({
            type: 'row', id: r.id, ts: r.ts, time: iso(r.ts), sessionId: r.session_id, sessionName: r.session_name, host: r.host, source: r.source,
            command: r.command, kind: r.kind, decision: r.decision, reason: r.reason, approver: r.approver, durationMs: r.duration_ms, bytes: r.bytes,
            redactions: r.redactions, runId: r.run_id, lane: r.lane, commandHmac: r.command_hmac, prevHash: r.prev_hash, rowHash: r.row_hash
          }) + '\n'
        } else {
          out += `| ${[r.id, iso(r.ts), r.session_name, r.host, r.source, r.command, r.kind, r.decision, r.approver, r.reason, r.redactions || null, r.row_hash ? r.row_hash.slice(0, 16) : null].map(mdCell).join(' | ')} |\n`
        }
      }
      yield out
      await nextTick()
    }
    if (format === 'jsonl') {
      yield JSON.stringify({ type: 'head', chain: AUDIT_CHAIN_VERSION, exportedAt, rows, lastId, head, verified: verify.ok, ...(verify.ok ? {} : { brokenId: verify.brokenId, problem: verify.problem }), chainedAtUpgrade: verify.genesis }) + '\n'
    } else {
      yield `\nHead hash: \`${head}\`\n`
    }
  }
  return { verify, rows, lastId, head, chunks: chunks() }
}
