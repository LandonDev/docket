import type { ThreadType } from './domain'
import type { SessionStatus } from './events'
import { pickLabel, type RolePick, type RuleRole } from './standingRules'
import type { BatchStepSpec } from './contract-batch'
import { parseForward } from './forward'

/**
 * The run plan (docs/agents/run-plan.md): what a master means to start, kept by the master's host as one document
 * with a rev and a change log. The master proposes, revises and steers it with `plan_threads`; it begins as it is
 * filed, or once his own message reached the master where it waits for him; the host then starts each thread itself,
 * in the plan's order, when its round is released and everything it waits for is met (server/runPlan/runner.ts).
 *
 * This file is the plain shape and the pure rules. Nothing here reads a clock, a database or a socket: the host
 * gathers the facts (`PlanFacts`) and asks. The wire's zod is contract-runplan.ts.
 *
 * Three rules hold everything else up:
 * - **State is read, never stored.** The document keeps facts (who approved what, which session ran which thread);
 *   `planStateOf` and `threadStateOf` read the words from them, so no state can disagree with the rows.
 * - **He approves content, not a name.** An approval holds the hash of what he saw (`contentOf`). A thread starts
 *   only while its content still hashes to that, so a change by the master, or a recipe that moves its model, takes
 *   the approval away until he presses again.
 * - **One start per thread.** The host names the session's id in the document (`starting`) before it makes the
 *   session, and the session is made under that id. After a crash the id says which of the two happened.
 */

/** The first words of the error a press hears when the plan moved since the rev it names. */
export const PLAN_MOVED = 'moved:'

export const PLAN_THREADS_MAX = 200
export const PLAN_ROUNDS_MAX = 12
/** A brief's length in characters. It guards the wire and the database, not the work. */
export const PLAN_BRIEF_MAX = 24_000
export const PLAN_TITLE_MAX = 120
export const PLAN_AFTER_MAX = 16
export const PLAN_NOTE_MAX = 400

/** Who made a change: the master's tool, his own press, or the host by its rules. */
export type Who = 'master' | 'him' | 'host'

/** When a round begins: the round before has landed, is at rest, or he presses. The first round begins with Start. */
export type RoundBegins = 'landed' | 'rest' | 'press'

export interface PlanRound {
  id: string
  name?: string
  note?: string
  begins: RoundBegins
  /** set once, when the round is let go: by his press, or by the host when the round's rule is met */
  releasedAt?: number
  releasedBy?: Who
  /** held by its master: the round does not begin by its rule until the hold is taken off or it is started */
  holdAt?: number
}

/** The review a thread gets. `rules`: the batch's own bar. `own`: these scores. `none`: no review. */
export interface PlanReview {
  mode: 'none' | 'rules' | 'own'
  opus?: number
  sol?: number
  rounds?: number
  /** a review recipe by id, once reviews are a host object (plans/r7-reviews.md) */
  recipe?: string
  start?: 'rest' | 'asked'
}

/** A session that ran a plan thread. Several once it is started again (a lost computer, a limit). */
export interface PlanRun {
  sessionId: string
  /** the environment id of the computer it runs on */
  host: string
  at: number
  /** the model it ran on, as started */
  pick?: RolePick
  /** `host`: the runner started it. `master`: the master started it itself and it was tied by title. `him`: his own add. */
  by: Who
  tied?: 'title' | 'adopted'
}

export interface PlanBrief {
  /** sha256 of the host's copy of the text */
  sha: string
  chars: number
  by: Who
}

export interface PlanThread {
  id: string
  round: string
  title: string
  threadType: ThreadType
  /** a sub-master: it proposes its own plan on its own page */
  master?: true
  /** set only when it differs from the batch's recipe row */
  role?: RuleRole
  pick?: RolePick
  review?: PlanReview
  /** `any`, `mac`, `box` or an environment id; absent: the master's own computer */
  computer?: string
  needs?: string[]
  /** ids of plan threads it waits for: any number, any earlier or same round, any computer */
  after?: string[]
  /** what "met" means for `after`; absent: at rest */
  afterWhen?: 'rest' | 'landed'
  /** the master's estimate */
  minutes?: number
  /** a planning thread whose build starts when its plan completes */
  thenBuild?: true
  /** it draws or changes a screen */
  screen?: true
  projectId?: string
  /** a workspace across a link (docs/agents/workspace-links.md) */
  workspaceId?: string
  /** a Work master's linked task, as `app_start_thread {linkedTask}` takes it */
  linkedTask?: unknown
  planPath?: string
  seedThreadIds?: string[]
  context1m?: boolean
  brief: PlanBrief
  by: Who
  at: number
  /** the master changed it after he approved it: what moved, and the values he approved */
  changed?: { by: Who; at: number; fields: string[]; was: Record<string, unknown> }
  /** his consent to this content: `hash` is the content he saw (`contentOf`), `via` how he pressed */
  approved?: { hash: string; at: number; by: 'him' | 'host'; via?: string; /** the round he approved it in: it holds that round's place */ round?: string }
  dropped?: { by: Who; at: number }
  /** held by its master: it does not start until the hold is taken off */
  holdAt?: number
  /** the host's mark that a start is under way: the session's id, named before the session is made */
  starting?: { sessionId: string; host: string; at: number }
  /** a start the host could not make, and why; cleared by the next change to the thread or the next press */
  held?: { why: string; at: number }
  runs: PlanRun[]
}

/** The batch's end as a proposal: held on the plan only while it differs from the batch's row and waits for a press. */
export interface PlanEnd {
  steps: BatchStepSpec[]
  land?: string
  then?: string
  by: Who
  at: number
}

/**
 * A go given before the plan: his own message to the master carried "start what you plan" (a control on the send,
 * never his words). Only the host writes it, and only from a send it stamped as his own press (server/hisPress.ts).
 * It is one press made early: the master's next proposal is approved by it and the go is spent. His next message
 * without it takes it back, and it lapses after `PLAN_GO_MS`.
 */
/** How long a kept go is good for: a proposal later than this after it waits for his press as any other. */
export const PLAN_GO_MS = 60 * 60_000

/** A go his message carried counts only if that message reaches the master within this: a queued message older goes as a plain one. */
export const GO_QUEUE_MS = 60_000

/**
 * Whether a message of his may carry a go (his answer 10), read strictly: its first words, as he typed them, are
 * "just go", and nothing in it is someone else's words: no quoted line (`>`, as a draft the sister writes carries her
 * words), no forwarded block. The host refuses a go on any other text; the window never asks for one.
 */
export function goWords(text: string): boolean {
  // "just go" as the whole message, or as a sentence of its own ("just go.", "just go!", a line), or before a comma
  // clause ("just go, builds on Opus"); never "just go ahead", "just go over…", "just go back…".
  if (!/^just\s+go(?:[.!]*\s*$|[.!]+\s+\S|[.!]*[ \t]*\n|,\s*\S)/i.test(text.replace(/^\s+/, ''))) return false
  if (text.split('\n').some((line) => /^\s*>/.test(line))) return false
  return parseForward(text) === null && !/<forwarded-message[\s>]/i.test(text)
}

/** Whether a go still rides on his message as it lands on the master's record: within `GO_QUEUE_MS` of his send. */
export const goRides = (sentAt: number, landedAt: number): boolean => landedAt - sentAt <= GO_QUEUE_MS

/** What a go on other words hears: nothing is sent. */
export const GO_WORDS_REFUSAL = 'refused: a go is his own message whose first words are "just go", with nothing quoted or forwarded in it'

export interface PlanGo {
  at: number
  /** how he sent it: `window`, or the paired key's id */
  via: string
  /**
   * Whether the master's next proposal may spend it. True when his message started a turn. False when it came into
   * a turn already running: a proposal of that turn may have been written before the master read his words, so the
   * go is armed only once that turn ends with nothing proposed (server/runPlan/index.ts `rested`).
   */
  armed: boolean
}

export interface RunPlan {
  masterId: string
  /**
   * What he presses against. It goes up with every change to what the plan says or what he approved: the master's
   * proposal, his edit, his press, and the host's note that a recipe or review bar moved under it. The host's own
   * bookkeeping (a start, a held start, a round let go by its rule) does not move it.
   */
  rev: number
  /** goes up with every write, bookkeeping too: the change log's order, and what a window asks changes since */
  seq: number
  /** the digest of what the plan would start as things stood at the last write (`planDigest`, hashed by the host) */
  digest?: string
  /** the master's one line on why this shape */
  note?: string
  /** at most this many of the plan's threads live at once; absent: no bound */
  atOnce?: number
  /** if a model is out, use this one: approved with Start, acted on by a later slice */
  ifLimited?: RolePick
  end?: PlanEnd
  go?: PlanGo
  /** filed where a plan begins by itself (`beginItself`): what is added or changed is let go the same way. Absent on a plan that waits for his Start, one filed before plans began by themselves among them. */
  itself?: true
  /** when the master last changed what the plan says: his word counts for a plan that waits only when it came after */
  filedAt?: number
  /** the time of his message the master last began something on: one message begins what waited then, never what comes later */
  wordAt?: number
  /** the rev of his last change, and the rev the master last read: the master cannot write over an edit it has not read */
  hisRev?: number
  masterSaw?: number
  rounds: PlanRound[]
  threads: PlanThread[]
}

export const emptyPlan = (masterId: string): RunPlan => ({ masterId, rev: 0, seq: 0, rounds: [], threads: [] })

// ── What the host knows that the document does not ──────────────────────────────────────────────────────────────

/** Where a session that ran a plan thread stands now. */
export interface RunFact {
  /** `queued`: made, waiting for a slot. `running`: at work. `rest`: done, idle after a turn, or archived. `gone`: no such thread any more. */
  at: 'queued' | 'running' | 'rest' | 'gone'
  /** its work is one the batch lands (a build), and whether it has landed */
  lands?: boolean
  landed?: boolean
  /** a thread on another computer whose state is the last one heard: its computer is out of reach */
  stale?: boolean
  /** the thread as it stands: itself, or the one its work goes on in (moved, or started again elsewhere) */
  sessionId?: string
  /** the environment id of the computer it is on; `here` for the master's own */
  host?: string
  status?: SessionStatus
  title?: string
  archived?: boolean
}

/**
 * A thread of the master's batch that no row of the plan names: one the master started or adopted itself. Read from
 * the batch at every look and never written into the document, so it cannot be left behind.
 */
export interface JoinedThread {
  sessionId: string
  host: string
  title: string
  threadType: ThreadType
  master?: true
  pick: RolePick | null
  /** when it started, or absent where this host does not know */
  at?: number
  fact: RunFact
}

export interface PlanFacts {
  /** the state of a run's session, or undefined when the host knows nothing of it */
  run(run: Pick<PlanRun, 'sessionId' | 'host'>): RunFact | undefined
  /** the hash of a thread's content as it would start now (server: sha256 of `contentOf` with the resolved model) */
  hash(thread: PlanThread): string
  /** the batch has ended: its end steps ran, or the master was archived */
  ended?: boolean
  /** how a plan of this master begins now (server: work/scope.ts `planBegins`, his `askPlan`); absent: by his Start */
  begins?: 'now' | 'starter' | 'ask'
}

// ── Content: what an approval covers ────────────────────────────────────────────────────────────────────────────

const sorted = (list: readonly string[] | undefined): string[] => [...(list ?? [])].sort()

/** The batch's own review bar, as its standing rules give it (standingRules.ts `ReviewRule`). */
export interface ReviewBar {
  opus: number
  sol: number
  rounds: number
}

/** The review a thread gets as resolved: none, its own scores, or the batch's bar as it stands. */
export function resolvedReview(thread: Pick<PlanThread, 'review'>, bar: ReviewBar | null): PlanReview {
  const r = thread.review
  if (r?.mode === 'none') return { mode: 'none' }
  if (r?.mode === 'own') return r
  return { mode: 'rules', ...(bar ?? {}), ...(r?.recipe ? { recipe: r.recipe } : {}), ...(r?.start ? { start: r.start } : {}) }
}

/**
 * What an approval covers, as one canonical string: everything that decides what starts, where, on what, under
 * what review and when. `pick` is the model as resolved (the thread's own, else its role's recipe row) and `bar` the
 * batch's review bar, so a recipe or a bar changed under the plan moves a thread's content. The round's rule and
 * the round before it are part of when it starts, so they are part of the content too. The host hashes this
 * (sha256); nothing weaker, since a master writes the brief and could search a short hash for a twin.
 *
 * Not covered, and so the master's to change after his Start: the batch's tests rule and standing lines, and the
 * plan's proposed end (which waits for a press of its own).
 */
export function contentOf(plan: Pick<RunPlan, 'rounds'>, thread: PlanThread, pick: RolePick | null, bar: ReviewBar | null = null): string {
  const at = plan.rounds.findIndex((r) => r.id === thread.round)
  const round = plan.rounds[at]
  const review = resolvedReview(thread, bar)
  return JSON.stringify([
    thread.title,
    thread.threadType,
    !!thread.master,
    thread.role ?? null,
    pick ? [pick.provider ?? null, pick.model, pick.reasoning ?? null, !!pick.context1m] : null,
    [review.mode, review.opus ?? null, review.sol ?? null, review.rounds ?? null, review.recipe ?? null, review.start ?? null],
    thread.computer ?? null,
    sorted(thread.needs),
    sorted(thread.after),
    thread.afterWhen ?? 'rest',
    thread.round,
    round?.begins ?? null,
    at > 0 ? plan.rounds[at - 1].id : null,
    !!thread.thenBuild,
    thread.projectId ?? null,
    thread.workspaceId ?? null,
    thread.linkedTask ?? null,
    thread.planPath ?? null,
    sorted(thread.seedThreadIds),
    !!thread.context1m,
    thread.brief.sha
  ])
}

/**
 * Everything the plan would start, as things stand, in one canonical string: each thread not begun with its content
 * hash, the rounds, and the plan's own bounds. The host hashes it into `RunPlan.digest` at every write. A digest that
 * no longer matches means a recipe or a review bar moved under the plan with no write: the host then moves the rev
 * (`server/runPlan/runner.ts sync`), so a press that names the rev he read never approves what he did not see.
 */
export function planDigest(plan: RunPlan, hash: (thread: PlanThread) => string): string {
  return JSON.stringify([
    plan.threads.filter((t) => !t.dropped && !begun(t)).map((t) => [t.id, hash(t)]),
    plan.rounds.map((r) => [r.id, r.begins]),
    plan.atOnce ?? null,
    plan.ifLimited ?? null,
    plan.end ? [plan.end.steps, plan.end.land ?? null, plan.end.then ?? null] : null
  ])
}

/** The fields of a thread a change may set, and the names a `changed` mark uses for them. */
export const THREAD_FIELDS = [
  'title', 'threadType', 'master', 'role', 'pick', 'review', 'computer', 'needs', 'after', 'afterWhen', 'minutes',
  'thenBuild', 'screen', 'projectId', 'workspaceId', 'linkedTask', 'planPath', 'seedThreadIds', 'context1m', 'brief'
] as const
export type ThreadField = (typeof THREAD_FIELDS)[number]

/** A thread as a proposal or a change names it: the document's fields, with the brief already the host's copy. */
export type ThreadDraft = Partial<Pick<PlanThread, Exclude<ThreadField, 'brief'>>> & { brief?: Pick<PlanBrief, 'sha' | 'chars'> }

// ── Reading states ──────────────────────────────────────────────────────────────────────────────────────────────

export type PlanState = 'proposed' | 'edited' | 'started' | 'running' | 'done'

export type ThreadState =
  /** named, and he has not approved it */
  | 'proposed'
  /** approved, then changed by the master or by the recipe: it waits for his press again */
  | 'changed'
  /** approved, and waiting for its round, for the threads it names, or for room under `atOnce` */
  | 'waiting'
  /** approved and free to start: the host starts it at its next look */
  | 'due'
  /** the host is making its session */
  | 'starting'
  /** the host could not start it; `held.why` says why */
  | 'held'
  | 'queued'
  | 'running'
  | 'rest'
  | 'landed'
  | 'dropped'

const live = (thread: PlanThread): boolean => !thread.dropped
export const hasRun = (thread: PlanThread): boolean => thread.runs.length > 0
/** Begun: it has a session, or the host is making one. Nothing that has begun is edited or started again by the plan. */
export const begun = (thread: PlanThread): boolean => hasRun(thread) || !!thread.starting

/** Approved, and the approval still covers what would start. */
export const approvedNow = (thread: PlanThread, facts: Pick<PlanFacts, 'hash'>): boolean => !!thread.approved && thread.approved.hash === facts.hash(thread)

const lastRun = (thread: PlanThread): PlanRun | undefined => thread.runs[thread.runs.length - 1]

/** Where a thread that has run stands: its newest session's state. A session the host knows nothing of counts as running: it never frees what waits on it. */
function runState(thread: PlanThread, facts: PlanFacts): RunFact {
  const run = lastRun(thread)!
  return facts.run(run) ?? { at: 'running', stale: true }
}

const atRest = (fact: RunFact): boolean => fact.at === 'rest' || fact.at === 'gone'
/** Landed, for a thread that lands; at rest, for one that does not. */
const landedOrRest = (fact: RunFact): boolean => (fact.lands ? !!fact.landed : atRest(fact))

/** Whether what `thread` waits for is met by `other`. A dropped thread is nothing to wait for. */
function met(other: PlanThread, when: 'rest' | 'landed', facts: PlanFacts): boolean {
  if (other.dropped) return true
  if (!hasRun(other)) return false
  const fact = runState(other, facts)
  return when === 'landed' ? landedOrRest(fact) : atRest(fact)
}

/** The ids `thread` still waits for. An id that names no thread is never met: the proposal refuses one, so this is a document damaged by hand. */
export function unmetAfter(plan: RunPlan, thread: PlanThread, facts: PlanFacts): string[] {
  return (thread.after ?? []).filter((id) => {
    const other = plan.threads.find((t) => t.id === id)
    return !other || !met(other, thread.afterWhen ?? 'rest', facts)
  })
}

/** How many of the plan's threads hold a place under `atOnce`: being started, queued or at work. */
export function liveCount(plan: RunPlan, facts: PlanFacts): number {
  return plan.threads.filter((t) => live(t) && (t.starting && !hasRun(t) ? true : hasRun(t) && !atRest(runState(t, facts)))).length
}

/**
 * Whether a round's own rule is met: every thread of the round before that he approved has run and is at rest, and
 * under `landed` each one that lands has landed. A thread he never approved and that has not begun is not counted. The first round's rule is met by nothing: it begins with Start. A round before
 * that is not released, or holds a thread that has not begun, holds this one. `holding` names what does.
 */
/** A thread that holds the round after it until it has run: begun, or approved once and not dropped by him. One the
 *  host let go (`beginItself`) holds nothing once its master dropped it: he never approved it. */
export const holdsRound = (t: PlanThread): boolean => begun(t) || (!!t.approved && (!t.dropped || (t.dropped.by !== 'him' && t.approved.by === 'him')))

/** The round a thread holds for: the round he approved it in (`approved.round`), else the round it sits in. */
export const heldRound = (t: PlanThread): string => t.approved?.round ?? t.round

export function roundRule(plan: RunPlan, roundId: string, facts: PlanFacts): { met: boolean; holding: string[] } {
  const at = plan.rounds.findIndex((r) => r.id === roundId)
  const round = plan.rounds[at]
  if (!round || at <= 0) return { met: at === 0, holding: [] }
  const before = plan.rounds[at - 1]
  // A thread he never approved and that has not begun holds nothing: an addition waiting for his press must not stall
  // the round after. One he approved holds it, even once the master changed or dropped it: the master cannot free a
  // later round by changing an earlier one. He frees it: Start on the changed thread, or Start now on the round after.
  // Held by the round he approved a thread in, wherever it sits now: moving it never empties the round it held.
  const threads = plan.threads.filter((t) => (t.round === before.id || heldRound(t) === before.id) && holdsRound(t))
  const holding = threads.filter((t) => !hasRun(t) || !(round.begins === 'landed' ? landedOrRest(runState(t, facts)) : atRest(runState(t, facts)))).map((t) => t.id)
  return { met: !!before.releasedAt && holding.length === 0, holding }
}

/**
 * The rounds the host lets go now by their own rule: not yet released, not `press`, the rule met, and holding at
 * least one thread he approved. A round he has not approved never starts by its rule. In order, and one release
 * can free the next only at the next look (the round just released has not run).
 */
export function roundsToRelease(plan: RunPlan, facts: PlanFacts): string[] {
  const approvedIn = (roundId: string): boolean => plan.threads.some((t) => t.round === roundId && live(t) && approvedNow(t, facts))
  return plan.rounds
    .filter((round, at) => {
      if (round.releasedAt || round.holdAt || (at > 0 && round.begins === 'press') || !roundRule(plan, round.id, facts).met) return false
      if (approvedIn(round.id)) return true
      // A round none of whose threads he ever approved (only additions he has not seen, or nothing) is passed through
      // when a later round holds approved work: what he has not seen never strands what he has. A round holding a
      // thread he approved, then changed or dropped by the master, is not passed: it waits for him.
      return !plan.threads.some((t) => (t.round === round.id || heldRound(t) === round.id) && holdsRound(t)) && plan.rounds.slice(at + 1).some((r) => approvedIn(r.id))
    })
    .map((r) => r.id)
}

/** A hold on a round or a thread that has not begun, or the hold taken off. A held one starts only once it is off, or it is started by name. */
export function hold(plan: RunPlan, id: string, on: boolean, at: number): RunPlan {
  const thread = plan.threads.find((t) => t.id === id && !t.dropped)
  if (thread) {
    if (begun(thread)) refuse(`"${thread.title}" has started: there is nothing left to hold.`)
    if (!!thread.holdAt === on) return plan
    return { ...plan, threads: plan.threads.map((t) => (t.id !== id ? t : on ? { ...t, holdAt: at } : (({ holdAt: _h, ...rest }) => rest)(t))) }
  }
  const roundId = id
  const round = plan.rounds.find((r) => r.id === roundId) ?? refuse(`"${roundId}" names no round or thread of this plan.`)
  if (round.releasedAt) refuse(`round "${round.name ?? round.id}" has begun: there is nothing left to hold.`)
  if (!!round.holdAt === on) return plan
  return { ...plan, rounds: plan.rounds.map((r) => (r.id !== roundId ? r : on ? { ...r, holdAt: at } : (({ holdAt: _h, ...rest }) => rest)(r))) }
}

/** What waits for him on a plan, as one plain line: the host's Needs you and the card's folded line say the same. */
export interface WaitLine {
  title: string
  detail?: string
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const andJoin = (parts: string[]): string => (parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)

/** Whether a plan starts what is in it with no press of his: only what he pressed Start on himself still waits for him. */
export const startsItself = (plan: RunPlan, facts: Pick<PlanFacts, 'begins'>): boolean => !!plan.itself && !!facts.begins && facts.begins !== 'ask'

/** What waits for his word in a plan: the threads he has not said go to, and the rounds that begin on his word. */
export interface AsksHim {
  /** nothing of the plan has begun or been let go */
  whole: boolean
  added: PlanThread[]
  changed: PlanThread[]
  rounds: PlanRound[]
}

export function asksHim(plan: RunPlan, facts: PlanFacts): AsksHim {
  const threads = plan.threads.filter((t) => live(t) && !begun(t) && !t.held)
  const itself = startsItself(plan, facts)
  if (!plan.threads.some((t) => !!t.approved || begun(t))) return { whole: true, added: itself ? [] : threads, changed: [], rounds: [] }
  const dropped = new Set(plan.threads.filter((t) => t.dropped && t.dropped.by !== 'him' && holdsRound(t) && !begun(t)).map((t) => t.id))
  return {
    whole: false,
    added: itself ? [] : threads.filter((t) => !t.approved),
    changed: threads.filter((t) => t.approved && !approvedNow(t, facts) && !(itself && t.approved.by !== 'him')),
    rounds: plan.rounds.filter((r, at) => {
      if (at === 0 || r.releasedAt || r.holdAt || !plan.threads.some((t) => t.round === r.id && live(t) && approvedNow(t, facts))) return false
      const rule = roundRule(plan, r.id, facts)
      // On his word with its rule met, or held by a thread the master dropped after he said go to it.
      return (r.begins === 'press' && rule.met) || (rule.holding.length > 0 && rule.holding.every((id) => dropped.has(id)))
    })
  }
}

/**
 * The one line saying what waits for him, and what to do about it, or null when nothing does. A start the host could
 * not make comes first; then what waits for his word (`asksHim`). The plan has no button: he tells its master.
 */
export function waitLineOf(plan: RunPlan, facts: PlanFacts): WaitLine | null {
  const stuck = plan.threads.filter((t) => live(t) && !begun(t) && !!t.held)
  if (stuck.length) return { title: stuck.length === 1 ? 'Look at the run plan: a thread could not start' : `Look at the run plan: ${stuck.length} threads could not start`, detail: stuck[0].held!.why.slice(0, 80) }
  const { whole, added, changed, rounds } = asksHim(plan, facts)
  if (whole) return added.length ? { title: 'Tell the master to start its plan', detail: count(added.length, 'thread waits', 'threads wait') } : null
  const parts = [
    ...(added.length ? [count(added.length, 'added thread', 'added threads')] : []),
    ...(changed.length ? [count(changed.length, 'changed thread', 'changed threads')] : []),
    ...rounds.map((r) => roundName(plan, r))
  ]
  if (!parts.length) return null
  const names = [...added, ...changed].map((t) => t.title)
  return { title: `Tell the master to start ${andJoin(parts)}`, ...(names.length ? { detail: names.join(', ').slice(0, 80) } : {}) }
}

/**
 * Whether a message of his can be the word a waiting plan needs: his own typing, so nothing with a quoted line (`>`,
 * as every draft a tool writes for him carries) and no forwarded block. The host asks it of the stored row, beside
 * who wrote it (server/runPlan/word.ts).
 */
export const ownWords = (text: string): boolean =>
  !!text.trim() && !text.split('\n').some((line) => /^\s*>/.test(line)) && parseForward(text) === null && !/<forwarded-message[\s>]/i.test(text)

/**
 * A plan that will not move by itself: threads let go still wait, nothing of it is at work, and what they wait for is
 * a thread that ended without what the rule asks (a build that never landed, one that failed or stopped). The master
 * must start the round, or move or drop what waits. Null while anything can still move, or while it waits for him or
 * is held on purpose.
 */
export function stuckOn(plan: RunPlan, facts: PlanFacts): { waiting: PlanThread[]; on: PlanThread[] } | null {
  if (liveCount(plan, facts) > 0 || waitLineOf(plan, facts)) return null
  const waiting = plan.threads.filter((t) => live(t) && !begun(t) && !t.held && !t.holdAt && approvedNow(t, facts))
  if (!waiting.length || dueItems(plan, facts).length || roundsToRelease(plan, facts).length) return null
  const next = plan.rounds.find((r) => !r.releasedAt)
  if (next?.holdAt) return null
  const on = new Set([...(next ? roundRule(plan, next.id, facts).holding : []), ...waiting.flatMap((t) => unmetAfter(plan, t, facts))])
  const ended = plan.threads.filter((t) => on.has(t.id) && hasRun(t))
  return ended.length ? { waiting, on: ended } : null
}

/** A round as the wait line names it: its own name, else its place. */
const roundName = (plan: RunPlan, r: PlanRound): string => r.name ?? `round ${plan.rounds.indexOf(r) + 1}`

/** Why an approved thread is not starting yet. */
export interface Waits {
  /** it, or its round, is held by its master */
  held?: true
  round?: true
  after?: string[]
  atOnce?: true
}

export function waitsOf(plan: RunPlan, thread: PlanThread, facts: PlanFacts): Waits {
  const round = plan.rounds.find((r) => r.id === thread.round)
  const after = unmetAfter(plan, thread, facts)
  return { ...(thread.holdAt || (round?.holdAt && !round.releasedAt) ? { held: true as const } : {}), ...(round?.releasedAt ? {} : { round: true as const }), ...(after.length ? { after } : {}) }
}

/**
 * The threads the host may start now, in the plan's order: approved with the approval still covering the content,
 * the round released, every wait met, not begun, not held, not dropped, and under `atOnce` where it is set.
 */
export function dueItems(plan: RunPlan, facts: PlanFacts): string[] {
  let room = plan.atOnce === undefined ? Number.POSITIVE_INFINITY : Math.max(plan.atOnce - liveCount(plan, facts), 0)
  const order = new Map(plan.rounds.map((r, at) => [r.id, at]))
  const due: string[] = []
  const inOrder = plan.threads.map((t, at) => ({ t, at })).sort((a, b) => (order.get(a.t.round) ?? 0) - (order.get(b.t.round) ?? 0) || a.at - b.at)
  for (const { t } of inOrder) {
    if (room <= 0) break
    if (!live(t) || begun(t) || t.held || t.holdAt || !approvedNow(t, facts)) continue
    const waits = waitsOf(plan, t, facts)
    if (waits.round || waits.after) continue
    due.push(t.id)
    room--
  }
  return due
}

export function threadStateOf(plan: RunPlan, thread: PlanThread, facts: PlanFacts, due?: ReadonlySet<string>): ThreadState {
  if (thread.dropped) return 'dropped'
  if (hasRun(thread)) {
    const fact = runState(thread, facts)
    if (fact.lands && fact.landed) return 'landed'
    return fact.at === 'gone' ? 'rest' : fact.at
  }
  if (thread.starting) return 'starting'
  if (thread.held) return 'held'
  if (!thread.approved) return 'proposed'
  if (!approvedNow(thread, facts)) return 'changed'
  return (due ?? new Set(dueItems(plan, facts))).has(thread.id) ? 'due' : 'waiting'
}

/**
 * The plan's word. *proposed*: nothing approved. *edited*: nothing approved and his change is the newest.
 * *started*: something approved, nothing live. *running*: a thread is being started, queued or at work.
 * *done*: every thread ran to rest or was dropped, and the batch ended.
 */
export function planStateOf(plan: RunPlan, facts: PlanFacts): PlanState {
  const threads = plan.threads.filter(live)
  if (liveCount(plan, facts) > 0) return 'running'
  const any = threads.some((t) => !!t.approved || begun(t))
  if (!any) return (plan.hisRev ?? 0) > (plan.masterSaw ?? 0) ? 'edited' : 'proposed'
  if (facts.ended && threads.every((t) => hasRun(t))) return 'done'
  return 'started'
}

// ── Checks a proposal must pass ─────────────────────────────────────────────────────────────────────────────────

/** A loop of waits among the plan's threads: the titles round the loop, or null. */
export function afterLoop(threads: readonly Pick<PlanThread, 'id' | 'title' | 'after' | 'dropped'>[]): string[] | null {
  const byId = new Map(threads.filter((t) => !t.dropped).map((t) => [t.id, t]))
  const done = new Set<string>()
  const path: string[] = []
  const walk = (id: string): string[] | null => {
    if (done.has(id)) return null
    const at = path.indexOf(id)
    if (at >= 0) return path.slice(at)
    const t = byId.get(id)
    if (!t) return null
    path.push(id)
    for (const next of t.after ?? []) {
      const loop = walk(next)
      if (loop) return loop
    }
    path.pop()
    done.add(id)
    return null
  }
  for (const id of byId.keys()) {
    const loop = walk(id)
    if (loop) return loop.map((x) => byId.get(x)!.title)
  }
  return null
}

/** What is wrong with a plan's shape, in words a master can act on; null when it stands. */
export function planProblem(plan: RunPlan): string | null {
  const threads = plan.threads.filter(live)
  if (plan.rounds.length > PLAN_ROUNDS_MAX) return `at most ${PLAN_ROUNDS_MAX} rounds.`
  if (threads.length > PLAN_THREADS_MAX) return `at most ${PLAN_THREADS_MAX} planned threads.`
  if (new Set(plan.rounds.map((r) => r.id)).size !== plan.rounds.length) return 'two rounds share an id.'
  if (new Set(plan.threads.map((t) => t.id)).size !== plan.threads.length) return 'two threads share an id.'
  if (plan.atOnce !== undefined && (!Number.isInteger(plan.atOnce) || plan.atOnce < 1)) return 'atOnce is a whole number above 0.'
  const order = new Map(plan.rounds.map((r, at) => [r.id, at]))
  for (const t of threads) {
    if (!t.title) return 'every planned thread needs a title.'
    if (!order.has(t.round)) return `"${t.title}" names a round that is not in the plan.`
    if (!t.brief.sha) return `"${t.title}" has no brief: give it a brief or a briefPath.`
    if ((t.after?.length ?? 0) > PLAN_AFTER_MAX) return `"${t.title}" waits for more than ${PLAN_AFTER_MAX} threads.`
    for (const id of t.after ?? []) {
      const other = plan.threads.find((x) => x.id === id)
      if (!other) return `"${t.title}" waits for "${id}", which names no thread of this plan (use a thread's id as plan_threads answered it).`
      if (other.id === t.id) return `"${t.title}" waits for itself.`
      if ((order.get(other.round) ?? 0) > (order.get(t.round) ?? 0)) return `"${t.title}" waits for "${other.title}", which is in a later round: a round begins only once the round before is done, so neither would start.`
    }
  }
  const loop = afterLoop(plan.threads)
  if (loop) return `these threads wait for each other in a loop: ${loop.map((t) => `"${t}"`).join(' → ')}.`
  return null
}

// ── Changes ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * One change to a plan. The master sends these in `plan_threads {changes}`; his edits (`runPlan.edit`, a later
 * slice) are the same shapes. A thread's `brief` is already the host's copy here (store.ts copies the text first).
 */
export type PlanOp =
  /** A new thread, in `round` (default the last round; a plan with none gets its first), before the thread `before` or at the round's end. */
  | { op: 'add'; id: string; thread: ThreadDraft; round?: string; before?: string }
  | { op: 'drop'; id: string }
  /** `again`: said of this one thread by itself (`changes`), so one that could not start is tried once more as it stands */
  | { op: 'set'; id: string; fields: ThreadDraft; again?: true }
  /** To another round, or to another place in its own: before the thread `before`, or at the round's end. */
  | { op: 'move'; id: string; round?: string; before?: string }
  | { op: 'addRound'; id: string; name?: string; note?: string; begins?: RoundBegins; before?: string }
  | { op: 'setRound'; id: string; name?: string | null; note?: string | null; begins?: RoundBegins }
  /** An empty round only: its threads are moved or dropped first. */
  | { op: 'dropRound'; id: string }
  /** a round's or a thread's hold, on or off */
  | { op: 'hold' | 'release'; id: string }
  | { op: 'plan'; note?: string | null; atOnce?: number | null; ifLimited?: RolePick | null; end?: Omit<PlanEnd, 'by' | 'at'> | null }

export class PlanRefused extends Error {}

const refuse = (why: string): never => {
  throw new PlanRefused(why)
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The fields of `draft` that differ from the thread as it stands. */
function moved(thread: PlanThread, draft: ThreadDraft): ThreadField[] {
  return THREAD_FIELDS.filter((f) => {
    if (!(f in draft)) return false
    if (f === 'brief') return draft.brief!.sha !== thread.brief.sha
    return !same(draft[f], thread[f])
  })
}

function withFields(thread: PlanThread, draft: ThreadDraft, by: Who): PlanThread {
  const next: Record<string, unknown> = { ...thread }
  for (const f of THREAD_FIELDS) {
    if (!(f in draft)) continue
    if (f === 'brief') next.brief = { ...draft.brief!, by }
    // An absent, null, false or empty value clears the field: the document holds no empty lists and no `false`.
    else if (draft[f] === undefined || draft[f] === null || draft[f] === false || (Array.isArray(draft[f]) && !(draft[f] as unknown[]).length)) delete next[f]
    else next[f] = draft[f]
  }
  return next as unknown as PlanThread
}

/** The mark a master's change leaves on a thread he had approved: every field moved since, with the value he approved. */
function markChanged(before: PlanThread, after: PlanThread, fields: readonly string[], by: Who, at: number): PlanThread {
  if (by === 'him' || !before.approved || !fields.length) return after
  const was = { ...(before.changed?.was ?? {}) }
  for (const f of fields) if (!(f in was)) was[f] = (before as unknown as Record<string, unknown>)[f] ?? null
  return { ...after, changed: { by, at, fields: [...new Set([...(before.changed?.fields ?? []), ...fields])], was } }
}

/**
 * Apply changes, in order, as `by`. Returns the new document (the same rev: the store counts) and the ids of the
 * threads touched. Throws `PlanRefused` with the reason, and then nothing is changed.
 *
 * What each side may do:
 * - Nobody changes, moves or drops a thread that has begun: it has a session.
 * - The master may change anything that has not begun. A change to a thread he approved leaves a `changed` mark;
 *   the approval itself is judged by the content's hash, never cleared here, so no path can forget to.
 * - The master sets the fallback model (`ifLimited`) only before his first word: after it, it is his.
 * - A change of his clears the thread's `changed` and `held` marks. The store approves his own edit again.
 */
export function applyOps(plan: RunPlan, ops: readonly PlanOp[], by: Who, at: number): { plan: RunPlan; touched: string[] } {
  let next: RunPlan = { ...plan, rounds: [...plan.rounds], threads: [...plan.threads] }
  const touched = new Set<string>()
  const thread = (id: string): PlanThread => next.threads.find((t) => t.id === id && !t.dropped) ?? refuse(`"${id}" names no thread of this plan.`)
  const round = (id: string): PlanRound => next.rounds.find((r) => r.id === id) ?? refuse(`"${id}" names no round of this plan.`)
  const free = (t: PlanThread): PlanThread => (begun(t) ? refuse(`"${t.title}" has started: the plan no longer changes it.`) : t)
  const put = (t: PlanThread): void => {
    next.threads = next.threads.map((x) => (x.id === t.id ? t : x))
    touched.add(t.id)
  }
  // What he pressed Start on is his; what the host let go by itself stays the master's to change until it begins.
  const anyApproved = (): boolean => next.threads.some((t) => !t.dropped && t.approved?.by === 'him')
  /** A thread out of the list and back in: at the end of its round, or before `before`. */
  const place = (t: PlanThread, before?: string): void => {
    const rest = next.threads.filter((x) => x.id !== t.id)
    let at = before ? rest.findIndex((x) => x.id === before) : -1
    if (before && at < 0) refuse(`"${before}" names no thread of this plan.`)
    if (at < 0) {
      const last = rest.map((x) => x.round).lastIndexOf(t.round)
      at = last < 0 ? rest.length : last + 1
    }
    next.threads = [...rest.slice(0, at), t, ...rest.slice(at)]
    touched.add(t.id)
  }
  for (const op of ops) {
    switch (op.op) {
      case 'add': {
        if (next.threads.some((t) => t.id === op.id)) refuse(`a thread with the id "${op.id}" is in the plan already.`)
        if (!next.rounds.length) next.rounds = [{ id: 'r1', begins: 'rest' }]
        const into = op.round ? round(op.round) : next.rounds[next.rounds.length - 1]
        const draft = op.thread
        if (!draft.title) refuse('every planned thread needs a title.')
        if (!draft.threadType) refuse(`"${draft.title}" needs a threadType.`)
        const blank: PlanThread = { id: op.id, round: into.id, title: '', threadType: draft.threadType!, brief: { sha: '', chars: 0, by }, by, at, runs: [] }
        place(withFields(blank, draft, by), op.before)
        break
      }
      case 'drop': {
        const t = free(thread(op.id))
        // A thread nobody approved leaves no row behind; one he approved stays as a dropped row, so the record shows it.
        if (!t.approved) next.threads = next.threads.filter((x) => x.id !== t.id)
        else put({ ...t, dropped: { by, at } })
        // Nothing may wait for what is gone.
        for (const x of next.threads) {
          if (!x.after?.includes(t.id) || begun(x)) continue
          const { after: _after, ...rest } = x
          const after = x.after.filter((a) => a !== t.id)
          put(markChanged(x, after.length ? { ...rest, after } : rest, ['after'], by, at))
        }
        touched.add(t.id)
        break
      }
      case 'set': {
        const t = free(thread(op.id))
        if ('title' in op.fields && !op.fields.title) refuse('every planned thread needs a title.')
        const fields = moved(t, op.fields)
        // What stopped a start may be outside the thread: set alone as it stands, it is tried once more. A whole plan
        // filed again is no such word, since a start that was cut may have gone through.
        if (!fields.length && !(t.held && op.again)) break
        const { held: _held, ...clean } = withFields(t, op.fields, by)
        const done = markChanged(t, clean, fields, by, at)
        put(by === 'him' ? (({ changed: _c, ...rest }) => rest)(done) : done)
        break
      }
      case 'move': {
        const t = free(thread(op.id))
        // One he said go to waits for his word again once moved (its round is part of what he approved), and still
        // holds the place of the round he approved it in (`heldRound`): moving it frees no later round.
        const into = op.round ? round(op.round) : round(t.round)
        const movedTo = { ...t, round: into.id }
        place(t.round === into.id ? movedTo : markChanged(t, movedTo, ['round'], by, at), op.before)
        break
      }
      case 'addRound': {
        if (next.rounds.some((r) => r.id === op.id)) refuse(`a round with the id "${op.id}" is in the plan already.`)
        const made: PlanRound = { id: op.id, ...(op.name ? { name: op.name } : {}), ...(op.note ? { note: op.note } : {}), begins: op.begins ?? 'rest' }
        const at = op.before ? next.rounds.findIndex((r) => r.id === op.before) : -1
        if (op.before && at < 0) refuse(`"${op.before}" names no round of this plan.`)
        // A round is never put ahead of one that is released: what has begun keeps its place.
        if (at >= 0 && next.rounds.slice(at).some((r) => r.releasedAt)) refuse('a round cannot go ahead of one that has begun.')
        next.rounds = at < 0 ? [...next.rounds, made] : [...next.rounds.slice(0, at), made, ...next.rounds.slice(at)]
        break
      }
      case 'setRound': {
        const r = round(op.id)
        if (op.begins && op.begins !== r.begins && r.releasedAt) refuse(`round "${r.name ?? r.id}" has begun: how it begins no longer changes.`)
        const made: PlanRound = { ...r, ...(op.begins ? { begins: op.begins } : {}) }
        if (op.name !== undefined) op.name ? (made.name = op.name) : delete made.name
        if (op.note !== undefined) op.note ? (made.note = op.note) : delete made.note
        next.rounds = next.rounds.map((x) => (x.id === r.id ? made : x))
        break
      }
      case 'dropRound': {
        const r = round(op.id)
        if (next.threads.some((t) => t.round === r.id)) refuse(`round "${r.name ?? r.id}" still holds threads: move or drop them first.`)
        if (r.releasedAt) refuse(`round "${r.name ?? r.id}" has begun.`)
        next.rounds = next.rounds.filter((x) => x.id !== r.id)
        break
      }
      case 'hold':
      case 'release':
        next = hold(next, op.id, op.op === 'hold', at)
        if (next.threads.some((t) => t.id === op.id)) touched.add(op.id)
        break
      case 'plan': {
        // A model he has not seen never runs in place of one he said go to.
        if (by === 'master' && op.ifLimited !== undefined && anyApproved()) refuse('he has said go to this plan: ifLimited no longer changes. Name the model on the thread itself.')
        const made: RunPlan = { ...next }
        if (op.note !== undefined) op.note ? (made.note = op.note) : delete made.note
        if (op.atOnce !== undefined) op.atOnce ? (made.atOnce = op.atOnce) : delete made.atOnce
        if (op.ifLimited !== undefined) op.ifLimited ? (made.ifLimited = op.ifLimited) : delete made.ifLimited
        if (op.end !== undefined) op.end ? (made.end = { ...op.end, by, at }) : delete made.end
        next = made
        break
      }
    }
  }
  const problem = planProblem(next)
  if (problem) refuse(problem)
  return { plan: next, touched: [...touched] }
}

// ── His press ───────────────────────────────────────────────────────────────────────────────────────────────────

/** What a Start covers: the whole plan, one round, or named threads (an addition). */
export type StartScope = 'all' | { round: string } | { items: string[] }

/**
 * A press of Start as changes to the document: every thread in scope that is free to be approved gets `hash` of
 * what he sees now, and his press lets a round go where it is his to let go: the first round under `all`, a round
 * he names when it is the first or begins on his press. Later rounds go by their rule (`roundsToRelease`) or by
 * `release`. `via` is how he pressed: `window`, a paired key's id, or `go` for a go given before the plan.
 */
export function approve(plan: RunPlan, scope: StartScope, hash: (thread: PlanThread) => string, at: number, by: 'him' | 'host', via: string): { plan: RunPlan; approved: string[] } {
  if (scope !== 'all' && 'round' in scope && !plan.rounds.some((r) => r.id === scope.round)) refuse(`"${scope.round}" names no round of this plan.`)
  const inScope = (t: PlanThread): boolean => scope === 'all' || ('round' in scope ? t.round === scope.round : scope.items.includes(t.id))
  if (scope !== 'all' && 'items' in scope) for (const id of scope.items) if (!plan.threads.some((t) => t.id === id && !t.dropped)) refuse(`"${id}" names no thread of this plan.`)
  const approved: string[] = []
  const threads = plan.threads.map((t) => {
    if (t.dropped || begun(t) || !inScope(t)) return t
    const want = hash(t)
    if (t.approved?.hash === want && !t.held && !t.changed) return t
    approved.push(t.id)
    const { changed: _c, held: _h, ...rest } = t
    return { ...rest, approved: { hash: want, at, by, via, round: t.round } }
  })
  const first = plan.rounds[0]?.id
  const pressed = scope === 'all' ? first : 'round' in scope ? scope.round : undefined
  const rounds = plan.rounds.map((r) => (r.id === pressed && !r.releasedAt && (r.id === first || r.begins === 'press') ? { ...r, releasedAt: at, releasedBy: by === 'host' ? ('host' as const) : ('him' as const) } : r))
  return { plan: { ...plan, rounds, threads }, approved }
}

/**
 * A plan that begins by itself (docs/agents/run-plan.md "Beginning"): the host approves each thread not begun as it
 * stands, those added or changed since among them, and the rounds, waits and bounds then run as after his Start. One he
 * pressed Start on and its master changed since waits for his next press. A start that failed (`held`) is left for its
 * master's fix or his press, never tried again in a loop.
 */
export function beginItself(plan: RunPlan, hash: (thread: PlanThread) => string, at: number): { plan: RunPlan; approved: string[] } {
  const items = plan.threads.filter((t) => !t.dropped && !begun(t) && !t.held && t.approved?.by !== 'him' && (t.approved?.hash !== hash(t) || !!t.changed)).map((t) => t.id)
  if (!items.length) return { plan, approved: [] }
  return approve(plan, { items }, hash, at, 'host', 'itself')
}

/** A later round begins now, past its rule, its hold taken off. Approves nothing: only what is approved in it starts. */
export function release(plan: RunPlan, roundId: string, at: number, by: Who): RunPlan {
  const round = plan.rounds.find((r) => r.id === roundId) ?? refuse(`"${roundId}" names no round of this plan.`)
  if (round.releasedAt) return plan
  return { ...plan, rounds: plan.rounds.map((r) => (r.id === roundId ? { ...(({ holdAt: _h, ...rest }) => rest)(r), releasedAt: at, releasedBy: by } : r)) }
}

// ── His ways beside a row (his answer 8) ────────────────────────────────────────────────────────────────────────

/** His lowest effort for every thread: "at least high for everything" (his answer 7). */
const BELOW_FLOOR = new Set(['minimal', 'low', 'medium'])

const barSaid = (r: Pick<PlanReview, 'opus' | 'sol'>): string =>
  [r.opus ? `Opus ${r.opus}` : null, r.sol ? `Sol ${r.sol}` : null].filter(Boolean).join(', ') || 'no review'

/**
 * The notes beside a row, only where it differs from his ways: a model other than his recipe's row for its role, an
 * effort below High, a review below his bar. A row that runs his way has none. Words only: Start never waits on one.
 * `ways` is his recipe's row for the thread's role (null when none names one); `review` is the thread's as resolved.
 */
export function waysNotes(pick: RolePick | null, ways: RolePick | null, own: boolean, review: PlanReview, bar: ReviewBar | null, barGoverns = true): string[] {
  const notes: string[] = []
  // The row's own model and review sit in their columns beside the note: it names only his way.
  if (own && pick && ways && pickLabel(pick) !== pickLabel(ways)) notes.push(`Your recipe: ${pickLabel(ways)}.`)
  if (pick?.reasoning && BELOW_FLOOR.has(pick.reasoning)) notes.push('Below your lowest effort (High).')
  // His review bar governs builds: a look, a plan or research with no review is his way, and gets no note.
  const barOn = barGoverns && !!bar && bar.rounds > 0 && (bar.opus > 0 || bar.sol > 0)
  if (barOn && (review.mode === 'none' || (review.mode === 'own' && !review.recipe && ((review.opus ?? 0) < bar!.opus || (review.sol ?? 0) < bar!.sol))))
    notes.push(`Your bar: ${barSaid(bar!)}.`)
  return notes
}

// ── The view a window draws ─────────────────────────────────────────────────────────────────────────────────────

export interface ThreadView {
  id: string
  state: ThreadState
  /** the model it would start on, or ran on: the thread's own, else its role's recipe row; null when the recipe names none */
  pick: RolePick | null
  /** the pick is the thread's own, not the recipe's */
  ownPick: boolean
  /** the review it gets as resolved: none, its own scores, or the batch's bar as it stands */
  review: PlanReview
  waits?: Waits
  /** the newest session that ran it */
  sessionId?: string
  host?: string
  /** where it differs from his ways, in words (`waysNotes`) */
  notes?: string[]
  /** the thread as it stands, once it has run: what a window that holds no row of it draws its state from */
  status?: SessionStatus
  /** the thread's own name now, where it was renamed */
  title?: string
  lands?: boolean
  landed?: boolean
  /** its computer is out of reach: `status` is the last one heard */
  stale?: boolean
  /** the thread was deleted: the card leaves it out */
  gone?: boolean
  archived?: boolean
}

/** A thread of the batch no plan row names (`JoinedThread`), as the card draws it. */
export interface JoinedView {
  sessionId: string
  host: string
  title: string
  threadType: ThreadType
  master?: true
  pick: RolePick | null
  /** the round that was running when it started; null outside every round */
  round: string | null
  at?: number
  status?: SessionStatus
  lands?: boolean
  landed?: boolean
  stale?: boolean
  archived?: boolean
}

export interface RoundView {
  id: string
  /** `released`: let go. `ready`: its rule is met and it waits for his Start. `held`: it waits for the round before (`holding`). `press`: it waits for his press. `paused`: he held it. */
  state: 'released' | 'ready' | 'held' | 'press' | 'paused'
  holding: string[]
  /** threads in it that wait for his press: proposed or changed */
  toApprove: number
}

/** Everything a card needs beside the document, read once by the host with the facts it holds. */
export interface PlanView {
  state: PlanState
  threads: ThreadView[]
  rounds: RoundView[]
  /** how many threads wait for his press */
  toApprove: number
  /** how many threads the host could not start: each has `held.why` on the document */
  held: number
  /** what waits for him, in one plain line (`waitLineOf`); absent when nothing does */
  waitLine?: WaitLine
}

const standsAs = (fact: RunFact | undefined): Pick<ThreadView, 'status' | 'lands' | 'landed' | 'stale' | 'gone' | 'archived'> =>
  fact ? { ...(fact.archived ? { archived: true } : {}), ...(fact.at === 'gone' ? { gone: true } : {}), ...(fact.status ? { status: fact.status } : {}), ...(fact.lands ? { lands: true } : {}), ...(fact.landed ? { landed: true } : {}), ...(fact.stale ? { stale: true } : {}) } : {}

/** The round that was running at `at`: the last one let go by then. Null before the first, with no rounds or no time. */
export function roundAt(plan: Pick<RunPlan, 'rounds'> | null, at: number | undefined): string | null {
  if (!plan || at === undefined) return null
  return plan.rounds.filter((r) => r.releasedAt !== undefined && r.releasedAt <= at).sort((a, b) => a.releasedAt! - b.releasedAt!).at(-1)?.id ?? null
}

/** The batch's threads the plan does not name, each in the round that ran as it started. */
export const joinedViews = (plan: RunPlan | null, joined: readonly JoinedThread[]): JoinedView[] =>
  joined.map(({ fact, at, ...t }) => ({ ...t, round: roundAt(plan, at), ...(at !== undefined ? { at } : {}), ...standsAs(fact) }))

const sameWords = (title: string): string => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * The plan rows a thread its master started itself stands for: the same words as the title of a thread not begun, or
 * of one whose last run failed, stopped or is gone (a restart). Tied as that row's run, it is shown once and the host
 * never starts the work a second time.
 */
export function tiesOf(plan: RunPlan, joined: readonly JoinedThread[], facts: PlanFacts): { id: string; thread: JoinedThread }[] {
  const taken = new Set<string>()
  return joined.flatMap((j) => {
    if (j.at === undefined || j.fact.at === 'gone') return []
    const row = plan.threads.find((t) => {
      if (t.dropped || t.starting || taken.has(t.id) || sameWords(t.title) !== sameWords(j.title) || !sameWords(t.title) || t.at > j.at!) return false
      const last = lastRun(t)
      if (!last) return true
      const fact = facts.run(last)
      return last.at < j.at! && !!fact && !fact.landed && (fact.at === 'gone' || fact.status === 'error' || fact.status === 'stopped')
    })
    if (!row) return []
    taken.add(row.id)
    return [{ id: row.id, thread: j }]
  })
}

export function viewOf(plan: RunPlan, facts: PlanFacts, pickOf: (thread: PlanThread) => RolePick | null, bar: ReviewBar | null = null): PlanView {
  const due = new Set(dueItems(plan, facts))
  const threads = plan.threads.map((t): ThreadView => {
    const state = threadStateOf(plan, t, facts, due)
    const run = lastRun(t) ?? t.starting
    const fact = hasRun(t) ? runState(t, facts) : undefined
    const own = state === 'waiting' ? waitsOf(plan, t, facts) : undefined
    // Approved, its round let go and nothing to wait for, yet not due: only `atOnce` holds it.
    const waits = own && !own.round && !own.after && !own.held ? { atOnce: true as const } : own
    const pick = lastRun(t)?.pick ?? pickOf(t)
    const review = resolvedReview(t, bar)
    // His ways are noted only on what is still to start: a thread that ran is history.
    const notes = begun(t) || t.dropped ? [] : waysNotes(pick, t.pick ? pickOf({ ...t, pick: undefined }) : null, !!t.pick, review, bar, t.threadType === 'implementation')
    return { id: t.id, state, pick, ownPick: !!t.pick, review, ...(waits ? { waits } : {}), ...(run ? { sessionId: fact?.sessionId ?? run.sessionId, host: fact?.host ?? run.host } : {}), ...(notes.length ? { notes } : {}), ...standsAs(fact), ...(fact?.title && fact.title !== t.title ? { title: fact.title } : {}) }
  })
  const itself = startsItself(plan, facts)
  const waiting = (roundId: string): number =>
    plan.threads.filter((t, at) => t.round === roundId && (threads[at].state === 'proposed' || threads[at].state === 'changed') && (!itself || t.approved?.by === 'him')).length
  const rounds = plan.rounds.map((r, at): RoundView => {
    const rule = roundRule(plan, r.id, facts)
    const state = r.releasedAt ? 'released' : r.holdAt ? 'paused' : at > 0 && r.begins === 'press' ? 'press' : rule.met ? 'ready' : 'held'
    return { id: r.id, state, holding: r.releasedAt ? [] : rule.holding, toApprove: waiting(r.id) }
  })
  const waitLine = waitLineOf(plan, facts)
  return { state: planStateOf(plan, facts), threads, rounds, toApprove: rounds.reduce((sum, r) => sum + r.toApprove, 0), held: threads.filter((t) => t.state === 'held').length, ...(waitLine ? { waitLine } : {}) }
}
