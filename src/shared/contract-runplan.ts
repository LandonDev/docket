import { z } from 'zod'
import { ThreadTypeSchema } from './domain'
import { RolePickSchema } from './rules'
import { RULE_ROLES } from './standingRules'
import { BatchStepSpecSchema } from './contract-batch'
import { PLAN_AFTER_MAX, PLAN_BRIEF_MAX, PLAN_NOTE_MAX, PLAN_ROUNDS_MAX, PLAN_THREADS_MAX, PLAN_TITLE_MAX, type PlanView, type RunPlan } from './runPlan'

/**
 * The run plan on the wire (docs/agents/run-plan.md; the shape and its rules are runPlan.ts).
 *
 * A window reads a plan with `runPlan.get` and one thread's brief with `runPlan.brief`, and hears `run-plan`
 * whenever the plan or what it reads as moved. It presses with `runPlan.start` and `runPlan.release`, which only his
 * own window or a paired device of his may call (server/hisPress.ts): a thread, a tool, a shell on the local socket
 * and another computer's link are refused, whatever they hold.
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
  releasedBy: WhoSchema.optional()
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
  approved: z.object({ hash: z.string(), at: z.number().int(), by: z.enum(['him', 'host']), via: z.string().optional() }).optional(),
  dropped: z.object({ by: WhoSchema, at: z.number().int() }).optional(),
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
  note: z.string().max(PLAN_NOTE_MAX).optional(),
  atOnce: z.number().int().min(1).optional(),
  ifLimited: RolePickSchema.optional(),
  end: PlanEndSchema.optional(),
  go: z.object({ at: z.number().int(), via: z.string() }).optional(),
  hisRev: z.number().int().optional(),
  masterSaw: z.number().int().optional(),
  rounds: z.array(PlanRoundSchema).max(PLAN_ROUNDS_MAX),
  threads: z.array(PlanThreadSchema)
})

const ThreadStateSchema = z.enum(['proposed', 'changed', 'waiting', 'due', 'starting', 'held', 'queued', 'running', 'rest', 'landed', 'dropped'])
const WaitsSchema = z.object({ round: z.literal(true).optional(), after: z.array(z.string()).optional(), atOnce: z.literal(true).optional() })

export const PlanViewSchema = z.object({
  state: z.enum(['proposed', 'edited', 'started', 'running', 'done']),
  threads: z.array(
    z.object({ id, state: ThreadStateSchema, pick: RolePickSchema.nullable(), ownPick: z.boolean(), waits: WaitsSchema.optional(), sessionId: z.string().optional(), host: z.string().optional() })
  ),
  rounds: z.array(z.object({ id, state: z.enum(['released', 'ready', 'held', 'press']), holding: z.array(z.string()), toApprove: z.number().int() })),
  toApprove: z.number().int()
})

/** One row of the change log: the rev it made, when, who, through what (`window`, a key's id, `go`, `tool`), and the operation in one line of words. */
export const PlanChangeSchema = z.object({
  rev: z.number().int(),
  at: z.number().int(),
  by: WhoSchema,
  via: z.string().nullable(),
  op: z.string()
})
export type PlanChange = z.infer<typeof PlanChangeSchema>

/**
 * `runPlan.get`, and what a press answers: the document, how it reads now, and the changes after `since`
 * (newest last, at most 200). `plan` is null for a master that has proposed nothing.
 */
export const RunPlanResultSchema = z.object({
  plan: RunPlanSchema.nullable(),
  view: PlanViewSchema.nullable(),
  changes: z.array(PlanChangeSchema)
})
export interface RunPlanResult {
  plan: RunPlan | null
  view: PlanView | null
  changes: PlanChange[]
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
export const PLAN_MOVED = 'moved:'

export const RunPlanRequestSchemas = [
  // → RunPlanResult
  request('runPlan.get', z.object({ masterId: z.string(), since: z.number().int().optional() })),
  // → RunPlanBrief
  request('runPlan.brief', z.object({ masterId: z.string(), itemId: id })),
  // → RunPlanPress. His press alone. `rev` is the plan he saw: the host starts nothing when the plan has moved since.
  request('runPlan.start', z.object({ masterId: z.string(), rev: z.number().int(), scope: StartScopeSchema })),
  // → RunPlanPress. His press alone: a later round begins now, past its rule. Only what he approved in it starts.
  request('runPlan.release', z.object({ masterId: z.string(), rev: z.number().int(), round: id }))
] as const

/** The `run-plan` push: a master's plan, or how it reads, moved. A window that shows it asks `runPlan.get`. */
export interface RunPlanPush {
  push: 'run-plan'
  masterId: string
  rev: number
  state: PlanView['state']
  /** how many threads wait for his press */
  toApprove: number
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

const PlanChangeArgSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), thread: PlanThreadArgSchema, before: id.optional() }),
  z.object({ op: z.literal('drop'), id }),
  z.object({ op: z.literal('set'), id, fields: z.object({ title: title.optional(), ...draftShape }) }),
  z.object({ op: z.literal('move'), id, round: id.optional(), before: id.optional() }),
  z.object({ op: z.literal('addRound'), id: id.optional(), name: z.string().max(80).optional(), note: z.string().max(PLAN_NOTE_MAX).optional(), begins: RoundBeginsSchema.optional(), before: id.optional() }),
  z.object({ op: z.literal('setRound'), id, name: z.string().max(80).nullable().optional(), note: z.string().max(PLAN_NOTE_MAX).nullable().optional(), begins: RoundBeginsSchema.optional() }),
  z.object({ op: z.literal('dropRound'), id })
])
export type PlanChangeArg = z.infer<typeof PlanChangeArgSchema>

export const PLAN_THREADS_PARAM_WORDS = {
  basedOn: 'The plan rev you last read. Refused when he changed the plan after it: the answer carries his changes.',
  threads:
    'The whole plan: every thread still to start. Each: title, threadType, brief (its first message) or briefPath (a file read once), and where it differs from your rules: round, model with reasoning, review, computer, after (ids or titles it waits for), minutes.',
  rounds: 'With threads: the rounds in order, each {id, name, begins: landed | rest | press}. None: one round.',
  changes: 'In place of threads: add, drop, set, move, addRound, setRound, dropRound. By id, as the last answer gave them.',
  end: 'The end steps you propose, as batch_rules takes them. They wait for his Start with the rest.',
  note: 'One line on why this shape.',
  atOnce: 'At most this many of the plan threads live at once.',
  ifLimited: 'The model to use when one is out.'
} as const

/** plan_threads' arguments: the claude tool's shape, and the body of `app.planThreads` on the bridge. */
export const PLAN_THREADS_SHAPE = {
  basedOn: z.number().int().optional().describe(PLAN_THREADS_PARAM_WORDS.basedOn),
  threads: z.array(PlanThreadArgSchema).max(PLAN_THREADS_MAX).optional().describe(PLAN_THREADS_PARAM_WORDS.threads),
  rounds: z.array(PlanRoundArgSchema).max(PLAN_ROUNDS_MAX).optional().describe(PLAN_THREADS_PARAM_WORDS.rounds),
  changes: z.array(PlanChangeArgSchema).max(PLAN_THREADS_MAX).optional().describe(PLAN_THREADS_PARAM_WORDS.changes),
  end: PlanEndArgSchema.optional().describe(PLAN_THREADS_PARAM_WORDS.end),
  note: z.string().max(PLAN_NOTE_MAX).optional().describe(PLAN_THREADS_PARAM_WORDS.note),
  atOnce: z.number().int().min(1).max(PLAN_THREADS_MAX).optional().describe(PLAN_THREADS_PARAM_WORDS.atOnce),
  ifLimited: RolePickSchema.optional().describe(PLAN_THREADS_PARAM_WORDS.ifLimited)
}
export const PlanThreadsArgsSchema = z.object(PLAN_THREADS_SHAPE)
export type PlanThreadsArgs = z.infer<typeof PlanThreadsArgsSchema>

/** The bridge's plan_threads (scripts/app-mcp-bridge.mjs): the same body as the claude tool, with the calling thread. */
export const AppPlanThreadsRequestSchema = request('app.planThreads', PlanThreadsArgsSchema.extend({ sessionId: z.string() }))
