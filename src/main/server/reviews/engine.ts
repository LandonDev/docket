import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { SessionMeta } from '@shared/events'
import { ReviewRequestSchema, ReviewReadSchema, reviewOpen, summaryOf, type Review, type ReviewFinding, type ReviewRequest, type ReviewSeat, type ReviewsListParams, type ReviewSummary, type WorkKind } from '@shared/contract-reviews'
import { fencedSession, sessionScopeOf } from '@shared/work/ids'
import { BUILT_IN_RECIPES, DEFAULT_RECIPE_ID, recipeNamed, recipeProblems, roundVerdict, seatLabel, type Recipe } from '@shared/reviewRecipe'
import { openedReposOf } from '@shared/openedRepos'
import { callHold, HELD_LONG } from '../callHold'
import { inPlainFolder, noBranchWords } from '../plainFolder'
import type { MergeBundle } from '../mergeBranch'
import type { SessionRegistry } from '../sessions'
import { givenOf, reviewBrief, REPORT_REVIEW_TOOL_NAME } from './brief'
import { seatCanRun, type CanRunDeps } from './canRun'
import { applyEarlier, checkReport, findingLine, numberFindings, ofKind, quoted, roundResult, stuckSeats } from './report'
import { setSeatCheck } from './seats'
import { REVIEW_KEEP_MS, type ReviewStore } from './store'

/*
 * The reviews engine (docs/agents/reviews.md). A thread asks with
 * `review_request`; the host builds each reviewer's brief, starts every seat
 * the recipe names side by side as a read-only child of the thread in one
 * checkout of the commit, skips and names a seat that cannot run, stores
 * each reviewer's `report_review` as it came, and gives the round its
 * verdict: it passes on the seats that ran. Only this file writes the rows.
 */

export const REVIEW_REQUEST_TOOL_NAME = 'review_request'
export const REVIEW_READ_TOOL_NAME = 'review_read'
/** The thread's first message is read from its first rows. */
const TASK_ROWS = 500
/** A timer can wait no longer than this; a later reset arms it again. */
const MAX_TIMER_MS = 2 ** 31 - 1
/** The failures that mean no sign-in works for the model here (shared/events.ts FailureKind). */
const SIGN_IN_FAILURES: ReadonlySet<string> = new Set(['account_unknown', 'oauth_expired', 'token_expired', 'key_invalid', 'model_not_on_plan'])
const TRIM_TIMER = '\0trim'
const TRIM_EVERY_MS = 24 * 60 * 60_000
/** A reviewer that ends without its report is asked once more. */
const NUDGE = `You ended without calling ${REPORT_REVIEW_TOOL_NAME}, so your review counts for nothing. Call ${REPORT_REVIEW_TOOL_NAME} once now with your score, your line and your findings (an empty list if the change is sound), then stop.`

type Git = {
  branchOf(cwd: string): Promise<string | null>
  defaultBranchOf(cwd: string): Promise<string | null>
  worktreeOf(cwd: string, branch: string): Promise<string | null>
  buildMergeBundle(cwd: string, branch: string, target: string): Promise<MergeBundle>
  treesDirOf(root: string, cwd: string): Promise<string>
  treeAt(cwd: string, dir: string, sha: string, modulesFrom?: string | null): Promise<void>
  dropTree(cwd: string, dir: string): Promise<void>
  /** The seat's material in its checkout (material.ts): the whole diff, the commits and the stat. Absent in tests. */
  material?(repo: string, dir: string, bundle: MergeBundle): Promise<void>
}

export interface ReviewsDeps {
  store: ReviewStore
  registry: Pick<SessionRegistry, 'create' | 'send' | 'get' | 'eventsRange' | 'interrupt' | 'onMeta' | 'getProject' | 'nextSteer' | 'deliverAgentReport'> &
    Partial<Pick<SessionRegistry, 'onRemoved' | 'repoFolderAt'>>
  /** Whether two fenced threads carry the very same job (work/scope.ts `sameJob`); absent: none do. */
  sameJob?: (a: SessionMeta, b: SessionMeta) => boolean
  git: Git
  /** The checks a seat must pass, for the thread reviewed (his rules are its workspace's). */
  canRun: CanRunDeps | ((thread: SessionMeta | undefined) => CanRunDeps)
  /** His recipes beside the built-in ones (slice 4); the built-in ones until then. */
  recipes?: () => readonly Recipe[]
  /** The recipe a thread's review runs (reviews/recipes.ts `bookForEngine`): the kind it named, else the one his book
   *  gives its batch, project, workspace and kind of work, with its batch's own review bar laid over; a string is a
   *  refusal in words. Absent: the named or first recipe as it stands. */
  runRecipe?: (thread: SessionMeta, kind: WorkKind, named: string | null) => Recipe | string
  /** Where each round's checkout goes: this instance's own. */
  treesRoot: string
  now?: () => number
  /** Rows changed: windows watching fetch again. */
  changed?: (p: { ids: string[]; sessionId?: string; masterId?: string }) => void
  /** A seat that ended on a limit: when the model is back (`opensRead`). */
  setTimer?: (fn: () => void, ms: number) => { cancel(): void }
}

/** What a round needs while it runs: its checkout, the reports awaited, and whoever waits for its end. */
interface Live {
  reviewId: string
  round: number
  tree: { repo: string; trees: string; dir: string } | null
  done: Promise<void>
  finish: () => void
  /** Calls of review_request waiting for this round now; at none, its end goes to the thread as a report. */
  waiters: number
  /** Threads that asked for another's review and whose call was let go at its harness's limit: told of its end too. */
  askers: Set<string>
  /** reviewer session id → the report's way in. */
  reports: Map<string, (raw: unknown) => string>
  stopped: boolean
  /** Started by a call that has yet to wait on it: that call answers the round, so no report goes out. */
  owedToCall: boolean
}

/** Why a thread may not ask for a review in this build, or null. */
export function requestRefusal(caller: Pick<SessionMeta, 'agentType'>, isSeat: boolean): string | null {
  return isSeat || caller.agentType === 'reviewer' ? `refused: a reviewer does not ask for reviews; call ${REPORT_REVIEW_TOOL_NAME} with your own.` : null
}

/** The thread a branch of its own names (work/links/rule.ts `linkBranch`: `tc/link-<id>`, or `tc/link-<id>-<link>` for a repo it opened). */
function threadOfBranch(branch: string, get: (id: string) => SessionMeta | null | undefined): SessionMeta | null {
  for (let id = /^tc\/link-([\w-]+)$/.exec(branch.trim())?.[1] ?? ''; id; id = id.slice(0, Math.max(id.lastIndexOf('-'), 0))) {
    const found = get(id)
    if (found) return found
  }
  return null
}

/** The kind of work a change is, by the paths it touches. */
export function workKindOf(files: readonly string[]): WorkKind {
  if (files.length === 0) return 'other'
  if (files.some((f) => f.startsWith('src/renderer/') || f.startsWith('ios/'))) return 'screens'
  if (files.every((f) => f.startsWith('docs/') || f.endsWith('.md'))) return 'docs'
  return 'plumbing'
}

/** The seats a second look asks: those not yet satisfied (below their mark, not scored, or with a finding still open), or all. */
export function seatsAgain(review: Pick<Review, 'recipe' | 'rounds' | 'findings'>): number[] {
  const last = review.rounds[review.rounds.length - 1]
  const all = review.recipe.seats.map((_, i) => i)
  if (!last || review.recipe.again.who === 'all') return all
  return all.filter((i) => {
    const s = last.seats.find((x) => x.seat === i)
    if (!s || s.state !== 'scored') return true
    if (s.passAt !== null && (s.score ?? -1) < s.passAt) return true
    return review.findings.some((f) => f.state === 'open' && f.by.includes(i))
  })
}

/** A seat's session id: `rv-<review>-<round>-<seat>-<attempt>`. */
export const SEAT_ID = /^rv-[0-9a-f]{12}-\d+-\d+-\d+$/
export const seatIdBase = (reviewId: string, round: number, seat: number): string => `rv-${reviewId.replace(/^rv_/, '')}-${round}-${seat}`
const attemptOf = (id: string): number => Number(/-(\d+)$/.exec(id)?.[1] ?? 0)
/** The first attempt's id from `from` on that no session holds. */
export function freeSeatId(registry: Pick<SessionRegistry, 'get'>, base: string, from = 1): string {
  for (let attempt = from; ; attempt++) if (!registry.get(`${base}-${attempt}`)) return `${base}-${attempt}`
}

export class Reviews {
  private readonly live = new Map<string, Live>()
  private readonly timers = new Map<string, { cancel(): void }>()
  private readonly seats = new Set<string>()
  /** review_request calls of one thread, one after the other (S6). */
  private readonly asking = new Map<string, Promise<void>>()
  private readonly now: () => number
  private readonly setTimer: NonNullable<ReviewsDeps['setTimer']>
  private closed = false

  constructor(private readonly deps: ReviewsDeps) {
    this.now = deps.now ?? Date.now
    this.setTimer =
      deps.setTimer ??
      ((fn, ms) => {
        const t = setTimeout(fn, Math.min(ms, MAX_TIMER_MS))
        t.unref?.()
        return { cancel: () => clearTimeout(t) }
      })
  }

  /** At boot: a round cut by a restart has no reviewers left; it closes on what was reported. A waiting review waits again. */
  boot(): void {
    this.trimNow()
    for (const review of this.deps.store.openAll()) {
      if (review.state === 'waiting') this.armWait(review)
      if (review.state !== 'reading') continue
      const round = review.rounds[review.rounds.length - 1]
      if (!round) continue
      // A restart is the host's, never a thread's: the seats it cut gave no report, and the round closes on the rest.
      for (const s of round.seats) if (s.state === 'reading' || s.state === 'queued') this.endSeat(review.id, s, { state: 'failed', why: 'no-report', said: 'the host restarted while it read' })
      this.closeRound(review.id, round.n)
    }
  }

  /** Rows of reviews that ended more than REVIEW_KEEP_MS ago go, now and once a day. */
  private trimNow(): void {
    if (this.closed) return
    this.deps.store.trim(this.now() - REVIEW_KEEP_MS)
    this.timers.get(TRIM_TIMER)?.cancel()
    this.timers.set(TRIM_TIMER, this.setTimer(() => this.trimNow(), TRIM_EVERY_MS))
  }

  /** Whether a session is a reviewer seat: it is offered `report_review` and nothing else. */
  isSeat(sessionId: string): boolean {
    // By its form too: a seat an earlier attempt took the place of stays fenced, whatever the rows say now.
    return this.seats.has(sessionId) || SEAT_ID.test(sessionId) || this.deps.store.seatOf(sessionId) !== null
  }

  private canRunFor(thread: SessionMeta | null | undefined): CanRunDeps {
    return typeof this.deps.canRun === 'function' ? this.deps.canRun(thread ?? undefined) : this.deps.canRun
  }

  recipes(): readonly Recipe[] {
    return this.deps.recipes?.() ?? BUILT_IN_RECIPES
  }

  get(id: string): Review | null {
    return this.deps.store.get(id)
  }

  list(params: ReviewsListParams): ReviewSummary[] {
    if (this.deps.store.listSummaries) return this.deps.store.listSummaries(params)
    return this.deps.store.list(params).map(summaryOf)
  }

  /** `review_request`: start a review of the caller's branch, start the next round, or say where one stands. */
  async request(caller: SessionMeta, raw: unknown, signal?: AbortSignal): Promise<string> {
    const parsed = ReviewRequestSchema.safeParse(raw ?? {})
    if (!parsed.success) return `refused: ${parsed.error.issues[0]?.message ?? 'bad arguments'}`
    const args = parsed.data
    const refused = requestRefusal(caller, this.isSeat(caller.id))
    if (refused) return refused
    let thread = caller
    // A master that names a batch thread's own branch means that thread: a job's threads each work on one of their own.
    const named = args.thread ?? (caller.isMaster && args.branch ? threadOfBranch(args.branch, (id) => this.deps.registry.get(id))?.id : undefined)
    if (named && named !== caller.id) {
      const child = this.deps.registry.get(named)
      if (!child || (child.masterId !== caller.id && child.parentId !== caller.id)) return `refused: ${named} is not a thread of yours to review.`
      const why = requestRefusal(child, this.isSeat(child.id))
      if (why) return why
      if (!this.mayRead(caller, child)) return `refused: ${named} is a job's thread, and a review of it is read inside that job; it asks for its own.`
      thread = child
    }
    // One call at a time per thread from here to its review's start: two at once make one review, never two.
    const before = this.asking.get(thread.id) ?? Promise.resolve()
    let release!: () => void
    const mine = new Promise<void>((r) => (release = r))
    const queue = before.then(() => mine)
    this.asking.set(thread.id, queue)
    await before
    let started: Awaited<ReturnType<Reviews['begin']>> | { joined: string } | { said: string }
    try {
      started = await this.startOrJoin(caller, thread, args)
    } finally {
      release()
      if (this.asking.get(thread.id) === queue) this.asking.delete(thread.id)
    }
    if (typeof started === 'string') return started
    if ('said' in started) return started.said
    if ('joined' in started) return this.attend(caller, thread, started.joined, signal, true)
    return this.attend(caller, thread, started, signal, false)
  }

  /** Under the thread's turn: stop, join, wait, or start a review or its next round. */
  private async startOrJoin(caller: SessionMeta, thread: SessionMeta, args: ReviewRequest): Promise<string | { reviewId: string; round: number; bundle: MergeBundle; repo: string } | { joined: string } | { said: string }> {
    // A kind of work is a review of its own, beside one of another kind; with none named, the newest open one is meant.
    const open = this.deps.store.openFor(thread.id, args.kind)
    if (args.cancel) {
      if (!open) return { said: 'Nothing to stop: this thread has no review open.' }
      this.stop(open.id)
      return { said: `Stopped review ${open.id}${ofKind(open.workKind)}. Nothing it found is lost; call ${REVIEW_REQUEST_TOOL_NAME} again for a fresh one.${this.othersOpen(open)}` }
    }
    // One review a thread: another branch of its (a second repo it opened) is not read as the one under review.
    const asked = args.branch?.trim()
    const any = open ?? this.deps.store.openFor(thread.id)
    if (any?.subject.kind === 'branch' && asked && asked !== any.subject.branch)
      return `refused: this thread's review of ${any.subject.branch} is still open. Finish it, or stop it with cancel: true, then ask for ${asked}.`
    if (open?.state === 'reading') return { joined: open.id }
    if (open?.state === 'waiting') return { said: this.resultOf(open) }
    return open?.state === 'fixing' ? this.again(thread, open, args) : this.begin(caller, thread, args)
  }

  /** `report_review`: a seat's whole answer, once a round, from its own reviewer session alone. */
  report(caller: Pick<SessionMeta, 'id'>, raw: unknown): string {
    const seat = this.deps.store.seatOf(caller.id)
    if (!seat) return `refused: ${REPORT_REVIEW_TOOL_NAME} is for a reviewer of a review the host runs.`
    const live = this.live.get(seat.reviewId)
    const take = live?.round === seat.round ? live.reports.get(caller.id) : undefined
    if (!take || seat.state !== 'reading') return 'refused: your report for this round is in, or the round is over. Stop now.'
    return take(raw)
  }

  /** `review_read`: one finding in full, for the reviewed thread or its master. */
  read(caller: SessionMeta, raw: unknown): string {
    const parsed = ReviewReadSchema.safeParse(raw ?? {})
    if (!parsed.success) return 'refused: give the finding\'s id, as `id` (M1, S2)'
    const review = parsed.data.review ? this.deps.store.get(parsed.data.review) : this.deps.store.newestFor(caller.id)
    const subject = review ? this.deps.registry.get(review.sessionId) : null
    const mine = review && (review.sessionId === caller.id || ((review.masterId === caller.id || subject?.parentId === caller.id) && this.mayRead(caller, subject)))
    if (!review || !mine) return 'refused: no review of yours by that id.'
    const f = review.findings.find((x) => x.id.toLowerCase() === parsed.data.id.toLowerCase())
    if (!f) return `No finding ${parsed.data.id} in review ${review.id}. It has: ${review.findings.map((x) => x.id).join(', ') || 'none'}.`
    const by = f.by.map((i) => review.rounds[0]?.seats.find((s) => s.seat === i)?.label ?? seatLabel(review.recipe.seats[i]?.model ?? '')).join(', ')
    return [findingLine(f), '', quoted(f.body, true), '', `Raised in round ${f.round} by ${by}. ${f.state === 'open' ? 'Open.' : `${f.state} in round ${f.closedRound}.`}${f.category ? ` (${f.category})` : ''}`].join('\n')
  }

  /**
   * His press on one seat of one review (`reviews.skip`): skipped, it reads no more in this review, and a reader at
   * work now stops and is named "skipped by you"; put back, it reads from the next round. One seat stays in. The
   * recipe itself is not changed. A refusal is said in words; null when it is done.
   */
  skip(reviewId: string, seat: number, skip: boolean): string | null {
    const review = this.deps.store.get(reviewId)
    if (!review) return 'refused: no such review'
    if (!reviewOpen(review.state)) return 'refused: this review is over'
    if (!review.recipe.seats[seat]) return `refused: ${review.recipe.name} has no seat ${seat + 1}`
    const skips = skip ? [...new Set([...review.skips, seat])].sort((a, b) => a - b) : review.skips.filter((i) => i !== seat)
    if (skips.length >= review.recipe.seats.length) return 'refused: a review needs one reviewer left in'
    this.deps.store.setReview(reviewId, { skips })
    const round = review.rounds[review.rounds.length - 1]
    const now = round?.seats.find((s) => s.seat === seat)
    if (skip && round && now && (now.state === 'reading' || now.state === 'queued')) {
      if (now.reviewerId) void this.deps.registry.interrupt(now.reviewerId).catch(() => {})
      this.endSeat(reviewId, now, { state: 'skipped', why: 'his-skip' })
      this.seatDone(reviewId, round.n)
    }
    this.tellChanged(reviewId)
    return null
  }

  /** Stop a review: its reviewers stop and it is over. */
  stop(reviewId: string): void {
    const review = this.deps.store.get(reviewId)
    if (!review || !reviewOpen(review.state)) return
    this.timers.get(reviewId)?.cancel()
    this.timers.delete(reviewId)
    const live = this.live.get(reviewId)
    if (live) live.stopped = true
    const round = review.rounds[review.rounds.length - 1]
    for (const s of round?.seats ?? []) {
      if (s.state !== 'reading' && s.state !== 'queued') continue
      if (s.reviewerId) void this.deps.registry.interrupt(s.reviewerId).catch(() => {})
      this.endSeat(reviewId, s, { state: 'failed', why: 'stopped' })
    }
    this.deps.store.setReview(reviewId, { state: 'stopped', endedAt: this.now() })
    this.tell(reviewId)
    live?.finish()
  }

  dispose(): void {
    this.closed = true
    for (const t of this.timers.values()) t.cancel()
    this.timers.clear()
  }

  /**
   * Whether a thread may read another's review: a review of a job's thread holds the job's words, so only the thread
   * itself and threads of the same job do (docs/agents/workspace-links.md "Reach between threads").
   */
  private mayRead(reader: SessionMeta, subject: SessionMeta | null | undefined): boolean {
    if (subject?.id === reader.id) return true
    return !!subject && (!fencedSession(subject) || (fencedSession(reader) && !!this.deps.sameJob?.(reader, subject)))
  }

  // ── starting ────────────────────────────────────────────────────────

  private async subjectOf(thread: SessionMeta, branchAsked: string | undefined): Promise<{ repo: string; bundle: MergeBundle } | string> {
    const asked = branchAsked?.trim()
    // A thread works on a private branch in each repo it opened to change (work/repoOpen.ts): the branch names which. With
    // none named it is the thread's own checkout, or the first it opened where its own folder is no repo.
    const work = sessionScopeOf(thread) === 'work'
    const writes = openedReposOf(thread).filter((r) => r.mode === 'write')
    const opened = writes.find((r) => r.branch === asked) ?? (work || inPlainFolder(thread.id) ? writes[0] : undefined)
    if (!opened && work) return 'refused: this thread has no repo open, so there is no branch to review. Open one with repo_open, or name a thread of yours in `thread`.'
    const project = !opened && thread.projectId ? this.deps.registry.getProject(thread.projectId) : null
    const repo = opened?.base ?? project?.cwd ?? thread.cwd
    const target = opened?.target ?? project?.branch ?? (await this.deps.git.defaultBranchOf(repo))
    const folder = target ? null : await this.deps.registry.repoFolderAt?.(repo)
    if (folder) return noBranchWords(folder, 'review')
    if (!target) return `refused: ${repo} has no project branch and no master or main to review against.`
    const own = await this.deps.git.branchOf(opened?.cwd ?? thread.cwd)
    // A thread's review is of its own branch: a thread on a branch of its own names no other. One that sits on the
    // project branch (it has none of its own) names the branch it built.
    if (asked && own && own !== target && asked !== own) return `refused: this thread works on ${own}; review_request reviews that branch, not ${asked}.`
    const branch = asked || own
    if (!branch) return `refused: ${thread.cwd} is not on a branch; pass \`branch\`.`
    try {
      const bundle = await this.deps.git.buildMergeBundle(repo, branch, target)
      if (bundle.empty) return `Nothing to review: ${branch} has no commits that ${target} lacks. Commit your work first.`
      return { repo, bundle }
    } catch (err) {
      return `refused: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  private async begin(caller: SessionMeta, thread: SessionMeta, args: ReviewRequest): Promise<string | { reviewId: string; round: number; bundle: MergeBundle; repo: string }> {
    const subject = await this.subjectOf(thread, args.branch)
    if (typeof subject === 'string') return subject
    const { bundle, repo } = subject
    const workKind = args.kind ?? workKindOf(bundle.files)
    const recipe = this.deps.runRecipe ? this.deps.runRecipe(thread, workKind, args.recipe ?? null) : recipeNamed(args.recipe ?? DEFAULT_RECIPE_ID, this.recipes())
    if (typeof recipe === 'string') return recipe
    if (!recipe) return `refused: no recipe named ${args.recipe}. Recipes here: ${this.recipes().map((r) => r.name).join(', ')}.`
    const problems = recipeProblems(recipe)
    if (problems.length) return `refused: the ${recipe.name} recipe cannot run: ${problems.join('; ')}.`
    const project = thread.projectId ? this.deps.registry.getProject(thread.projectId) : null
    const id = `rv_${randomBytes(6).toString('hex')}`
    this.deps.store.create({
      id,
      sessionId: thread.id,
      masterId: thread.masterId ?? null,
      projectId: thread.projectId ?? null,
      workspaceId: project?.workspaceId ?? thread.workspaceId ?? null,
      linkId: null,
      subject: { kind: 'branch', repo, branch: bundle.branch, target: bundle.target, base: bundle.base, head: bundle.head, patchId: null },
      askedBy: caller.id === thread.id ? 'thread' : 'master',
      askerId: caller.id,
      recipeId: recipe.id,
      recipe,
      skips: [],
      workKind,
      builder: { provider: thread.provider, model: thread.model, effort: thread.reasoning ?? null },
      state: 'reading',
      until: null,
      note: args.note?.slice(0, 4_000) ?? null,
      createdAt: this.now(),
      endedAt: null,
      imported: false
    })
    await this.startRound(id, 1, recipe.seats.map((_, i) => i), bundle, repo, true)
    return { reviewId: id, round: 1, bundle, repo }
  }

  /** The second look: the head moved, and the seats not yet satisfied read again. */
  private async again(thread: SessionMeta, review: Review, args: ReviewRequest): Promise<string | { reviewId: string; round: number; bundle: MergeBundle; repo: string }> {
    const last = review.rounds[review.rounds.length - 1]!
    const subject = await this.subjectOf(thread, args.branch ?? (review.subject.kind === 'branch' ? review.subject.branch : undefined))
    if (typeof subject === 'string') return subject
    if (subject.bundle.head === last.head) return `Nothing new since round ${last.n}${ofKind(review.workKind)} (${last.head.slice(0, 10)}): commit your fixes, then call ${REVIEW_REQUEST_TOOL_NAME} again.`
    if (review.recipe.rounds !== null && last.n >= review.recipe.rounds) {
      this.deps.store.setReview(review.id, { state: 'ended', endedAt: this.now() })
      this.tellChanged(review.id)
      return `The review ended at its cap of ${review.recipe.rounds} rounds.\n${this.resultOf({ ...review, state: 'ended' })}`
    }
    this.deps.store.setRound(review.id, last.n, { fixedAt: this.now() })
    this.deps.store.setReview(review.id, { state: 'reading', ...(args.note ? { note: args.note.slice(0, 4_000) } : {}) })
    await this.startRound(review.id, last.n + 1, seatsAgain(review), subject.bundle, subject.repo, true)
    return { reviewId: review.id, round: last.n + 1, bundle: subject.bundle, repo: subject.repo }
  }

  /** A round: each seat checked, the able ones started side by side in one checkout of the head, the rest skipped and named. */
  private async startRound(reviewId: string, n: number, seatIds: number[], bundle: MergeBundle, repo: string, fromCall: boolean): Promise<void> {
    let review = this.deps.store.get(reviewId)!
    const thread = this.deps.registry.get(review.sessionId)
    const needsFence = !!thread && fencedSession(thread)
    const now = this.now()
    // A round reads the commit it is bound to and no other: a moved head is a new round (`resume`).
    const stored = review.rounds.find((r) => r.n === n)
    if (stored && stored.head !== bundle.head) throw new Error(`round ${n} is bound to ${stored.head.slice(0, 10)}, not ${bundle.head.slice(0, 10)}`)
    if (!stored) this.deps.store.addRound(reviewId, { n, head: bundle.head, beganAt: now, readEndedAt: null, fixedAt: null, verdict: null, given: { ...givenOf(bundle), pictures: [], files: review.recipe.given.files } })
    else this.deps.store.setRound(reviewId, n, { beganAt: now })
    const able: { seat: ReviewSeat }[] = []
    for (const i of seatIds) {
      const r = review.recipe.seats[i]!
      const base: ReviewSeat = {
        round: n, seat: i, provider: r.provider, model: r.model, effort: r.effort, context1m: r.context1m, label: seatLabel(r.model), state: 'queued', why: null, until: null,
        fence: 'fenced', reviewerId: null, score: null, passAt: r.passAt, said: null, checked: [], unchecked: [], beganAt: null, endedAt: null, tokensIn: null, tokensOut: null
      }
      const check = review.skips.includes(i) ? ({ ok: false, why: 'his-skip', until: null, fence: base.fence } as const) : seatCanRun(this.canRunFor(thread), r.provider, r.model, needsFence)
      const seat = { ...base, fence: check.fence }
      if (!check.ok) this.deps.store.putSeat(reviewId, { ...seat, state: 'skipped', why: check.why, until: check.until, endedAt: now })
      else {
        this.deps.store.putSeat(reviewId, seat)
        able.push({ seat })
      }
    }
    let done!: () => void
    const live: Live = { reviewId, round: n, tree: null, done: new Promise<void>((r) => (done = r)), finish: () => done(), waiters: 0, askers: new Set(), reports: new Map(), stopped: false, owedToCall: fromCall }
    this.live.set(reviewId, live)
    this.tellChanged(reviewId)
    if (able.length === 0) return this.closeRound(reviewId, n)
    try {
      const trees = await this.deps.git.treesDirOf(this.deps.treesRoot, repo)
      const dir = join(trees, `review-${reviewId}-r${n}`)
      const modules = (await this.deps.git.worktreeOf(repo, bundle.branch)) ?? repo
      await this.deps.git.treeAt(repo, dir, bundle.head, modules)
      live.tree = { repo, trees, dir }
    } catch (err) {
      for (const { seat } of able) this.endSeat(reviewId, seat, { state: 'failed', why: 'no-report', said: `no checkout of ${bundle.head.slice(0, 10)} could be made: ${err instanceof Error ? err.message : String(err)}` })
      return this.closeRound(reviewId, n)
    }
    try {
      await this.deps.git.material?.(repo, live.tree.dir, bundle)
    } catch (err) {
      // The change could not be handed over whole (over 64 MB, material.ts): no seat reads half of it.
      for (const { seat } of able) this.endSeat(reviewId, seat, { state: 'failed', why: 'no-report', said: err instanceof Error ? err.message : String(err) })
      return this.closeRound(reviewId, n)
    }
    review = this.deps.store.get(reviewId)!
    const task = this.taskOf(review.sessionId)
    const open = review.findings.filter((f) => f.state === 'open')
    for (const { seat } of able) void this.runSeat(review, seat, live, reviewBrief({ recipe: review.recipe, kind: review.workKind, seat: review.recipe.seats[seat.seat]!, round: n, repo, branch: bundle.branch, target: bundle.target, base: bundle.base, head: bundle.head, commits: bundle.commits, files: bundle.files, diff: bundle.diff, task, note: review.note, open, byRule: seat.fence === 'by-rule' }))
  }

  /** One seat: its reviewer started, its report taken, or how it ended without one. */
  private async runSeat(review: Review, seat: ReviewSeat, run: Live, brief: string): Promise<void> {
    // Each start of a seat is its own session: a seat started again after a limit takes the next attempt's id.
    let reviewerId = freeSeatId(this.deps.registry, seatIdBase(review.id, seat.round, seat.seat))
    const thread = this.deps.registry.get(review.sessionId)
    // Known as a seat before its harness boots: the driver fences it and the tools offer it report_review alone.
    this.seats.add(reviewerId)
    this.deps.store.putSeat(review.id, { ...seat, reviewerId, state: 'reading', beganAt: this.now() })
    let reported!: (r: 'reported') => void
    const report = new Promise<'reported'>((r) => (reported = r))
    run.reports.set(reviewerId, (raw) => {
      const checked = checkReport(raw, review.recipe)
      if (!checked.ok) return `refused: ${checked.why}. Call ${REPORT_REVIEW_TOOL_NAME} again with the fixed report.`
      const now = this.deps.store.get(review.id)!
      const r = checked.report
      const raised = numberFindings(now.findings, r, seat.round, seat.seat)
      this.deps.store.addFindings(review.id, raised)
      for (const f of applyEarlier(now.findings, r, seat.round, seat.seat)) this.putFinding(review.id, f)
      this.endSeat(review.id, { ...seat, reviewerId }, { state: 'scored', score: r.score ?? null, said: r.said, checked: r.checked ?? [], unchecked: r.unchecked ?? [] })
      run.reports.delete(reviewerId)
      reported('reported')
      return `Recorded: ${r.score !== undefined ? `${r.score}/10, ` : ''}${raised.length} finding${raised.length === 1 ? '' : 's'}. Your review is done; stop now.`
    })
    try {
      // The thread reviewed, as it stands now: its reviewer never has more access than it.
      const live = this.deps.registry.get(review.sessionId)
      if (!live) throw new Error('the thread under review is gone')
      const create = (id: string) => this.deps.registry.create(
        {
          id,
          projectId: review.projectId,
          provider: seat.provider,
          model: seat.model,
          reasoning: seat.effort,
          context1m: seat.context1m,
          agentType: 'reviewer',
          // Never more than its thread: a reviewer at full access only where the thread is.
          permission: live.permission,
          title: `Review: ${seat.label} · ${review.subject.kind === 'branch' ? review.subject.branch : review.id} · round ${seat.round}`,
          parentId: review.sessionId
        },
        // A seat runs at the effort his recipe names: his lowest effort raises what threads start, never his own settings.
        { cwd: run.tree!.dir, hisPick: true }
      )
      for (let tries = 0; ; tries++) {
        try {
          await create(reviewerId)
          break
        } catch (err) {
          // Taken by a session the registry did not show (an archived one): the next attempt's id.
          if (tries > 20 || !/already taken/.test(err instanceof Error ? err.message : String(err))) throw err
          const next = freeSeatId(this.deps.registry, seatIdBase(review.id, seat.round, seat.seat), attemptOf(reviewerId) + 1)
          run.reports.set(next, run.reports.get(reviewerId)!)
          run.reports.delete(reviewerId)
          reviewerId = next
          this.seats.add(reviewerId)
          this.deps.store.putSeat(review.id, { ...seat, reviewerId, state: 'reading', beganAt: this.now() })
        }
      }
      // A job's thread is read inside the job's fence or not at all: the seat's own row says so before it hears a word.
      if (fencedSession(live) && !fencedSession(this.deps.registry.get(reviewerId) ?? {})) throw new Error("its reviewer was not made inside the job's fence")
      await this.deps.registry.send(reviewerId, brief)
    } catch (err) {
      run.reports.delete(reviewerId)
      this.endSeat(review.id, { ...seat, reviewerId }, { state: 'failed', why: 'no-report', said: `could not start: ${err instanceof Error ? err.message : String(err)}` })
      return this.seatDone(review.id, seat.round)
    }
    const minutes = review.recipe.seatMinutes
    let nudged = false
    for (;;) {
      let timer: { cancel(): void } | null = null
      const timeout = new Promise<'timeout'>((r) => {
        if (minutes !== null) timer = this.setTimer(() => r('timeout'), minutes * 60_000)
      })
      const outcome = await Promise.race([report, this.settled(reviewerId), timeout])
      ;(timer as { cancel(): void } | null)?.cancel()
      if (outcome === 'reported' || run.stopped || this.closed) break
      const meta = this.deps.registry.get(reviewerId)
      if (outcome === 'gone' || !meta) {
        this.endSeat(review.id, { ...seat, reviewerId }, { state: 'failed', why: 'stopped', said: 'its session left this host' })
        break
      }
      if (outcome === 'timeout') {
        void this.deps.registry.interrupt(reviewerId).catch(() => {})
        this.endSeat(review.id, { ...seat, reviewerId }, { state: 'failed', why: 'timed-out' })
        break
      }
      const failure = meta?.failure ?? null
      const kind = failure?.kind
      if (kind === 'rate_limited' || kind === 'quota') {
        this.endSeat(review.id, { ...seat, reviewerId }, { state: 'skipped', why: 'limited', until: this.canRunFor(thread).opensAt(seat.provider, seat.model) })
        break
      }
      // No sign-in that works for the model here: skipped and named, never asked again.
      if (kind && SIGN_IN_FAILURES.has(kind)) {
        this.endSeat(review.id, { ...seat, reviewerId }, { state: 'skipped', why: 'not-signed-in', said: failure?.summary ?? null })
        break
      }
      if (meta?.status === 'paused' || meta?.archived) {
        this.endSeat(review.id, { ...seat, reviewerId }, { state: 'failed', why: 'stopped' })
        break
      }
      // A turn that failed is no reviewer forgetting its report: asking again would fail the same way.
      if (failure) {
        this.endSeat(review.id, { ...seat, reviewerId }, { state: 'failed', why: 'no-report', said: failure.summary ?? kind ?? null })
        break
      }
      if (!nudged && meta && meta.status !== 'error') {
        nudged = true
        try {
          await this.deps.registry.send(reviewerId, NUDGE, { passing: true })
          continue
        } catch {
          /* falls to no-report */
        }
      }
      this.endSeat(review.id, { ...seat, reviewerId }, { state: 'failed', why: 'no-report' })
      break
    }
    run.reports.delete(reviewerId)
    this.seatDone(review.id, seat.round)
  }

  /** The reviewer's turn is over (idle, error, paused, archived): it may have reported in it. */
  private settled(reviewerId: string): Promise<'settled' | 'gone'> {
    const quiet = (s: string | undefined): boolean => s !== 'running' && s !== 'queued' && s !== 'starting'
    return new Promise((resolve) => {
      let off: () => void = () => {}
      let ran = false
      const look = (m: Pick<SessionMeta, 'status' | 'archived'> | null | undefined): void => {
        if (!m) return
        if (!quiet(m.status)) ran = true
        // Settled once it ran and came to rest, or it was archived before it began.
        if ((ran && quiet(m.status)) || m.archived) {
          off()
          resolve('settled')
        }
      }
      const offMeta = this.deps.registry.onMeta((m) => {
        if (m.id === reviewerId) look(this.deps.registry.get(reviewerId) ?? m)
      })
      // Removed, deleted or moved away: no meta comes for it again, so the round must not wait on it.
      const offRemoved = this.deps.registry.onRemoved?.((ids) => {
        if (!ids.includes(reviewerId)) return
        off()
        resolve('gone')
      })
      off = () => {
        offMeta()
        offRemoved?.()
      }
      look(this.deps.registry.get(reviewerId))
    })
  }

  // ── ending ──────────────────────────────────────────────────────────

  private endSeat(reviewId: string, seat: ReviewSeat, end: Partial<ReviewSeat>): void {
    const stored = this.deps.store.get(reviewId)?.rounds.find((r) => r.n === seat.round)?.seats.find((s) => s.seat === seat.seat) ?? seat
    // A seat ends once: a late settle never overwrites the report.
    if (stored.state === 'scored' || stored.state === 'skipped' || stored.state === 'failed') return
    this.deps.store.putSeat(reviewId, { ...stored, ...end, endedAt: this.now() })
    this.tellChanged(reviewId)
  }

  private putFinding(reviewId: string, f: ReviewFinding): void {
    this.deps.store.replaceFinding(reviewId, f)
  }

  private seatDone(reviewId: string, n: number): void {
    const review = this.deps.store.get(reviewId)
    const round = review?.rounds.find((r) => r.n === n)
    if (!review || !round || round.verdict !== null || review.state !== 'reading') return
    if (round.seats.some((s) => s.state === 'reading' || s.state === 'queued')) return
    this.closeRound(reviewId, n)
  }

  /** Every seat answered: the verdict, the review's state, the checkout gone, the thread told. */
  private closeRound(reviewId: string, n: number): void {
    const review = this.deps.store.get(reviewId)
    const round = review?.rounds.find((r) => r.n === n)
    if (!review || !round || round.verdict !== null) return
    const now = this.now()
    const openMusts = review.findings.filter((f) => f.state === 'open' && f.kind === 'must').length
    const ruled = roundVerdict(review.recipe, round.seats, openMusts)
    // A seat someone stopped mid-read (a Stop on the thread's tree reaches its reviewers too) never lets the rest pass.
    const verdict = ruled === 'pass' && round.seats.some((s) => s.why === 'stopped') ? 'not-yet' : ruled
    if (verdict === 'none-ran') {
      // No seat ran: wait for the soonest reset a limited seat named, or end when none will come back by itself.
      const resets = round.seats.flatMap((s) => (s.why === 'limited' && s.until !== null && s.until > now ? [s.until] : []))
      if (resets.length) {
        const until = Math.min(...resets)
        this.deps.store.setReview(reviewId, { state: 'waiting', until })
        this.armWait({ ...review, until })
        this.dropTree(reviewId)
        this.tell(reviewId)
        return
      }
    }
    this.deps.store.setRound(reviewId, n, { readEndedAt: now, verdict })
    const capped = review.recipe.rounds !== null && n >= review.recipe.rounds
    // All pass with a reviewer that never gives a score would say "not yet" for ever: three such rounds end it.
    const stuck = verdict === 'not-yet' && stuckSeats(this.deps.store.get(reviewId)!).length > 0
    const state = verdict === 'pass' ? 'passed' : verdict === 'none-ran' || capped || stuck ? 'ended' : 'fixing'
    this.deps.store.setReview(reviewId, { state, until: null, ...(state !== 'fixing' ? { endedAt: now } : {}) })
    this.dropTree(reviewId)
    this.tell(reviewId)
  }

  private dropTree(reviewId: string): void {
    const tree = this.live.get(reviewId)?.tree
    if (!tree) return
    this.live.get(reviewId)!.tree = null
    void this.deps.git.dropTree(tree.repo, tree.dir).catch(() => {})
  }

  /** A waiting review starts again by itself at its reset. */
  private armWait(review: Pick<Review, 'id' | 'until'>): void {
    this.timers.get(review.id)?.cancel()
    if (review.until === null) return
    const ms = Math.max(0, review.until - this.now())
    this.timers.set(
      review.id,
      this.setTimer(() => {
        this.timers.delete(review.id)
        if (this.closed) return
        const now = this.deps.store.get(review.id)
        if (now?.state !== 'waiting') return
        if (now.until !== null && now.until > this.now()) return this.armWait(now)
        void this.resume(now)
      }, ms)
    )
  }

  private async resume(review: Review): Promise<void> {
    const thread = this.deps.registry.get(review.sessionId)
    const last = review.rounds[review.rounds.length - 1]
    if (!thread || !last) return
    const subject = await this.subjectOf(thread, review.subject.kind === 'branch' ? review.subject.branch : undefined)
    if (typeof subject === 'string') {
      this.deps.store.setReview(review.id, { state: 'ended', endedAt: this.now() })
      return this.tell(review.id)
    }
    this.deps.store.setReview(review.id, { state: 'reading', until: null })
    if (subject.bundle.head === last.head) {
      // The same commit: the round's seats that have not scored read it now.
      const seats = last.seats.filter((s) => s.state !== 'scored').map((s) => s.seat)
      return this.startRound(review.id, last.n, seats.length ? seats : review.recipe.seats.map((_, i) => i), subject.bundle, subject.repo, false)
    }
    // The branch moved while it waited: that round ends unread, and a new round reads the new commit.
    this.deps.store.setRound(review.id, last.n, { readEndedAt: this.now(), verdict: 'none-ran' })
    await this.startRound(review.id, last.n + 1, seatsAgain(review), subject.bundle, subject.repo, false)
  }

  // ── telling ─────────────────────────────────────────────────────────

  private tellChanged(reviewId: string): void {
    const review = this.deps.store.get(reviewId)
    if (review) this.deps.changed?.({ ids: [reviewId], sessionId: review.sessionId, ...(review.masterId ? { masterId: review.masterId } : {}) })
  }

  /** A round is over: a waiting call answers it; with none, the thread gets it as a report. */
  private tell(reviewId: string): void {
    this.tellChanged(reviewId)
    const live = this.live.get(reviewId)
    const review = this.deps.store.get(reviewId)
    if (!review) return
    if (!this.closed) for (const asker of live?.askers ?? []) this.reportTo(asker, review)
    if (live && (live.waiters > 0 || live.owedToCall)) return live.finish()
    live?.finish()
    if (this.closed) return
    this.reportTo(review.sessionId, review)
  }

  /** A round's result, with the thread's reviews of other kinds that are still open: one kind's pass is no other's. */
  private resultOf(review: Review): string {
    return `${roundResult(review, this.now())}${this.othersOpen(review)}`
  }

  private othersOpen(review: Pick<Review, 'id' | 'sessionId'>): string {
    const others = this.deps.store.openAll().filter((r) => r.sessionId === review.sessionId && r.id !== review.id)
    return others.map((r) => `\nThe ${r.workKind} review is still ${r.state === 'fixing' ? `open at round ${r.rounds.length}: call with kind "${r.workKind}" for its next look` : r.state}.`).join('')
  }

  private reportTo(sessionId: string, review: Review): void {
    this.deps.registry.deliverAgentReport(sessionId, {
      agentId: `review:${review.id}`,
      title: `Review ${review.recipe.name}`,
      status: review.state,
      settle: true,
      text: `<review-report id="${review.id}">\n${this.resultOf(review)}\n</review-report>`
    })
  }

  /** The call waits for the round; a steer or the turn's end lets it go, and the end comes as a report. */
  private async attend(caller: SessionMeta, thread: SessionMeta, started: string | { reviewId: string }, signal: AbortSignal | undefined, joined: boolean): Promise<string> {
    const reviewId = typeof started === 'string' ? started : started.reviewId
    const live = this.live.get(reviewId)
    const review = this.deps.store.get(reviewId)
    if (live) live.owedToCall = false
    if (!review) return 'refused: the review is gone.'
    if (!live || !reviewOpen(review.state) || review.state !== 'reading') return this.resultOf(review)
    live.waiters++
    live.askers.delete(caller.id)
    const steer = this.deps.registry.nextSteer(thread.id)
    // agy ends a call at its own limit: this one answers before that (callHold.ts).
    const hold = callHold(caller.provider)
    const aborted = new Promise<'let-go'>((r) => {
      if (signal?.aborted) r('let-go')
      signal?.addEventListener('abort', () => r('let-go'), { once: true })
    })
    try {
      const first = await Promise.race([live.done.then(() => 'done' as const), steer.promise.then(() => 'let-go' as const), aborted, hold.promise])
      if (first === 'done') return this.resultOf(this.deps.store.get(reviewId)!)
      if (first === HELD_LONG && caller.id !== thread.id) live.askers.add(caller.id)
      return this.letGo(reviewId, joined, first === HELD_LONG)
    } finally {
      live.waiters--
      steer.cancel()
      hold.cancel()
    }
  }

  private letGo(reviewId: string, joined: boolean, held: boolean): string {
    const review = this.deps.store.get(reviewId)!
    const round = review.rounds[review.rounds.length - 1]
    const now = this.now()
    const minutes = (from: number | null): string => (from === null ? '' : ` ${Math.max(0, Math.round((now - from) / 60_000))} min`)
    const seats = (round?.seats ?? []).map((s) => `${s.label} ${s.state === 'scored' ? s.score : s.state === 'reading' ? `reading${minutes(s.beganAt)}` : s.state}`).join(', ')
    return `NOT REVIEWED YET${joined ? ' (joined the review in flight)' : ''}: ${review.recipe.name} round ${round?.n ?? 1}${ofKind(review.workKind)}, ${seats}. The review goes on; its result comes to you as a <review-report>.${held ? ' End your turn now and it wakes you, or go on with other work; do not call again to wait.' : ''}`
  }

  private taskOf(sessionId: string): string {
    const rows = this.deps.registry.eventsRange(sessionId, 0, TASK_ROWS)
    const first = rows.find((r) => r.event.type === 'user-text')
    return first && first.event.type === 'user-text' ? first.event.text : ''
  }
}

let current: Reviews | null = null
export function setReviews(next: Reviews | null): void {
  current = next
  setSeatCheck(next ? (id) => next.isSeat(id) : null)
}
export function reviews(): Reviews | null {
  return current
}
