import type { DatabaseSync } from 'node:sqlite'
import { compiled } from '../compiled'
import { reviewOpen, type Review, type ReviewFinding, type ReviewRound, type ReviewSeat, type ReviewsListParams, type ReviewState, type ReviewSummary, type WorkKind } from '@shared/contract-reviews'
import { registerMoveModule, tableMoveModule } from '../sessionMove'

/*
 * The reviews this host keeps (docs/agents/reviews.md): four tables beside
 * the threads they review. A review lives with its thread on the computer
 * that runs it, and rides with it when the thread moves (each table carries
 * `session_id` for that). Only the engine writes here (engine.ts): a thread's
 * tool call and a reviewer's report both pass its checks first.
 */

/** Rows are kept this long after a review ends. */
export const REVIEW_KEEP_MS = 180 * 24 * 60 * 60 * 1000

const TABLES = ['reviews', 'review_rounds', 'review_seats', 'review_findings'] as const

type Row = Record<string, string | number | null>
const json = <T>(text: string | number | null, fallback: T): T => {
  if (typeof text !== 'string') return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}
const str = (v: string | number | null): string | null => (v === null ? null : String(v))
const num = (v: string | number | null): number | null => (v === null ? null : Number(v))

/** What a review row is made from: the review with no rounds or findings yet. */
export type NewReview = Omit<Review, 'rounds' | 'findings'>

export interface ReviewStore {
  create(review: NewReview): void
  setReview(id: string, patch: { state?: ReviewState; until?: number | null; endedAt?: number | null; skips?: number[]; note?: string }): void
  addRound(reviewId: string, round: Omit<ReviewRound, 'seats'>): void
  setRound(reviewId: string, n: number, patch: Partial<Pick<ReviewRound, 'readEndedAt' | 'fixedAt' | 'verdict' | 'given' | 'beganAt'>>): void
  /** Insert or replace one seat of one round. */
  putSeat(reviewId: string, seat: ReviewSeat): void
  addFindings(reviewId: string, findings: readonly ReviewFinding[]): void
  /** A finding's new state (a second look closed it, he waived it). */
  replaceFinding(reviewId: string, finding: ReviewFinding): void
  get(id: string): Review | null
  /** `findings: false` leaves them unread (each review answers none): for a reader of the seats and their scores alone. */
  list(params: Pick<ReviewsListParams, 'scope' | 'id' | 'open' | 'limit'>, opts?: { findings?: boolean }): Review[]
  /** Fast summary read matching `list(params).map(summaryOf)` without N+1 queries or finding bodies. */
  listSummaries?(params: Pick<ReviewsListParams, 'scope' | 'id' | 'open' | 'limit'>): ReviewSummary[]
  /** The newest review of a thread that is not over; of one kind of work where it is named. */
  openFor(sessionId: string, kind?: WorkKind): Review | null
  /** The newest review of a thread, over or not. */
  newestFor(sessionId: string): Review | null
  /** Every review that is not over, on this host. */
  openAll(): Review[]
  /** The seat a reviewer's session holds, whatever its state. */
  seatOf(reviewerId: string): { reviewId: string; round: number; seat: number; state: ReviewSeat['state'] } | null
  /** Drop reviews that ended before `before`; answers how many. */
  trim(before: number): number
  dispose(): void
}

export function createReviewStore(db: DatabaseSync): ReviewStore {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, master_id TEXT, project_id TEXT, workspace_id TEXT, link_id TEXT,
      subject TEXT NOT NULL, asked_by TEXT NOT NULL, asker_id TEXT, recipe_id TEXT NOT NULL, recipe TEXT NOT NULL,
      skips TEXT NOT NULL DEFAULT '[]', work_kind TEXT NOT NULL, builder TEXT NOT NULL, state TEXT NOT NULL,
      until INTEGER, note TEXT, created_at INTEGER NOT NULL, ended_at INTEGER, imported INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS reviews_session ON reviews(session_id, created_at);
    CREATE INDEX IF NOT EXISTS reviews_master ON reviews(master_id, created_at);
    CREATE INDEX IF NOT EXISTS reviews_workspace ON reviews(workspace_id, created_at);
    CREATE TABLE IF NOT EXISTS review_rounds (
      review_id TEXT NOT NULL, session_id TEXT NOT NULL, n INTEGER NOT NULL, head TEXT NOT NULL, began_at INTEGER NOT NULL,
      read_ended_at INTEGER, fixed_at INTEGER, verdict TEXT, given TEXT NOT NULL, PRIMARY KEY(review_id, n)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS review_rounds_session ON review_rounds(session_id);
    CREATE TABLE IF NOT EXISTS review_seats (
      review_id TEXT NOT NULL, session_id TEXT NOT NULL, round INTEGER NOT NULL, seat INTEGER NOT NULL,
      provider TEXT NOT NULL, model TEXT NOT NULL, effort TEXT NOT NULL, context_1m INTEGER NOT NULL DEFAULT 0, label TEXT NOT NULL,
      state TEXT NOT NULL, why TEXT, until INTEGER, fence TEXT NOT NULL, reviewer_id TEXT, score REAL, pass_at REAL, said TEXT,
      checked TEXT NOT NULL DEFAULT '[]', unchecked TEXT NOT NULL DEFAULT '[]', began_at INTEGER, ended_at INTEGER,
      tokens_in INTEGER, tokens_out INTEGER, PRIMARY KEY(review_id, round, seat)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS review_seats_session ON review_seats(session_id);
    CREATE INDEX IF NOT EXISTS review_seats_reviewer ON review_seats(reviewer_id);
    CREATE TABLE IF NOT EXISTS review_findings (
      review_id TEXT NOT NULL, session_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
      fix TEXT, file TEXT, line INTEGER, category TEXT, round INTEGER NOT NULL, raised_by TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL,
      claim TEXT, closed_round INTEGER, closed_by TEXT, why TEXT, PRIMARY KEY(review_id, id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS review_findings_session ON review_findings(session_id);
  `)
  // A moved thread takes its reviews: each table's rows ride by session_id.
  const offMoves = TABLES.map((table) => registerMoveModule(db, tableMoveModule(table.replace(/_/g, '-'), table)))

  const sessionOf = (reviewId: string): string => {
    const row = db.prepare('SELECT session_id FROM reviews WHERE id = ?').get(reviewId) as Row | undefined
    if (!row) throw new Error(`no review ${reviewId}`)
    return String(row.session_id)
  }

  const seatOfRow = (r: Row): ReviewSeat => ({
    round: Number(r.round),
    seat: Number(r.seat),
    provider: String(r.provider) as ReviewSeat['provider'],
    model: String(r.model),
    effort: String(r.effort) as ReviewSeat['effort'],
    context1m: !!r.context_1m,
    label: String(r.label),
    state: String(r.state) as ReviewSeat['state'],
    why: str(r.why) as ReviewSeat['why'],
    until: num(r.until),
    fence: String(r.fence) as ReviewSeat['fence'],
    reviewerId: str(r.reviewer_id),
    score: num(r.score),
    passAt: num(r.pass_at),
    said: str(r.said),
    checked: json<string[]>(r.checked, []),
    unchecked: json<string[]>(r.unchecked, []),
    beganAt: num(r.began_at),
    endedAt: num(r.ended_at),
    tokensIn: num(r.tokens_in),
    tokensOut: num(r.tokens_out)
  })

  const findingOfRow = (r: Row): ReviewFinding => ({
    id: String(r.id),
    kind: String(r.kind) as ReviewFinding['kind'],
    title: String(r.title),
    body: String(r.body),
    fix: str(r.fix),
    file: str(r.file),
    line: num(r.line),
    category: str(r.category),
    round: Number(r.round),
    by: json<number[]>(r.raised_by, []),
    state: String(r.state) as ReviewFinding['state'],
    claim: json<ReviewFinding['claim']>(r.claim, null),
    closedRound: num(r.closed_round),
    closedBy: r.closed_by === null ? null : r.closed_by === 'person' ? 'person' : Number(r.closed_by),
    why: str(r.why)
  })

  const assemble = (r: Row, rounds: ReviewRound[], findings: ReviewFinding[]): Review => ({
    id: String(r.id),
    sessionId: String(r.session_id),
    masterId: str(r.master_id),
    projectId: str(r.project_id),
    workspaceId: str(r.workspace_id),
    linkId: str(r.link_id),
    subject: json<Review['subject']>(r.subject, { kind: 'branch', repo: '', branch: '', target: '', base: '', head: '', patchId: null }),
    askedBy: String(r.asked_by) as Review['askedBy'],
    askerId: str(r.asker_id),
    recipeId: String(r.recipe_id),
    recipe: json<Review['recipe']>(r.recipe, null as unknown as Review['recipe']),
    skips: json<number[]>(r.skips, []),
    workKind: String(r.work_kind) as Review['workKind'],
    builder: json<Review['builder']>(r.builder, { provider: '', model: '', effort: null }),
    state: String(r.state) as ReviewState,
    until: num(r.until),
    note: str(r.note),
    createdAt: Number(r.created_at),
    endedAt: num(r.ended_at),
    imported: !!r.imported,
    rounds,
    findings
  })

  const whole = (r: Row): Review => {
    const id = String(r.id)
    const seats = (compiled(db, 'SELECT * FROM review_seats WHERE review_id = ? ORDER BY round, seat').all(id) as Row[]).map(seatOfRow)
    const rounds = (compiled(db, 'SELECT * FROM review_rounds WHERE review_id = ? ORDER BY n').all(id) as Row[]).map(
      (q): ReviewRound => ({
        n: Number(q.n),
        head: String(q.head),
        beganAt: Number(q.began_at),
        readEndedAt: num(q.read_ended_at),
        fixedAt: num(q.fixed_at),
        verdict: str(q.verdict) as ReviewRound['verdict'],
        given: json<ReviewRound['given']>(q.given, { diffBytes: 0, cut: false, pictures: [], files: [] }),
        seats: seats.filter((s) => s.round === Number(q.n))
      })
    )
    const findings = (compiled(db, 'SELECT * FROM review_findings WHERE review_id = ? ORDER BY round, kind, id').all(id) as Row[]).map(findingOfRow)
    return assemble(r, rounds, findings)
  }

  /** Bulk-hydrate many reviews in 3 queries instead of 3N queries (chunked under SQLite's bind limit). */
  const wholeMany = (rows: Row[], findings = true): Review[] => {
    if (rows.length === 0) return []
    if (rows.length === 1 && findings) return [whole(rows[0]!)]
    const seatsByReviewRound = new Map<string, ReviewSeat[]>()
    const roundsByReview = new Map<string, ReviewRound[]>()
    const findingsByReview = new Map<string, ReviewFinding[]>()
    for (let i = 0; i < rows.length; i += 400) {
      const ids = rows.slice(i, i + 400).map((r) => String(r.id))
      const ph = ids.map(() => '?').join(',')
      for (const s of db.prepare(`SELECT * FROM review_seats WHERE review_id IN (${ph}) ORDER BY review_id, round, seat`).all(...ids) as Row[]) {
        const key = `${String(s.review_id)}\0${Number(s.round)}`
        let list = seatsByReviewRound.get(key)
        if (!list) {
          list = []
          seatsByReviewRound.set(key, list)
        }
        list.push(seatOfRow(s))
      }
      for (const q of db.prepare(`SELECT * FROM review_rounds WHERE review_id IN (${ph}) ORDER BY review_id, n`).all(...ids) as Row[]) {
        const rid = String(q.review_id)
        const n = Number(q.n)
        let list = roundsByReview.get(rid)
        if (!list) {
          list = []
          roundsByReview.set(rid, list)
        }
        list.push({
          n,
          head: String(q.head),
          beganAt: Number(q.began_at),
          readEndedAt: num(q.read_ended_at),
          fixedAt: num(q.fixed_at),
          verdict: str(q.verdict) as ReviewRound['verdict'],
          given: json<ReviewRound['given']>(q.given, { diffBytes: 0, cut: false, pictures: [], files: [] }),
          seats: seatsByReviewRound.get(`${rid}\0${n}`) ?? []
        })
      }
      if (findings) for (const f of db.prepare(`SELECT * FROM review_findings WHERE review_id IN (${ph}) ORDER BY review_id, round, kind, id`).all(...ids) as Row[]) {
        const rid = String(f.review_id)
        let list = findingsByReview.get(rid)
        if (!list) {
          list = []
          findingsByReview.set(rid, list)
        }
        list.push(findingOfRow(f))
      }
    }
    return rows.map((r) => {
      const id = String(r.id)
      return assemble(r, roundsByReview.get(id) ?? [], findingsByReview.get(id) ?? [])
    })
  }

  const OPEN = `state IN ('reading', 'fixing', 'waiting')`
  const SCOPE_COLUMN: Record<Exclude<ReviewsListParams['scope'], 'all'>, string> = { thread: 'session_id', master: 'master_id', workspace: 'workspace_id', project: 'project_id' }

  return {
    create(review) {
      db.prepare(
        `INSERT INTO reviews (id, session_id, master_id, project_id, workspace_id, link_id, subject, asked_by, asker_id, recipe_id, recipe, skips, work_kind, builder, state, until, note, created_at, ended_at, imported)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        review.id, review.sessionId, review.masterId, review.projectId, review.workspaceId, review.linkId, JSON.stringify(review.subject), review.askedBy, review.askerId,
        review.recipeId, JSON.stringify(review.recipe), JSON.stringify(review.skips), review.workKind, JSON.stringify(review.builder), review.state, review.until, review.note,
        review.createdAt, review.endedAt, review.imported ? 1 : 0
      )
    },
    setReview(id, patch) {
      if (patch.state !== undefined) db.prepare('UPDATE reviews SET state = ? WHERE id = ?').run(patch.state, id)
      if (patch.until !== undefined) db.prepare('UPDATE reviews SET until = ? WHERE id = ?').run(patch.until, id)
      if (patch.note !== undefined) db.prepare('UPDATE reviews SET note = ? WHERE id = ?').run(patch.note, id)
      if (patch.endedAt !== undefined) db.prepare('UPDATE reviews SET ended_at = ? WHERE id = ?').run(patch.endedAt, id)
      if (patch.skips !== undefined) db.prepare('UPDATE reviews SET skips = ? WHERE id = ?').run(JSON.stringify(patch.skips), id)
    },
    addRound(reviewId, round) {
      db.prepare('INSERT INTO review_rounds (review_id, session_id, n, head, began_at, read_ended_at, fixed_at, verdict, given) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        reviewId, sessionOf(reviewId), round.n, round.head, round.beganAt, round.readEndedAt, round.fixedAt, round.verdict, JSON.stringify(round.given)
      )
    },
    setRound(reviewId, n, patch) {
      if (patch.beganAt !== undefined) db.prepare('UPDATE review_rounds SET began_at = ? WHERE review_id = ? AND n = ?').run(patch.beganAt, reviewId, n)
      if (patch.readEndedAt !== undefined) db.prepare('UPDATE review_rounds SET read_ended_at = ? WHERE review_id = ? AND n = ?').run(patch.readEndedAt, reviewId, n)
      if (patch.fixedAt !== undefined) db.prepare('UPDATE review_rounds SET fixed_at = ? WHERE review_id = ? AND n = ?').run(patch.fixedAt, reviewId, n)
      if (patch.verdict !== undefined) db.prepare('UPDATE review_rounds SET verdict = ? WHERE review_id = ? AND n = ?').run(patch.verdict, reviewId, n)
      if (patch.given !== undefined) db.prepare('UPDATE review_rounds SET given = ? WHERE review_id = ? AND n = ?').run(JSON.stringify(patch.given), reviewId, n)
    },
    putSeat(reviewId, s) {
      db.prepare(
        `INSERT OR REPLACE INTO review_seats (review_id, session_id, round, seat, provider, model, effort, context_1m, label, state, why, until, fence, reviewer_id, score, pass_at, said, checked, unchecked, began_at, ended_at, tokens_in, tokens_out)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        reviewId, sessionOf(reviewId), s.round, s.seat, s.provider, s.model, s.effort, s.context1m ? 1 : 0, s.label, s.state, s.why, s.until, s.fence, s.reviewerId, s.score, s.passAt,
        s.said, JSON.stringify(s.checked), JSON.stringify(s.unchecked), s.beganAt, s.endedAt, s.tokensIn, s.tokensOut
      )
    },
    addFindings(reviewId, findings) {
      const sessionId = sessionOf(reviewId)
      const put = db.prepare(
        `INSERT INTO review_findings (review_id, session_id, id, kind, title, body, fix, file, line, category, round, raised_by, state, claim, closed_round, closed_by, why)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const f of findings)
        put.run(reviewId, sessionId, f.id, f.kind, f.title, f.body, f.fix, f.file, f.line, f.category, f.round, JSON.stringify(f.by), f.state, f.claim ? JSON.stringify(f.claim) : null, f.closedRound, f.closedBy === null ? null : String(f.closedBy), f.why)
    },
    replaceFinding(reviewId, f) {
      db.prepare('UPDATE review_findings SET state = ?, claim = ?, closed_round = ?, closed_by = ?, why = ? WHERE review_id = ? AND id = ?').run(
        f.state, f.claim ? JSON.stringify(f.claim) : null, f.closedRound, f.closedBy === null ? null : String(f.closedBy), f.why, reviewId, f.id
      )
    },
    get(id) {
      const row = db.prepare('SELECT * FROM reviews WHERE id = ?').get(id) as Row | undefined
      return row ? whole(row) : null
    },
    list({ scope, id, open, limit }, opts) {
      const where: string[] = []
      const args: string[] = []
      if (scope !== 'all') {
        if (!id) return []
        where.push(`${SCOPE_COLUMN[scope]} = ?`)
        args.push(id)
      }
      if (open) where.push(OPEN)
      // Open reviews first, then the newest.
      const rows = db
        .prepare(`SELECT * FROM reviews ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY (${OPEN}) DESC, created_at DESC LIMIT ?`)
        .all(...args, Math.min(limit ?? 100, 500)) as Row[]
      return wholeMany(rows, opts?.findings)
    },
    listSummaries({ scope, id, open, limit }) {
      const where: string[] = []
      const args: string[] = []
      if (scope !== 'all') {
        if (!id) return []
        where.push(`${SCOPE_COLUMN[scope]} = ?`)
        args.push(id)
      }
      if (open) where.push(OPEN)
      const rows = db
        .prepare(
          `SELECT id, session_id, recipe, state, asked_by, until, created_at, ended_at FROM reviews ${
            where.length ? `WHERE ${where.join(' AND ')}` : ''
          } ORDER BY (${OPEN}) DESC, created_at DESC LIMIT ?`
        )
        .all(...args, Math.min(limit ?? 100, 500)) as Row[]
      if (rows.length === 0) return []
      const latestRound = new Map<string, { n: number; beganAt: number; readEndedAt: number | null; verdict: ReviewRound['verdict'] }>()
      const seatsByReview = new Map<string, ReviewSummary['seats']>()
      const openCounts = new Map<string, { must: number; should: number }>()
      for (let i = 0; i < rows.length; i += 400) {
        const ids = rows.slice(i, i + 400).map((r) => String(r.id))
        const ph = ids.map(() => '?').join(',')
        for (const q of db
          .prepare(`SELECT review_id, n, began_at, read_ended_at, verdict FROM review_rounds WHERE review_id IN (${ph}) ORDER BY review_id, n`)
          .all(...ids) as Row[]) {
          latestRound.set(String(q.review_id), {
            n: Number(q.n),
            beganAt: Number(q.began_at),
            readEndedAt: num(q.read_ended_at),
            verdict: str(q.verdict) as ReviewRound['verdict']
          })
        }
        for (const s of db
          .prepare(
            `SELECT review_id, round, seat, label, model, state, score, pass_at, why, until, began_at FROM review_seats WHERE review_id IN (${ph}) ORDER BY review_id, round, seat`
          )
          .all(...ids) as Row[]) {
          const rid = String(s.review_id)
          if (Number(s.round) !== latestRound.get(rid)?.n) continue
          let seats = seatsByReview.get(rid)
          if (!seats) {
            seats = []
            seatsByReview.set(rid, seats)
          }
          const score = num(s.score)
          const passAt = num(s.pass_at)
          const why = str(s.why) as ReviewSeat['why']
          const until = num(s.until)
          const beganAt = num(s.began_at)
          seats.push({
            label: String(s.label),
            model: String(s.model),
            state: String(s.state) as ReviewSeat['state'],
            ...(score !== null ? { score } : {}),
            ...(passAt !== null ? { passAt } : {}),
            ...(why ? { why } : {}),
            ...(until !== null ? { until } : {}),
            ...(beganAt !== null ? { beganAt } : {})
          })
        }
        for (const c of db
          .prepare(`SELECT review_id, kind, COUNT(*) AS n FROM review_findings WHERE review_id IN (${ph}) AND state = 'open' GROUP BY review_id, kind`)
          .all(...ids) as Row[]) {
          const rid = String(c.review_id)
          let counts = openCounts.get(rid)
          if (!counts) {
            counts = { must: 0, should: 0 }
            openCounts.set(rid, counts)
          }
          if (c.kind === 'must') counts.must = Number(c.n)
          else if (c.kind === 'should') counts.should = Number(c.n)
        }
      }
      return rows.map((r): ReviewSummary => {
        const rid = String(r.id)
        const state = String(r.state) as ReviewState
        const until = num(r.until)
        const endedAt = num(r.ended_at)
        const createdAt = Number(r.created_at)
        const recipe = json<Review['recipe']>(r.recipe, null as unknown as Review['recipe'])
        const round = latestRound.get(rid)
        const since = endedAt ?? (round ? (state === 'reading' ? round.beganAt : (round.readEndedAt ?? round.beganAt)) : createdAt)
        const counts = openCounts.get(rid) ?? { must: 0, should: 0 }
        return {
          id: rid,
          sessionId: String(r.session_id),
          source: 'review',
          recipe: recipe.name,
          state,
          by: String(r.asked_by) as Review['askedBy'],
          ...(state === 'waiting' ? { waitsOn: 'limit' as const } : {}),
          ...(recipe.rounds !== null ? { cap: recipe.rounds } : {}),
          round: round?.n ?? 1,
          seats: seatsByReview.get(rid) ?? [],
          open: counts,
          ...(round?.verdict ? { verdict: round.verdict } : {}),
          since,
          ...(state === 'waiting' && until !== null ? { until } : {})
        }
      })
    },
    openFor(sessionId, kind) {
      const row = compiled(db, `SELECT * FROM reviews WHERE session_id = ? AND ${OPEN}${kind ? ' AND work_kind = ?' : ''} ORDER BY created_at DESC LIMIT 1`).get(sessionId, ...(kind ? [kind] : [])) as Row | undefined
      return row ? whole(row) : null
    },
    newestFor(sessionId) {
      const row = compiled(db, 'SELECT * FROM reviews WHERE session_id = ? ORDER BY created_at DESC LIMIT 1').get(sessionId) as Row | undefined
      return row ? whole(row) : null
    },
    openAll() {
      return wholeMany(db.prepare(`SELECT * FROM reviews WHERE ${OPEN} ORDER BY created_at`).all() as Row[])
    },
    seatOf(reviewerId) {
      const row = compiled(db, 'SELECT review_id, round, seat, state FROM review_seats WHERE reviewer_id = ? ORDER BY round DESC LIMIT 1').get(reviewerId) as Row | undefined
      return row ? { reviewId: String(row.review_id), round: Number(row.round), seat: Number(row.seat), state: String(row.state) as ReviewSeat['state'] } : null
    },
    trim(before) {
      const ids = (db.prepare(`SELECT id FROM reviews WHERE ended_at IS NOT NULL AND ended_at < ?`).all(before) as Row[]).map((r) => String(r.id))
      for (const id of ids) {
        for (const table of ['review_rounds', 'review_seats', 'review_findings']) db.prepare(`DELETE FROM ${table} WHERE review_id = ?`).run(id)
        db.prepare('DELETE FROM reviews WHERE id = ?').run(id)
      }
      return ids.length
    },
    dispose() {
      for (const off of offMoves) off()
    }
  }
}

/** Whether a review still has work ahead of it. */
export const isOpen = (review: Pick<Review, 'state'>): boolean => reviewOpen(review.state)
