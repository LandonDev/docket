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

export { ESTIMATE_MAX_MINUTES, minutesIn, stripEstimate } from '@shared/estimate'
