import { z } from 'zod'
import { REASONING_LEVELS } from './catalog'
import { softEfforts } from './softEfforts'
import type { ModelPolicy, OrchestrationRules, RoutingRule, ThreadRules } from './rulesValues'
import { REVIEW_ROUNDS_MAX, RULE_ROLES, STANDING_LINES_MAX, STANDING_LINE_CHARS, cleanStanding, type EffectiveRules, type StandingPatch, type StandingRules } from './standingRules'

// The shapes, the defaults and every rule that reads them are plain values in rulesValues.ts, so a reader that only
// needs those (the window's first paint) carries no zod. This file is the schemas and the parsers over them.
export * from './rulesValues'

/**
 * Structured orchestration rules — objective settings, not prose. Two
 * halves: CONDUCT bounds what the orchestrator itself may do (enforced in
 * code where possible: tool denial, spawn caps), ROUTING is an ordered
 * table mapping kinds of work to an exact provider/model/effort. The
 * ability to spawn any model from any provider is app mechanics, baked
 * into the prompt — these rules only decide what gets picked.
 */

const ReasoningEnum = z.enum(REASONING_LEVELS)

/** Per-model spawn policy, keyed `provider:modelId` in rules.models.
 *  A missing entry means OFF: a model the person never allowed is not
 *  spawned (a new static catalog model waits for them to turn it on). A
 *  probed row the copy lacks takes its default (`withProbedDefaults`), so
 *  Off is written as `approved: false`.
 *  `approved`: `true` for every thread, `'orchestrators'` only when an
 *  orchestration thread or an orchestrator agent (a master, from wave 1)
 *  spawns, `false` for none (CLAUDE.md "Master threads"). */
export const ModelPolicySchema = z.object({
  approved: z.union([z.boolean(), z.literal('orchestrators')]).default(true),
  /** effort bounds, clamped to the model's ladder; absent = its lowest and highest step. A mode rung
   *  (`persistent`) is open only when `maxReasoning` names it (rulesValues.ts sliceLadder). */
  minReasoning: ReasoningEnum.optional(),
  maxReasoning: ReasoningEnum.optional()
})

export const RoutingRuleSchema = z.object({
  id: z.string(),
  /** when this rule applies — shown to the orchestrator verbatim */
  task: z.string(),
  provider: z.enum(['claude', 'codex', 'cursor', 'grok', 'opencode', 'pi', 'omp', 'fx', 'muse', 'antigravity']),
  /** model id; '' = the provider's default */
  model: z.string().default(''),
  reasoning: ReasoningEnum.default('medium'),
  enabled: z.boolean().default(true)
})

export const OrchestrationRulesSchema = z.object({
  conduct: z.object({
    /** strict: delegate everything; balanced: trivial glue itself; free */
    delegation: z.enum(['strict', 'balanced', 'free']).default('strict'),
    /** may the orchestrator edit files itself? (enforced: tool denial) */
    selfEdit: z.boolean().default(false),
    /** may it run shell commands itself? (enforced: tool denial) */
    selfShell: z.boolean().default(true),
    /** verify subagent reports before relaying them */
    verifyResults: z.boolean().default(true),
    /** rerun weak output on a smarter model without asking */
    escalate: z.boolean().default(true),
    /** isolate writing subagents in git worktrees */
    useWorktrees: z.boolean().default(true),
    /** subagents running at once; 0 = unlimited (enforced in spawn_agent) */
    maxParallel: z.number().int().min(0).max(128).default(4),
    /** total subagents per thread; 0 = unlimited (enforced in spawn_agent) */
    maxAgents: z.number().int().min(0).max(200).default(0)
  }),
  /** subagent model policies by `provider:modelId`; {} = none approved */
  models: z.record(z.string(), ModelPolicySchema).default({}),
  routing: z.array(RoutingRuleSchema),
  /** the static catalog keys this copy has seen (rulesValues.ts `withNewRowDefaults`) */
  seen: z.array(z.string()).optional()
})

const ProviderEnum = z.enum(['claude', 'codex', 'cursor', 'grok', 'opencode', 'pi', 'omp', 'fx', 'muse', 'antigravity'])

/** One row of a master's model recipe (standingRules.ts RolePick). */
export const RolePickSchema = z.object({
  provider: ProviderEnum.optional(),
  model: z.string().min(1).max(200),
  reasoning: ReasoningEnum.optional(),
  context1m: z.boolean().optional()
})

const ReviewRuleSchema = z.object({
  opus: z.number().min(0).max(10),
  sol: z.number().min(0).max(10),
  rounds: z.number().int().min(0).max(REVIEW_ROUNDS_MAX),
  /** a kind of review from his book, by id or name (shared/reviewBook.ts) */
  recipe: z.string().trim().min(1).max(80).optional(),
  start: z.enum(['rest', 'asked']).optional()
})
const StandingLinesSchema = z.array(z.string().max(STANDING_LINE_CHARS)).max(STANDING_LINES_MAX)
const roleShape = <T extends z.ZodType>(row: T) => Object.fromEntries(RULE_ROLES.map((r) => [r, row])) as Record<(typeof RULE_ROLES)[number], T>

/** A master's standing rules as stored on its row (standingRules.ts StandingRules). */
export const StandingRulesSchema = z.object({
  recipe: z.object(roleShape(RolePickSchema.optional())).optional(),
  review: ReviewRuleSchema.optional(),
  tests: z.enum(['touched', 'suite']).optional(),
  ask: z.enum(['never', 'interview']).optional(),
  lines: StandingLinesSchema.optional(),
  askPlan: z.boolean().optional()
})

/** The rules a thread obeys, whole (standingRules.ts EffectiveRules): what one host tells another of a master it holds. */
export const EffectiveRulesSchema = z.object({
  recipe: z.object(roleShape(RolePickSchema.optional())),
  review: ReviewRuleSchema,
  tests: z.enum(['touched', 'suite']),
  ask: z.enum(['never', 'interview']),
  lines: StandingLinesSchema,
  /** His playbook's batch lines (playbook/page.ts); absent from a host older than the page. */
  his: z.array(z.string().max(STANDING_LINE_CHARS)).max(64).optional(),
  askPlan: z.boolean().optional()
})

/** `batch_rules`' standing fields (standingRules.ts StandingPatch): a field sets, null puts it back. */
export const StandingPatchSchema = z.object({
  recipe: z.object(roleShape(RolePickSchema.nullable().optional())).nullable().optional(),
  review: ReviewRuleSchema.extend({ recipe: z.string().trim().min(1).max(80).nullable(), start: z.enum(['rest', 'asked']).nullable() }).partial().nullable().optional(),
  tests: z.enum(['touched', 'suite']).nullable().optional(),
  ask: z.enum(['never', 'interview']).nullable().optional(),
  lines: StandingLinesSchema.nullable().optional()
})

/**
 * Per-thread tune, set when an orchestration thread is created: the
 * workspace/global rules stay the DEFAULT, each conduct setting can be
 * overridden for this one run, and free-text instructions ride along
 * into the orchestrator's prompt. Absent keys inherit. `standing` is a
 * master's rules for its batch (standingRules.ts).
 */
export const ThreadRulesSchema = z.object({
  // Spelled out rather than derived from OrchestrationRulesSchema: that
  // schema's .default()s would fill every missing key at parse time,
  // turning "inherit" into a frozen copy of today's defaults.
  conduct: z
    .object({
      delegation: z.enum(['strict', 'balanced', 'free']).optional(),
      selfEdit: z.boolean().optional(),
      selfShell: z.boolean().optional(),
      verifyResults: z.boolean().optional(),
      escalate: z.boolean().optional(),
      useWorktrees: z.boolean().optional(),
      maxParallel: z.number().int().min(0).max(128).optional(),
      maxAgents: z.number().int().min(0).max(200).optional()
    })
    .optional(),
  instructions: z.string().optional(),
  standing: StandingRulesSchema.optional()
})

/** A tune with nothing in it is no tune: null, so the row stores none. A master's standing rules are kept clean (standingRules.ts cleanStanding). */
export function tidyThreadRules(t: ThreadRules | null | undefined): ThreadRules | null {
  if (!t) return null
  const hasConduct = t.conduct && Object.keys(t.conduct).length > 0
  const standing = cleanStanding(t.standing)
  if (!hasConduct && !t.instructions?.trim() && !standing) return null
  const { standing: _raw, ...rest } = t
  return standing ? { ...rest, standing } : rest
}

/** Parse a stored per-thread tune; invalid or empty → null. */
export function parseThreadRules(raw: string | null): ThreadRules | null {
  if (!raw) return null
  try {
    return tidyThreadRules(ThreadRulesSchema.parse(JSON.parse(raw)))
  } catch {
    return null
  }
}

/** Parse stored JSON; anything invalid falls back to the defaults. */
export function parseRules(raw: string | null): OrchestrationRules | null {
  if (!raw) return null
  try {
    // A rung a newer build saved and this one lacks is read as not set, never as a set that cannot be read (softEfforts.ts).
    return OrchestrationRulesSchema.parse(softEfforts(JSON.parse(raw)))
  } catch {
    return null
  }
}

// The schemas and the plain shapes are one thing: a field added to either without the other fails here.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const _shapes: [
  Same<z.infer<typeof ModelPolicySchema>, ModelPolicy>,
  Same<z.infer<typeof RoutingRuleSchema>, RoutingRule>,
  Same<z.infer<typeof OrchestrationRulesSchema>, OrchestrationRules>,
  Same<z.infer<typeof ThreadRulesSchema>, ThreadRules>,
  Same<z.infer<typeof StandingRulesSchema>, StandingRules>,
  Same<z.infer<typeof StandingPatchSchema>, StandingPatch>,
  Same<z.infer<typeof EffectiveRulesSchema>, EffectiveRules>
] = [true, true, true, true, true, true, true]
void _shapes
