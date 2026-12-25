import { etaClockless } from './words'
import { ReportReviewSchema, type ReportReview, type Review, type ReviewFinding, type ReviewSeat, type WorkKind } from '@shared/contract-reviews'
import type { Recipe } from '@shared/reviewRecipe'

/*
 * A reviewer's report as the host takes it (docs/agents/reviews.md "Who
 * writes a row"): one call of `report_review` a round, in a fixed shape the
 * host stores field for field. Nothing is read from a reviewer's prose. And
 * what goes back to the thread: a short list built by the host with no model.
 */

/**
 * A reviewer's words as the builder reads them: quoted data on one line. Angle brackets become their look-alikes, so
 * no tag of the host's (`<review-report>`, `<user-steer>`) can form in them, and every run of space or line break is
 * one space. `lines`: keep line breaks (a finding's body, read alone).
 */
export function quoted(text: string, lines = false): string {
  const plain = text.replace(/</g, '‹').replace(/>/g, '›').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
  return lines ? plain.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim() : plain.replace(/\s+/g, ' ').trim()
}

/** A finding's file, kept only when it is a path inside the repo: no leading slash or home, no `..`, plain characters. */
export function repoPath(file: string | undefined | null): string | null {
  if (!file) return null
  const f = file.trim().replace(/^\.\//, '')
  if (!f || f.length > 400 || /^[/~\\]/.test(f) || !/^[\w@+.\-][\w@+.\-/ ]*$/.test(f) || f.split('/').some((part) => part === '..')) return null
  return f
}

/** The report, or why it is refused. A scored recipe needs a score. */
export function checkReport(raw: unknown, recipe: Pick<Recipe, 'scored'>): { ok: true; report: ReportReview } | { ok: false; why: string } {
  const parsed = ReportReviewSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, why: `the report does not have the form report_review takes: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'report'}: ${i.message}`).join('; ')}` }
  if (recipe.scored && parsed.data.score === undefined) return { ok: false, why: 'this review is scored: give your score out of 10 as `score`' }
  return { ok: true, report: parsed.data }
}

/** The findings a seat reported, numbered on from the review's own: `M3`, `S2`. */
export function numberFindings(existing: readonly Pick<ReviewFinding, 'id'>[], report: ReportReview, round: number, seat: number): ReviewFinding[] {
  const next = { must: 0, should: 0 }
  for (const f of existing) {
    const m = /^([MS])(\d+)$/.exec(f.id)
    if (m) next[m[1] === 'M' ? 'must' : 'should'] = Math.max(next[m[1] === 'M' ? 'must' : 'should'], Number(m[2]))
  }
  return report.findings.map((f) => {
    const n = ++next[f.kind]
    return {
      id: `${f.kind === 'must' ? 'M' : 'S'}${n}`,
      kind: f.kind,
      title: f.title,
      body: f.body,
      fix: f.fix ?? null,
      file: repoPath(f.file),
      line: f.line ?? null,
      category: f.category ?? null,
      round,
      by: [seat],
      state: 'open',
      claim: null,
      closedRound: null,
      closedBy: null,
      why: null
    }
  })
}

/**
 * What a second look's `earlier` changes: an open finding a seat found fixed
 * is closed by that seat; one it raised itself it may withdraw; `open` and
 * ids it does not know change nothing. Answers the findings that changed.
 */
export function applyEarlier(findings: readonly ReviewFinding[], report: ReportReview, round: number, seat: number): ReviewFinding[] {
  const out: ReviewFinding[] = []
  for (const word of report.earlier ?? []) {
    const f = findings.find((x) => x.id === word.id && x.state === 'open' && x.round < round)
    if (!f || word.state === 'open') continue
    if (word.state === 'withdrawn' && !f.by.includes(seat)) continue
    out.push({ ...f, state: word.state, closedRound: round, closedBy: seat, why: word.note ?? null })
  }
  return out
}

/** One finding as the short list reads it: id, kind, place, claim and fix, under 300 characters. */
export const FINDING_LINE_MAX = 300
export function findingLine(f: Pick<ReviewFinding, 'id' | 'kind' | 'title' | 'fix' | 'file' | 'line'>): string {
  const file = repoPath(f.file)
  const place = file ? ` ${file}${f.line ? `:${f.line}` : ''}` : ''
  const line = `${f.id} ${f.kind.toUpperCase()}${place}: ${quoted(f.title)}${f.fix ? ` Fix: ${quoted(f.fix)}` : ''}`
  return line.length > FINDING_LINE_MAX ? `${line.slice(0, FINDING_LINE_MAX - 1)}…` : line
}

/** The open findings, MUST first, one line each. */
export function findingsList(findings: readonly ReviewFinding[]): string[] {
  return findings
    .filter((f) => f.state === 'open')
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'must' ? -1 : 1))
    .map(findingLine)
}

const WHY_WORDS: Record<NonNullable<ReviewSeat['why']>, string> = {
  limited: 'limited',
  'not-installed': 'not on this computer',
  'not-signed-in': 'not signed in on this computer',
  'not-approved': 'not approved in your rules',
  'not-fenced': 'cannot be held read-only for this thread',
  'his-skip': 'skipped by you',
  'timed-out': 'timed out',
  'no-report': 'ended without a report',
  stopped: 'stopped'
}

/** Why a seat did not score, in words: "limited until 3:10 PM". */
export function seatWhyWords(seat: Pick<ReviewSeat, 'why' | 'until'>, now: number): string {
  if (!seat.why) return 'did not score'
  const words = WHY_WORDS[seat.why]
  return seat.why === 'limited' && seat.until !== null ? `${words} until ${etaClockless(seat.until, now)}` : words
}

/** "Opus 9 and Astra 8". */
const named = (parts: string[]): string => (parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)

/** Rounds in a row a reviewer may start and give no score before an All-pass review ends on it. His Stop after sets
 *  the limit; this is only the floor that keeps such a review from saying "not yet" for ever. */
export const STUCK_ROUNDS = 3

/**
 * The reviewers that started and gave no score in each of the last `STUCK_ROUNDS` rounds, by name: on an All-pass
 * kind they hold every round back. Empty while fewer rounds have run, or while the kind passes on any that ran.
 */
export function stuckSeats(review: Pick<Review, 'rounds' | 'recipe'>): string[] {
  if (review.recipe.pass.ranAtLeast <= 1 || review.rounds.length < STUCK_ROUNDS) return []
  const last = review.rounds.slice(-STUCK_ROUNDS)
  return last[last.length - 1]!.seats
    .filter((s) => s.state === 'failed' && last.every((r) => r.seats.some((t) => t.seat === s.seat && t.state === 'failed')))
    .map((s) => s.label)
}

/** " of the plumbing review": whose round an answer tells of. Work of no kind has no name to give. */
export const ofKind = (kind: WorkKind): string => (kind === 'other' ? '' : ` of the ${kind} review`)

/** A round's result in a line and a list, for the thread and its report: who ran with their scores, who did not and why. */
export function roundResult(review: Pick<Review, 'id' | 'state' | 'until' | 'rounds' | 'findings' | 'recipe' | 'workKind'>, now: number): string {
  const of = ofKind(review.workKind)
  const round = review.rounds[review.rounds.length - 1]
  if (!round) return `Review ${review.id} has no round yet.`
  const ran = round.seats.filter((s) => s.state === 'scored')
  const didNot = round.seats.filter((s) => s.state === 'skipped' || s.state === 'failed')
  const scores = named(ran.map((s) => `${s.score !== null ? `${s.label} ${s.score}` : s.label}${s.fence === 'by-rule' ? ' (read-only by its own word)' : ''}`))
  const head =
    review.state === 'passed'
      ? `PASSED round ${round.n}${of} on ${scores}.`
      : review.state === 'waiting'
        ? `WAITING: no reviewer can run now${review.until !== null ? `; the review starts by itself at ${etaClockless(review.until, now)}` : ''}.`
        : review.state === 'stopped'
          ? `STOPPED in round ${round.n}${of}.`
          : round.verdict === 'none-ran'
            ? `NOT REVIEWED: no reviewer ran in round ${round.n}${of}.`
            : review.state === 'ended' && stuckSeats(review).length
              ? `ENDED after round ${round.n}${of}: ${named(stuckSeats(review))} gave no score in ${STUCK_ROUNDS} rounds running, and this kind passes only when all pass.`
              : `NOT YET, round ${round.n}${of}: ${scores || 'no score'}.`
  // A failed seat's line carries the host's own words on why (a failure's summary, a change too large), quoted.
  const skipped = didNot.map((s) => `${s.label} ${s.state === 'skipped' ? 'skipped' : 'failed'}: ${seatWhyWords(s, now)}${s.state === 'failed' && s.said ? ` (${quoted(s.said)})` : ''}.`)
  const list = findingsList(review.findings)
  const tail =
    review.state === 'fixing'
      ? list.length
        ? `Fix what you agree with, commit, and call review_request again for the second look; review_read {id, review: "${review.id}"} gives one finding in full.`
        : 'Commit your changes and call review_request again for the second look.'
      : review.state === 'ended' && list.length
        ? 'The review ended with these open.'
        : ''
  return [head, ...skipped, ...(list.length ? ['', ...list] : []), ...(tail ? ['', tail] : [])].join('\n')
}
