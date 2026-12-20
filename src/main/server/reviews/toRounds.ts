/**
 * A kept review's rounds as the forecast records them (`eta_rounds`, eta/rounds.ts `kept`), so a review the engine
 * runs feeds the ETA as one read back from a thread does: a reviewed job, a master's review wait, a round's read
 * and fix times. Each row carries its review's id (`review_id`). Exact: a score is the seat's own report, and a seat
 * with none adds no score.
 */
import type { Review, ReviewRound } from '@shared/contract-reviews'
import type { SessionMeta } from '@shared/events'
import type { KeptRound, RoundRow, Rounds } from '../eta/rounds'
import { familyOf } from '../eta/kinds'

const BY: Record<Review['askedBy'], RoundRow['by']> = { thread: 'own', person: 'own', rest: 'own', master: 'master', merge: 'merge' }

export function keptRound(review: Review, round: ReviewRound): KeptRound {
  const scores = round.seats
    .filter((s) => s.state !== 'skipped')
    .map((s) => ({ seat: familyOf(s.model), model: s.model, score: s.score, pass: s.passAt }))
  const heard = scores.flatMap((s) => (s.score === null ? [] : [s.score]))
  const gaps = scores.flatMap((s) => (s.score === null || s.pass === null ? [] : [s.pass - s.score]))
  return {
    review_id: review.id,
    by: BY[review.askedBy],
    how: review.recipe.seats.length > 1 ? 'council' : 'reviewer',
    began_at: round.beganAt,
    ended_at: round.readEndedAt,
    fixed_at: round.fixedAt,
    review_ms: round.readEndedAt === null ? null : round.readEndedAt - round.beganAt,
    fix_ms: round.fixedAt === null || round.readEndedAt === null ? null : round.fixedAt - round.readEndedAt,
    scores,
    low: heard.length ? Math.min(...heard) : null,
    gap: gaps.length ? Math.max(...gaps) : null,
    passed: round.verdict === 'pass' ? 1 : round.verdict === 'not-yet' ? 0 : null,
    findings: review.findings.filter((f) => f.round === round.n).length,
    cap: review.recipe.rounds
  }
}

/** Every round of a kept review, for the forecast's writer. A round no seat ran is no review and is left out. */
export const keptRounds = (review: Review): KeptRound[] => review.rounds.filter((r) => r.verdict !== 'none-ran').map((r) => keptRound(review, r))

/** The rounds that ended with no reviewer: a row written while one read is closed at its end (`Rounds.closeKept`). */
export const unranRounds = (review: Review): { began_at: number; ended_at: number }[] =>
  review.rounds.filter((r) => r.verdict === 'none-ran').map((r) => ({ began_at: r.beganAt, ended_at: r.readEndedAt ?? r.beganAt }))

/** Write a kept review's rounds to the forecast: each round that ran, exact; each that ran none, closed. */
export function recordKept(rounds: Pick<Rounds, 'kept' | 'closeKept'>, meta: SessionMeta, review: Review): void {
  for (const round of keptRounds(review)) rounds.kept(meta, round)
  for (const round of unranRounds(review)) rounds.closeKept(review.id, round.began_at, round.ended_at)
}
