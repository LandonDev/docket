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

/** A model's family: the level a new version or an effort never yet seen starts from. */
export function familyOf(model: string): string {
  const m = /^(claude-)?([a-z]+)/.exec(model.toLowerCase().replace(/^cursor-/, ''))
  if (model.startsWith('gpt') || model.startsWith('codex')) return 'gpt'
  return m?.[2] ?? 'other'
}

/**
 * The reasoning effort a model runs at and its version, as the end of a
 * key under its family: `high/opus-5-5`. Effort alone moves the time a
 * task takes many times over, and two versions of one family may differ
 * by half again or more (.temp-code/reports/eta/public-knowledge.md §6
 * row 1). A length is kept at the whole path and read at the effort
 * (work.ts `runKey`); a level with few samples is pulled toward the one
 * above it (model.ts SHRINK).
 */
export function tierOf(model: string, effort?: string | null): string {
  const version = model.toLowerCase().replace(/^cursor-/, '').replace(/^claude-/, '').replace(/\[.*$/, '').replace(/[^a-z0-9.-]/g, '') || 'other'
  return `${(effort ?? '').toLowerCase().replace(/[^a-z]/g, '') || 'default'}/${version}`
}

/** Whose lengths a thread's are kept with: its type, its model's family, and under that the effort and the version. */
export interface Who {
  type: string
  family: string
  tier?: string
  /** the thread is one of a master's batch */
  batch?: boolean
  /** the harness that runs it (`claude`, `codex`, …): how a model's own minutes run is kept by it */
  harness?: string
  /** it is a master: at the start its runs are read apart from a chat's (a kickoff, then the wakes) */
  master?: boolean
  /** it is a subagent: its lengths are kept and read in trees of their own (model.ts `SubModel`) */
  sub?: boolean
}

/** A subagent's type is its role: `agent-explorer`, `agent-reviewer`, `agent-implementer`, `agent-orchestrator`. */
export const agentKind = (agentType?: string | null): string => `agent-${agentType || 'implementer'}`

export const whoOf = (meta: {
  threadType?: string | null
  model?: string | null
  reasoning?: string | null
  masterId?: string | null
  provider?: string | null
  isMaster?: boolean | null
  parentId?: string | null
  agentType?: string | null
}): Who => ({
  type: meta.parentId ? agentKind(meta.agentType) : (meta.threadType ?? 'chat'),
  family: familyOf(meta.model ?? ''),
  tier: tierOf(meta.model ?? '', meta.reasoning),
  // A subagent is in no batch of its own: the thread above it is.
  batch: !meta.parentId && !!meta.masterId,
  ...(meta.provider ? { harness: meta.provider } : {}),
  ...(meta.isMaster ? { master: true } : {}),
  ...(meta.parentId ? { sub: true } : {})
})

export { ESTIMATE_MAX_MINUTES, estimateIn, minutesIn, stripEstimate } from '@shared/estimate'
