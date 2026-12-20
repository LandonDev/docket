/**
 * Reviews over time, for the workspace's Reviews page (docs/agents/reviews.md "The Reviews page"): which reviews
 * are open and which are over, what each took, and the sums by kind of review, by reviewer and by the model that
 * built. Pure, over the rows `reviews.list {history, detail}` answers from every computer, so the page joins
 * computers first and sums once. A score the record lacks is left out of every average and said as "no score",
 * never filled in.
 */
import type { ReviewHistoryItem as ReviewDetail } from './contract-reviewHistory'
import type { ReviewRoundView as SummaryRound, ReviewSeatView as SummarySeat } from './contract-reviewView'
import { reviewLive, seatLabel } from './reviewWords'

const DAY = 86_400_000
const WEEK = 7 * DAY

/** When a review began: its first round's start, else when it took its state. */
export const beganOf = (review: Pick<ReviewDetail, 'rounds' | 'since'>): number => review.rounds[0]?.beganAt ?? review.since

/** How long it has taken: to its end once over, else so far. */
export const tookOf = (review: Pick<ReviewDetail, 'rounds' | 'since' | 'state'>, now: number): number =>
  Math.max(0, (reviewLive(review) ? now : review.since) - beganOf(review))

/** The kind of review in his words: a kept review's recipe, else what the record says read it. */
export function kindOf(review: Pick<ReviewDetail, 'source' | 'recipe' | 'by'>): string {
  if (review.source !== 'rounds') return review.recipe
  if (review.recipe === 'merge' || review.by === 'merge') return 'Review before merge'
  if (review.recipe === 'council') return 'Council'
  if (review.recipe === 'sol-loop') return 'Sol loop'
  return review.by === 'master' ? "Master's read" : 'Own reviewer'
}

/**
 * A review the engine ended at its cap of rounds, its last round not yet passed (engine.ts ends it `ended`): it waits
 * on him (waive it or keep going), so it stands with the open ones. A Stop press is `stopped`, and is over.
 */
export const atCap = (review: Pick<ReviewDetail, 'state' | 'cap' | 'round' | 'verdict'>): boolean =>
  review.state === 'ended' && review.cap !== undefined && review.round >= review.cap && review.verdict === 'not-yet'

/** Open reviews and those at their cap, then the rest, each newest first. */
export function splitReviews<T extends Pick<ReviewDetail, 'state' | 'since' | 'cap' | 'round' | 'verdict'>>(reviews: readonly T[]): { open: T[]; over: T[] } {
  const newest = [...reviews].sort((a, b) => b.since - a.since)
  const now = (r: T) => reviewLive(r) || atCap(r)
  return { open: newest.filter(now), over: newest.filter((r) => !now(r)) }
}

/** A seat's word in a trail: its score, "reading", "skipped", or "no score". */
function mark(seat: SummarySeat): string {
  if (seat.state === 'scored' && seat.score !== undefined) return String(seat.score)
  if (seat.state === 'reading' || seat.state === 'queued') return 'reading'
  if (seat.state === 'skipped') return seat.why === 'limited' ? 'limited' : 'skipped'
  return 'no score'
}

/** Who a seat is, to follow it across rounds: its model, else its name. */
const seatKey = (seat: SummarySeat): string | null => seat.model ?? seat.label

/** A long run keeps its first two marks and its last: "6 → 7 → … → 9". */
const shortRun = (marks: readonly string[]): string => (marks.length > 4 ? [...marks.slice(0, 2), '…', marks[marks.length - 1]] : marks).join(' → ')

/**
 * A build's scores across its rounds, one run a reviewer, in the newest round's order: "Opus 6 → 8 → 9, Astra 9".
 * A round a reviewer did not sit in adds nothing; a round it sat in with no score heard says "no score".
 */
export function scoreTrail(rounds: readonly Pick<SummaryRound, 'seats'>[]): string {
  const order: string[] = []
  const names = new Map<string, string>()
  const marks = new Map<string, string[]>()
  for (const round of rounds) {
    for (const seat of round.seats) {
      const key = seatKey(seat)
      if (!key) continue
      if (!marks.has(key)) {
        order.push(key)
        marks.set(key, [])
      }
      names.set(key, seat.label ?? seatLabel(seat.model) ?? 'Reviewer')
      marks.get(key)!.push(mark(seat))
    }
  }
  const last = rounds[rounds.length - 1]?.seats.map(seatKey).filter((k): k is string => !!k) ?? []
  const keys = [...new Set([...last, ...order])]
  const runs = keys.map((key) => `${names.get(key)} ${shortRun(marks.get(key)!)}`)
  const nameless = rounds.flatMap((r) => r.seats.filter((s) => !seatKey(s) && s.state === 'scored').map((s) => s.score))
  return [...runs, ...(nameless.length ? [`score ${nameless.join(' → ')}`] : [])].join(', ')
}

const mean = (values: readonly number[]): number | null => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)
const median = (values: readonly number[]): number | null => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const scoresOf = (seats: readonly SummarySeat[]): number[] => seats.flatMap((s) => (s.state === 'scored' && s.score !== undefined ? [s.score] : []))

/** The period in one sentence's numbers. Averages are over the reviews that are over. */
export type PeriodSums = { reviews: number; rounds: number | null; tookMs: number | null; passedFirst: number; atCap: number }

export function periodSums(reviews: readonly ReviewDetail[], now: number): PeriodSums {
  const over = reviews.filter((r) => !reviewLive(r))
  return {
    reviews: reviews.length,
    rounds: mean(over.map((r) => r.round)),
    tookMs: mean(over.map((r) => tookOf(r, now))),
    passedFirst: reviews.filter((r) => r.state === 'passed' && r.round === 1).length,
    atCap: reviews.filter(atCap).length
  }
}

/** One row of the kind table. `firstScore` is the mean of every score heard in a first round. */
export type KindRow = { kind: string; reviews: number; firstScore: number | null; roundsToPass: number | null; tookMs: number | null }

export function byKind(reviews: readonly ReviewDetail[], now: number): KindRow[] {
  const groups = new Map<string, ReviewDetail[]>()
  for (const review of reviews) groups.set(kindOf(review), [...(groups.get(kindOf(review)) ?? []), review])
  return [...groups]
    .map(([kind, list]) => ({
      kind,
      reviews: list.length,
      firstScore: mean(list.flatMap((r) => scoresOf(r.rounds[0]?.seats ?? []))),
      roundsToPass: mean(list.filter((r) => r.state === 'passed').map((r) => r.round)),
      tookMs: median(list.filter((r) => !reviewLive(r)).map((r) => tookOf(r, now)))
    }))
    .sort((a, b) => b.reviews - a.reviews || a.kind.localeCompare(b.kind))
}

/**
 * One reviewer over the period: in how many reviews it sat, its mean score in first rounds and in each review's
 * last round it scored, how long its rounds took to read, how often it was skipped, and its mean score each week,
 * oldest first (null for a week with none heard). A week counts each review once, by the score the reviewer gave in
 * that review's last round it scored, in the week of that round, so a review's later rounds never weigh more.
 */
export type ReviewerRow = {
  key: string
  label: string
  model: string | null
  reviews: number
  firstScore: number | null
  lastScore: number | null
  readMs: number | null
  skipped: number
  weeks: (number | null)[]
}

export function byReviewer(reviews: readonly ReviewDetail[], from: number, now: number): ReviewerRow[] {
  const weeks = Math.max(1, Math.ceil((now - from) / WEEK))
  type Acc = { label: string; model: string | null; reviews: Set<string>; first: number[]; last: number[]; reads: number[]; skipped: number; weeks: number[][] }
  const rows = new Map<string, Acc>()
  for (const review of reviews) {
    const lastScore = new Map<string, { score: number; at: number }>()
    for (const round of review.rounds) {
      for (const seat of round.seats) {
        const key = seatKey(seat)
        if (!key) continue
        let acc = rows.get(key)
        if (!acc) {
          acc = { label: seat.label ?? seatLabel(seat.model) ?? 'Reviewer', model: seat.model ?? null, reviews: new Set(), first: [], last: [], reads: [], skipped: 0, weeks: Array.from({ length: weeks }, () => []) }
          rows.set(key, acc)
        }
        acc.reviews.add(review.id)
        if (seat.state === 'skipped') acc.skipped++
        if (round.readMs !== null && seat.state === 'scored') acc.reads.push(round.readMs)
        if (seat.state !== 'scored' || seat.score === undefined) continue
        if (round.n === 1) acc.first.push(seat.score)
        lastScore.set(key, { score: seat.score, at: round.beganAt })
      }
    }
    for (const [key, { score, at }] of lastScore) {
      const acc = rows.get(key)!
      acc.last.push(score)
      const week = Math.floor((at - from) / WEEK)
      if (week >= 0 && week < weeks) acc.weeks[week].push(score)
    }
  }
  return [...rows]
    .map(([key, acc]) => ({
      key,
      label: acc.label,
      model: acc.model,
      reviews: acc.reviews.size,
      firstScore: mean(acc.first),
      lastScore: mean(acc.last),
      readMs: median(acc.reads),
      skipped: acc.skipped,
      weeks: acc.weeks.map(mean)
    }))
    .sort((a, b) => b.reviews - a.reviews || a.label.localeCompare(b.label))
}

/** One builder model: how many of its builds were reviewed, their first scores, and the rounds they took to pass. */
export type BuilderRow = { model: string; provider: string; reviews: number; firstScore: number | null; roundsToPass: number | null }

export function byBuilder(reviews: readonly ReviewDetail[]): BuilderRow[] {
  const groups = new Map<string, { provider: string; list: ReviewDetail[] }>()
  for (const review of reviews) {
    if (!review.builder) continue
    const group = groups.get(review.builder.model) ?? { provider: review.builder.provider, list: [] }
    group.list.push(review)
    groups.set(review.builder.model, group)
  }
  return [...groups]
    .map(([model, { provider, list }]) => ({
      model,
      provider,
      reviews: list.length,
      firstScore: mean(list.flatMap((r) => scoresOf(r.rounds[0]?.seats ?? []))),
      roundsToPass: mean(list.filter((r) => r.state === 'passed').map((r) => r.round))
    }))
    .sort((a, b) => b.reviews - a.reviews || a.model.localeCompare(b.model))
}

/** The reviews that count in a period: those that began in it, or are still open. */
export const inPeriod = <T extends Pick<ReviewDetail, 'rounds' | 'since' | 'state'>>(reviews: readonly T[], from: number): T[] =>
  reviews.filter((r) => reviewLive(r) || beganOf(r) >= from)

/** A figure to one place, "no score" where none was heard. */
export const scoreFigure = (value: number | null): string => (value === null ? 'no score' : (Math.round(value * 10) / 10).toFixed(1))

const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`
/** A mean as words: "2", "1.5". */
const figure = (n: number): string => (Number.isInteger(Math.round(n * 10) / 10) ? String(Math.round(n)) : (Math.round(n * 10) / 10).toFixed(1))

/**
 * The period in one sentence: "49 reviews, 2 rounds and 46 min each on average, 14 passed in round one, 1 ended
 * at the cap". A part with nothing to say is left out.
 */
export function periodWords(sums: PeriodSums, duration: (minutes: number) => string): string {
  if (!sums.reviews) return 'No reviews'
  const parts = [many(sums.reviews, 'review')]
  if (sums.rounds !== null && sums.tookMs !== null) {
    const rounds = figure(sums.rounds)
    parts.push(`${rounds} ${rounds === '1' ? 'round' : 'rounds'} and ${duration(Math.max(1, Math.round(sums.tookMs / 60_000)))} each on average`)
  }
  if (sums.passedFirst) parts.push(`${sums.passedFirst} passed in round one`)
  if (sums.atCap) parts.push(`${sums.atCap} ended at the cap`)
  return parts.join(', ')
}

/** A row's rounds: an open review's round against its usual count ("Round 2 of about 3"), else how many it took. */
export function roundsWords(review: Pick<ReviewDetail, 'state' | 'round'>, usual?: number | null): string {
  if (!reviewLive(review)) return many(review.round, 'round')
  const about = usual ? Math.max(1, Math.round(usual)) : null
  if (!about) return `Round ${review.round}`
  return review.round <= about ? `Round ${review.round} of about ${about}` : `Round ${review.round}, usually ${about}`
}
