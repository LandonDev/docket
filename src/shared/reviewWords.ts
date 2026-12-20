/**
 * Every sentence a screen says about a review, from its summary (contract-reviews.ts): the row's line on the
 * board, in the side column and on Overview, the line under a thread's name in the board's In review strip, and
 * the words of a round in the thread's panel. One place, so a row never words a review from a thread's own
 * status, and so the words say no more than the record holds: a score only where one was heard.
 */
import type { ReviewSummary } from './contract-reviews'
import type { ReviewAsker, ReviewRoundView as ReviewRound, ReviewSeatView as ReviewSeat, ReviewVerdict } from './contract-reviewView'
import { durationOf } from './work/duration'

/** A reviewer in a word, from its model's id, else from the family the record kept; null with neither. */
export function seatLabel(model?: string | null, family?: string | null): string | null {
  const name = `${model ?? ''} ${family ?? ''}`.toLowerCase()
  const known: [RegExp, string][] = [
    [/opus/, 'Opus'], [/fable/, 'Fable'], [/sonnet/, 'Sonnet'], [/haiku/, 'Haiku'], [/astra/, 'Astra'], [/\bsol\b|-sol\b/, 'Sol'],
    [/wonder|spark|ember|muse/, 'Muse'], [/neon|gemini/, 'Gemini'], [/grok/, 'Grok'], [/composer/, 'Composer'], [/gpt|codex/, 'GPT'], [/claude/, 'Claude']
  ]
  return known.find(([test]) => test.test(name))?.[1] ?? null
}

/** A review that a row speaks of now: reviewers are out, the thread fixes, or it waits. */
export const reviewLive = (review: Pick<ReviewSummary, 'state'>): boolean => review.state === 'reading' || review.state === 'fixing' || review.state === 'waiting'

const rounds = (n: number): string => (n === 1 ? '1 round' : `${n} rounds`)

/** How long a reading seat has read, " 12 min", where its start and the time now are known; "" otherwise. */
export const readFor = (seat: Pick<ReviewSeat, 'state' | 'beganAt'>, now?: number): string =>
  seat.state === 'reading' && seat.beganAt !== undefined && now !== undefined ? ` ${durationOf(Math.max(1, Math.round((now - seat.beganAt) / 60_000)))}` : ''

/** One seat: "Opus 8", "Astra reading", "Opus no score heard", "Gemini skipped, limited". */
function seatSays(seat: ReviewSeat, now?: number): string {
  const who = seat.label
  switch (seat.state) {
    case 'scored':
      return who ? `${who} ${seat.score}` : `score ${seat.score}`
    case 'reading':
      return `${who ?? 'a reviewer'} reading${readFor(seat, now)}`
    case 'queued':
      return who ? `${who} queued` : 'a reviewer queued'
    case 'skipped':
      return `${who ?? 'A reviewer'} skipped${seat.why === 'limited' ? ', limited' : ''}`
    case 'failed':
      return `${who ?? 'A reviewer'} gave no answer`
    default:
      return who ? `${who} no score heard` : 'no score heard'
  }
}

/**
 * A round's seats as one run of words. Seats that say the same are said once with their count ("2 Opus
 * reading"); one reviewer's several scores share its name ("Opus 9 and 8").
 */
export function seatsWords(seats: readonly ReviewSeat[], now?: number): string {
  const said: string[] = []
  const scores = new Map<string, number[]>()
  const counts = new Map<string, number>()
  for (const seat of seats) {
    if (seat.state === 'scored' && seat.label && seat.score !== undefined) {
      if (!scores.has(seat.label)) said.push(`score:${seat.label}`)
      scores.set(seat.label, [...(scores.get(seat.label) ?? []), seat.score])
      continue
    }
    const words = seatSays(seat, now)
    if (!counts.has(words)) said.push(words)
    counts.set(words, (counts.get(words) ?? 0) + 1)
  }
  return said
    .map((words) => {
      if (words.startsWith('score:')) {
        const label = words.slice(6)
        return `${label} ${scores.get(label)!.join(' and ')}`
      }
      const n = counts.get(words)!
      return n > 1 ? `${n} ${words}` : words
    })
    .join(', ')
}

/** The scores a round heard, as words; "" with none. */
const scoresWords = (seats: readonly ReviewSeat[]): string => seatsWords(seats.filter((seat) => seat.state === 'scored'))

/** What the round being fixed said, after "round N": " said not yet at Opus 6", ", no score heard". */
function sentBack(review: Pick<ReviewSummary, 'verdict' | 'seats'>): string {
  const scores = scoresWords(review.seats)
  if (review.verdict === 'not-yet') return ` said not yet${scores ? ` at ${scores}` : ''}`
  return scores ? ` at ${scores}` : ', no score heard'
}

const fixing = (findings: number | null): string => (findings ? `fixing ${findings === 1 ? '1 finding' : `${findings} findings`}` : 'fixing')

export type ReviewWordsOptions = {
  /** A narrow place (the side column): the lead is "Review 2" for "In review, round 2". */
  short?: boolean
  /** A time of day in his words, for a limit's end; without it the line names no time. */
  clock?: (at: number) => string
  /** The time now: a reading seat says how long it has read ("Opus reading 12 min"). */
  now?: number
}

/**
 * A row's one line: "In review, round 2: Opus 8, Astra reading", "In review, round 1 said not yet at Opus 6:
 * fixing 3 findings", "Waiting for its master's review, round 2", "Passed review in 2 rounds: Opus 9". It ends
 * without a full stop, as a status does (docs/DESIGN.md "Status vocabulary").
 */
export function reviewLine(review: ReviewSummary, options: ReviewWordsOptions = {}): string {
  const { short, clock, now } = options
  const n = review.round
  const lead = short ? `Review ${n}` : `In review, round ${n}`
  const seats = seatsWords(review.seats, now)
  switch (review.state) {
    case 'reading':
      return seats ? `${lead}: ${seats}` : `${lead}${review.by === 'master' ? ' by its master' : ''}`
    case 'fixing':
      return `${lead}${sentBack(review)}: ${fixing(review.findings ?? null)}`
    case 'waiting':
      if (review.waitsOn === 'limit') return `${lead} waits on a limit${review.until && clock ? ` until ${clock(review.until)}` : ''}`
      return short ? `${lead} waits for its master` : `Waiting for its master's review, round ${n}`
    case 'passed':
      return `${short ? `Passed review ${n}` : `Passed review in ${rounds(n)}`}${scoresWords(review.seats) ? `: ${scoresWords(review.seats)}` : ''}`
    case 'stopped':
      return `Review stopped after ${rounds(n)}${scoresWords(review.seats) ? ` at ${scoresWords(review.seats)}` : ''}`
    default:
      return `Review ended after ${rounds(n)}${scoresWords(review.seats) ? ` at ${scoresWords(review.seats)}` : ', no pass heard'}`
  }
}

/**
 * Where a review stands, under a thread's name in the board's strip, whose columns hold the seats: "Round 2,
 * reading", "Round 1 said not yet, fixing 3 findings", "Round 2, waiting for its master".
 */
export function reviewStands(review: ReviewSummary, clock?: (at: number) => string): string {
  const lead = `Round ${review.round}`
  switch (review.state) {
    case 'reading':
      return `${lead}, reading`
    case 'fixing':
      return `${lead}${review.verdict === 'not-yet' ? ' said not yet' : ''}, ${fixing(review.findings ?? null)}`
    case 'waiting':
      if (review.waitsOn === 'limit') return `${lead}, held by a limit${review.until && clock ? ` until ${clock(review.until)}` : ''}`
      return `${lead}, waiting for its master`
    case 'passed':
      return `Passed in ${rounds(review.round)}`
    case 'stopped':
      return `Stopped after ${rounds(review.round)}`
    default:
      return `Ended after ${rounds(review.round)}, no pass heard`
  }
}

/** What a round said, in the thread's panel. A round still read says nothing yet. */
export function verdictWords(verdict: ReviewVerdict | null, read: boolean): string {
  if (!read) return 'Reading'
  return verdict === 'pass' ? 'Passed' : verdict === 'not-yet' ? 'Not yet' : verdict === 'none-ran' ? 'No reviewer ran' : 'No verdict heard'
}

const RECIPE: Record<string, string> = { council: 'Council', 'sol-loop': 'Sol loop', merge: 'Review before merge' }
const WHO: Record<ReviewAsker, string> = { thread: 'its own reviewers', master: 'its master', person: 'you', rest: 'the host at hand-off', merge: 'the landing' }

/** Who read a round, said plainly: "Its master read it", "Read by its own reviewer", "Council by its master". */
export function roundKind(round: Pick<ReviewRound, 'recipe' | 'by'>): string {
  if (round.by === 'merge' || round.recipe === 'merge') return 'Review before merge'
  if (round.recipe === 'reviewer') return round.by === 'master' ? 'Its master read it' : round.by === 'thread' ? 'Read by its own reviewer' : `Read by ${WHO[round.by]}`
  const recipe = RECIPE[round.recipe] ?? round.recipe
  return round.by === 'thread' ? `Its own ${recipe.toLowerCase()}` : `${recipe} by ${WHO[round.by]}`
}

/** Each seat's name in the panel, numbered only where a name repeats ("Opus 1", "Opus 2"); "Reviewer" for none. */
export function seatNames(seats: readonly Pick<ReviewSeat, 'label'>[]): string[] {
  const names = seats.map((seat) => seat.label ?? 'Reviewer')
  const seen = new Map<string, number>()
  return names.map((name) => {
    if (names.filter((other) => other === name).length < 2) return name
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return `${name} ${n}`
  })
}

/** What a seat says under its figure, where "needs 9" stands for a score: its state, or nothing for a score. */
export function seatUnder(seat: ReviewSeat, clock?: (at: number) => string, now?: number): string {
  switch (seat.state) {
    case 'scored':
      return seat.passAt !== undefined && seat.passAt > 0 ? `needs ${seat.passAt}` : ''
    case 'reading':
      return `Reading${readFor(seat, now)}`
    case 'queued':
      return 'Queued'
    case 'skipped':
      return seat.why === 'limited' ? `Limited${seat.until && clock ? ` until ${clock(seat.until)}` : ''}` : 'Skipped'
    case 'failed':
      return 'No answer'
    default:
      return 'No score heard'
  }
}

/** A seat as a screen reader hears it, one phrase: "Opus, 9, needs 9", "Opus, no score heard". */
export function seatSpoken(seat: ReviewSeat, name: string, clock?: (at: number) => string, now?: number): string {
  const under = seatUnder(seat, clock, now)
  const needs = seat.state !== 'scored' && seat.passAt !== undefined && seat.passAt > 0 ? `needs ${seat.passAt}` : ''
  return [name, seat.state === 'scored' ? String(seat.score) : '', under ? under.charAt(0).toLowerCase() + under.slice(1) : '', needs].filter(Boolean).join(', ')
}
