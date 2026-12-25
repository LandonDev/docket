import { z } from 'zod'
import { ThreadTypeSchema } from './domain'
import { AttachmentSchema, SessionStatusSchema } from './events'
import { RolePickSchema } from './rules'
import { RULE_ROLES } from './standingRules'
import { BatchStepSpecSchema } from './contract-batch'
import { PLAN_THREADS_PARAMS } from './contract-eta'
import { PLAN_AFTER_MAX, PLAN_BRIEF_MAX, PLAN_MOVED, PLAN_NOTE_MAX, PLAN_ROUNDS_MAX, PLAN_THREADS_MAX, PLAN_TITLE_MAX, type JoinedView, type PlanView, type RunPlan } from './runPlan'

/**
 * The run plan on the wire (docs/agents/run-plan.md; the shape and its rules are runPlan.ts).
 *
 * A window reads a plan with `runPlan.get` and one thread's brief with `runPlan.brief`, and hears `run-plan`
 * whenever the plan or what it reads as moved. It presses with `runPlan.start`, `runPlan.release` and
 * `runPlan.sendGo`, which only his own window or a paired device of his may call (server/hisPress.ts): a thread, a
 * tool, a shell on the local socket, an agent's key and another computer's link are refused, whatever they hold.
 *
 * A press names the `rev` he read. The rev covers what each thread would start as: its fields, its brief, and the
 * model and review bar as resolved from the master's rules when he read it. A plan that moved since, by a change or
 * by a recipe changed under it, is refused with words that start `moved:`.
 *
 * The card presses nothing now: `runPlan.start`, `release`, `hold` and `sendGo` stay for windows from before that.
 *
 * A master writes a plan with the `plan_threads` tool (`PLAN_THREADS_SHAPE`; `app.planThreads` on the bridge).
 */

const request = <M extends string, P extends z.ZodType>(method: M, params: P) => z.object({ id: z.string(), method: z.literal(method), params })

const id = z.string().min(1).max(64)
const title = z.string().min(1).max(PLAN_TITLE_MAX)
const WhoSchema = z.enum(['master', 'him', 'host'])
const RoundBeginsSchema = z.enum(['landed', 'rest', 'press'])

const PlanReviewSchema = z.object({
  mode: z.enum(['none', 'rules', 'own']),
  opus: z.number().min(0).max(10).optional(),
  sol: z.number().min(0).max(10).optional(),
  rounds: z.number().int().min(0).max(20).optional(),
  recipe: z.string().max(64).optional(),
  start: z.enum(['rest', 'asked']).optional()
})

const PlanRoundSchema = z.object({
  id,
  name: z.string().max(80).optional(),
  note: z.string().max(PLAN_NOTE_MAX).optional(),
  begins: RoundBeginsSchema,
  releasedAt: z.number().int().optional(),
  releasedBy: WhoSchema.optional(),
  holdAt: z.number().int().optional()
})

const PlanRunSchema = z.object({
  sessionId: z.string(),
  host: z.string(),
  at: z.number().int(),
  pick: RolePickSchema.optional(),
  by: WhoSchema,
  tied: z.enum(['title', 'adopted']).optional()
})

const PlanThreadSchema = z.object({
  id,
  round: id,
  title,
  threadType: ThreadTypeSchema,
  master: z.literal(true).optional(),
  role: z.enum(RULE_ROLES).optional(),
  pick: RolePickSchema.optional(),
  review: PlanReviewSchema.optional(),
  computer: z.string().max(200).optional(),
  needs: z.array(z.string().max(40)).max(8).optional(),
  after: z.array(id).max(PLAN_AFTER_MAX).optional(),
  afterWhen: z.enum(['rest', 'landed']).optional(),
  minutes: z.number().optional(),
  thenBuild: z.literal(true).optional(),
  screen: z.literal(true).optional(),
  projectId: z.string().optional(),
  workspaceId: z.string().optional(),
  linkedTask: z.unknown().optional(),
  planPath: z.string().optional(),
  seedThreadIds: z.array(z.string()).optional(),
  context1m: z.boolean().optional(),
  brief: z.object({ sha: z.string(), chars: z.number().int(), by: WhoSchema }),
  by: WhoSchema,
  at: z.number().int(),
  changed: z.object({ by: WhoSchema, at: z.number().int(), fields: z.array(z.string()), was: z.record(z.string(), z.unknown()) }).optional(),
  approved: z.object({ hash: z.string(), at: z.number().int(), by: z.enum(['him', 'host']), via: z.string().optional(), round: z.string().optional() }).optional(),
  dropped: z.object({ by: WhoSchema, at: z.number().int() }).optional(),
  holdAt: z.number().int().optional(),
  starting: z.object({ sessionId: z.string(), host: z.string(), at: z.number().int() }).optional(),
  held: z.object({ why: z.string(), at: z.number().int() }).optional(),
  runs: z.array(PlanRunSchema)
})

const PlanEndSchema = z.object({
  steps: z.array(BatchStepSpecSchema).max(20),
  land: z.string().max(40).optional(),
  then: z.string().max(40).optional(),
  by: WhoSchema,
  at: z.number().int()
})

export const RunPlanSchema = z.object({
  masterId: z.string(),
  rev: z.number().int(),
  seq: z.number().int(),
  digest: z.string().optional(),
  note: z.string().max(PLAN_NOTE_MAX).optional(),
  atOnce: z.number().int().min(1).optional(),
  ifLimited: RolePickSchema.optional(),
  end: PlanEndSchema.optional(),
  go: z.object({ at: z.number().int(), via: z.string(), armed: z.boolean() }).optional(),
  itself: z.literal(true).optional(),
  filedAt: z.number().int().optional(),
  wordAt: z.number().int().optional(),
  hisRev: z.number().int().optional(),
  masterSaw: z.number().int().optional(),
  rounds: z.array(PlanRoundSchema).max(PLAN_ROUNDS_MAX),
  threads: z.array(PlanThreadSchema)
})

const ThreadStateSchema = z.enum(['proposed', 'changed', 'waiting', 'due', 'starting', 'held', 'queued', 'running', 'rest', 'landed', 'dropped'])
const WaitsSchema = z.object({ held: z.literal(true).optional(), round: z.literal(true).optional(), after: z.array(z.string()).optional(), atOnce: z.literal(true).optional() })

/** Where a thread that has run stands now, for a window that holds no row of it. `stale`: its computer is out of reach, and this is the last state heard. */
const standsShape = { status: SessionStatusSchema.optional(), lands: z.boolean().optional(), landed: z.boolean().optional(), stale: z.boolean().optional(), gone: z.boolean().optional(), archived: z.boolean().optional() }

/** A thread of the batch no row of the plan names: one the master started or adopted itself (`JoinedView`). */
const JoinedSchema = z.object({
  sessionId: z.string(), host: z.string(), title: z.string(), threadType: ThreadTypeSchema, master: z.literal(true).optional(), pick: RolePickSchema.nullable(), round: id.nullable(), at: z.number().optional(), ...standsShape
})

export const PlanViewSchema = z.object({
  state: z.enum(['proposed', 'edited', 'started', 'running', 'done']),
  threads: z.array(
    z.object({ id, state: ThreadStateSchema, pick: RolePickSchema.nullable(), ownPick: z.boolean(), review: PlanReviewSchema, waits: WaitsSchema.optional(), sessionId: z.string().optional(), host: z.string().optional(), notes: z.array(z.string()).optional(), title: z.string().optional(), ...standsShape })
  ),
  rounds: z.array(z.object({ id, state: z.enum(['released', 'ready', 'held', 'press', 'paused']), holding: z.array(z.string()), toApprove: z.number().int() })),
  toApprove: z.number().int(),
  held: z.number().int(),
  waitLine: z.object({ title: z.string(), detail: z.string().optional() }).optional()
})

/**
 * One row of the change log: its place (`seq`), the rev it left (the host's bookkeeping leaves the rev where it
 * was), when, who, through what (`window`, `key:<id>`, `go:<via>`, `tool`, `runner`, `boot`), and the change in words.
 */
export const PlanChangeSchema = z.object({
  seq: z.number().int(),
  rev: z.number().int(),
  at: z.number().int(),
  by: WhoSchema,
  via: z.string().nullable(),
  op: z.string()
})
export type PlanChange = z.infer<typeof PlanChangeSchema>

/**
 * `runPlan.get`, and what a press answers: the document, how it reads now, and the changes after `since` (a
 * change's `seq`; newest last, at most 200). `plan` is null for a master that has proposed nothing.
 */
export const RunPlanResultSchema = z.object({
  plan: RunPlanSchema.nullable(),
  view: PlanViewSchema.nullable(),
  changes: z.array(PlanChangeSchema),
  /** how a plan of this master begins now, with one filed or none: by itself, once the batch above it has, or by his Start */
  begins: z.enum(['now', 'starter', 'ask']).optional(),
  /** the batch's threads the plan does not name, oldest first; there with no plan too */
  joined: z.array(JoinedSchema).optional(),
  /** a digest of all the card shows: a `run-plan-live` push that names another means it moved */
  shown: z.string().optional()
})
export interface RunPlanResult {
  plan: RunPlan | null
  view: PlanView | null
  changes: PlanChange[]
  begins?: 'now' | 'starter' | 'ask'
  joined?: JoinedView[]
  shown?: string
}

/** `runPlan.brief`: the host's copy of one thread's brief, the text a start sends. Null when the plan holds no such thread. */
export const RunPlanBriefSchema = z.object({ text: z.string(), sha: z.string(), by: WhoSchema, at: z.number().int() }).nullable()
export type RunPlanBrief = z.infer<typeof RunPlanBriefSchema>

const StartScopeSchema = z.union([z.literal('all'), z.object({ round: id }), z.object({ items: z.array(id).min(1).max(PLAN_THREADS_MAX) })])

/** What a press answers beside the plan: the threads it approved. A stale `rev` is refused as an error whose words start `moved:`; the window reads the plan again and he presses again. */
export const RunPlanPressSchema = RunPlanResultSchema.extend({ approved: z.array(z.string()) })
export interface RunPlanPress extends RunPlanResult {
  approved: string[]
}

/** The first words of the error a press hears when the plan moved since the rev it names. */
export { PLAN_MOVED }

export const RunPlanRequestSchemas = [
  // → RunPlanResult
  request('runPlan.get', z.object({ masterId: z.string(), since: z.number().int().optional() })),
  // → RunPlanBrief
  request('runPlan.brief', z.object({ masterId: z.string(), itemId: id })),
  // → RunPlanPress. His press alone. `rev` is the plan he saw: the host starts nothing when the plan has moved since.
  request('runPlan.start', z.object({ masterId: z.string(), rev: z.number().int(), scope: StartScopeSchema })),
  // → RunPlanPress. His press alone: a later round begins now, past its rule. Only what he approved in it starts.
  request('runPlan.release', z.object({ masterId: z.string(), rev: z.number().int(), round: id })),
  // → RunPlanPress. His press alone: Hold keeps a round that has not begun from beginning by its rule; `on: false`
  //   gives it back to its rule. A held round begins by his release.
  request('runPlan.hold', z.object({ masterId: z.string(), rev: z.number().int(), round: id, on: z.boolean() })),
  // → { approved: string[] }. His own message to a master with "go" on: the send and the go are one press, stamped
  //   by the host as his (his answer 10). A plan waiting for Start starts now; with none, the master's next
  //   proposal starts without a press. His next message without it takes the go back, and it lapses in an hour.
  request('runPlan.sendGo', z.object({ sessionId: z.string(), text: z.string().min(1).max(200_000), attachments: z.array(AttachmentSchema).optional(), /** the plan he saw waiting, when one was on his screen: refused `moved:` when it moved since */ rev: z.number().int().optional() }))
] as const

/** The `run-plan` push: a master's plan, or how it reads, moved. A window that shows it asks `runPlan.get`. */
export interface RunPlanPush {
  push: 'run-plan'
  masterId: string
  /** what he presses against: it moves when the plan's content or his approvals do, not when the host starts a thread */
  rev: number
  /** every write's number: a window reads again when this moves, whatever the rev says */
  seq: number
  state: PlanView['state']
  /** how many threads wait for his press */
  toApprove: number
}

/**
 * The `run-plan-live` push: what the card shows moved with no change to the plan (a thread started, ended, failed,
 * landed, joined, left, its computer went out of reach), for a master with no plan of its own too. A window whose
 * answer names another `shown` asks `runPlan.get`; one from before this push ignores it.
 */
export interface RunPlanLivePush {
  push: 'run-plan-live'
  masterId: string
  shown: string
}

// ── plan_threads ────────────────────────────────────────────────────────────────────────────────────────────────

const brief = z.string().max(PLAN_BRIEF_MAX)

/** A thread's fields as a master names them. `after` holds ids of this plan's threads, or (in a whole plan) titles of threads in the same call. */
const draftShape = {
  threadType: ThreadTypeSchema.optional(),
  /** today's name for `threadType`; a call in today's form still works */
  type: z.string().max(40).optional(),
  round: id.optional(),
  master: z.boolean().optional(),
  role: z.enum(RULE_ROLES).optional(),
  provider: RolePickSchema.shape.provider,
  model: z.string().max(200).optional(),
  reasoning: RolePickSchema.shape.reasoning,
  context1m: z.boolean().optional(),
  review: PlanReviewSchema.optional(),
  computer: z.string().max(200).optional(),
  needs: z.array(z.string().max(40)).max(8).optional(),
  after: z.array(z.string().max(PLAN_TITLE_MAX)).max(PLAN_AFTER_MAX).optional(),
  afterWhen: z.enum(['rest', 'landed']).optional(),
  minutes: z.number().optional(),
  thenBuild: z.boolean().optional(),
  screen: z.boolean().optional(),
  projectId: z.string().optional(),
  workspaceId: z.string().optional(),
  linkedTask: z.unknown().optional(),
  planPath: z.string().max(2_000).optional(),
  seedThreadIds: z.array(z.string()).max(20).optional(),
  brief: brief.optional(),
  briefPath: z.string().max(2_000).optional()
}

const PlanThreadArgSchema = z.object({ id: id.optional(), title, ...draftShape })
export type PlanThreadArg = z.infer<typeof PlanThreadArgSchema>

const PlanRoundArgSchema = z.object({ id: id.optional(), name: z.string().max(80).optional(), note: z.string().max(PLAN_NOTE_MAX).optional(), begins: RoundBeginsSchema.optional() })

const PlanEndArgSchema = z.object({ steps: z.array(BatchStepSpecSchema).max(20), land: z.string().max(40).optional(), then: z.string().max(40).optional() })

/** One change, flat so the tool's schema stays small: `op` says which fields it reads (runPlan/tool.ts `opsOf`). */
const PlanChangeArgSchema = z.object({
  op: z.enum(['add', 'drop', 'set', 'move', 'addRound', 'setRound', 'dropRound', 'start', 'hold', 'release']),
  /** the thread's or the round's id (start with none begins what waits); for add, the new thread's own id is `thread.id` */
  id: id.optional(),
  /** add and set: the thread's fields */
  thread: PlanThreadArgSchema.partial().optional(),
  /** move: the round it goes to */
  round: id.optional(),
  /** add, move, addRound: before this thread or round; absent, at the end */
  before: id.optional(),
  name: z.string().max(80).optional(),
  note: z.string().max(PLAN_NOTE_MAX).optional(),
  begins: RoundBeginsSchema.optional()
})
export type PlanChangeArg = z.infer<typeof PlanChangeArgSchema>


/** plan_threads' arguments: the claude tool's shape, and the body of `app.planThreads` on the bridge. */
export const PLAN_THREADS_SHAPE = {
  basedOn: z.number().int().optional().describe(PLAN_THREADS_PARAMS.basedOn),
  threads: z.array(PlanThreadArgSchema).max(PLAN_THREADS_MAX).optional().describe(PLAN_THREADS_PARAMS.threads),
  rounds: z.array(PlanRoundArgSchema).max(PLAN_ROUNDS_MAX).optional().describe(PLAN_THREADS_PARAMS.rounds),
  changes: z.array(PlanChangeArgSchema).max(PLAN_THREADS_MAX).optional().describe(PLAN_THREADS_PARAMS.changes),
  end: PlanEndArgSchema.optional().describe(PLAN_THREADS_PARAMS.end),
  note: z.string().max(PLAN_NOTE_MAX).optional().describe(PLAN_THREADS_PARAMS.note),
  atOnce: z.number().int().min(1).max(PLAN_THREADS_MAX).optional().describe(PLAN_THREADS_PARAMS.atOnce),
  ifLimited: RolePickSchema.optional().describe(PLAN_THREADS_PARAMS.ifLimited)
}
export const PlanThreadsArgsSchema = z.object(PLAN_THREADS_SHAPE)
export type PlanThreadsArgs = z.infer<typeof PlanThreadsArgsSchema>

/** The bridge's plan_threads (scripts/app-mcp-bridge.mjs): the same body as the claude tool, with the calling thread. */
export const AppPlanThreadsRequestSchema = request('app.planThreads', PlanThreadsArgsSchema.extend({ sessionId: z.string() }))
