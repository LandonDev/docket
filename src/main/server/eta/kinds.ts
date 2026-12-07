/**
 * What kind of work a step is, read from its name: estimates and what a
 * step truly took are kept by kind, since a review round and a landing run
 * nothing like a build (docs/agents/etas.md "Kinds").
 */
export const STEP_KINDS = ['read', 'build', 'proof', 'review', 'land', 'docs'] as const
export type StepKind = (typeof STEP_KINDS)[number]

const RULES: [StepKind, RegExp][] = [
  ['review', /\b(review\w*|council|sol[- ]loop|second opinion|audit\w*|critique)\b|\/(council|sol-loop)/i],
  ['land', /\b(land\w*|merge\w*|merge_branch|rebas\w*|ship\w*|commit\w*|push\w*|release\w*|deploy\w*|publish\w*)\b/i],
  ['proof', /\b(proof\w*|prov(e|es|ing)|verif\w+|e2e|tests?|testing|typecheck\w*|checks?|qa|smoke|measur\w+|replay\w*|guards?|gate)\b/i],
  ['docs', /\b(docs?|document\w*|notes?|journal|report\w*|write[- ]?up|changelog|readme|claude\.md)\b/i],
  ['read', /\b(read\w*|recon\w*|explor\w+|investigat\w+|study\w*|understand\w*|set ?up|setup|plan\w*|design\w*|research\w*|map\w*|survey\w*|find\w*|look\w*)\b/i]
]

/** The first kind whose words the name holds; a build otherwise. */
export function kindOf(name: string): StepKind {
  for (const [kind, re] of RULES) if (re.test(name)) return kind
  return 'build'
}

/** A model's family: estimates are kept by it, since a release changes little and a family much. */
export function familyOf(model: string): string {
  const m = /^(claude-)?([a-z]+)/.exec(model.toLowerCase().replace(/^cursor-/, ''))
  if (model.startsWith('gpt') || model.startsWith('codex')) return 'gpt'
  return m?.[2] ?? 'other'
}

/**
 * A thread's own estimate, written at the end of a task's name: "(40m)",
 * "(1h)", "(1h 30m)", "(~20 min)", "(2.5 hr)". The one list he sees carries
 * it, so there is no second list and no call of its own.
 */
const ESTIMATE = /\s*\(\s*~?\s*(?:(\d+(?:\.\d+)?)\s*h(?:rs?|ours?)?\.?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:ins?|inutes?)?\.?)?\s*\)\s*\.?\s*$/i
/** The most minutes one step may be given (a week): more is a slip of the hand. */
export const ESTIMATE_MAX_MINUTES = 7 * 24 * 60

/** The minutes a task's name ends with; null when it names none (or none above 0 and within a week). */
export function minutesIn(name: unknown): number | null {
  if (typeof name !== 'string') return null
  const m = ESTIMATE.exec(name)
  if (!m || (m[1] === undefined && m[2] === undefined)) return null
  const minutes = Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)
  return minutes > 0 && minutes <= ESTIMATE_MAX_MINUTES ? minutes : null
}

/** A task's name without the estimate it ends with. */
export function stripEstimate(name: string): string {
  const m = ESTIMATE.exec(name)
  return m && (m[1] !== undefined || m[2] !== undefined) ? name.slice(0, m.index).trimEnd() : name
}
