import { CATALOG, type ProviderId, type Reasoning } from './catalog'
import { STANDING_HEADING } from './preamble'
import { MASTER_WORD_RULE } from './threadWord'
import { batchShare } from './playbook/share'

export { STANDING_HEADING }

/**
 * A master's standing rules (docs/agents/master-threads.md "Standing
 * rules"): what the person would otherwise type into every brief, kept on
 * the master's row (`ThreadRules.standing`) and obeyed by every thread of
 * its batch. A model recipe per role, a review bar with a round cap, a test
 * scope, an ask setting, and free lines in his words. Plain values and the
 * rules that read them, no zod (the schema is rules.ts StandingRulesSchema):
 * the host resolves and delivers them (src/main/server/masterRules.ts), the
 * dialog edits them (master/RulesDialog.tsx).
 */

export const RULE_ROLES = ['planner', 'implementer', 'prototype', 'research', 'computer'] as const
export type RuleRole = (typeof RULE_ROLES)[number]

export const ROLE_LABEL: Record<RuleRole, string> = {
  planner: 'Planner',
  implementer: 'Implementer',
  prototype: 'Prototype',
  research: 'Research',
  computer: 'Mac and computer use'
}

/** One row of the recipe: the model a role runs on, with its effort and window. */
export interface RolePick {
  /** absent: the provider that serves the model id */
  provider?: ProviderId
  model: string
  reasoning?: Reasoning
  context1m?: boolean
}

/**
 * A review passes at these scores; `rounds` caps the loop, 0 skips reviews. `recipe` names a kind of review from his
 * book (shared/reviewBook.ts) for the batch's reviews, laid under these numbers (`forEngine`); absent, each review
 * takes the kind its project, workspace or the book's table gives. `start`: `rest` starts a build thread's review
 * when it comes to rest with new commits, `asked` (absent) when the thread asks.
 */
export interface ReviewRule {
  opus: number
  sol: number
  rounds: number
  recipe?: string
  start?: 'rest' | 'asked'
}

export type TestScope = 'touched' | 'suite'
export type AskSetting = 'never' | 'interview'

/** What one master set. An absent field follows the master above it, or the defaults. */
export interface StandingRules {
  recipe?: Partial<Record<RuleRole, RolePick>>
  review?: ReviewRule
  tests?: TestScope
  ask?: AskSetting
  /** his standing lines, as written; set, the list replaces the inherited one */
  lines?: string[]
  /** His limit on the batch's run plan (docs/agents/run-plan.md "Beginning"): it waits for his Start. Written by his
   *  press alone (`session.setThreadRules`); no field of `batch_rules` names it. */
  askPlan?: boolean
}

/** The rules a thread obeys: the defaults with every master up its chain laid on. */
export interface EffectiveRules {
  recipe: Partial<Record<RuleRole, RolePick>>
  review: ReviewRule
  tests: TestScope
  ask: AskSetting
  lines: string[]
  /**
   * His own lines from his playbook page (shared/playbook/page.ts) that reach batch threads: laid under the chain,
   * never replaced by a master's `lines`. Absent in a word from a host older than the page.
   */
  his?: string[]
  /** a run plan waits for his Start; absent: it begins when its master files it */
  askPlan?: boolean
}

/** What `batch_rules` takes: a field sets, null puts it back to what the master above (or the default) says. */
export interface StandingPatch {
  recipe?: Partial<Record<RuleRole, RolePick | null>> | null
  review?: (Partial<Omit<ReviewRule, 'recipe' | 'start'>> & { recipe?: string | null; start?: ReviewRule['start'] | null }) | null
  tests?: TestScope | null
  ask?: AskSetting | null
  lines?: string[] | null
}

export const STANDING_LINES_MAX = 24
export const STANDING_LINE_CHARS = 500
export const REVIEW_ROUNDS_MAX = 20

/** Every batch's rules until its master says otherwise. No recipe: a start with no model named runs as it did. */
export const DEFAULT_STANDING: EffectiveRules = {
  recipe: {},
  review: { opus: 9, sol: 8, rounds: 2 },
  tests: 'touched',
  ask: 'never',
  lines: [],
  his: []
}

const trimLines = (lines: readonly string[] | undefined): string[] =>
  (lines ?? []).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)

const cleanPick = (pick: RolePick): RolePick | null => {
  const model = pick.model?.trim()
  if (!model) return null
  return {
    ...(pick.provider ? { provider: pick.provider } : {}),
    model,
    ...(pick.reasoning ? { reasoning: pick.reasoning } : {}),
    ...(pick.context1m === undefined ? {} : { context1m: pick.context1m })
  }
}

/** Stored rules as written: lines trimmed, empty rows and empty fields dropped; null when nothing is set. */
export function cleanStanding(raw: StandingRules | null | undefined): StandingRules | null {
  if (!raw) return null
  const out: StandingRules = {}
  const recipe: Partial<Record<RuleRole, RolePick>> = {}
  for (const role of RULE_ROLES) {
    const pick = raw.recipe?.[role] ? cleanPick(raw.recipe[role]!) : null
    if (pick) recipe[role] = pick
  }
  if (Object.keys(recipe).length) out.recipe = recipe
  if (raw.review) {
    const recipe = raw.review.recipe?.trim()
    out.review = { opus: raw.review.opus, sol: raw.review.sol, rounds: raw.review.rounds, ...(recipe ? { recipe } : {}), ...(raw.review.start === 'rest' ? { start: 'rest' as const } : {}) }
  }
  if (raw.tests) out.tests = raw.tests
  if (raw.ask) out.ask = raw.ask
  if (raw.lines) out.lines = trimLines(raw.lines)
  if (raw.askPlan !== undefined) out.askPlan = raw.askPlan
  return Object.keys(out).length ? out : null
}

/** One master's rules laid over what stood above it: a recipe row, the review bar, the scope, the ask setting and the lines each win when set. */
export function overlayStanding(base: EffectiveRules, own: StandingRules | null | undefined): EffectiveRules {
  if (!own) return base
  return {
    recipe: { ...base.recipe, ...(own.recipe ?? {}) },
    review: own.review ?? base.review,
    tests: own.tests ?? base.tests,
    ask: own.ask ?? base.ask,
    lines: own.lines ?? base.lines,
    // His lines stand under every master: a master's own list never drops them.
    his: base.his ?? [],
    ...((own.askPlan ?? base.askPlan) ? { askPlan: true } : {})
  }
}

/** The rules under a chain of masters, the top one first. */
export function effectiveStanding(chain: readonly (StandingRules | null | undefined)[]): EffectiveRules {
  return chain.reduce<EffectiveRules>(overlayStanding, DEFAULT_STANDING)
}

const samePick = (a: RolePick | undefined, b: RolePick | undefined): boolean =>
  !a || !b ? !a && !b : (a.provider ?? '') === (b.provider ?? '') && a.model === b.model && (a.reasoning ?? '') === (b.reasoning ?? '') && !!a.context1m === !!b.context1m

const sameRecipe = (a: EffectiveRules['recipe'], b: EffectiveRules['recipe']): boolean => RULE_ROLES.every((r) => samePick(a[r], b[r]))
const sameReview = (a: ReviewRule, b: ReviewRule): boolean =>
  a.opus === b.opus && a.sol === b.sol && a.rounds === b.rounds && (a.recipe ?? '') === (b.recipe ?? '') && (a.start ?? 'asked') === (b.start ?? 'asked')
const sameLines = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i])

export function sameStanding(a: EffectiveRules, b: EffectiveRules): boolean {
  return sameRecipe(a.recipe, b.recipe) && sameReview(a.review, b.review) && a.tests === b.tests && a.ask === b.ask && sameLines(a.lines, b.lines) && sameLines(a.his ?? [], b.his ?? []) && !!a.askPlan === !!b.askPlan
}

/**
 * What a save of the form writes on the master's row: its own rules as they
 * stand, with only the fields the person changed since the form opened laid
 * on. A field he changed back to what stands above is dropped (it follows
 * again); one he did not touch keeps what the row held, an override that
 * happens to match the master above included, and whatever the master
 * itself set while the form was open.
 */
export function ownAfterEdit(own: StandingRules | null | undefined, inherited: EffectiveRules, opened: EffectiveRules, edited: EffectiveRules): StandingRules | null {
  const next: StandingRules = { ...(own ?? {}) }
  const recipe = { ...(next.recipe ?? {}) }
  for (const role of RULE_ROLES) {
    if (samePick(edited.recipe[role], opened.recipe[role])) continue
    if (!edited.recipe[role] || samePick(edited.recipe[role], inherited.recipe[role])) delete recipe[role]
    else recipe[role] = edited.recipe[role]
  }
  if (Object.keys(recipe).length) next.recipe = recipe
  else delete next.recipe
  if (!sameReview(edited.review, opened.review)) {
    // Each part of the bar he changed, on the bar as it stands: a score the master set meanwhile stays.
    const stands = next.review ?? inherited.review
    const changed = <K extends keyof ReviewRule>(k: K): ReviewRule[K] => (edited.review[k] !== opened.review[k] ? edited.review[k] : stands[k])
    const recipe = changed('recipe')
    const start = changed('start')
    const review: ReviewRule = { opus: changed('opus'), sol: changed('sol'), rounds: changed('rounds'), ...(recipe ? { recipe } : {}), ...(start ? { start } : {}) }
    if (sameReview(review, inherited.review)) delete next.review
    else next.review = review
  }
  if (edited.tests !== opened.tests) {
    if (edited.tests === inherited.tests) delete next.tests
    else next.tests = edited.tests
  }
  if (edited.ask !== opened.ask) {
    if (edited.ask === inherited.ask) delete next.ask
    else next.ask = edited.ask
  }
  const lines = trimLines(edited.lines)
  if (!sameLines(lines, opened.lines)) {
    if (sameLines(lines, inherited.lines)) delete next.lines
    else next.lines = lines
  }
  if (!!edited.askPlan !== !!opened.askPlan) next.askPlan = !!edited.askPlan
  return cleanStanding(next)
}

/** `batch_rules`' fields laid on a master's own rules; `inherited` is what stands above it (a partial review bar fills from there). */
export function patchStanding(own: StandingRules | null | undefined, patch: StandingPatch, inherited: EffectiveRules = DEFAULT_STANDING): StandingRules | null {
  const next: StandingRules = { ...(own ?? {}) }
  if (patch.recipe === null) delete next.recipe
  else if (patch.recipe) {
    const recipe = { ...(next.recipe ?? {}) }
    for (const role of RULE_ROLES) {
      const pick = patch.recipe[role]
      if (pick === null) delete recipe[role]
      else if (pick) recipe[role] = pick
    }
    next.recipe = recipe
  }
  if (patch.review === null) delete next.review
  else if (patch.review) {
    // A field sent as null goes back to following: a kind of review the book's tables give, reviews when asked.
    const { recipe, start, ...scores } = patch.review
    const review: ReviewRule = { ...(next.review ?? inherited.review), ...scores }
    if (recipe === null) delete review.recipe
    else if (recipe !== undefined) review.recipe = recipe
    if (start === null) delete review.start
    else if (start !== undefined) review.start = start
    next.review = review
  }
  if (patch.tests === null) delete next.tests
  else if (patch.tests) next.tests = patch.tests
  if (patch.ask === null) delete next.ask
  else if (patch.ask) next.ask = patch.ask
  if (patch.lines === null) delete next.lines
  else if (patch.lines) next.lines = patch.lines
  return cleanStanding(next)
}

/** Does a `batch_rules` call name any standing field? */
export function hasStandingPatch(patch: StandingPatch): boolean {
  return (['recipe', 'review', 'tests', 'ask', 'lines'] as const).some((k) => patch[k] !== undefined)
}

// ── the recipe ────────────────────────────────────────────────────────

/** The recipe row a start reads: the one the call names, else the thread type's. A chat has none. */
export function roleOfStart(threadType: string | null | undefined, role?: RuleRole | null): RuleRole | null {
  if (role) return role
  switch (threadType) {
    case 'planning':
    case 'project-plan':
      return 'planner'
    case 'implementation':
    case 'orchestration':
      return 'implementer'
    case 'research':
      return 'research'
    case 'prototype':
      return 'prototype'
    default:
      return null
  }
}

/** A start's run settings as the caller named them. */
export interface StartCall {
  provider: ProviderId
  model?: string
  reasoning?: Reasoning
  context1m?: boolean
}

/**
 * A start laid against its recipe row. A call that names no model takes the
 * row's model, effort and window; one that names the row's own model takes
 * what it left out. A call that names something else runs as called, and
 * `differs` says so in words: nothing is refused.
 */
export function fillFromRecipe(call: StartCall, pick: RolePick | undefined, role: RuleRole | null): { call: StartCall; filled: boolean; differs: string | null } {
  if (!pick || !role) return { call, filled: false, differs: null }
  const row = `the master's recipe for ${ROLE_LABEL[role].toLowerCase()} is ${pickWords(pick)}`
  if (call.model && call.model !== pick.model) return { call, filled: false, differs: `started as called on ${call.model}; ${row}` }
  const next: StartCall = {
    provider: call.model ? call.provider : (pick.provider ?? call.provider),
    model: pick.model,
    ...((call.reasoning ?? pick.reasoning) ? { reasoning: call.reasoning ?? pick.reasoning } : {}),
    ...((call.context1m ?? pick.context1m) === undefined ? {} : { context1m: call.context1m ?? pick.context1m })
  }
  const off: string[] = []
  if (call.reasoning && pick.reasoning && call.reasoning !== pick.reasoning) off.push(`effort ${call.reasoning}`)
  if (call.context1m !== undefined && pick.context1m !== undefined && call.context1m !== pick.context1m) off.push(call.context1m ? 'the 1M window' : 'no 1M window')
  const filled = !call.model || (!call.reasoning && !!pick.reasoning) || (call.context1m === undefined && pick.context1m !== undefined)
  return { call: next, filled, differs: off.length ? `started as called with ${off.join(' and ')}; ${row}` : null }
}

/**
 * The id alone says how the model runs: exactly one provider lists it. A
 * Meta model sits under claude, codex and muse, and an id only a host's
 * live catalog knows sits under none here: for those the row's provider is
 * part of what it says.
 */
const plainId = (model: string): boolean => (Object.keys(CATALOG) as ProviderId[]).filter((p) => CATALOG[p].models.some((m) => m.id === model)).length === 1

/** A recipe row by its ids, as a tool call takes them: `claude-opus-5-5 high 1M`, with its provider apart where the id alone does not name it (`muse-wonder-1.0 (provider codex) high`). */
export function pickWords(pick: RolePick): string {
  const via = pick.provider && !plainId(pick.model) ? `(provider ${pick.provider})` : null
  return [pick.model, via, pick.reasoning, pick.context1m ? '1M' : null].filter(Boolean).join(' ')
}

/** An effort as the model picker names it. */
const cap = (s: string): string => (s === 'xhigh' ? 'Extra high' : s.charAt(0).toUpperCase() + s.slice(1))

/** A recipe row as a person reads it: `Opus 5.5 High 1M`. A model the catalog does not know keeps its id. */
export function pickLabel(pick: RolePick): string {
  const providers = pick.provider ? [pick.provider] : (Object.keys(CATALOG) as ProviderId[])
  let label = pick.model
  for (const p of providers) {
    const info = CATALOG[p]?.models.find((m) => m.id === pick.model)
    if (info) {
      label = info.label
      break
    }
  }
  const via = pick.provider && !plainId(pick.model) ? `(${CATALOG[pick.provider]?.label ?? pick.provider})` : null
  return [label, via, pick.reasoning ? cap(pick.reasoning) : null, pick.context1m ? '1M' : null].filter(Boolean).join(' ')
}

// ── the words ─────────────────────────────────────────────────────────

const score = (n: number): string => String(Number(n.toFixed(2)))
const rounds = (n: number): string => `${n} round${n === 1 ? '' : 's'}`

type Part = 'recipe' | 'review' | 'tests' | 'ask'

/** How every review line opens: the review skills read the pass scores and the round cap from a line that starts so. */
export const REVIEWS_OPEN = 'Reviews (/council, /sol-loop)'
/**
 * No review runs unless one was asked for. Every thread reads this once: a batch thread at the head of its rules'
 * review line, any other in its mechanics (orchestration.ts `noReviewFor`).
 */
export const NO_REVIEW = `${REVIEWS_OPEN}, review_request and reviewer agents: none unless the person, a standing rule, your brief, another thread or a skill you follow asks for one.`

/**
 * Each rule as the sentence a thread reads; a Work thread has no reviews or
 * tests to be told about. `whole` marks the recipe as the full list now (a
 * change: a role it no longer names has no row). The review line keeps its
 * opening words (`REVIEWS_OPEN`).
 */
export function standingSentences(rules: EffectiveRules, work: boolean, whole = false): Partial<Record<Part, string>> {
  const rows = RULE_ROLES.filter((r) => rules.recipe[r]).map((r) => `${ROLE_LABEL[r].toLowerCase()} ${pickWords(rules.recipe[r]!)}`)
  return {
    ...(rows.length
      ? { recipe: `Models${whole ? ', the whole list now,' : ''} for a thread or subagent you start, where your tools offer the row's model: ${rows.join('; ')}. Name another only when your brief does; never start a thread only to match a row.` }
      : {}),
    ...(work
      ? {}
      : {
          review:
            rules.review.rounds === 0
              ? `${REVIEWS_OPEN} or any other review: skip them, even where your brief asks for one.`
              : `${NO_REVIEW} If so: ${rules.review.recipe ? `the kind of review is ${rules.review.recipe}; ` : ''}pass when each reviewer it has reaches its score, Opus ${score(rules.review.opus)} and Sol ${score(rules.review.sol)}; stop after ${rounds(rules.review.rounds)} and say what is left in your final message.`,
          tests: rules.tests === 'suite' ? 'Tests: run the whole suite before you land.' : 'Tests: run the ones you wrote or touched, not the whole suite.'
        }),
    ask:
      rules.ask === 'interview'
        ? 'Questions: ask the person when a choice is theirs to make.'
        : `Questions: ask the person no questions; make the choice you would have asked about and record it with note_decision.${work ? ' An act that is held still goes to the outbox.' : ''}`
  }
}

const PARTS: Part[] = ['recipe', 'review', 'tests', 'ask']

/** His playbook's batch lines, printed first and held to their share of the block (playbook/page.ts). */
const hisFirst = (rules: EffectiveRules): string[] => (rules.his?.length ? batchShare(rules.his) : [])

/**
 * The block a batch thread's first message carries after the project's
 * rules (projectPreamble.ts): the heading, one line on whose they are, then
 * a line per rule and his own lines as written.
 */
export function standingBlock(rules: EffectiveRules, opts: { work?: boolean; batch?: boolean } = {}): string {
  const said = standingSentences(rules, !!opts.work)
  const lines = [...hisFirst(rules), ...PARTS.flatMap((p) => (said[p] ? [said[p]!] : [])), ...rules.lines]
  // A batch thread itself is the one its master writes to (threadWord.ts): its subagents hear from their parent.
  const word = opts.batch ? `\n\n${MASTER_WORD_RULE}` : ''
  return `${STANDING_HEADING}\n\nYour batch's master thread holds these for the person. They bind you and every thread or subagent you start (the app gives them to each: never copy them into a brief), and win where the project's rules differ.\n${lines.map((l) => `- ${l}`).join('\n')}${word}`
}

/**
 * What a running thread hears when the rules it was started with changed:
 * the rules that differ, as they now read, in one block. '' when nothing a
 * thread of its kind is told about differs. `before` null is a thread that
 * heard none (one adopted into the batch): it hears them all.
 */
export function changeLine(before: EffectiveRules | null, after: EffectiveRules, opts: { work?: boolean } = {}): string {
  const now = standingSentences(after, !!opts.work)
  if (!before) {
    const lines = [...hisFirst(after), ...PARTS.flatMap((p) => (now[p] ? [now[p]!] : [])), ...after.lines]
    return `<master-rules>\nYou are in a master thread's batch. Its standing rules bind you and every subagent you start:\n${lines.map((l) => `- ${l}`).join('\n')}\n</master-rules>`
  }
  const was = standingSentences(before, !!opts.work)
  const out: string[] = []
  for (const p of PARTS) {
    if (now[p] === was[p]) continue
    out.push(p === 'recipe' ? (standingSentences(after, !!opts.work, true).recipe ?? 'Models: the master names none now; pick by your brief.') : (now[p] ?? ''))
  }
  for (const l of after.lines) if (!before.lines.includes(l)) out.push(l)
  const dropped = before.lines.filter((l) => !after.lines.includes(l))
  for (const l of dropped) out.push(`No longer a rule: "${l}"`)
  const hisNow = after.his ?? []
  const hisWas = before.his ?? []
  for (const l of hisNow) if (!hisWas.includes(l)) out.push(l)
  for (const l of hisWas) if (!hisNow.includes(l)) out.push(`No longer a rule: "${l}"`)
  const changed = out.filter(Boolean)
  if (changed.length === 0) return ''
  return `<master-rules>\nThe master's standing rules changed. From here on:\n${changed.map((l) => `- ${l}`).join('\n')}\n</master-rules>`
}

/**
 * The rules in one line, for a tool's answer and the dialog's read-back:
 * "planner Fable 5.2 High 1M, implementer Opus 5.5 High 1M · review Opus 9
 * and Sol 8, 2 rounds · touched tests · asks nothing · 2 lines".
 */
export function standingLine(rules: EffectiveRules): string {
  const rows = RULE_ROLES.filter((r) => rules.recipe[r]).map((r) => `${ROLE_LABEL[r].toLowerCase()} ${pickLabel(rules.recipe[r]!)}`)
  return [
    rows.length ? rows.join(', ') : 'no model recipe',
    rules.review.rounds === 0 ? 'no reviews' : `review ${rules.review.recipe ? `${rules.review.recipe}, ` : ''}Opus ${score(rules.review.opus)} and Sol ${score(rules.review.sol)}, ${rounds(rules.review.rounds)}`,
    rules.tests === 'suite' ? 'the whole suite' : 'touched tests',
    rules.ask === 'interview' ? 'may ask' : 'asks nothing',
    ...(rules.askPlan ? ['a run plan waits for his Start'] : []),
    ...(rules.lines.length ? [`${rules.lines.length} line${rules.lines.length === 1 ? '' : 's'}`] : [])
  ].join(' · ')
}

/** What a master hears when the person changed its standing rules in the dialog: how they read now. */
export function masterEditNotice(rules: EffectiveRules): string {
  return `<master-rules>\nThe person changed your batch's standing rules. They now read: ${standingLine(rules)}.${rules.lines.length ? ` The lines: ${rules.lines.map((l) => `"${l}"`).join('; ')}.` : ''} The app tells every thread of the batch; do not relay them.\n</master-rules>`
}

/** The Claude seats share the Opus mark. All other seats use Sol's. */
export function passMark(rule: ReviewRule | null, family: string): number | null {
  if (!rule) return null
  return /^(?:claude|opus|sonnet|haiku|fable)$/i.test(family) ? rule.opus : rule.sol
}
