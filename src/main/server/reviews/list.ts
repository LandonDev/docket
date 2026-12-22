/**
 * Reviews read from the rounds the host records (fromRounds.ts) beside what each thread does now, and the one place
 * the two sources join: `joinRounds` lays them under the reviews the host keeps (engine.ts) in `reviews.list`, a kept
 * review winning by thread, and `reviewView` answers `reviews.view` from a kept review when the thread has one
 * (`viewOf`), else from its rounds.
 *
 * It reads and never writes. `watchReviews` says when a window should read again, at most once a second; the host
 * holds each answer between two such changes (listCache.ts).
 */
import type { DatabaseSync } from 'node:sqlite'
import type { EtaStage } from '@shared/contract-eta'
import { summaryOf, type Review, type ReviewSummary, type ReviewsListParams } from '@shared/contract-reviews'
import type { ReviewRoundView, ReviewView } from '@shared/contract-reviewView'
import type { SessionMeta } from '@shared/events'
import { stateLine } from '@shared/notes'
import { reviewLive } from '@shared/reviewWords'
import { roundsFor, type RoundRow } from '../eta/rounds'
import { isWorking } from '../eta/track'
import { counted, fromRounds } from './fromRounds'

const DAY = 86_400_000
/** How far back a thread's own list reads: the rounds table keeps 90 days. */
const THREAD_DAYS = 90
/** How far back a list of many threads reads: a review older than this says nothing on a row. */
const LIST_DAYS = 7
/** The most reviews one answer lists. */
export const REVIEWS_LIMIT = 200

/** What the rounds' read is asked: a thread, a master's batch, a workspace or project, or every thread on the host. */
export type RoundsListParams = {
  scope: 'thread' | 'master' | 'workspace' | 'project' | 'host'
  id?: string
  live?: boolean
  detail?: boolean
  /** How many days back; the default is the thread's 90 or the list's 7. */
  days?: number
  /** Archived threads too (the Reviews page: a build is often archived once it lands). */
  archived?: boolean
  limit?: number
}

export type ReviewsDeps = {
  db: DatabaseSync
  now: () => number
  meta: (id: string) => SessionMeta | null
  /** The threads of a master's batch, a workspace or a project, unarchived unless `archived`. */
  threads: (scope: 'master' | 'workspace' | 'project', id: string, archived?: boolean) => readonly SessionMeta[]
  /** The thread's notes, whose State's first line is its status. */
  notes: (id: string) => string | null
  /** Where its job stands and whether its master reads it now (Etas.reviewing). */
  reviewing?: (meta: SessionMeta) => { stage?: EtaStage; masterReading: boolean }
}

/** A status that says the thread is in review (the council skill's words, and the older "Review round 2 of 2"). */
export const saysInReview = (line: string | null | undefined): boolean => /^\s*(?:in review|review round)\b/i.test(line ?? '')

export function listReviews(deps: ReviewsDeps, params: RoundsListParams): { asOf: number; reviews: (ReviewSummary | ReviewView)[] } {
  const now = deps.now()
  const one = params.scope === 'thread'
  const from = now - (params.days ?? (one ? THREAD_DAYS : LIST_DAYS)) * DAY
  // Read all candidate rows in one pass (avoids N+1 SQLite queries per session).
  const bySession = new Map<string, RoundRow[]>()
  const take = (raw: unknown[]): void => {
    for (const value of raw) {
      const row = value as Omit<RoundRow, 'scores'> & { scores: string }
      const parsed: RoundRow = { ...row, scores: JSON.parse(row.scores) as RoundRow['scores'] }
      let bucket = bySession.get(parsed.session_id)
      if (!bucket) {
        bucket = []
        bySession.set(parsed.session_id, bucket)
      }
      bucket.push(parsed)
    }
  }
  let metas: SessionMeta[]
  if (one) {
    const id = params.id ?? ''
    const m = deps.meta(id)
    metas = m ? [m] : []
    if (m && (!m.archived || params.archived)) {
      take(deps.db.prepare('SELECT * FROM eta_rounds WHERE session_id=? AND began_at>=? AND review_id IS NULL ORDER BY began_at,id').all(id, from))
    }
  } else if (params.scope === 'host') {
    take(deps.db.prepare('SELECT * FROM eta_rounds WHERE began_at>=? AND review_id IS NULL ORDER BY session_id,began_at,id').all(from))
    metas = []
    for (const id of bySession.keys()) {
      const m = deps.meta(id)
      if (m) metas.push(m)
    }
  } else {
    metas = params.id ? [...deps.threads(params.scope as 'master' | 'workspace' | 'project', params.id, params.archived)] : []
    const wanted = new Set<string>()
    for (const m of metas) if (!m.archived || params.archived) wanted.add(m.id)
    if (wanted.size > 0) {
      const raw = deps.db.prepare('SELECT * FROM eta_rounds WHERE began_at>=? AND review_id IS NULL ORDER BY session_id,began_at,id').all(from)
      for (const value of raw) {
        const row = value as Omit<RoundRow, 'scores'> & { scores: string }
        if (!wanted.has(row.session_id)) continue
        const parsed: RoundRow = { ...row, scores: JSON.parse(row.scores) as RoundRow['scores'] }
        let bucket = bySession.get(parsed.session_id)
        if (!bucket) {
          bucket = []
          bySession.set(parsed.session_id, bucket)
        }
        bucket.push(parsed)
      }
    }
  }
  const reviews: (ReviewSummary | ReviewView)[] = []
  for (const meta of metas) {
    if (meta.archived && !params.archived) continue
    const rows = bySession.get(meta.id)
    if (!rows?.length) continue
    const working = isWorking(meta.status) || !!meta.treeHasLiveWork
    // `saysInReview` only changes `fromRounds` when the newest round is an open `own` round
    // that doesn't already count on its own evidence — skip synchronous disk reads of notes.md otherwise.
    const last = rows[rows.length - 1]!
    const needsNotes = last.by === 'own' && last.ended_at === null && !counted(last, false)
    const facts = {
      working,
      saysInReview: needsNotes ? saysInReview(stateLine(deps.notes(meta.id) ?? '')) : false,
      ...(deps.reviewing?.(meta) ?? {})
    }
    const review = fromRounds(meta.id, rows, facts)
    if (!review) continue
    // A row speaks of a review while it moves, and of a pass while the thread still works on.
    if (params.live && !reviewLive(review) && !(review.state === 'passed' && working)) continue
    const { rounds, ...summary } = review
    reviews.push(params.detail ? review : summary)
  }
  // Live first, so a cut at the cap never drops one a row speaks of; then newest first.
  reviews.sort((a, b) => Number(reviewLive(b)) - Number(reviewLive(a)) || b.since - a.since)
  return { asOf: now, reviews: reviews.slice(0, params.limit ?? REVIEWS_LIMIT) }
}

/**
 * `reviews.list`: the reviews the host keeps, then those read from the recorded rounds of threads that have none kept,
 * live first and to the answer's limit. `all` is the whole host; `open` asks only reviews a row speaks of now.
 */
export function joinRounds(deps: ReviewsDeps, kept: readonly ReviewSummary[], params: ReviewsListParams): ReviewSummary[] {
  const scope = params.scope === 'all' ? 'host' : params.scope
  if (scope !== 'host' && !params.id) return [...kept]
  const has = new Set(kept.map((review) => review.sessionId))
  const rounds = listReviews(deps, { scope, id: params.id, live: params.open }).reviews.filter((review) => !has.has(review.sessionId))
  const all = [...kept, ...rounds]
  all.sort((a, b) => Number(reviewLive(b)) - Number(reviewLive(a)) || b.since - a.since)
  return all.slice(0, params.limit ?? REVIEWS_LIMIT)
}

/** A review the host keeps as its panel draws it: its summary and each round's seats in the summary's shape. */
export function viewOf(review: Review): ReviewView {
  const rounds: ReviewRoundView[] = review.rounds.map((round) => ({
    n: round.n,
    by: review.askedBy,
    recipe: review.recipe.name,
    beganAt: round.beganAt,
    readEndedAt: round.readEndedAt,
    fixedAt: round.fixedAt,
    readMs: round.readEndedAt !== null ? round.readEndedAt - round.beganAt : null,
    fixMs: round.fixedAt !== null && round.readEndedAt !== null ? round.fixedAt - round.readEndedAt : null,
    verdict: round.verdict,
    seats: round.seats.map((s) => ({
      label: s.label,
      model: s.model,
      state: s.state,
      ...(s.score !== null ? { score: s.score } : {}),
      ...(s.passAt !== null ? { passAt: s.passAt } : {}),
      ...(s.why ? { why: s.why } : {}),
      ...(s.until !== null ? { until: s.until } : {}),
      ...(s.beganAt !== null ? { beganAt: s.beganAt } : {})
    })),
    findings: review.findings.filter((finding) => finding.round === round.n).length
  }))
  return { ...summaryOf(review), rounds }
}

/** `reviews.view`: the thread's newest kept review when it has one, else the review its recorded rounds hold. */
export function reviewView(deps: ReviewsDeps, sessionId: string, kept?: { newest: (sessionId: string) => Review | null }): ReviewView | null {
  const review = kept?.newest(sessionId)
  if (review) return viewOf(review)
  const found = listReviews(deps, { scope: 'thread', id: sessionId, detail: true }).reviews[0]
  return found && 'rounds' in found ? found : null
}

/**
 * Tell `send` when some thread's review may have moved: a round written, a master's read, a note, a thread's status,
 * a thread deleted or moved away. `moved` hears each such change at once, before the wait, so a held answer is
 * dropped there (listCache.ts). It also hears whether the change is `wide`:
 *
 *  - wide: a round, a master's read, a thread gone, a thread archived or put back, and any change to an archived
 *    thread or its notes. These move reads the host does not hold (the Reviews page reads archived threads over 90
 *    days, `reviews.history`), so every watcher is told.
 *  - not wide: the status, tree work or notes of an unarchived thread, and a thread's first word (a new thread, or
 *    one landed from another computer with its rows). With 50 threads at work that is one a second, and most move
 *    no review: a watcher is told only when a read of its own moved.
 */
export function watchReviews(
  db: DatabaseSync,
  sources: {
    onMeta: (listener: (meta: SessionMeta) => void) => () => void
    /** A thread's notes changed; `archived` when the thread is. */
    onNotes: (listener: (archived?: boolean) => void) => () => void
    /** Threads deleted or moved to another computer: their rows go with no meta and by plain SQL (sessionMove.ts). */
    onRemoved?: (listener: (ids: string[]) => void) => () => void
  },
  send: () => void,
  wait = 1_000,
  moved?: (wide: boolean) => void
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const soon = (wide: boolean) => {
    moved?.(wide)
    timer ??= setTimeout(() => {
      timer = null
      send()
    }, wait)
  }
  const seenMeta = new Map<string, string>()
  const onMeta = (meta: SessionMeta) => {
    // Only status, archive, or tree-work transitions can move a review's state; ignore streaming activity/text ticks.
    const archived = meta.archived ? 1 : 0
    const sig = `${archived}|${meta.status}|${meta.treeHasLiveWork ? 1 : 0}`
    const before = seenMeta.get(meta.id)
    if (before === sig) return
    seenMeta.set(meta.id, sig)
    soon(archived === 1 || (before !== undefined && !before.startsWith(`${archived}|`)))
  }
  const rounds = roundsFor(db)
  const offs = [
    rounds.onRound(() => soon(true)),
    rounds.onReading(() => soon(true)),
    sources.onNotes((archived) => soon(archived === true)),
    sources.onMeta(onMeta),
    sources.onRemoved?.((ids) => {
      // One that comes back (a move here again) says its first word again, though its status is the one it left with.
      for (const id of ids) seenMeta.delete(id)
      soon(true)
    })
  ]
  return () => {
    if (timer) clearTimeout(timer)
    for (const off of offs) off?.()
  }
}
