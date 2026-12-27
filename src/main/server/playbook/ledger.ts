/**
 * The batch ledger (r7-playbook.md, Part three): one append-only row per job of a batch thread, written by the host
 * when the job ends, from records it already keeps, with no model in the loop. Read by the learned facts (facts.ts)
 * and by a batch's run record: one table, this one writer.
 *
 * - The live write hears a closed job from eta/jobs.ts (`onClosed`) and fills its row a little later, once the
 *   landing's review round and notices are written: `eta_jobs` (the end), `eta_rounds` (rounds, review time, how),
 *   the thread's first `gate` and `review` notices (its first landing), the batch timeline's `limited` rows,
 *   `sessions.plan_thread_id`, a `prototype` sibling made before it, `startAgain.retired.<id>`, `his_changes`.
 * - The fill reads the same records for every closed batch job the ETA tables still hold (90 days at most), once per
 *   database (FILLED_KEY), in chunks between event loop turns; each boot after it fills the last two days again,
 *   which catches a live write a quit cut. The unique key (env_id, session_id, started_at) keeps a row from being
 *   written twice: the first write stands. Rows are never updated and never dropped by age.
 * - `his_changes` keeps his change of a batch thread's model after its birth, from `session.tune` called by his
 *   window or his own client key (`isHisCall`); a tune by a thread or a tool is not his.
 */
import type { DatabaseSync } from 'node:sqlite'
import type { Principal } from '@shared/capabilities'
import type { Fact } from '@shared/playbook/facts'
import { FACT_DAYS } from '@shared/playbook/facts'
import { needClearRefusal } from '../needClear'
import { RETIRED_PREFIX } from '../startAgain'
import { hasTable, type JobRow, type Jobs } from '../eta/jobs'
import { beforeHere, factsFor, type FirstLanding, type LedgerEnd, type LedgerRow, type MasterEnd } from './facts'

const DAY = 86_400_000
/** The settings key that says the full fill ran on this database: `{ at, rows, ms }`. */
export const FILLED_KEY = 'playbook.ledger.filled'
/** How far back the fill reads: all the ETA tables keep. */
const FILL_DAYS = 90
/** How far back each later boot fills again. */
const CATCH_UP_DAYS = 2
/** Jobs read per query of the fill. */
const CHUNK = 50
/** The most a turn of the fill works before it yields (a thread's long log can take a tenth of a second alone). */
const SLICE_MS = 25
/** How long after a job's end its row is written: the landing's round and notices land in the same breath. */
const WRITE_AFTER_MS = 10_000
/** A notice written just after the end it belongs to still counts. */
const NOTICE_SLACK_MS = 60_000

const COLUMNS = [
  'env_id',
  'session_id',
  'master_id',
  'workspace_key',
  'type',
  'born_provider',
  'born_model',
  'born_reasoning',
  'family',
  'tier',
  'context_1m',
  'started_at',
  'ended_at',
  'end',
  'first_landing',
  'review_rounds',
  'review_ms',
  'review_how',
  'had_plan',
  'had_look',
  'limit_stops',
  'ran_again',
  'restarted_elsewhere',
  'model_changed_to'
] as const satisfies readonly (keyof LedgerRow)[]

const SCHEMA = `CREATE TABLE IF NOT EXISTS batch_ledger (
  env_id TEXT NOT NULL, session_id TEXT NOT NULL, master_id TEXT NOT NULL, workspace_key TEXT, type TEXT NOT NULL,
  born_provider TEXT, born_model TEXT, born_reasoning TEXT, family TEXT, tier TEXT, context_1m INTEGER NOT NULL,
  started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL, "end" TEXT NOT NULL, first_landing TEXT NOT NULL,
  review_rounds INTEGER NOT NULL, review_ms INTEGER NOT NULL, review_how TEXT, had_plan INTEGER NOT NULL,
  had_look INTEGER NOT NULL, limit_stops INTEGER NOT NULL, ran_again INTEGER, restarted_elsewhere INTEGER NOT NULL,
  model_changed_to TEXT, UNIQUE(env_id, session_id, started_at)
);
CREATE INDEX IF NOT EXISTS batch_ledger_workspace ON batch_ledger(workspace_key, ended_at);
CREATE INDEX IF NOT EXISTS batch_ledger_master ON batch_ledger(master_id);
CREATE TABLE IF NOT EXISTS his_changes (
  at INTEGER NOT NULL, kind TEXT NOT NULL, session_id TEXT NOT NULL, master_id TEXT, "before" TEXT, "after" TEXT
);
CREATE INDEX IF NOT EXISTS his_changes_session ON his_changes(session_id, at);`

/** Whether a call is his: his window on a computer with his desktop, or a client key of his holding `approve`
 *  (needClear.ts, the test a Needs you's clear passes). A thread's shell, a tool, an MCP key or a peer is not. */
export const isHisCall = (principal: Principal, at: { desktop: boolean; peer: boolean }): boolean => needClearRefusal(principal, at) === null

export interface LedgerDeps {
  /** this computer's environment id */
  environmentId: string
  /** a thread's workspace key by this host's word (workspaceKeys.ts), asked at the write; undefined when it names none */
  keyOf: (sessionId: string) => string | null | undefined
  now?: () => number
}

/** A change of his to a thread's model or effort (sessions.ts `tune`). */
export interface HisChange {
  sessionId: string
  kind: 'model' | 'reasoning'
  before: string | null
  after: string | null
  at: number
}

/** What a fill did: rows written, its work in ms, its longest chunk in ms, whether it was the full one, its error. */
export interface FillResult {
  rows: number
  ms: number
  longest: number
  full: boolean
  error?: string
}

export interface WorkspaceOpts {
  /** the window, days (FACT_DAYS) */
  days?: number
  /** the clock, epoch ms; the host's now when absent */
  at?: number
  /** ready "Now" sentences: what is limited now, which computers are offline */
  now?: string[]
}

type Job = Pick<JobRow, 'session_id' | 'started_at' | 'ended_at' | 'end' | 'closed' | 'type' | 'family' | 'tier' | 'harness'>
interface SessionBits {
  master_id: string | null
  parent_id: string | null
  is_master: number
  plan_thread_id: string | null
  created_at: number
  context_1m: number
  provider: string
  born_model?: string | null
  born_reasoning?: string | null
}
type Notice = { kind?: string; gate?: { step?: string; ok?: boolean }; review?: { outcome?: string; merged?: boolean } }

/** The first landing from the thread's first gate and review notices in the job (see the module note). */
export function firstLandingOf(notices: readonly Notice[], end: Job['end']): FirstLanding {
  let gateOk = false
  for (const n of notices) {
    if (n.kind === 'gate' && n.gate && n.gate.step !== 'release') {
      // A red typecheck or gate holds the landing before any review; a green one waits for the review after it.
      if (!n.gate.ok) return 'failed'
      gateOk = true
    } else if (n.kind === 'review' && n.review) {
      if (n.review.merged) return 'clean'
      return n.review.outcome === 'held' || n.review.outcome === 'timeout' ? 'held' : 'failed'
    }
  }
  // No review ran (reviews off) or no notice was kept: the job's own end says whether it went in.
  // A green gate with nothing after it was refused or cancelled: no landing was judged.
  void gateOk
  return end === 'landed' || end === 'held' ? 'clean' : 'none'
}

export class Ledger {
  private readonly now: () => number
  private readonly bornColumns: boolean
  private readonly cold: boolean
  private insert?: ReturnType<DatabaseSync['prepare']>
  private filling = false

  constructor(
    private readonly db: DatabaseSync,
    private readonly deps: LedgerDeps
  ) {
    this.now = deps.now ?? Date.now
    db.exec(SCHEMA)
    this.bornColumns = hasTable(db, 'sessions') && !!db.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name='born_model'").get()
    this.cold = (db.prepare('PRAGMA database_list').all() as { name: string }[]).some((d) => d.name === 'cold')
  }

  /** His change of a batch thread's model or effort, kept once. A thread outside every batch, a master or a subagent is not recorded. */
  hisChange(change: HisChange): boolean {
    if (change.before === change.after || !hasTable(this.db, 'sessions')) return false
    const s = this.db.prepare('SELECT master_id, parent_id, is_master FROM sessions WHERE id=?').get(change.sessionId) as
      | Pick<SessionBits, 'master_id' | 'parent_id' | 'is_master'>
      | undefined
    if (!s?.master_id || s.parent_id || s.is_master) return false
    this.db
      .prepare('INSERT INTO his_changes (at, kind, session_id, master_id, "before", "after") VALUES (?, ?, ?, ?, ?, ?)')
      .run(change.at, change.kind, change.sessionId, s.master_id, change.before, change.after)
    return true
  }

  /** The live write: a closed job, its row written WRITE_AFTER_MS later. */
  heard(job: JobRow): void {
    if (!job.closed || job.ended_at === null || !job.master_id || job.parent_id || job.scope === 'master') return
    const ended = { ...job }
    const t = setTimeout(() => {
      if (!this.db.isOpen) return
      try {
        this.record(ended)
      } catch (error) {
        console.warn('[playbook] ledger write', error)
      }
    }, WRITE_AFTER_MS)
    t.unref?.()
  }

  /** One job's row, written now; false when the job is no root batch thread's, not closed, or already has its row. */
  record(job: Job): boolean {
    // A row already written stands: skip the reads (a boot's catch-up meets mostly these).
    if (this.db.prepare('SELECT 1 FROM batch_ledger WHERE env_id=? AND session_id=? AND started_at=?').get(this.deps.environmentId, job.session_id, job.started_at)) return false
    const row = this.rowOf(job)
    if (!row) return false
    this.insert ??= this.db.prepare(
      `INSERT OR IGNORE INTO batch_ledger (${COLUMNS.map((c) => `"${c}"`).join(',')}) VALUES (${COLUMNS.map(() => '?').join(',')})`
    )
    return Number(this.insert.run(...COLUMNS.map((c) => row[c] ?? null)).changes) > 0
  }

  private session(id: string): SessionBits | undefined {
    if (!hasTable(this.db, 'sessions')) return undefined
    const born = this.bornColumns ? ', born_model, born_reasoning' : ''
    return this.db
      .prepare(`SELECT master_id, parent_id, is_master, plan_thread_id, created_at, context_1m, provider${born} FROM sessions WHERE id=?`)
      .get(id) as SessionBits | undefined
  }

  /** The thread's notices, errors and turn ends in [from, to], in order, from the hot file and the cold one: each once, though a move the host died in left it in both. */
  private events(id: string, from: number, to: number): { ts: number; payload: Record<string, unknown> }[] {
    const where = `session_id=? AND ts BETWEEN ? AND ? AND json_extract(payload, '$.type') IN ('notice', 'error', 'turn-complete')`
    const sql = this.cold
      ? `SELECT seq, ts, payload FROM events WHERE ${where} UNION SELECT seq, ts, payload FROM cold.events WHERE ${where} ORDER BY seq`
      : `SELECT seq, ts, payload FROM events WHERE ${where} ORDER BY seq`
    const args = this.cold ? [id, from, to, id, from, to] : [id, from, to]
    return (this.db.prepare(sql).all(...args) as { ts: number; payload: string }[]).flatMap((r) => {
      try {
        return [{ ts: r.ts, payload: JSON.parse(r.payload) as Record<string, unknown> }]
      } catch {
        return []
      }
    })
  }

  /** What the host holds of a closed job of a root batch thread, as one row; null for any other job. */
  rowOf(job: Job): LedgerRow | null {
    if (!job.closed || job.ended_at === null || job.end === null) return null
    const s = this.session(job.session_id)
    if (!s?.master_id || s.parent_id || s.is_master) return null
    const id = job.session_id
    const from = job.started_at
    const to = job.ended_at
    const events = this.events(id, from, to + NOTICE_SLACK_MS)
    const notices = events.filter((e) => e.payload.type === 'notice').map((e) => e.payload as Notice)
    // His Stop: the last stopped turn in the job with no completed turn after it, or a limit stop he ended himself.
    const lastDone = Math.max(-Infinity, ...events.filter((e) => e.payload.type === 'turn-complete' && e.ts <= to).map((e) => e.ts))
    const stoppedTurn = events.some((e) => e.payload.type === 'error' && e.payload.stopped === true && e.ts > lastDone)
    const toldStop =
      hasTable(this.db, 'limit_stops') && !!this.db.prepare('SELECT 1 FROM limit_stops WHERE session_id=? AND told=2 AND stopped_at BETWEEN ? AND ?').get(id, from, to + NOTICE_SLACK_MS)
    const landed = job.end === 'landed' || job.end === 'held'
    const end: LedgerEnd = landed ? (job.end as 'landed' | 'held') : stoppedTurn || toldStop ? 'stopped-by-him' : job.end === 'given-up' ? 'given-up' : 'report'
    const rounds = hasTable(this.db, 'eta_rounds')
      ? (this.db
          .prepare(`SELECT how, review_ms FROM eta_rounds WHERE session_id=? AND began_at BETWEEN ? AND ? AND how != 'order'`)
          .all(id, from, to) as { how: string; review_ms: number | null }[])
      : []
    const hows = new Map<string, number>()
    for (const r of rounds) hows.set(r.how, (hows.get(r.how) ?? 0) + 1)
    const limited = hasTable(this.db, 'batch_timeline')
      ? (this.db
          .prepare(`SELECT at FROM batch_timeline WHERE master_id=? AND session_id=? AND kind='limited' AND at BETWEEN ? AND ? ORDER BY at`)
          .all(s.master_id, id, from, to) as { at: number }[])
      : []
    const lastLimit = limited.at(-1)?.at
    const ranAgain =
      lastLimit === undefined || !hasTable(this.db, 'eta_runs')
        ? null
        : this.db.prepare('SELECT 1 FROM eta_runs WHERE session_id=? AND started_at>? LIMIT 1').get(id, lastLimit)
          ? 1
          : 0
    const look = this.db
      .prepare("SELECT 1 FROM sessions WHERE master_id=? AND id!=? AND thread_type='prototype' AND created_at<? LIMIT 1")
      .get(s.master_id, id, s.created_at)
    const retired = this.db.prepare('SELECT 1 FROM settings WHERE key=?').get(`${RETIRED_PREFIX}${id}`)
    const changed = this.db
      .prepare(`SELECT "after" FROM his_changes WHERE session_id=? AND kind='model' AND at<=? ORDER BY at DESC, rowid DESC LIMIT 1`)
      .get(id, to) as { after: string | null } | undefined
    return {
      env_id: this.deps.environmentId,
      session_id: id,
      master_id: s.master_id,
      workspace_key: this.deps.keyOf(id) ?? null,
      type: job.type,
      born_provider: job.harness ?? s.provider ?? null,
      born_model: s.born_model ?? null,
      born_reasoning: s.born_model ? (s.born_reasoning ?? null) : null,
      family: job.family ?? null,
      tier: job.tier ?? null,
      context_1m: s.context_1m ? 1 : 0,
      started_at: from,
      ended_at: to,
      end,
      first_landing: firstLandingOf(notices, job.end),
      review_rounds: rounds.length,
      review_ms: rounds.reduce((n, r) => n + (r.review_ms ?? 0), 0),
      review_how: [...hows.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      had_plan: s.plan_thread_id ? 1 : 0,
      had_look: look ? 1 : 0,
      limit_stops: limited.length,
      ran_again: ranAgain,
      restarted_elsewhere: retired ? 1 : 0,
      model_changed_to: changed?.after ?? null
    }
  }

  /** The closed batch jobs the ETA tables hold that ended after `since`, by id, CHUNK at a time from `after`. */
  private jobsSince(since: number, at: number, after: number): (Job & { id: number })[] {
    if (!hasTable(this.db, 'eta_jobs') || !hasTable(this.db, 'sessions')) return []
    return this.db
      .prepare(
        `SELECT j.id, j.session_id, j.started_at, j.ended_at, j."end", j.closed, j.type, j.family, j.tier, j.harness FROM eta_jobs j
       JOIN sessions s ON s.id=j.session_id
       WHERE j.id>? AND j.closed=1 AND j.ended_at BETWEEN ? AND ? AND s.master_id IS NOT NULL AND s.parent_id IS NULL AND s.is_master=0
       ORDER BY j.id LIMIT ${CHUNK}`
      )
      .all(after, since, at) as unknown as (Job & { id: number })[]
  }

  /** Fill every closed batch job since `since` now, in one go: the proof and the tests. Answers the rows written. */
  fillNow(since: number, at = this.now()): number {
    let written = 0
    let after = 0
    for (;;) {
      const jobs = this.jobsSince(since, at, after)
      if (!jobs.length) return written
      for (const j of jobs) if (this.record(j)) written++
      after = jobs.at(-1)!.id
    }
  }

  /**
   * The boot's fill, off the hot path: the 90 days the ETA tables hold the first time (then FILLED_KEY says so), the
   * last two days on each boot after. At most SLICE_MS of work (or one job) per event loop turn; `done` hears the rows written, the time taken and
   * the longest chunk, or the error that stopped it (the next boot tries again: no marker is written).
   */
  fill(done?: (result: FillResult) => void): void {
    if (this.filling) return
    this.filling = true
    const at = this.now()
    const full = !this.db.prepare('SELECT 1 FROM settings WHERE key=?').get(FILLED_KEY)
    const since = at - (full ? FILL_DAYS : CATCH_UP_DAYS) * DAY
    let rows = 0
    let busy = 0
    let longest = 0
    let after = 0
    const next = (): void => {
      if (!this.db.isOpen) return void (this.filling = false)
      const t = performance.now()
      try {
        const jobs = this.jobsSince(since, at, after)
        if (!jobs.length) {
          this.filling = false
          const ms = Math.round(busy)
          if (full) this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(FILLED_KEY, JSON.stringify({ at, rows, ms }))
          done?.({ rows, ms, longest: Math.round(longest), full })
          return
        }
        for (const j of jobs) {
          if (this.record(j)) rows++
          after = j.id
          if (performance.now() - t >= SLICE_MS) break
        }
      } catch (error) {
        this.filling = false
        console.warn('[playbook] ledger fill', error)
        done?.({ rows, ms: Math.round(busy), longest: Math.round(longest), full, error: String(error) })
        return
      }
      const took = performance.now() - t
      busy += took
      longest = Math.max(longest, took)
      setImmediate(next).unref?.()
    }
    setImmediate(next).unref?.()
  }

  /** The rows of a workspace that ended in the window. */
  rows(workspaceKey: string, opts: { days?: number; at?: number } = {}): LedgerRow[] {
    const at = opts.at ?? this.now()
    return this.db
      .prepare('SELECT * FROM batch_ledger WHERE workspace_key=? AND ended_at BETWEEN ? AND ? ORDER BY ended_at')
      .all(workspaceKey, at - (opts.days ?? FACT_DAYS) * DAY, at) as unknown as LedgerRow[]
  }

  /**
   * The masters of a workspace's rows in the window, newest last row first, with what the host still knows of each
   * batch's end: its steps from `batch:<masterId>` (null once that setting is gone: the fact has fewer cases, never a
   * guess), its step runs from the timeline, its threads on this computer.
   */
  masters(workspaceKey: string, opts: { days?: number; at?: number } = {}): MasterEnd[] {
    const at = opts.at ?? this.now()
    const ids = this.db
      .prepare('SELECT master_id FROM batch_ledger WHERE workspace_key=? AND ended_at BETWEEN ? AND ? GROUP BY master_id ORDER BY MAX(ended_at) DESC')
      .all(workspaceKey, at - (opts.days ?? FACT_DAYS) * DAY, at) as { master_id: string }[]
    const threads = this.threadsOf(ids.map((r) => r.master_id))
    return ids.map(({ master_id: masterId }) => this.masterEnd(masterId, threads.get(masterId) ?? 0))
  }

  /** Each master's root threads on this computer, in one walk: `sessions` has no index on `master_id`. A master with none has no entry. */
  private threadsOf(masterIds: string[]): Map<string, number> {
    if (!masterIds.length) return new Map()
    const rows = this.db
      .prepare('SELECT master_id, COUNT(*) AS n FROM sessions WHERE parent_id IS NULL AND master_id IN (SELECT value FROM json_each(?)) GROUP BY master_id')
      .all(JSON.stringify(masterIds)) as { master_id: string; n: number }[]
    return new Map(rows.map((r) => [r.master_id, Number(r.n)]))
  }

  private masterEnd(masterId: string, threads: number): MasterEnd {
    const raw = this.db.prepare('SELECT value FROM settings WHERE key=?').get(`batch:${masterId}`) as { value: string } | undefined
    let steps: string[] | null = null
    let finishedAt: number | null = null
    const kinds = new Map<string, string>()
    try {
      const row = raw ? (JSON.parse(raw.value) as { rules?: { land?: string }; steps?: { id: string; kind: string }[]; finishedAt?: number | null; doneAt?: number }) : null
      if (row?.steps) {
        for (const s of row.steps) kinds.set(s.id, s.kind)
        steps = [row.rules?.land ?? 'as-they-finish', ...row.steps.filter((s) => s.kind !== 'land').map((s) => (s.kind === 'shell' ? 'a shell step' : s.kind))]
        finishedAt = row.finishedAt ?? row.doneAt ?? null
      }
    } catch {
      steps = null
    }
    const runs: MasterEnd['runs'] = {}
    if (hasTable(this.db, 'batch_timeline')) {
      const rows = this.db
        .prepare(
          `SELECT json_extract(payload, '$.stepId') AS step, json_extract(payload, '$.stepStatus') AS status FROM batch_timeline
         WHERE master_id=? AND kind='step' AND json_extract(payload, '$.stepStatus') IN ('passed', 'failed')`
        )
        .all(masterId) as { step: string; status: 'passed' | 'failed' }[]
      for (const r of rows) {
        // A step its batch no longer names has no kind to say: left out, never guessed from its id.
        const kind = kinds.get(r.step)
        if (!kind) continue
        const name = kind === 'shell' ? 'shell step' : kind
        runs[name] ??= { passed: 0, failed: 0 }
        runs[name][r.status]++
      }
    }
    return { masterId, steps, runs, threads, finishedAt }
  }

  /** Every fact of a workspace: for a card and `playbook('before')`. */
  facts(workspaceKey: string, opts: WorkspaceOpts = {}): Fact[] {
    const at = opts.at ?? this.now()
    const days = opts.days ?? FACT_DAYS
    return factsFor(this.rows(workspaceKey, { days, at }), { at, days, now: opts.now, masters: this.masters(workspaceKey, { days, at }) })
  }

  /** The `<before-here>` block of a master's first message; '' when the workspace has no learned fact. */
  beforeHere(workspaceKey: string, opts: WorkspaceOpts = {}): string {
    return beforeHere(this.facts(workspaceKey, opts))
  }
}

let current: Ledger | null = null

/**
 * The host's ledger (server/index.ts, beside the ETA classes): made, told of every closed job, its fill scheduled.
 * `factsOfWorkspace` and `beforeHereFor` read it from anywhere in the host.
 */
export function startLedger(db: DatabaseSync, deps: LedgerDeps & { jobs: Pick<Jobs, 'onClosed'>; fillAfterMs?: number }): Ledger {
  const ledger = new Ledger(db, deps)
  // Every close, a given-up job's too, on purpose: "given-up" is one of the ends a row records (facts.ts LEDGER_ENDS).
  deps.jobs.onClosed((job) => ledger.heard(job))
  const t = setTimeout(
    () =>
      ledger.fill(({ rows, ms, longest, full, error }) => {
        if (full && !error) console.log(`[playbook] ledger filled: ${rows} rows in ${ms} ms, the longest chunk ${longest} ms`)
      }),
    deps.fillAfterMs ?? 30_000
  )
  t.unref?.()
  current = ledger
  return ledger
}

/** Every learned fact of a workspace on this host, Now lines first; [] before the ledger is made. */
export function factsOfWorkspace(workspaceKey: string, opts: WorkspaceOpts = {}): Fact[] {
  return current?.facts(workspaceKey, opts) ?? []
}

/** The `<before-here>` block for a new master of a workspace; '' when there is nothing to say. */
export function beforeHereFor(workspaceKey: string, opts: WorkspaceOpts = {}): string {
  return current?.beforeHere(workspaceKey, opts) ?? ''
}

/** The host's ledger, for his_changes from the tune path; null before index.ts makes it. */
export const currentLedger = (): Ledger | null => current
