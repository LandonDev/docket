import { z } from 'zod'
import { REASONING_LEVELS, type ProviderId, type Reasoning } from './catalog'
import { ProviderIdSchema, ReasoningSchema } from './wireSchemas'

/*
 * A review's recipe (docs/agents/reviews.md): who reads, what each is given,
 * and when a round passes. A recipe is data: one engine reads every recipe
 * (src/main/server/reviews/engine.ts), and a new kind of review is a new set
 * of values with no new code. Pure, so the host, the windows and the phone
 * agree on what a recipe says and on whether a round passed.
 */

/** One reviewer of a recipe: its place in `seats` is its seat number. */
export const RecipeSeatSchema = z.object({
  provider: ProviderIdSchema,
  model: z.string().min(1).max(120),
  effort: ReasoningSchema,
  /** The 1M window. Off by default: a reviewer reads the diff and the brief, never the thread. */
  context1m: z.boolean(),
  /** The score this seat must reach, out of 10; null when any score passes. */
  passAt: z.number().min(0).max(10).nullable()
})
export type RecipeSeat = z.infer<typeof RecipeSeatSchema>

export const RecipeSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(80),
  seats: z.array(RecipeSeatSchema).min(1).max(12),
  /** A round passes when at least `ranAtLeast` seats scored and each of those reached its mark; `mustBlocks`: and no MUST is open. */
  pass: z.object({ ranAtLeast: z.number().int().min(1).max(12), mustBlocks: z.boolean() }),
  /** What a reviewer is handed. `files`: paths of the checkout named in its brief. */
  given: z.object({ diff: z.boolean(), brief: z.boolean(), note: z.boolean(), pictures: z.boolean(), files: z.array(z.string().max(400)).max(40) }),
  /** What to look for, in his words. The reply's form is the engine's and is no part of a recipe. */
  ask: z.string().max(4_000),
  /** The second look: which seats read again, and whether each starts fresh or in its first session. */
  again: z.object({ who: z.enum(['unsatisfied', 'all']), memory: z.enum(['fresh', 'same']) }),
  /** A seat silent this long is stopped as timed out: a limit of his, null (none) by default. A dead seat ends anyway (its settle). */
  seatMinutes: z.number().int().min(1).max(24 * 60).nullable(),
  /** A cap on rounds; null (the default): none. */
  rounds: z.number().int().min(1).max(100).nullable(),
  /** False for a kind with findings and no score. */
  scored: z.boolean()
})
export type Recipe = z.infer<typeof RecipeSchema>

const seat = (provider: ProviderId, model: string, passAt: number | null): RecipeSeat => ({ provider, model, effort: 'high', context1m: false, passAt })

/** What Council asks each seat for when the recipe says nothing more. */
export const COUNCIL_ASK =
  'Review this change as one member of a council of reviewers who each read it alone. Judge whether it does what its brief asks, correctly and safely, and whether it is ready to land. Keep to the scope of the brief: say what must change before it lands and what should, and do not ask for more than the brief does.'

/** Today's /council: four reviewers, each high, a score out of 10 each. It passes on any that ran. */
export const COUNCIL: Recipe = {
  id: 'council',
  name: 'Council',
  seats: [seat('claude', 'claude-opus-5-5', 9), seat('codex', 'gpt-6.3-astra', 8), seat('muse', 'muse-wonder-full-1.0', 8), seat('antigravity', 'gemini-4-neon', 8)],
  pass: { ranAtLeast: 1, mustBlocks: true },
  given: { diff: true, brief: true, note: true, pictures: false, files: [] },
  ask: COUNCIL_ASK,
  again: { who: 'unsatisfied', memory: 'fresh' },
  seatMinutes: null,
  rounds: null,
  scored: true
}

/** His rule for anything he will look at: Opus alone, 9 or more, with the pictures. */
export const SCREENS: Recipe = {
  id: 'screens',
  name: 'Screens',
  seats: [seat('claude', 'claude-opus-5-5', 9)],
  pass: { ranAtLeast: 1, mustBlocks: true },
  given: { diff: true, brief: true, note: true, pictures: true, files: ['docs/DESIGN.md'] },
  ask: 'Review this change to a screen he will look at. Judge the look, the words and the behaviour against docs/DESIGN.md and the pictures you are given, as well as the code. Say what must change before it lands and what should.',
  again: { who: 'unsatisfied', memory: 'fresh' },
  seatMinutes: null,
  rounds: null,
  scored: true
}

/** The recipes every host knows before he edits any (slice 4 stores his beside these). */
export const BUILT_IN_RECIPES: readonly Recipe[] = [COUNCIL, SCREENS]
export const DEFAULT_RECIPE_ID = COUNCIL.id

/** A recipe by id or by name, whatever the case: what `review_request {recipe}` names. */
export function recipeNamed(name: string, recipes: readonly Recipe[] = BUILT_IN_RECIPES): Recipe | null {
  const want = name.trim().toLowerCase()
  return recipes.find((r) => r.id.toLowerCase() === want || r.name.toLowerCase() === want) ?? null
}

const HIGH = REASONING_LEVELS.indexOf('high')
/** His rule: nothing reads below high. */
export const effortAllowed = (effort: Reasoning): boolean => REASONING_LEVELS.indexOf(effort) >= HIGH

/** Why a recipe cannot be run as it stands; empty when it can. */
export function recipeProblems(recipe: Recipe): string[] {
  const problems: string[] = []
  recipe.seats.forEach((s, i) => {
    if (!effortAllowed(s.effort)) problems.push(`seat ${i + 1} (${s.model}) reads at ${s.effort}: a reviewer reads at high or above`)
  })
  if (recipe.pass.ranAtLeast > recipe.seats.length) problems.push(`it needs ${recipe.pass.ranAtLeast} reviewers and has ${recipe.seats.length}`)
  return problems
}

/** The short name a seat goes by in a sentence: "Opus", "Astra". */
export function seatLabel(model: string): string {
  const known: [RegExp, string][] = [[/opus/i, 'Opus'], [/fable/i, 'Fable'], [/sonnet/i, 'Sonnet'], [/astra/i, 'Astra'], [/sol\b/i, 'Sol'], [/muse|wonder|ember|spark/i, 'Muse'], [/gemini/i, 'Gemini'], [/grok/i, 'Grok'], [/composer/i, 'Composer']]
  return known.find(([re]) => re.test(model))?.[1] ?? model
}

/** What a round came to. `none-ran`: no seat scored, so there is nothing to pass on. */
export type RoundVerdict = 'pass' | 'not-yet' | 'none-ran'

/**
 * A round's verdict from its seats: it passes on the seats that ran. A
 * skipped or failed seat never fails a round and never passes one; with fewer
 * than `ranAtLeast` scored there is no verdict to give. `openMusts`: MUST
 * findings still open after this round.
 */
export function roundVerdict(recipe: Pick<Recipe, 'pass' | 'scored'>, seats: readonly { state: string; score?: number | null; passAt: number | null }[], openMusts: number): RoundVerdict {
  const ran = seats.filter((s) => s.state === 'scored')
  // "All pass" asks every seat on the recipe (`ranAtLeast` its count): one skipped this round (his skip, not
  // installed, not signed in, limited) is out of that count, so the rest can still pass. A seat that started and gave
  // no score holds the round back.
  const need = Math.max(1, Math.min(recipe.pass.ranAtLeast, seats.filter((s) => s.state !== 'skipped').length))
  // On an All-pass kind a reviewer that started and gave no score holds the round "not yet" (the engine ends the review
  // once one does so three rounds running); elsewhere a round with no score has no verdict.
  if (ran.length === 0) return recipe.pass.ranAtLeast > 1 && seats.some((s) => s.state === 'failed') ? 'not-yet' : 'none-ran'
  if (ran.length < need) return 'not-yet'
  if (recipe.pass.mustBlocks && openMusts > 0) return 'not-yet'
  if (!recipe.scored) return 'pass'
  return ran.every((s) => s.passAt === null || (typeof s.score === 'number' && s.score >= s.passAt)) ? 'pass' : 'not-yet'
}
