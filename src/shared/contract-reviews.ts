import { z } from 'zod'
import { ProviderIdSchema, ReasoningSchema } from './wireSchemas'
import { RecipeSchema } from './reviewRecipe'

/*
 * A review as the host keeps it (docs/agents/reviews.md): what is reviewed,
 * who asked, its recipe as it stood, its rounds, a seat per reviewer with its
 * exact score, the findings and the verdict. The host that runs the reviewed
 * thread keeps its reviews (src/main/server/reviews/store.ts). Every screen
 * reads these shapes: a row's line is `ReviewSummary`, a review's page is
 * `Review`. Nothing here is read from a thread's prose.
 */

const id = z.string().min(1).max(256)
const at = z.number().int().nonnegative()

/** What is reviewed. A branch is bound to a commit: a round judges `head` and nothing else. */
export const ReviewSubjectSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('branch'),
    /** The repo's folder on the host that keeps the review. */
    repo: z.string(),
    branch: z.string(),
    target: z.string(),
    /** The merge-base with the target when the review began. */
    base: z.string(),
    /** The commit the first round judged; each round names its own (`ReviewRound.head`). */
    head: z.string(),
    /** git's patch identity of base..head, so a clean rebase is known as the same change (slice 5 reads it). */
    patchId: z.string().nullable()
  }),
  z.object({ kind: z.literal('plan'), path: z.string(), hash: z.string() }),
  z.object({ kind: z.literal('document'), path: z.string(), hash: z.string() }),
  z.object({ kind: z.literal('pictures'), dir: z.string(), files: z.array(z.string()), hash: z.string() })
])
export type ReviewSubject = z.infer<typeof ReviewSubjectSchema>

/** Who started it: the reviewed thread, its master, his press, the host at hand-off, or a landing. */
export const REVIEW_ASKERS = ['thread', 'master', 'person', 'rest', 'merge'] as const
export const WORK_KINDS = ['screens', 'plumbing', 'security', 'plan', 'docs', 'other'] as const
export type WorkKind = (typeof WORK_KINDS)[number]

/**
 * Where a review stands. `reading`: a round's seats are at work. `fixing`: a
 * round ended not yet passed and the builder has the findings. `waiting`: no
 * seat can run; it starts by itself at `until`. `passed`, `ended` (closed
 * with findings left, or no seat can ever run) and `stopped` are final.
 */
export const REVIEW_STATES = ['reading', 'fixing', 'waiting', 'passed', 'ended', 'stopped'] as const
export type ReviewState = (typeof REVIEW_STATES)[number]
export const reviewOpen = (state: ReviewState): boolean => state === 'reading' || state === 'fixing' || state === 'waiting'

/** A seat in one round. `skipped` and `failed` never count as having run. */
export const SEAT_STATES = ['queued', 'reading', 'scored', 'skipped', 'failed'] as const
export type SeatState = (typeof SEAT_STATES)[number]

/**
 * Why a seat did not score. The engine's own skips: `limited` (no account
 * has room for the model; `until` is the reset when known), `not-installed`
 * (this computer does not run the model), `not-signed-in`, `not-approved`
 * (his rules do not approve the model), `not-fenced` (a reviewer the host
 * cannot fence, asked to read a thread that needs one). `his-skip` is his
 * press alone. `timed-out`, `no-report` (it ended without calling
 * `report_review`) and `stopped` are how a seat that began can end.
 */
export const SEAT_WHYS = ['limited', 'not-installed', 'not-signed-in', 'not-approved', 'not-fenced', 'his-skip', 'timed-out', 'no-report', 'stopped'] as const
export type SeatWhy = (typeof SEAT_WHYS)[number]

/** `fenced`: the harness denies it every write and every tool but its report. `by-rule`: read-only by instruction, in its own checkout with no keys. */
export const SEAT_FENCES = ['fenced', 'by-rule'] as const
export type SeatFence = (typeof SEAT_FENCES)[number]

export const ReviewSeatSchema = z.object({
  round: z.number().int().positive(),
  /** Its place in the recipe, from 0. */
  seat: z.number().int().nonnegative(),
  provider: ProviderIdSchema,
  model: z.string(),
  effort: ReasoningSchema,
  context1m: z.boolean(),
  /** The short name a sentence uses: "Opus". */
  label: z.string(),
  state: z.enum(SEAT_STATES),
  why: z.enum(SEAT_WHYS).nullable(),
  /** When a limited seat's model has room again, when known. */
  until: at.nullable(),
  fence: z.enum(SEAT_FENCES),
  /** The reviewer's own session, a child of the reviewed thread. */
  reviewerId: z.string().nullable(),
  /** Exactly what the reviewer reported, out of 10. */
  score: z.number().min(0).max(10).nullable(),
  passAt: z.number().min(0).max(10).nullable(),
  /** The reviewer's one line. */
  said: z.string().nullable(),
  checked: z.array(z.string()),
  unchecked: z.array(z.string()),
  beganAt: at.nullable(),
  endedAt: at.nullable(),
  tokensIn: z.number().int().nonnegative().nullable(),
  tokensOut: z.number().int().nonnegative().nullable()
})
export type ReviewSeat = z.infer<typeof ReviewSeatSchema>

export const ROUND_VERDICTS = ['pass', 'not-yet', 'none-ran'] as const

export const ReviewRoundSchema = z.object({
  n: z.number().int().positive(),
  /** The commit this round judged. */
  head: z.string(),
  beganAt: at,
  /** When the last seat answered. */
  readEndedAt: at.nullable(),
  /** When the builder said fixed (the second look, slice 3). */
  fixedAt: at.nullable(),
  /** Null while the round reads. */
  verdict: z.enum(ROUND_VERDICTS).nullable(),
  /** What the reviewers were handed: the diff's size, whether it was cut, and paths (never a picture's bytes). */
  given: z.object({ diffBytes: z.number().int().nonnegative(), cut: z.boolean(), pictures: z.array(z.string()), files: z.array(z.string()) }),
  seats: z.array(ReviewSeatSchema)
})
export type ReviewRound = z.infer<typeof ReviewRoundSchema>

export const FINDING_KINDS = ['must', 'should'] as const
export const FINDING_STATES = ['open', 'fixed', 'waived', 'withdrawn'] as const
/** What a reviewer may file a finding under; its own word passes too. */
export const FINDING_CATEGORIES = ['correctness', 'security', 'his-rule', 'look', 'words', 'tests', 'docs', 'speed', 'scope'] as const

export const ReviewFindingSchema = z.object({
  /** Stable within the review: `M1`, `S2`. */
  id: z.string(),
  kind: z.enum(FINDING_KINDS),
  title: z.string(),
  body: z.string(),
  /** What to do about it, in a line. */
  fix: z.string().nullable(),
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  category: z.string().nullable(),
  /** The round that raised it. */
  round: z.number().int().positive(),
  /** The seats that raised it. */
  by: z.array(z.number().int().nonnegative()),
  state: z.enum(FINDING_STATES),
  /** The builder's word on it (slice 3): never a state. */
  claim: z.object({ said: z.enum(['fixed', 'disputed']), note: z.string() }).nullable(),
  closedRound: z.number().int().positive().nullable(),
  /** A seat number, or `person` for his waive. */
  closedBy: z.union([z.number().int().nonnegative(), z.literal('person')]).nullable(),
  why: z.string().nullable()
})
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>

export const ReviewSchema = z.object({
  id,
  /** The thread reviewed. */
  sessionId: id,
  masterId: z.string().nullable(),
  projectId: z.string().nullable(),
  workspaceId: z.string().nullable(),
  linkId: z.string().nullable(),
  subject: ReviewSubjectSchema,
  askedBy: z.enum(REVIEW_ASKERS),
  askerId: z.string().nullable(),
  recipeId: z.string(),
  /** The recipe as it stood when the review began, with this review's skips laid on. */
  recipe: RecipeSchema,
  /** Seats he skipped for this review alone (his press; slice 4). */
  skips: z.array(z.number().int().nonnegative()),
  workKind: z.enum(WORK_KINDS),
  /** The model that built what is reviewed. */
  builder: z.object({ provider: z.string(), model: z.string(), effort: z.string().nullable() }),
  state: z.enum(REVIEW_STATES),
  /** While `waiting`: when a seat can run again, when known. */
  until: at.nullable(),
  /** The builder's hand-off words, passed to reviewers as the builder's and nothing more. */
  note: z.string().nullable(),
  createdAt: at,
  endedAt: at.nullable(),
  /** Read in from an old verdict file (slice 7). */
  imported: z.boolean(),
  rounds: z.array(ReviewRoundSchema),
  findings: z.array(ReviewFindingSchema)
})
export type Review = z.infer<typeof ReviewSchema>

/** What a row needs to say where a review stands, with no second fetch. */
/** A summary seat's state: a stored seat's, or `unheard` (slice 1, from the recorded rounds: the round ended and no
 *  score reached the record). */
export const SUMMARY_SEAT_STATES = [...SEAT_STATES, 'unheard'] as const

/**
 * What a row needs to say where a review stands, with no second fetch. Two sources answer it: the engine's own rows
 * (`source: 'review'`, `summaryOf`), exact; and slice 1's read of the recorded rounds (`source: 'rounds'`,
 * reviews/fromRounds.ts), where much is unknown, so every field it cannot know is optional or null there.
 */
export const ReviewSummarySchema = z.object({
  id,
  sessionId: id,
  /** Where this summary was read from. Absent means `review`. */
  source: z.enum(['review', 'rounds']).optional(),
  /** The recipe's name: "Council". */
  recipe: z.string(),
  state: z.enum(REVIEW_STATES),
  /** Who asked, when known. */
  by: z.enum(REVIEW_ASKERS).optional(),
  /** What a review that is not reading waits on: the master's word, or a limit's reset. */
  waitsOn: z.enum(['master', 'limit']).optional(),
  /** The newest round's number. */
  round: z.number().int().positive(),
  /** The usual count of rounds for this recipe, once the forecast knows it (slice 6). */
  usual: z.number().positive().optional(),
  /** A cap on rounds, when one is set. */
  cap: z.number().int().positive().optional(),
  /** The newest round's seats, in the recipe's order: what the big scores block draws, one per reviewer. */
  seats: z.array(
    z.object({
      /** Null: a score was recorded with no reviewer named (the recorded rounds alone). */
      label: z.string().nullable(),
      model: z.string().optional(),
      state: z.enum(SUMMARY_SEAT_STATES),
      score: z.number().optional(),
      /** The score this seat needs; absent when any score passes. */
      passAt: z.number().optional(),
      why: z.enum(SEAT_WHYS).optional(),
      until: at.optional(),
      /** When it began reading: a row shows how long a seat has read, so he or the master can stop a stuck one. */
      beganAt: at.optional()
    })
  ),
  /** Findings still open, by kind; absent where the record holds no kinds. */
  open: z.object({ must: z.number().int().nonnegative(), should: z.number().int().nonnegative() }).optional(),
  /** A count of findings with no kinds (the recorded rounds); null when none was recorded. */
  findings: z.number().int().nonnegative().nullable().optional(),
  /** The newest round's verdict; null or absent while it has none. */
  verdict: z.enum(ROUND_VERDICTS).nullable().optional(),
  /** When the review entered its present state. */
  since: at,
  /** While waiting: when it starts by itself. */
  until: at.optional()
})
export type ReviewSummary = z.infer<typeof ReviewSummarySchema>

/** A review as a row reads it. Pure: the host and a window holding the whole review agree. */
export function summaryOf(review: Review): ReviewSummary {
  const round = review.rounds[review.rounds.length - 1]
  const open = review.findings.filter((f) => f.state === 'open')
  const since = review.endedAt ?? (round ? (review.state === 'reading' ? round.beganAt : (round.readEndedAt ?? round.beganAt)) : review.createdAt)
  return {
    id: review.id,
    sessionId: review.sessionId,
    source: 'review',
    recipe: review.recipe.name,
    state: review.state,
    by: review.askedBy,
    ...(review.state === 'waiting' ? { waitsOn: 'limit' as const } : {}),
    ...(review.recipe.rounds !== null ? { cap: review.recipe.rounds } : {}),
    round: round?.n ?? 1,
    seats: (round?.seats ?? []).map((s) => ({
      label: s.label,
      model: s.model,
      state: s.state,
      ...(s.score !== null ? { score: s.score } : {}),
      ...(s.passAt !== null ? { passAt: s.passAt } : {}),
      ...(s.why ? { why: s.why } : {}),
      ...(s.until !== null ? { until: s.until } : {}),
      ...(s.beganAt !== null ? { beganAt: s.beganAt } : {})
    })),
    open: { must: open.filter((f) => f.kind === 'must').length, should: open.filter((f) => f.kind === 'should').length },
    ...(round?.verdict ? { verdict: round.verdict } : {}),
    since,
    ...(review.state === 'waiting' && review.until !== null ? { until: review.until } : {})
  }
}

// ── the tools ──────────────────────────────────────────────────────────

/** `review_request`: a thread asks for a review of its own branch. It names a recipe; it changes nothing in one. */
export const ReviewRequestSchema = z.object({
  recipe: z.string().max(80).optional(),
  kind: z.enum(WORK_KINDS).optional(),
  branch: z.string().max(400).optional(),
  note: z.string().max(8_000).optional(),
  /** A master asks for one of its batch's threads. */
  thread: z.string().max(256).optional(),
  cancel: z.boolean().optional()
})
export type ReviewRequest = z.infer<typeof ReviewRequestSchema>

export const REPORT_FINDINGS_MAX = 40

/** One finding as a reviewer reports it. */
export const ReportedFindingSchema = z.object({
  kind: z.enum(FINDING_KINDS),
  title: z.string().min(1).max(200),
  body: z.string().max(4_000),
  fix: z.string().max(600).optional(),
  file: z.string().max(400).optional(),
  line: z.number().int().positive().optional(),
  category: z.string().max(40).optional()
})
export type ReportedFinding = z.infer<typeof ReportedFindingSchema>

/** `report_review`: a reviewer's whole answer, once a round. The host stores these fields as they are. */
export const ReportReviewSchema = z.object({
  score: z.number().min(0).max(10).optional(),
  said: z.string().min(1).max(400),
  findings: z.array(ReportedFindingSchema).max(REPORT_FINDINGS_MAX),
  checked: z.array(z.string().max(300)).max(30).optional(),
  unchecked: z.array(z.string().max(300)).max(30).optional(),
  /** A second look: its word on each earlier finding still open. `withdrawn` only for a finding this seat raised. */
  earlier: z.array(z.object({ id: z.string().max(40), state: z.enum(['fixed', 'open', 'withdrawn']), note: z.string().max(600).optional() })).max(REPORT_FINDINGS_MAX).optional()
})
export type ReportReview = z.infer<typeof ReportReviewSchema>

/** `review_read`: one finding's full text, for the reviewed thread or its master. */
export const ReviewReadSchema = z.object({ id: z.string().min(1).max(40), review: z.string().max(256).optional() })

// ── what windows ask ───────────────────────────────────────────────────

export const REVIEW_SCOPES = ['thread', 'master', 'workspace', 'project', 'all'] as const
export const ReviewsListParamsSchema = z.object({
  scope: z.enum(REVIEW_SCOPES),
  /** The thread, master, workspace or project; none for `all`. */
  id: z.string().max(256).optional(),
  /** Open reviews alone. */
  open: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
  /** Push `reviews-changed` to this connection from now on. */
  watch: z.boolean().optional()
})
export type ReviewsListParams = z.infer<typeof ReviewsListParamsSchema>
export const ReviewsListSchema = z.object({ reviews: z.array(ReviewSummarySchema) })
export type ReviewsList = z.infer<typeof ReviewsListSchema>

/** Rows changed: a watcher fetches again. `sessionId` and `masterId` let a window skip what it does not show. */
export type ReviewsPush = { push: 'reviews-changed'; ids: string[]; sessionId?: string; masterId?: string }

export const ReviewsRequestSchemas = [
  z.object({ id: z.string(), method: z.literal('reviews.list'), params: ReviewsListParamsSchema }),
  z.object({ id: z.string(), method: z.literal('reviews.get'), params: z.object({ id }) }),
  // His press on one seat of one review (slice 4; reviews/engine.ts `skip`): it reads no more in this review, or again.
  z.object({ id: z.string(), method: z.literal('reviews.skip'), params: z.object({ id, seat: z.number().int().min(0).max(11), skip: z.boolean() }) }),
  // The app bridge's review_request, report_review and review_read (apptools.ts).
  z.object({ id: z.string(), method: z.literal('app.reviewRequest'), params: ReviewRequestSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.reportReview'), params: ReportReviewSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.reviewRead'), params: ReviewReadSchema.extend({ sessionId: z.string() }) })
] as const

/** The host feature word: a window asks a computer for reviews only when it says this. */
export const REVIEWS_FEATURE = 'reviews'
