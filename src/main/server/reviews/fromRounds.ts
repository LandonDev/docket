/**
 * A thread's review read back from what the host records today: the forecast's rounds (`eta_rounds`,
 * eta/rounds.ts), which it reads from agents, status lines and replies. No row is written here. The host's own
 * review rows (plan r7-reviews, slice 2) take this one's place for a thread that has them; this stays for reviews
 * done by hand.
 *
 * What the record cannot tell is said, never filled in: a seat with no score heard is `unheard`, a round with no
 * verdict heard has none, and a score with no reviewer named beside it keeps no name unless the round has one
 * reviewer alone.
 */
import type { EtaStage } from '@shared/contract-eta'
import type { ReviewState } from '@shared/contract-reviews'
import type { ReviewAsker, ReviewRoundView as ReviewRound, ReviewSeatView as ReviewSeat, ReviewView as Review } from '@shared/contract-reviewView'
import { seatLabel } from '@shared/reviewWords'
import type { RoundRow } from '../eta/rounds'

/** What the host knows of the thread now, beside its rounds. */
export type RoundFacts = {
  /** It works now: its turn runs, or its agents do. */
  working: boolean
  /** Its own status line says it is in review ("In review…", "Review round…"). */
  saysInReview: boolean
  /** Its master's readers are out on it now (`Rounds.reading`). */
  masterReading?: boolean
  /** Where the forecast says its job stands. */
  stage?: EtaStage
}

const BY: Record<RoundRow['by'], ReviewAsker> = { own: 'thread', master: 'master', merge: 'merge' }

/**
 * A round that was a review on the record's own evidence: a master's read (not an order with no review in it), a
 * landing's, a council or sol-loop by name, a score, a verdict, a count of findings, or a round the thread opened
 * by its own status with no agent named. A thread's own agents read as reviewers on less than that (a planner's
 * helpers, while its rules name a review), so an unscored round of them counts only while its status says so.
 */
export function counted(row: RoundRow, saysInReview = false): boolean {
  if (row.how === 'order') return false
  if (row.by !== 'own') return true
  return row.how === 'council' || row.how === 'sol-loop' || row.low !== null || row.passed !== null || row.findings !== null || row.scores.length === 0 || (saysInReview && row.ended_at === null)
}

/** A round's seats. A score with no name beside it goes to the round's one named reviewer, when it has one alone. */
export function seatsOf(row: RoundRow, reading: boolean): ReviewSeat[] {
  const seats: ReviewSeat[] = row.scores.map((s) => {
    const label = seatLabel(s.model, s.seat)
    return {
      label,
      ...(s.model ? { model: s.model } : {}),
      ...(s.pass !== null && label ? { passAt: s.pass } : {}),
      ...(s.score !== null ? { score: s.score, state: 'scored' as const } : reading ? { state: 'reading' as const, beganAt: row.began_at } : { state: 'unheard' as const })
    }
  })
  const named = seats.filter((s) => s.label)
  const nameless = seats.filter((s) => !s.label && s.state === 'scored')
  if (seats.length === 2 && named.length === 1 && nameless.length === 1 && named[0].state !== 'scored') return [{ ...named[0], state: 'scored', score: nameless[0].score }]
  return seats
}

const verdictOf = (row: RoundRow): ReviewRound['verdict'] => (row.passed === 1 ? 'pass' : row.passed === 0 ? 'not-yet' : null)

/**
 * The newest review of one thread from its rounds, oldest first: the rounds of its newest run (a job, from its
 * start to its landing) that count, numbered in order. Null with none.
 */
export function fromRounds(sessionId: string, rows: readonly RoundRow[], facts: RoundFacts): Review | null {
  const ordered = [...rows].sort((a, b) => a.began_at - b.began_at || a.id - b.id)
  const last = ordered.at(-1)
  if (!last) return null
  // The newest run is the run of the newest round that counts, whatever order the runs first appeared in.
  const run = ordered.filter((r) => counted(r, facts.saysInReview && r === last)).at(-1)?.run_started
  if (run === undefined) return null
  const of = ordered.filter((r) => r.run_started === run && counted(r, facts.saysInReview && r === last))
  const latest = of.at(-1)!
  // An own round left open by a thread now at rest was never closed (a stop, a restart): its read is over.
  const open = (row: RoundRow) => row.ended_at === null && (row.by !== 'own' || facts.working)
  const rounds: ReviewRound[] = of.map((row, i) => ({
    n: i + 1,
    by: BY[row.by],
    recipe: row.how,
    beganAt: row.began_at,
    readEndedAt: open(row) ? null : (row.ended_at ?? row.fixed_at ?? row.began_at),
    fixedAt: row.fixed_at,
    readMs: row.review_ms,
    fixMs: row.fix_ms,
    verdict: verdictOf(row),
    seats: seatsOf(row, open(row)),
    findings: row.findings
  }))
  const now = rounds.at(-1)!
  let state: ReviewState
  let round = now.n
  let by = now.by
  let seats = now.seats
  let since = now.beganAt
  let waitsOn: Review['waitsOn']
  const stage = facts.stage
  if (now.readEndedAt === null) state = 'reading'
  else if (latest.passed === 1) {
    state = 'passed'
    since = now.readEndedAt
  } else if (facts.masterReading) {
    // Its master reads it again: the round is written only when the master answers.
    state = 'reading'
    round += 1
    by = 'master'
    seats = []
    since = now.fixedAt ?? now.readEndedAt
  } else if (facts.working && now.fixedAt === null) {
    state = 'fixing'
    since = now.readEndedAt
  } else if (!facts.working && stage?.now === 'review' && stage.by === 'master' && stage.between) {
    state = 'waiting'
    waitsOn = 'master'
    round += 1
    by = 'master'
    seats = []
    since = now.fixedAt ?? now.readEndedAt
  } else {
    state = 'ended'
    since = now.fixedAt ?? now.readEndedAt
  }
  return {
    id: `rounds:${sessionId}:${run}`,
    sessionId,
    source: 'rounds',
    recipe: latest.how,
    by,
    state,
    ...(waitsOn ? { waitsOn } : {}),
    round,
    ...(latest.cap ? { cap: latest.cap } : {}),
    seats,
    verdict: round === now.n ? now.verdict : null,
    findings: round === now.n ? now.findings : null,
    since,
    rounds
  }
}
