import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { landsBranch, type LandFacts } from '@shared/openedRepos'
import { workedAt, type Track } from './track'
import { whoOf } from './kinds'
import { jobTraces, replayJob } from './jobReplay'
import { owed } from './observations'

const DAY = 86_400_000
export type JobScope = 'lands' | 'batch' | 'solo' | 'agent' | 'master'
export type JobEnd = 'landed' | 'held' | 'turn' | 'accepted' | 'report' | 'batch' | 'given-up'
interface Identity {
  session_id: string
  started_at: number
  scope: JobScope
  master_id: string | null
  parent_id: string | null
  type: string
  family: string
  tier: string | null
  harness: string | null
}
export interface JobRun extends Identity {
  ended_at: number
  worked: number
  turned: boolean
}
export interface JobRow extends Identity {
  id?: number
  ended_at: number | null
  closed: number
  end: JobEnd | null
  nth: number
  runs: number
  worked: number
  first_eta: number | null
  first_at: number | null
  half_eta: number | null
  last_eta: number | null
  silent: number
  backfilled: number
  completed?: number | null
  recent?: number
  contribution?: number
  quarter_eta?: number | null
  three_quarter_eta?: number | null
  miss_25?: number | null
  miss_50?: number | null
  miss_75?: number | null
  source?: 'observations' | 'history' | 'none' | null
}
export interface Landing {
  session_id: string
  at: number
  held?: boolean
}
export interface Close {
  session_id: string
  at: number
  why: 'archive' | 'build' | 'batch' | 'expired'
}
type Meta = Parameters<typeof whoOf>[0] & LandFacts & { id: string; landable?: boolean; failure?: unknown; planThreadId?: string | null }
type Fact = { startedAt: number; at: number; took: number; turned: boolean }

function scopeOf(m: Meta): JobScope {
  if (m.parentId) return 'agent'
  if (m.isMaster) return 'master'
  if (!m.masterId) return 'solo'
  const lands = m.landable ?? landsBranch(m)
  return lands ? 'lands' : 'batch'
}

function begin(r: Identity, nth: number): JobRow {
  return {
    session_id: r.session_id,
    started_at: r.started_at,
    scope: r.scope,
    master_id: r.master_id,
    parent_id: r.parent_id,
    type: r.type,
    family: r.family,
    tier: r.tier,
    harness: r.harness,
    nth,
    runs: 0,
    worked: 0,
    closed: 0,
    ended_at: null,
    end: null,
    first_eta: null,
    first_at: null,
    half_eta: null,
    last_eta: null,
    silent: 0,
    backfilled: 0
  }
}

function finish(job: JobRow, end: JobEnd, at: number): void {
  job.end = end
  job.ended_at = at
  job.closed = 1
}

function addRun(job: JobRow, r: JobRun, until = r.ended_at): void {
  job.runs++
  job.worked += Math.max(0, Math.min(r.worked, until - r.started_at))
  if (!r.turned) return
  if (job.scope === 'solo' || job.scope === 'agent') finish(job, job.scope === 'solo' ? 'turn' : 'report', r.ended_at)
  if (job.scope === 'batch') {
    job.end = 'accepted'
    job.ended_at = r.ended_at
  }
}

function closeJob(job: JobRow, why: Close['why'], at: number, last: number | null): void {
  if (job.scope === 'master' && why === 'batch') finish(job, 'batch', at)
  else if (job.scope === 'batch' && last !== null) finish(job, 'accepted', last)
  else if (job.scope === 'lands') finish(job, 'given-up', last ?? job.started_at)
}

function grouped<T extends { session_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    let group = groups.get(row.session_id)
    if (!group) groups.set(row.session_id, (group = []))
    group.push(row)
  }
  return groups
}

/** Fold each thread in time order. An acceptance can fall inside a run or
 * between runs. A later message starts new work only after that boundary. */
export function jobsOf(runs: JobRun[], landings: Landing[], closes: Close[], asOf = Infinity): JobRow[] {
  const out: JobRow[] = []
  const lands = grouped(landings.filter((l) => l.at <= asOf))
  const stops = grouped(closes.filter((c) => c.at <= asOf))
  for (const [id, rows] of grouped(runs)) {
    const turns = [...new Map(rows.map((r) => [r.started_at, r])).values()].sort((a, b) => a.started_at - b.started_at)
    let nth = 0
    for (let i = 0; i < turns.length;) {
      const first = turns[i]
      if (first.started_at > asOf) break
      const job = begin(first, ++nth)
      const landing =
        job.scope === 'lands' || job.scope === 'solo'
          ? lands
              .get(id)
              ?.filter((l) => l.at >= first.started_at && (job.scope !== 'solo' || l.at <= first.ended_at))
              .sort((a, b) => a.at - b.at)[0]
          : undefined
      const ends = [...(stops.get(id) ?? []), ...(job.master_id ? (stops.get(job.master_id)?.filter((c) => c.why === 'batch') ?? []) : [])]
      const close = ends.filter((c) => c.at >= first.started_at && (job.scope !== 'master' || c.why === 'batch')).sort((a, b) => a.at - b.at)[0]
      const until = Math.min(landing?.at ?? Infinity, close?.at ?? Infinity, asOf)
      let last: number | null = null
      while (i < turns.length && turns[i].started_at <= until) {
        const run = turns[i]
        if (job.scope === 'batch' && last !== null && run.started_at >= last + DAY) break
        i++
        const complete = run.turned && run.ended_at <= until
        addRun(job, { ...run, turned: complete }, Math.min(run.ended_at, until))
        if (complete) last = run.ended_at
        if (job.scope === 'solo' || job.scope === 'agent') break
      }
      if (landing && landing.at === until) finish(job, landing.held ? 'held' : 'landed', until)
      else if (close && close.at === until) closeJob(job, close.why, until, last)
      else if (job.scope === 'batch' && last !== null && last + DAY <= asOf) finish(job, 'accepted', last)
      out.push(job)
    }
  }
  return out
}

export interface ReadDb {
  prepare(sql: string): { all(...params: (string | number)[]): unknown[] }
}
export function hasTable(db: ReadDb, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").all(name).length > 0
}

/** The turn number in eta_landed has no clock. Only a timestamped landing
 * can close historical work. The batch's own observations carry its close. */
export function pastJobs(db: ReadDb, since: number, now: number, ids?: string[]) {
  const args = ids ?? []
  const where = ids ? ' AND r.session_id IN (' + ids.map(() => '?').join(',') + ')' : ''
  const opened = hasTable(db, 'session_repos') ? "EXISTS (SELECT 1 FROM session_repos p WHERE p.session_id=s.id AND p.mode='write')" : '0'
  const rows = db
    .prepare(
      `SELECT r.session_id, r.started_at, r.ended_at, r.worked, r.family, r.tier, r.type, r.harness,
    r.clean, s.master_id, s.parent_id, s.is_master, s.scope AS area, ${opened} AS opened, s.archived, s.updated_at, b.created_at AS built,
    l.turn AS landedTurn FROM eta_runs r JOIN sessions s ON s.id=r.session_id
    LEFT JOIN sessions b ON b.id=s.implementation_id LEFT JOIN eta_landed l ON l.session_id=s.id
    WHERE r.ended_at BETWEEN ? AND ?${where} ORDER BY r.session_id, r.started_at`
    )
    .all(since, now, ...args) as (JobRun & {
    clean: number
    is_master: number
    area: string
    opened: number
    archived: number
    updated_at: number
    built: number | null
    landedTurn: number | null
  })[]
  const closes: Close[] = []
  if (!rows.length) return { jobs: [], runs: rows, untimed: 0 }
  const masters = [...new Set(rows.flatMap((r) => (r.is_master ? [r.session_id] : r.master_id ? [r.master_id] : [])))]
  const restrict = ids ? ' AND session_id IN (' + masters.map(() => '?').join(',') + ')' : ''
  const landings =
    masters.length && hasTable(db, 'batch_timeline')
      ? (db
          .prepare(
            `SELECT session_id, at FROM batch_timeline
    WHERE kind='landed' AND at BETWEEN ? AND ?`
          )
          .all(since, now) as Landing[])
      : []
  if (masters.length && hasTable(db, 'eta_observations')) {
    const batches = db
      .prepare(
        `SELECT DISTINCT session_id, ended_at AS at FROM eta_observations
      WHERE batch=1 AND ended_at BETWEEN ? AND ?${restrict}`
      )
      .all(since, now, ...(ids ? masters : [])) as { session_id: string; at: number }[]
    for (const b of batches) closes.push({ ...b, why: 'batch' })
    for (const o of owed(db)) {
      if (o.batch && o.ended_at >= since && o.ended_at <= now) closes.push({ session_id: o.session_id, at: o.ended_at, why: 'batch' })
    }
  }
  const seen = new Set<string>()
  const missing = new Set<string>()
  const timed = new Set(landings.map((l) => l.session_id))
  for (const r of rows) {
    r.scope = scopeOf({ id: r.session_id, parentId: r.parent_id, masterId: r.master_id, isMaster: !!r.is_master, scope: r.area, opensRepo: !!r.opened, threadType: r.type })
    r.turned = !!r.clean
    if (seen.has(r.session_id)) continue
    seen.add(r.session_id)
    if (r.archived) closes.push({ session_id: r.session_id, at: r.updated_at, why: 'archive' })
    if (r.built) closes.push({ session_id: r.session_id, at: r.built, why: 'build' })
    if (r.landedTurn !== null && !timed.has(r.session_id) && r.scope === 'lands') missing.add(r.session_id)
  }
  const jobs = jobsOf(rows, landings, closes, now)
  for (const job of jobs) job.backfilled = 1
  return { jobs, runs: rows, untimed: missing.size }
}

const stores = new WeakMap<DatabaseSync, Jobs>()
export function jobsFor(db: DatabaseSync): Jobs {
  let store = stores.get(db)
  if (!store) stores.set(db, (store = new Jobs(db)))
  return store
}

export function settleJobs(db: ReadDb, at: number): void {
  stores.get(db as DatabaseSync)?.settleDue(at)
}

const fields = [
  'session_id',
  'started_at',
  'ended_at',
  'closed',
  'end',
  'scope',
  'nth',
  'master_id',
  'parent_id',
  'type',
  'family',
  'tier',
  'harness',
  'runs',
  'worked',
  'first_eta',
  'first_at',
  'half_eta',
  'last_eta',
  'silent',
  'backfilled',
  'quarter_eta',
  'three_quarter_eta',
  'miss_25',
  'miss_50',
  'miss_75',
  'source'
] as const

/** Retain the current run's contribution so a continuation replaces it,
 * including short runs the per-turn training table does not keep. */
interface Stored extends JobRow {
  recent: number
  contribution: number
  completed: number | null
}

export class Jobs {
  private readonly pending = new Map<string, { at: number; end: 'landed' | 'held' }>()
  private listeners = new Set<(job: JobRow) => void>()
  private closedListeners = new Set<(job: JobRow) => void>()
  private inserts = 0
  private readonly registry: boolean
  /** `latest` and `jobAt` run at every look at a thread's job: compiled once, and gone with this store's database. */
  private readonly latestJob: StatementSync
  private readonly jobBy: StatementSync
  constructor(
    private db: DatabaseSync,
    private now = Date.now
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS eta_jobs (
      id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER,
      closed INTEGER NOT NULL, end TEXT, scope TEXT NOT NULL, nth INTEGER NOT NULL, master_id TEXT, parent_id TEXT,
      type TEXT NOT NULL, family TEXT NOT NULL, tier TEXT, harness TEXT, runs INTEGER NOT NULL, worked INTEGER NOT NULL,
      first_eta INTEGER, first_at INTEGER, half_eta INTEGER, last_eta INTEGER, silent INTEGER NOT NULL, backfilled INTEGER NOT NULL,
      quarter_eta INTEGER, three_quarter_eta INTEGER, miss_25 REAL, miss_50 REAL, miss_75 REAL, source TEXT,
      recent INTEGER NOT NULL, contribution INTEGER NOT NULL, completed INTEGER, UNIQUE(session_id, started_at));
      CREATE INDEX IF NOT EXISTS eta_jobs_end ON eta_jobs(ended_at);
      CREATE INDEX IF NOT EXISTS eta_jobs_master ON eta_jobs(master_id,closed);`)
    this.latestJob = db.prepare('SELECT * FROM eta_jobs WHERE session_id=? ORDER BY started_at DESC LIMIT 1')
    this.jobBy = db.prepare('SELECT * FROM eta_jobs WHERE session_id=? AND started_at<=? ORDER BY started_at DESC LIMIT 1')
    this.registry = hasTable(db, 'sessions')
    if (this.registry && hasTable(db, 'eta_runs')) this.backfill()
  }

  onEnd(listener: (job: JobRow) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Every live close, a given-up one too (onEnd leaves those out): the batch ledger's write (playbook/ledger.ts). */
  onClosed(listener: (job: JobRow) => void): () => void {
    this.closedListeners.add(listener)
    return () => {
      this.closedListeners.delete(listener)
    }
  }

  private backfill(): void {
    const now = this.now()
    const since = now - 30 * DAY
    let cursor = 0
    const next = (): void => {
      if (!this.db.isOpen) return
      try {
        const batch = this.db
          .prepare(
            `SELECT id,session_id FROM eta_runs WHERE id>? AND ended_at BETWEEN ? AND ?
          AND NOT EXISTS (SELECT 1 FROM eta_jobs j WHERE j.session_id=eta_runs.session_id) ORDER BY id LIMIT 24`
          )
          .all(cursor, since, now) as { id: number; session_id: string }[]
        if (!batch.length) return
        cursor = batch[batch.length - 1].id
        this.restore([...new Set(batch.map((r) => r.session_id))], since, now)
        setImmediate(next).unref()
      } catch (err) {
        console.warn('[eta] job backfill', err)
      }
    }
    setImmediate(next).unref()
  }

  private restore(ids: string[], since: number, now: number): void {
    const { jobs, runs } = pastJobs(this.db, since, now, ids)
    for (const trace of jobTraces(this.db, jobs, runs)) {
      const j = trace.job
      const last = trace.runs.at(-1)
      if (!last) continue
      const completed = trace.runs.findLast((r) => r.turned)?.ended_at ?? null
      this.save({ ...j, recent: last.started_at, contribution: last.worked, completed }, trace)
    }
  }

  private save(j: Stored, trace?: ReturnType<typeof jobTraces>[number]): void {
    if (j.closed && j.end !== 'given-up') {
      const input = trace ?? jobTraces(this.db, [j])[0]
      const result = replayJob(input)
      Object.assign(j, result.record)
      j.source = result.source
      j.quarter_eta = result.forecasts.quarter
      j.three_quarter_eta = result.forecasts.threeQuarter
      for (const point of [25, 50, 75] as const) j[`miss_${point}`] = result.progress.find((p) => p.point === point)?.miss ?? null
    }
    const cols = [...fields, 'recent', 'contribution', 'completed'] as const
    const saved = this.db
      .prepare(
        `INSERT INTO eta_jobs (${cols.join(',')}) VALUES (${cols.map(() => '?')})
      ON CONFLICT(session_id, started_at) DO UPDATE SET ${cols.map((k) => k + '=excluded.' + k).join(',')} RETURNING id`
      )
      .get(...cols.map((k) => j[k] ?? null))
    j.id = Number(saved!.id)
    if (++this.inserts % 256 === 0) {
      this.db
        .prepare(
          `DELETE FROM eta_jobs WHERE (closed=1 AND ended_at<?) ${this.registry ? 'OR NOT EXISTS (SELECT 1 FROM sessions WHERE sessions.id=eta_jobs.session_id)' : ''}`
        )
        .run(this.now() - 90 * DAY)
    }
    if (j.closed && !j.backfilled && j.end !== 'given-up') for (const listener of this.listeners) listener(j)
    if (j.closed && !j.backfilled) for (const listener of this.closedListeners) listener(j)
  }

  private latest(id: string): Stored | undefined {
    return this.latestJob.get(id) as unknown as Stored | undefined
  }

  /** Only the live host owns writes. A CLI reading a snapshot never gets a store. */
  settleDue(at: number): void {
    const due = this.db
      .prepare("SELECT * FROM eta_jobs WHERE scope='batch' AND closed=0 AND ended_at IS NOT NULL AND (ended_at<=? OR type='planning')")
      .all(at - DAY) as unknown as Stored[]
    for (const j of due) this.settle(j, at)
  }

  private settle(j: Stored, at: number): Stored {
    if (!j.closed && j.scope === 'batch' && j.ended_at !== null) {
      const built =
        this.registry &&
        j.type === 'planning' &&
        this.db
          .prepare(
            `SELECT 1 FROM sessions p
        JOIN sessions b ON b.id=p.implementation_id WHERE p.id=? AND b.created_at BETWEEN ? AND ?`
          )
          .get(j.session_id, j.started_at, at)
      if (!built && at < j.ended_at + DAY) return j
      finish(j, 'accepted', j.ended_at)
      this.save(j)
    }
    return j
  }

  restingCandidates(): string[] {
    return this.db.prepare("SELECT session_id FROM eta_jobs WHERE scope='lands' AND closed=0")
      .all().map(r => String(r.session_id))
  }

  open(id: string): JobRow | null {
    const j = this.latest(id)
    return j && !this.settle(j, this.now()).closed ? j : null
  }

  jobAt(id: string, at: number): JobRow | null {
    const j = this.jobBy.get(id, at) as unknown as Stored | undefined
    if (!j) return null
    this.settle(j, this.now())
    return j.closed && j.ended_at! < at ? null : j
  }

  runEnded(meta: Meta, fact: Fact): void {
    if (meta.planThreadId) this.closed(meta.planThreadId, 'build', fact.startedAt)
    let old = this.latest(meta.id)
    if (!old && this.registry && hasTable(this.db, 'eta_runs')) {
      this.restore([meta.id], fact.startedAt - 30 * DAY, fact.startedAt - 1)
      old = this.latest(meta.id)
    }
    if (old && (old.recent > fact.startedAt || (old.closed && old.ended_at! >= fact.startedAt))) return
    if (old && old.recent !== fact.startedAt) this.settle(old, fact.startedAt)
    const who = whoOf(meta)
    const run: JobRun = {
      session_id: meta.id,
      started_at: fact.startedAt,
      ended_at: fact.at,
      scope: scopeOf(meta),
      master_id: meta.masterId ?? null,
      parent_id: meta.parentId ?? null,
      type: who.type,
      family: who.family,
      tier: who.tier ?? null,
      harness: who.harness ?? null,
      worked: Math.round(fact.took),
      turned: fact.turned && !meta.failure
    }
    const j: Stored = old && !old.closed ? old : { ...begin(run, (old?.nth ?? 0) + 1), recent: -1, contribution: 0, completed: null }
    // It opened a repo to change since its job began: the job ends at the landing now, not at rest.
    if (j.scope === 'batch' && run.scope === 'lands') Object.assign(j, { scope: 'lands', end: null, ended_at: null })
    if (j.recent === fact.startedAt) {
      j.runs--
      j.worked -= j.contribution
    }
    j.backfilled = 0
    j.recent = fact.startedAt
    j.contribution = run.worked
    if (run.turned) j.completed = fact.at
    addRun(j, run)
    const pending = this.pending.get(meta.id)
    if (pending) {
      this.pending.delete(meta.id)
      if (pending.at >= fact.startedAt && pending.at <= fact.at) {
        j.worked -= Math.max(0, j.contribution - (pending.at - fact.startedAt))
        finish(j, pending.end, pending.at)
      }
    }
    this.save(j)
  }

  private accepted(id: string, at: number, end: 'landed' | 'held', meta?: Meta | null, track?: Track): void {
    if (meta && track?.run) this.runEnded(meta, { startedAt: track.run.startedAt, at, took: workedAt(track, at), turned: false })
    else if (meta && hasTable(this.db, 'eta_observations')) {
      const r = this.db
        .prepare(
          'SELECT started_at, worked FROM eta_observations WHERE session_id=? AND batch=0 AND ended_at IS NULL AND at<=? AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY started_at DESC, id DESC LIMIT 1'
        )
        .get(id, at, JSON.stringify(owed(this.db, id).map((o) => o.id)))
      if (r) this.runEnded(meta, { startedAt: Number(r.started_at), at, took: Number(r.worked), turned: false })
    }
    const j = this.latest(id)
    if (!j || j.closed) {
      // A merge can beat the first display sample or the host's track read.
      if (!j || j.ended_at! < at) this.pending.set(id, { at, end })
      return
    }
    if (j.started_at > at || (j.scope !== 'lands' && j.scope !== 'solo')) return
    finish(j, end, at)
    j.backfilled = 0
    this.save(j)
  }
  landed(id: string, at: number, meta?: Meta | null, track?: Track): void {
    this.accepted(id, at, 'landed', meta, track)
  }
  held(id: string, at: number, meta?: Meta): void {
    this.accepted(id, at, 'held', meta)
  }

  closed(id: string, why: Close['why'], at: number): void {
    const j = this.latest(id)
    if (!j || j.closed || j.started_at > at) return
    closeJob(j, why, at, j.completed)
    if (j.closed) {
      j.backfilled = 0
      this.save(j)
    }
  }
  batchClosed(masterId: string, at: number): void {
    this.closed(masterId, 'batch', at)
    const children = this.db.prepare('SELECT DISTINCT session_id FROM eta_jobs WHERE master_id=? AND closed=0').all(masterId)
    for (const child of children) this.closed(String(child.session_id), 'batch', at)
  }
}

/** A busy stats file must never refuse a merge or break the event fold. */
export function recordJob(db: DatabaseSync, write: (jobs: Jobs) => void): void {
  try {
    write(jobsFor(db))
  } catch (err) {
    console.warn('[eta] job record', err)
  }
}
