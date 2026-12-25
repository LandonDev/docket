/**
 * A job's review history. Read of(sessionId, started_at, ended_at) in start
 * order and skip orders to number the rounds. A failed pass at the cap still
 * has fixes. Only eta_jobs owns the boundaries. eta_runs.rounds still counts
 * bursts on the old turn track.
 *
 * Own reviews and fixes use the worked clock. Master and merge reviews use
 * elapsed time for the wait and worked time for fixes. A master's reviewer
 * must name the child to supply its score. A landing counts only its notice.
 *
 * scripts/eta-rounds.ts replays hot and cold events read-only. The 30-day
 * counts by source, mark, cap and gap and the recording rules are in
 * .temp-code/reports/eta/2026-12-17/rounds.md.
 */
import { engineReviewing, isReviewSeat } from '../reviews/seats'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { AgentEvent, EventRow, SessionMeta } from '@shared/events'
import { DEFAULT_STANDING, passMark, type ReviewRule } from '@shared/standingRules'
import { worktreeSlug } from '@shared/preamble'
import type { EtasDeps } from './host'
import { familyOf, whoOf } from './kinds'
import { capIn, isReviewer, reviewFacts, tail, type Score } from './scores'
import { foldTrack, isWorking, newTrack, reviewRound, workedAt, prevWorkSql, reviewAsk, type Track } from './track'

const DAY = 86_400_000
const ROUND_BURST_MS = 3 * 60_000 // same boundary as foldReviewer, which still owns eta_runs
type How = 'council' | 'sol-loop' | 'reviewer' | 'order' | 'merge'
type Seat = { seat: string | null; model: string | null; score: number | null; pass: number | null }

export interface RoundRow {
  id: number
  session_id: string
  run_started: number
  by: 'own' | 'master' | 'merge'
  how: How
  began_at: number
  ended_at: number | null
  fixed_at: number | null
  review_ms: number | null
  fix_ms: number | null
  scores: Seat[]
  low: number | null
  gap: number | null
  passed: number | null
  findings: number | null
  cap: number | null
  opus: number | null
  sol: number | null
  master_id: string | null
  type: string
  family: string
  tier: string | null
  harness: string | null
  backfilled: number
  /** The review the engine kept this round for (reviews/engine.ts); null for a round read back from the thread. */
  review_id?: string | null
}

/** A round the review engine kept, as the forecast records it (reviews/toRounds.ts). */
export type KeptRound = Pick<RoundRow, 'by' | 'how' | 'began_at' | 'ended_at' | 'fixed_at' | 'review_ms' | 'fix_ms' | 'scores' | 'low' | 'gap' | 'passed' | 'findings' | 'cap'> & { review_id: string }

type Facts = ReturnType<typeof reviewFacts>
interface Reviewer {
  id: string
  model: string
  at: number
  targets: string[]
  reply?: Facts
  reported?: number
  ended?: number
}
interface Pass {
  row: RoundRow
  startWork: number
  endWork: number
  reviewers: Reviewer[]
  hints: Score[]
  number?: number
}
interface Thread {
  run: number
  track?: Track
  rest?: number
  landed?: number
  cap?: number | null
  how?: How
  inReview?: boolean
  own?: Pass
  master?: Pass
  merge?: Pass
  mergeSpawn?: { at: number; rule: ReviewRule | null; cap?: number | null }
  rule?: ReviewRule | null
}
interface Spawn {
  at: number
  parent: string
  merge: boolean
  reviewer?: Reviewer
  pass?: Pass
  first?: boolean
}

export function messageFacts(text: string, candidates: readonly SessionMeta[] = []) {
  const last = tail(text)
  const lower = last.toLowerCase()
  const targets = candidates.filter((child) => {
    const branch = child.cwd?.match(/\/worktrees\/([^/]+)\/?$/)?.[1]
    const slug = child.title && worktreeSlug(child.title)
    return [branch, child.title, slug && slug.includes('-') ? slug : null].some((s) => s && lower.includes(s.toLowerCase()))
  }).map((m) => m.id)
  return {
    ...reviewFacts(last), targets, cap: capIn(last),
    how: /\bcouncil\b/i.test(last) ? 'council' as const : /\bsol[- ]loop\b/i.test(last) ? 'sol-loop' as const : undefined,
    changes: /\b(?:findings?|blockers?|changes requested|please fix)\b/i.test(
      last.replace(/\b(?:no|zero|0) (?:blocking )?(?:findings?|blockers?)\b/gi, '')
    )
  }
}

export function statusFacts(line: string) {
  const last = tail(line)
  return { round: reviewRound(last), ...reviewFacts(last), ready: /^reviewed\b/i.test(last) }
}

type Event = AgentEvent & {
  messageFacts?: ReturnType<typeof messageFacts>
  statusFacts?: ReturnType<typeof statusFacts>
  reply?: Facts
}

function seat(model: string | null, family: string | null, score: number | null, row: RoundRow): Seat {
  const rule = row.opus === null || row.sol === null ? null : { opus: row.opus, sol: row.sol, rounds: row.cap ?? 0 }
  return { seat: family, model, score, pass: family ? passMark(rule, family) : null }
}

function tally(p: Pass): void {
  const { row, reviewers } = p
  const seats = reviewers.map((r) => seat(r.model, familyOf(r.model), r.reply?.scores.at(-1)?.score ?? null, row))
  // A status can repeat scores already heard. Consume those first, then fill only missing seats.
  const missing = [...p.hints]
  for (const s of seats) {
    const i = missing.findIndex((h) => h.score === s.score && (!h.seat || h.seat === s.seat))
    if (i >= 0) missing.splice(i, 1)
  }
  for (const hint of missing) {
    const matches = seats.filter((s) => s.score === null && (!hint.seat || hint.seat === s.seat))
    // The order in which delegates started says nothing about who gave an anonymous score.
    if (matches.length === 1) matches[0].score = hint.score
    else if (matches.length || !reviewers.length || (hint.seat && !seats.some((s) => s.seat === hint.seat))) {
      seats.push(seat(null, hint.seat, hint.score, row))
    }
  }
  row.scores = seats
  const scores = seats.flatMap((s) => s.score === null ? [] : [s.score])
  const gaps = seats.flatMap((s) => s.score === null || s.pass === null ? [] : [s.pass - s.score])
  row.low = scores.length ? Math.min(...scores) : null
  row.gap = gaps.length ? Math.max(...gaps) : null
  const counts = reviewers.map((r) => r.reported ?? r.reply?.findings).filter((n): n is number => n != null)
  if (counts.length) row.findings = counts.reduce((sum, n) => sum + n, 0)
  if (row.ended_at === null) return
  if (reviewers.some((r) => r.reply?.passed === 0) || (row.gap ?? 0) > 0) row.passed = 0
  else if ((row.gap !== null && seats.every((s) => s.pass === null || s.score !== null)) ||
           (reviewers.length && reviewers.every((r) => r.reply?.passed === 1))) row.passed = 1
}

const stores = new WeakMap<DatabaseSync, Rounds>()
export function roundsFor(db: DatabaseSync): Rounds {
  let store = stores.get(db)
  if (!store) {
    store = new Rounds(db)
    stores.set(db, store)
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='settings'").get() &&
        db.prepare("SELECT 1 FROM sqlite_master WHERE name='sessions'").get() &&
        !db.prepare("SELECT 1 FROM settings WHERE key='eta.rounds.backfilled'").get()) {
      const now = Date.now()
      setImmediate(() => void replayRounds(db, db, now).then(() => {
        db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES ('eta.rounds.backfilled',?)").run(String(now))
      }).catch((error) => console.warn('[eta] round backfill', error)))
    }
  }
  return store
}

/** The event fold and the merge service must keep going if the stats file is busy. */
const warned = new WeakSet<DatabaseSync>()
export function recordRound(db: DatabaseSync, write: (rounds: Rounds) => void): void {
  try {
    write(roundsFor(db))
  } catch (error) {
    if (warned.has(db)) return
    warned.add(db)
    console.warn('[eta] review record', error)
  }
}

const schema = `CREATE TABLE IF NOT EXISTS eta_rounds (
  id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, run_started INTEGER NOT NULL, "by" TEXT NOT NULL, how TEXT NOT NULL,
  began_at INTEGER NOT NULL, ended_at INTEGER, fixed_at INTEGER, review_ms INTEGER, fix_ms INTEGER,
  scores TEXT NOT NULL, low REAL, gap REAL, passed INTEGER, findings INTEGER, cap INTEGER, opus REAL, sol REAL,
  master_id TEXT, type TEXT NOT NULL, family TEXT NOT NULL, tier TEXT, harness TEXT, backfilled INTEGER NOT NULL,
  UNIQUE(session_id, began_at, "by")
);
CREATE INDEX IF NOT EXISTS eta_rounds_end ON eta_rounds(ended_at);
CREATE INDEX IF NOT EXISTS eta_rounds_master ON eta_rounds(master_id, began_at) WHERE "by"='master';`

function decode(value: unknown): RoundRow {
  const row = value as Omit<RoundRow, 'scores'> & { scores: string }
  return { ...row, scores: JSON.parse(row.scores) }
}

type Deps = Pick<EtasDeps, 'meta' | 'children' | 'reviewRule' | 'summaryMeta'>

export class Rounds {
  private threads = new Map<string, Thread>()
  private spawns = new Map<string, Spawn>()
  private reads = new Map<string, Reviewer[]>()
  private listeners = new Set<(round: RoundRow) => void>()
  private readingListeners = new Set<(ids: string[]) => void>()
  private writes = 0
  private upsert?: ReturnType<DatabaseSync['prepare']>
  /** `of` and `live` run at every look at a thread: compiled once. */
  private readonly within: ReturnType<DatabaseSync['prepare']>
  private readonly unended: ReturnType<DatabaseSync['prepare']>
  private fields?: (keyof Omit<RoundRow, 'id'>)[]
  constructor(private db: DatabaseSync, private deps?: Deps, private backfill = false) {
    db.exec(schema)
    // Added after the table: which kept review wrote a round (null for one read back from the thread).
    if (!db.prepare("SELECT 1 FROM pragma_table_info('eta_rounds') WHERE name='review_id'").get()) db.exec('ALTER TABLE eta_rounds ADD COLUMN review_id TEXT')
    this.within = db.prepare('SELECT * FROM eta_rounds WHERE session_id=? AND began_at BETWEEN ? AND ? ORDER BY began_at,id')
    this.unended = db.prepare('SELECT * FROM eta_rounds WHERE session_id=? AND ended_at IS NULL ORDER BY began_at DESC LIMIT 1')
  }

  /**
   * A kept round that ended with no reviewer: no review, so nothing is written for it, but a row written while it
   * read is closed at its end rather than left open for good.
   */
  closeKept(reviewId: string, beganAt: number, at: number): void {
    const row = this.db.prepare('SELECT * FROM eta_rounds WHERE review_id=? AND began_at=? AND ended_at IS NULL').get(reviewId, beganAt)
    if (!row) return
    const closed = { ...decode(row), ended_at: at, review_ms: Math.max(0, at - beganAt) }
    this.save(closed)
  }

  /**
   * A round the review engine kept, written exact as it moves (reviews/toRounds.ts), so the forecast counts a
   * kept review as it counts one read back: its stages, the review wait of a master's read, a job reviewed. The
   * guesser never writes a round for an engine seat, so a round is recorded once.
   */
  kept(meta: SessionMeta, round: KeptRound): void {
    // A round the guesser opened from the thread's own words before the engine's began is the same round: the engine's
    // exact row takes its place, so the round is counted once.
    const t = this.threads.get(meta.id)
    const guessed = t?.own
    if (guessed && guessed.row.ended_at === null && guessed.row.began_at <= round.began_at && !guessed.reviewers.length) {
      if (guessed.row.id) this.db.prepare('DELETE FROM eta_rounds WHERE id=? AND review_id IS NULL').run(guessed.row.id)
      t!.own = undefined
      t!.inReview = false
    }
    const who = whoOf(meta)
    const prior = this.db.prepare('SELECT run_started FROM eta_rounds WHERE review_id=? AND began_at=?').get(round.review_id, round.began_at)
    this.save({
      id: 0, session_id: meta.id, run_started: prior ? Number(prior.run_started) : (this.threads.get(meta.id)?.run ?? meta.createdAt),
      ...round, opus: null, sol: null, master_id: meta.masterId ?? null, type: who.type, family: who.family,
      tier: who.tier ?? null, harness: who.harness ?? null, backfilled: 0
    })
  }

  onReading(listener: (ids: string[]) => void): () => void {
    this.readingListeners.add(listener)
    return () => this.readingListeners.delete(listener)
  }

  onRound(listener: (row: RoundRow) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  of(sessionId: string, from: number, to: number): RoundRow[] {
    // A non-landing job can close on archive or batch end without another event.
    // Its owner writes the close before asking for rounds. Read it only for a named review.
    const t = this.threads.get(sessionId)
    const rest = t?.rest
    const meta = rest !== undefined ? this.meta(sessionId) : null
    if (t && rest !== undefined && meta?.masterId && rest >= from && rest <= to) {
      const reads = this.reads.get(meta.masterId)?.filter((r) => r.at >= rest && r.targets.includes(sessionId))
      if (reads?.length && this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='eta_jobs'").get()) {
        const closed = this.db.prepare('SELECT ended_at FROM eta_jobs WHERE session_id=? AND started_at<=? AND ended_at>=? AND closed=1').get(sessionId, t.run, rest)
        if (closed) this.landed(sessionId, Math.max(Number(closed.ended_at), ...reads.map((r) => r.ended ?? r.at)))
      }
    }
    return this.within.all(sessionId, from, to).map(decode)
  }

  live(sessionId: string): RoundRow | null {
    const value = this.unended.get(sessionId)
    return value ? decode(value) : null
  }

  /** A master round is written on return or landing. While its readers
   * are out, only one that named this child is evidence for the board. */
  reading(master: string, id: string, rest: number): boolean {
    const live = this.live(id)
    if (live?.by === 'master' && live.master_id === master && live.began_at >= rest) return true
    return this.reads.get(master)?.some(r => {
      if (r.ended || r.at < rest || !r.targets.includes(id)) return false
      // A stop or removal can skip the normal turn-complete event.
      const reader = this.meta(r.id)
      return !!reader && !reader.archived && isWorking(reader.status)
    }) ?? false
  }

  private save(row: RoundRow, notify = true): void {
    const { id: _id, ...data } = { review_id: null, ...row }
    // The statement is made once, so its columns are named in one order and every row is bound in that order.
    const fields = this.fields ??= Object.keys(data) as (keyof typeof data)[]
    this.upsert ??= this.db.prepare(`INSERT INTO eta_rounds (${fields.join(',')}) VALUES (${fields.map(() => '?')})
      ON CONFLICT(session_id,began_at,"by") DO UPDATE SET ${fields.map((f) => `${f}=excluded.${f}`).join(',')}
      WHERE excluded.backfilled <= eta_rounds.backfilled RETURNING id`)
    const result = this.upsert.get(...fields.map((f) => (f === 'scores' ? JSON.stringify(row.scores) : (data[f] ?? null)) as SQLInputValue))
    if (!result) return
    row.id = Number(result.id)
    if (!this.backfill && ++this.writes % 256 === 0) {
      const cutoff = row.began_at - 90 * DAY
      this.db.prepare('DELETE FROM eta_rounds WHERE began_at < ?').run(cutoff)
      if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='sessions'").get())
        this.db.exec('DELETE FROM eta_rounds WHERE NOT EXISTS (SELECT 1 FROM sessions WHERE id=eta_rounds.session_id)')
      for (const [id, t] of this.threads) if (t.run < cutoff) this.threads.delete(id)
      for (const [id, s] of this.spawns) if (s.at < cutoff) this.spawns.delete(id)
      for (const [id, list] of this.reads) this.reads.set(id, list.filter((r) => r.at >= cutoff))
    }
    if (notify) for (const fn of this.listeners) fn({ ...row })
  }

  private state(meta: SessionMeta): Thread {
    let t = this.threads.get(meta.id)
    if (!t) {
      t = { run: meta.createdAt }
      this.threads.set(meta.id, t)
    }
    return t
  }

  private begin(meta: SessionMeta, t: Thread, by: RoundRow['by'], how: How, at: number): Pass {
    const who = whoOf(meta)
    const merge = by === 'merge' ? t.mergeSpawn : undefined
    const rule = merge ? merge.rule : by === 'master' ? t.rule : this.deps?.reviewRule?.(meta)
    const cap = merge ? merge.cap : t.cap
    const row: RoundRow = {
      id: 0, session_id: meta.id, run_started: t.run, by, how, began_at: at,
      ended_at: null, fixed_at: null, review_ms: null, fix_ms: null, scores: [],
      low: null, gap: null, passed: null, findings: null,
      cap: cap === undefined ? rule?.rounds ?? null : cap, opus: rule?.opus ?? null, sol: rule?.sol ?? null,
      master_id: meta.masterId ?? null, type: who.type, family: who.family,
      tier: who.tier ?? null, harness: who.harness ?? null, backfilled: Number(this.backfill), review_id: null
    }
    this.save(row)
    const p = { row, startWork: this.work(t, at), endWork: 0, reviewers: [], hints: [] }
    t[by] = p
    return p
  }

  private work(t: Thread, at: number): number {
    return t.track ? workedAt(t.track, at) : 0
  }

  private end(p: Pass, at: number, work: number, passed?: number | null): void {
    const { row } = p
    row.ended_at = at
    p.endWork = work
    row.review_ms = Math.max(0, row.by === 'own' ? work - p.startWork : at - row.began_at)
    if (row.by !== 'merge') tally(p)
    if (passed != null) row.passed = passed
    this.save(row)
  }

  private fix(p: Pass | undefined, at: number, work: number): void {
    if (!p || p.row.fixed_at !== null) return
    if (p.row.ended_at === null) this.end(p, at, work)
    p.row.fixed_at = at
    p.row.fix_ms = Math.max(0, work - p.endWork)
    this.save(p.row)
  }

  private meta(id: string): SessionMeta | null {
    return this.deps?.summaryMeta?.(id) ?? this.deps?.meta(id) ?? null
  }

  /** Filter the stream before asking the registry for any metadata. */
  observe(deps: Deps, { sessionId, event: e, ts }: EventRow): void {
    this.deps = deps
    if (e.type !== 'agent-spawned' && e.type !== 'user-text' && !(e.type === 'notice' && e.kind === 'review') &&
      !(this.spawns.has(sessionId) && ((e.type === 'assistant-text' && !e.delta) || e.type === 'turn-complete' ||
        (e.type === 'tool-call' && !e.partial && e.name.endsWith('report_findings'))))) return
    const meta = this.meta(sessionId)
    if (!meta) return
    if (e.type === 'user-text' && !e.steerId && e.by?.kind === 'thread' && e.by.sessionId === meta.masterId && !this.threads.has(sessionId)) {
      // A first event after restart can itself be the return. Do not mistake the
      // registry's already-updated status for the status before that message.
      const prior = this.db.prepare('SELECT started_at,ended_at,clean FROM eta_runs WHERE session_id=? AND ended_at<=? ORDER BY ended_at DESC LIMIT 1').get(sessionId, ts)
      const hasJobs = prior && this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='eta_jobs'").get()
      const closed = hasJobs && prior
        ? this.db.prepare('SELECT closed FROM eta_jobs WHERE session_id=? AND started_at<=? ORDER BY started_at DESC LIMIT 1').get(sessionId, prior.started_at)?.closed
        : undefined
      if (prior?.clean && !(closed ?? this.db.prepare('SELECT 1 FROM eta_landed WHERE session_id=?').get(sessionId))) {
        this.threads.set(sessionId, { run: Number(prior.started_at), rest: Number(prior.ended_at), rule: deps.reviewRule?.(meta) })
      }
    }
    this.saw(meta, e, ts)
  }

  saw(meta: SessionMeta, e: Event, ts: number): void {
    const spawn = this.spawns.get(meta.id)
    if (e.type === 'assistant-text') {
      if (!e.delta && spawn?.reviewer && !spawn.reviewer.ended) spawn.reviewer.reply = e.reply ?? reviewFacts(e.text)
      return
    }
    if (e.type === 'tool-call' && spawn?.reviewer && !e.partial && e.name.endsWith('report_findings')) {
      const list = (e.input as { findings?: unknown })?.findings
      if (Array.isArray(list)) spawn.reviewer.reported = list.length
      return
    }
    if (e.type === 'turn-complete') {
      if (spawn) this.settle(spawn, ts)
      return
    }
    const t = this.state(meta)
    if (e.type === 'agent-spawned') {
      const child = this.meta(e.childSessionId)
      if (child) this.spawned(meta, child, ts)
    } else if (e.type === 'user-text') {
      const parent = meta.parentId && this.meta(meta.parentId)
      const targets = parent && parent.isMaster ? this.deps?.children(parent.id) : undefined
      const msg = e.messageFacts ?? messageFacts(e.text ?? '', targets)
      if (parent && !e.steerId && !isReviewSeat(meta.id)) {
        if (!spawn) this.spawned(parent, meta, meta.createdAt || ts, msg.review)
        const s = this.spawns.get(meta.id)!
        if (!s.first && !s.reviewer && msg.review && !s.merge) this.assign(parent, meta, s, s.at)
        if (s.first && s.reviewer?.ended) this.assign(parent, meta, s, ts)
        if (s.reviewer && (!s.first || msg.targets.length)) {
          s.reviewer.targets = msg.targets
          if (msg.targets.length) for (const fn of this.readingListeners) fn(msg.targets)
        }
        s.first = true
      }
      if (!e.steerId && t.rest !== undefined) {
        if (e.by?.kind === 'thread' && meta.masterId && e.by.sessionId === meta.masterId) this.returned(meta, t, ts, msg)
        t.rest = undefined
      }
      if (!meta.masterId && !e.steerId && !isWorking(t.track?.status ?? 'idle')) t.cap = t.how = undefined
      if (msg.cap !== null) t.cap = msg.cap
      if (msg.how) t.how = msg.how
    } else if (e.type === 'notice' && e.kind === 'review' && e.review) {
      const n = e.review
      if (n.outcome === 'skipped') return
      const at = (n.reviewerId && (this.spawns.get(n.reviewerId)?.at ?? this.meta(n.reviewerId)?.createdAt)) ||
        t.mergeSpawn?.at || t.track?.landing?.since || ts
      const work = this.work(t, ts)
      const p = this.begin(meta, t, 'merge', 'merge', at)
      p.row.findings = n.blocking.length + n.minor.length
      p.row.scores = [seat(n.model, familyOf(n.model), null, p.row)]
      const passed = n.outcome === 'pass' || n.outcome === 'merged-anyway' ? 1 : n.outcome === 'held' ? 0 : null
      this.end(p, ts, work, passed)
      if (n.outcome !== 'held') this.fix(p, ts, work)
      t.mergeSpawn = undefined
    }
  }

  private spawned(parent: SessionMeta, child: SessionMeta, ts: number, review = false): void {
    if (this.spawns.has(child.id)) return
    const t = this.state(parent)
    const merge = !!t.track?.landing || (child.agentType === 'reviewer' && /^Review: .* → /.test(child.title))
    const s: Spawn = { at: ts, parent: parent.id, merge }
    this.spawns.set(child.id, s)
    // A seat of a review the host runs is the engine's to record (reviews/store.ts), exactly: never guessed here as well.
    if (isReviewSeat(child.id)) return
    if (merge) t.mergeSpawn = { at: ts, rule: this.deps?.reviewRule?.(parent) ?? null, cap: t.cap }
    else if (isReviewer({ agentType: child.agentType, ownWorktree: child.cwd !== parent.cwd, asks: t.track?.run?.asks, inReview: t.inReview, review }))
      this.assign(parent, child, s, ts)
  }

  private assign(parent: SessionMeta, child: SessionMeta, s: Spawn, at: number): void {
    // The thread's own helpers read as no round while the engine reviews it: the engine's round is the one.
    if (engineReviewing(parent.id)) return
    const t = this.state(parent)
    const r: Reviewer = { id: child.id, model: child.model ?? 'other', at, targets: s.reviewer?.targets ?? [] }
    s.reviewer = r
    if (parent.isMaster) {
      const reads = this.reads.get(parent.id) ?? []
      reads.push(r)
      this.reads.set(parent.id, reads)
      return
    }
    let p = t.own
    const prev = p?.reviewers.at(-1)
    if (!p || p.row.fixed_at !== null || p.reviewers.some((x) => x.id === child.id) ||
      (prev && at - prev.at > ROUND_BURST_MS)) {
      const number = (p?.number ?? 0) + 1
      this.fix(p, at, this.work(t, at))
      p = this.begin(parent, t, 'own', t.how ?? 'reviewer', at)
      p.number = number
    }
    p.reviewers.push(r)
    p.row.ended_at = p.row.review_ms = p.row.passed = null
    s.pass = p
    tally(p)
    this.save(p.row, false)
  }

  private settle(s: Spawn, ts: number): void {
    const r = s.reviewer
    if (!r || r.ended) return
    r.ended = ts
    if (r.targets.length) for (const fn of this.readingListeners) fn(r.targets)
    const p = s.pass
    const t = this.threads.get(s.parent)
    if (!p || !t || p.row.fixed_at !== null) return
    if (p.reviewers.every((x) => x.ended)) this.end(p, ts, this.work(t, ts))
    else {
      tally(p)
      this.save(p.row, false)
    }
  }

  private returned(meta: SessionMeta, t: Thread, ts: number, msg?: ReturnType<typeof messageFacts>): void {
    if (!meta.masterId || t.rest === undefined || (t.landed ?? -1) >= t.run || engineReviewing(meta.id)) return
    const from = t.rest
    const reads = this.reads.get(meta.masterId)?.filter((r) => r.at >= from && r.at <= ts) ?? []
    const named = reads.filter((r) => r.targets.includes(meta.id))
    if (!msg && !named.length) return
    const how = !msg?.review && !reads.length ? 'order' : msg?.how === 'council' || named.length > 1 ? 'council' : 'reviewer'
    const p = this.begin(meta, t, 'master', how, from)
    p.hints = msg?.scores ?? []
    // A direct score supersedes the delegate's. Unrelated delegates never lend their scores.
    p.reviewers = named.map((r) => p.hints.length || !r.ended || r.ended > ts ? { ...r, reply: undefined } : r)
    p.row.findings = msg?.findings ?? null
    const end = msg ? ts : Math.max(...named.map((r) => r.ended && r.ended <= ts ? r.ended : ts))
    const result = !msg ? 1 : how === 'order' ? null : msg.changes || msg.findings ? 0 : msg.passed
    this.end(p, end, 0, result)
    if (!msg) this.fix(p, end, 0)
  }

  landed(sessionId: string, at: number): void {
    const meta = this.meta(sessionId)
    const t = this.threads.get(sessionId)
    if (!t || !meta || at < t.run) return
    const rest = t.rest
    t.rest = undefined
    if (rest !== undefined) this.returned(meta, { ...t, rest }, at)
    t.landed = at
    t.cap = t.how = undefined
  }

  /** Only consume live folds. The host can rebuild the same track many times. */
  folded(id: string, e: AgentEvent, ts: number, track: Track): void {
    if (e.type !== 'status' && e.type !== 'tool-result' && e.type !== 'user-text' && e.type !== 'status-update' &&
      !(e.type === 'tool-call' && !e.partial && e.name.endsWith('merge_branch'))) return
    if (e.type === 'tool-result' && !this.threads.get(id)?.track?.landing) return
    const meta = this.meta(id)
    if (meta) this.onRow(meta, e, ts, track)
  }

  onRow(meta: SessionMeta, e: Event, ts: number, track: Track): void {
    const t = this.state(meta)
    // Keep only the clock and flags. A track also owns a task list and its text.
    const clock = t.track ??= newTrack()
    clock.at = track.at
    clock.worked = track.worked
    clock.status = track.status
    clock.landing = track.landing
    clock.run = track.run ? { ...track.run, milestones: undefined } : null
    t.run = track.run?.startedAt ?? t.run
    const work = workedAt(track, ts)
    if (e.type === 'user-text' && track.run?.noLimit) t.cap = null
    if (e.type === 'status') {
      if (isWorking(e.status)) t.rest = undefined
      if (e.status !== 'idle' && e.status !== 'done') return
      const s = this.spawns.get(meta.id)
      if (s && !e.stopped) this.settle(s, ts)
      if (!track.rest?.turned || track.rest.at !== ts) return
      this.fix(t.own, ts, work)
      this.fix(t.master, ts, work)
      this.fix(t.merge, ts, work)
      t.own = t.master = t.merge = undefined
      t.inReview = false
      t.rest = ts
      t.rule = this.deps?.reviewRule?.(meta)
    }
    if (e.type === 'tool-call' && !e.partial && e.name.endsWith('merge_branch')) {
      t.mergeSpawn = undefined
      this.fix(t.own, ts, work)
      this.fix(t.merge, ts, work)
    }
    // While the engine reviews the thread, its round is the engine's: no round, score or cap guessed from the status line.
    if (e.type !== 'status-update' || track.landing || engineReviewing(meta.id)) return
    const f = e.statusFacts ?? statusFacts(e.line)
    const round = f.round
    t.inReview = !!round && round !== 'over'
    let p = t.own
    if (round && round !== 'over') {
      if (!p || p.row.fixed_at !== null || (round.round !== null && round.round !== (p.number ?? 1))) {
        this.fix(p, ts, work)
        p = this.begin(meta, t, 'own', t.how ?? 'reviewer', ts)
      }
      p.number = round.round ?? p.number ?? 1
      if (round.cap !== null && t.cap === undefined) p.row.cap = round.cap
    }
    if (!p || p.row.fixed_at !== null) return
    if (f.scores.length) p.hints = f.scores
    if (round === 'over' && p.row.ended_at === null && !p.reviewers.length) this.end(p, ts, work, Number(f.ready))
    else if (f.scores.length || round) {
      tally(p)
      this.save(p.row, false)
    }
  }
}

/** The SQL functions return only measurements, role names and target ids. Neither
 * the SELECT nor the destination table carries a prompt or a review. */
function historySql(table: string): string {
  return `SELECT ts, seq, CASE json_extract(payload,'$.type')
    WHEN 'user-text' THEN json_object('type','user-text','by',json_extract(payload,'$.by'),
      'steerId',json_extract(payload,'$.steerId'),'facts',json(eta_message(session_id,substr(json_extract(payload,'$.text'),-4000))))
    WHEN 'status' THEN json_object('type','status','status',json_extract(payload,'$.status'),
      'stopped',json_extract(payload,'$.stopped'),'prev',${prevWorkSql(table)})
    WHEN 'turn-complete' THEN '{"type":"turn-complete"}'
    WHEN 'status-update' THEN json_object('type','status-update','statusFacts',json(eta_status(substr(json_extract(payload,'$.line'),-4000))))
    WHEN 'agent-spawned' THEN json_object('type','agent-spawned','childSessionId',json_extract(payload,'$.childSessionId'))
    WHEN 'assistant-text' THEN CASE WHEN NOT coalesce(json_extract(payload,'$.delta'),0) THEN
      json_object('type','assistant-text','reply',json(eta_reply(substr(json_extract(payload,'$.text'),-4000)))) END
    WHEN 'tool-call' THEN CASE WHEN NOT coalesce(json_extract(payload,'$.partial'),0) AND
        (json_extract(payload,'$.name') LIKE '%merge_branch' OR json_extract(payload,'$.name') LIKE '%report_findings') THEN
      json_object('type','tool-call','name',json_extract(payload,'$.name'),'callId',json_extract(payload,'$.callId'),
        'reported',json_array_length(payload,'$.input.findings')) END
    WHEN 'tool-result' THEN json_object('type','tool-result','callId',json_extract(payload,'$.callId'))
    WHEN 'notice' THEN CASE WHEN json_extract(payload,'$.kind')='review' THEN
      json_object('type','notice','kind','review','review',json_object('model',json_extract(payload,'$.review.model'),
        'outcome',json_extract(payload,'$.review.outcome'),'reviewerId',json_extract(payload,'$.review.reviewerId'),
        'blocking',json_array_length(payload,'$.review.blocking'),'minor',json_array_length(payload,'$.review.minor'))) END
    END AS fact
    FROM ${table} events WHERE session_id=? AND seq BETWEEN ? AND ? AND ts BETWEEN ? AND ?
      AND (substr(payload,1,17) IN ('{"type":"user-tex','{"type":"status",','{"type":"status-u','{"type":"agent-sp',
        '{"type":"turn-com','{"type":"tool-cal','{"type":"tool-res','{"type":"notice",')
        OR (? AND substr(payload,1,24)='{"type":"assistant-text"' AND instr(payload,'"delta":true')=0))
      AND json_valid(payload) ORDER BY seq`
}

type Stored = SessionMeta & { cold: number; review: string | null; updated: number }
type Past = { meta: Stored; ts: number; event: Event | null }

/** Run once on first open. The command supplies a read-only source and an in-memory destination.
 * Bound each read by sequence and yield between slices. Never overwrite a live measurement. */
export async function replayRounds(source: DatabaseSync, destination: DatabaseSync, until: number, days = 30,
  run?: (meta: SessionMeta, started: number, ended: number, worked: number) => void) {
  const since = until - days * DAY
  const sessions = source.prepare(`SELECT id, parent_id AS parentId, master_id AS masterId, agent_type AS agentType,
    thread_type AS threadType, provider, model, reasoning, cwd, title, is_master AS isMaster, created_at AS createdAt,
    archived, updated_at AS updated, cold, CASE WHEN json_valid(thread_rules) THEN json_extract(thread_rules,'$.standing.review') END AS review
    FROM sessions WHERE updated_at>=? AND created_at<=? ORDER BY created_at`).all(since, until) as unknown as Stored[]
  const metas = new Map(sessions.map((s) => [s.id, s]))
  const children = new Map<string, Stored[]>()
  for (const s of sessions) {
    if (s.masterId && !s.parentId) {
      const list = children.get(s.masterId) ?? []
      list.push(s)
      children.set(s.masterId, list)
    }
  }
  const rules = new Map<string, ReviewRule>()
  for (const s of sessions) if (s.review) rules.set(s.id, JSON.parse(s.review))
  const rounds = new Rounds(destination, {
    meta: (id) => metas.get(id) ?? null,
    children: (id) => children.get(id) ?? [],
    reviewRule: (m) => {
      let root = m
      for (let i = 0; root.parentId && i < 32; i++) root = metas.get(root.parentId) ?? root
      let id = root.isMaster ? root.id : root.masterId
      if (!id) return null
      for (let i = 0; id && i < 32; i++) {
        if (rules.has(id)) return rules.get(id)!
        id = metas.get(id)?.masterId
      }
      return DEFAULT_STANDING.review
    }
  }, true)
  source.function('eta_reply', (value) => JSON.stringify(reviewFacts(String(value ?? ''))))
  source.function('eta_status', (value) => JSON.stringify(statusFacts(String(value ?? ''))))
  source.function('eta_message', (session, value) => {
    const parent = metas.get(String(session))?.parentId
    const text = String(value ?? '')
    return JSON.stringify({ ...messageFacts(text, parent ? children.get(parent) : []), ...reviewAsk({ text }) })
  })
  const events: Past[] = []
  const statements = new Map<string, { max: ReturnType<DatabaseSync['prepare']>; rows: ReturnType<DatabaseSync['prepare']> }>()
  let slice = performance.now()
  const yieldSlice = async () => {
    if (performance.now() - slice < (source === destination ? 5 : 100)) return
    await new Promise<void>((resolve) => setImmediate(resolve))
    slice = performance.now()
  }
  for (const meta of sessions) {
    const table = meta.cold ? 'cold.events' : 'events'
    let query = statements.get(table)
    if (!query) {
      query = { max: source.prepare(`SELECT max(seq) AS last FROM ${table} WHERE session_id=?`), rows: source.prepare(historySql(table)) }
      statements.set(table, query)
    }
    const last = Number(query.max.get(meta.id)?.last ?? 0)
    const calls = new Set<string>()
    let reply: Past | undefined
    const size = source === destination ? 128 : 512
    for (let seq = 0; seq <= last; seq += size) {
      const rows = query.rows.all(meta.id, seq, seq + size - 1, since, until, Number(!!meta.parentId))
      for (const r of rows) {
        if (!r.fact) continue
        const e = JSON.parse(String(r.fact))
        if (e.type === 'user-text') {
          e.messageFacts = e.facts
          e.asks = e.facts.asks
          e.noLimit = e.facts.limit === 'none'
          e.capped = e.facts.limit === 'capped'
        } else if (e.type === 'tool-call') {
          if (e.name.endsWith('merge_branch')) calls.add(e.callId)
          if (e.reported != null) e.input = { findings: Array(e.reported) }
        } else if (e.type === 'tool-result' && !calls.delete(e.callId)) continue
        else if (e.type === 'notice') {
          if (!e.review.model || !e.review.outcome) continue
          e.review.blocking = Array(e.review.blocking ?? 0)
          e.review.minor = Array(e.review.minor ?? 0)
        }
        const item = { meta, ts: Number(r.ts), event: e }
        if (e.type === 'assistant-text') reply = item
        else {
          if (reply && (e.type === 'turn-complete' || e.type === 'status')) {
            events.push(reply)
            reply = undefined
          }
          events.push(item)
        }
      }
      await yieldSlice()
    }
    if (meta.archived && meta.updated <= until) events.push({ meta, ts: meta.updated, event: null })
  }
  // Release the callback's session lookup after the read, including on the long-lived host connection.
  source.function('eta_message', (_id, _text) => null)
  if (source.prepare("SELECT 1 FROM sqlite_master WHERE name='batch_timeline'").get()) {
    for (const r of source.prepare("SELECT session_id,at FROM batch_timeline WHERE kind='landed' AND at BETWEEN ? AND ?").all(since, until)) {
      const meta = metas.get(String(r.session_id))
      if (meta) events.push({ meta, ts: Number(r.at), event: null })
    }
  }
  const tracks = new Map<string, Track>()
  events.sort((a, b) => a.ts - b.ts)
  for (const { meta, ts, event } of events) {
    if (!event) rounds.landed(meta.id, ts)
    else {
      let track = tracks.get(meta.id)
      if (!track) tracks.set(meta.id, track = newTrack())
      rounds.saw(meta, event, ts)
      const facts = foldTrack(track, event, ts)
      if (run) for (const f of facts) if (f.fact === 'run' && f.turned) run(meta, f.startedAt, f.at, f.took)
      rounds.onRow(meta, event, ts, track)
    }
    await yieldSlice()
  }
  return rounds
}
