import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ServerRecord, ServersState } from '@shared/contract-servers'
import type { ServiceCall } from '@shared/servers/service'

/**
 * The service's own database, `servers.db` in its own folder (docs/agents/servers.md "The tables"). Every list of the
 * state is kept here as rows of JSON, so a part that changes a list with `svc.change` finds it again after a restart
 * and needs a table of its own only for what the contract's rows do not carry. No table of the engine holds a secret.
 */

/** Every list of the state but `live`, which is about connections of this run, and the two whose parts keep tables of their own: `keys` and `terminals`. */
export const KEPT_LISTS = ['groups', 'servers', 'hostKeys', 'pairs', 'runs', 'waits', 'passes', 'transfers', 'web'] as const
type KeptList = (typeof KEPT_LISTS)[number]
type Lists = Pick<ServersState, KeptList>
type Row = { id?: string; serverId?: string }
/** A host key is its server's; every other row has an id. */
const idOf = (row: Row): string => row.id ?? row.serverId!

export const RECORD_KEPT = 100_000
/** Output of ended commands kept in all: past it the oldest go, though the rows stay. */
export const OUTPUT_KEPT_BYTES = 256 * 1024 * 1024

export interface Piece {
  /** where it stands in the command's whole output, both streams counted together as they came */
  at: number
  err: boolean
  bytes: Uint8Array
}

export class Store {
  readonly db: DatabaseSync
  /** Held for the life of the process: a second service in the same folder is refused, and a dead one leaves no lock behind. */
  private readonly lock: DatabaseSync

  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    if (process.platform !== 'win32') chmodSync(dir, 0o700)
    this.lock = new DatabaseSync(join(dir, 'lock.db'))
    try {
      this.lock.exec('PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE')
    } catch {
      this.lock.close()
      throw new Error(`a Servers service already runs in ${dir}`)
    }
    this.db = new DatabaseSync(join(dir, 'servers.db'))
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS rows (list TEXT NOT NULL, id TEXT NOT NULL, row TEXT NOT NULL, PRIMARY KEY (list, id)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS wait_calls (id TEXT PRIMARY KEY, call TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS run_output (run_id TEXT NOT NULL, at INTEGER NOT NULL, err INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (run_id, at)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS record (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, by TEXT NOT NULL, act TEXT NOT NULL, server_id TEXT, what TEXT NOT NULL, outcome TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS record_server ON record (server_id, seq);
      CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
    `)
    // a record begun before a failure's reason had its own place
    if (!(this.db.prepare('PRAGMA table_info(record)').all() as { name: string }[]).some((c) => c.name === 'why')) this.db.exec('ALTER TABLE record ADD COLUMN why TEXT')
  }

  // ── the lists ───────────────────────────────────────────────────────────

  load(): Lists {
    const out = Object.fromEntries(KEPT_LISTS.map((l) => [l, [] as unknown[]])) as Record<KeptList, unknown[]>
    for (const r of this.db.prepare('SELECT list, row FROM rows').all() as { list: KeptList; row: string }[]) out[r.list]?.push(JSON.parse(r.row))
    for (const rows of Object.values(out)) (rows as Record<string, number>[]).sort((a, b) => (a.position ?? a.createdAt ?? a.startedAt ?? a.openedAt ?? a.askedAt ?? 0) - (b.position ?? b.createdAt ?? b.startedAt ?? b.openedAt ?? b.askedAt ?? 0))
    return out as unknown as Lists
  }

  /** Writes what differs between two versions of the lists named: a row is the same one while nobody replaced it. */
  save(before: ServersState, patch: Partial<ServersState>): void {
    const lists = KEPT_LISTS.filter((l) => patch[l] && patch[l] !== before[l])
    if (!lists.length) return
    this.tx(() => {
      const put = this.db.prepare('INSERT INTO rows (list, id, row) VALUES (?, ?, ?) ON CONFLICT (list, id) DO UPDATE SET row = excluded.row')
      const gone = this.db.prepare('DELETE FROM rows WHERE list = ? AND id = ?')
      for (const list of lists) {
        const was = new Map((before[list] as Row[]).map((r) => [idOf(r), r]))
        for (const row of patch[list] as Row[]) {
          const id = idOf(row)
          if (was.get(id) !== row) put.run(list, id, JSON.stringify(row))
          was.delete(id)
        }
        for (const id of was.keys()) gone.run(list, id)
      }
    })
  }

  // ── waits ───────────────────────────────────────────────────────────────

  keepCall(waitId: string, call: ServiceCall): void {
    this.db.prepare('INSERT INTO wait_calls (id, call) VALUES (?, ?)').run(waitId, JSON.stringify(call))
  }
  callOf(waitId: string): ServiceCall | null {
    const row = this.db.prepare('SELECT call FROM wait_calls WHERE id = ?').get(waitId) as { call: string } | undefined
    return row ? JSON.parse(row.call) : null
  }
  dropCall(waitId: string): void {
    this.db.prepare('DELETE FROM wait_calls WHERE id = ?').run(waitId)
  }

  // ── a command's output ──────────────────────────────────────────────────

  keepOutput(runId: string, pieces: readonly Piece[]): void {
    this.tx(() => {
      const put = this.db.prepare('INSERT OR REPLACE INTO run_output (run_id, at, err, bytes) VALUES (?, ?, ?, ?)')
      for (const p of pieces) put.run(runId, p.at, p.err ? 1 : 0, p.bytes)
    })
  }
  output(runId: string): Piece[] {
    return (this.db.prepare('SELECT at, err, bytes FROM run_output WHERE run_id = ? ORDER BY at').all(runId) as { at: number; err: number; bytes: Uint8Array }[]).map((r) => ({ at: r.at, err: r.err === 1, bytes: r.bytes }))
  }
  dropOutput(runIds: readonly string[]): void {
    const gone = this.db.prepare('DELETE FROM run_output WHERE run_id = ?')
    for (const id of runIds) gone.run(id)
  }
  /** The output of the oldest of `runIds` (oldest first) goes until what is left fits. */
  trimOutput(runIds: readonly string[], most = OUTPUT_KEPT_BYTES): void {
    const sizes = new Map((this.db.prepare('SELECT run_id, sum(length(bytes)) AS n FROM run_output GROUP BY run_id').all() as { run_id: string; n: number }[]).map((r) => [r.run_id, r.n]))
    let all = [...sizes.values()].reduce((a, b) => a + b, 0)
    for (const id of runIds) {
      if (all <= most) return
      if (sizes.has(id)) this.dropOutput([id])
      all -= sizes.get(id) ?? 0
    }
  }

  // ── the record ──────────────────────────────────────────────────────────

  note(row: Omit<ServerRecord, 'seq'>): void {
    // eslint-disable-next-line no-control-regex
    const plain = (text: string, most: number): string => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').slice(0, most)
    const { lastInsertRowid } = this.db.prepare('INSERT INTO record (at, by, act, server_id, what, outcome, why) VALUES (?, ?, ?, ?, ?, ?, ?)').run(row.at, JSON.stringify(row.by), row.act, row.serverId, plain(row.what, 2000), row.outcome, row.why ? plain(row.why, 500) : null)
    if (Number(lastInsertRowid) % 1000 === 0) this.db.prepare('DELETE FROM record WHERE seq <= ?').run(Number(lastInsertRowid) - RECORD_KEPT)
  }
  /** Newest first. `sessionId`: that thread's own acts alone; `find`: words in what was done, in any case. */
  record(o: { serverId?: string; before?: number; limit: number; sessionId?: string; find?: string }): { rows: ServerRecord[]; more: boolean } {
    const rows = this.db
      .prepare(`SELECT * FROM record WHERE seq < ? ${o.serverId ? 'AND server_id = ?' : ''} ${o.sessionId ? "AND json_extract(by, '$.sessionId') = ?" : ''} ${o.find ? "AND (what || ' ' || ifnull(why, '')) LIKE ? ESCAPE '!'" : ''} ORDER BY seq DESC LIMIT ?`)
      .all(...[o.before ?? Number.MAX_SAFE_INTEGER, ...(o.serverId ? [o.serverId] : []), ...(o.sessionId ? [o.sessionId] : []), ...(o.find ? [`%${o.find.replace(/[!%_]/g, '!$&')}%`] : []), o.limit + 1]) as { seq: number; at: number; by: string; act: string; server_id: string | null; what: string; outcome: ServerRecord['outcome']; why: string | null }[]
    return { rows: rows.slice(0, o.limit).map((r) => ({ seq: r.seq, at: r.at, by: JSON.parse(r.by), act: r.act, serverId: r.server_id, what: r.what, outcome: r.outcome, ...(r.why ? { why: r.why } : {}) })), more: rows.length > o.limit }
  }

  // ── small facts of the service itself ───────────────────────────────────

  fact<T>(name: string): T | null {
    const row = this.db.prepare('SELECT value FROM facts WHERE name = ?').get(name) as { value: string } | undefined
    return row ? JSON.parse(row.value) : null
  }
  setFact(name: string, value: unknown): void {
    this.db.prepare('INSERT INTO facts (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value').run(name, JSON.stringify(value))
  }

  tx(work: () => void): void {
    this.db.exec('BEGIN')
    try {
      work()
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  close(): void {
    this.db.close()
    this.lock.close()
  }
}
