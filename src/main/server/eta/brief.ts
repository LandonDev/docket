/**
 * The words that brief a thread on keeping its expected time true (docs/agents/etas-briefs.md "The words"): a
 * build thread's three lines, a subagent's one, the lines a master's `plan_threads` answers with. Words alone:
 * the host fills the numbers (host.ts `Etas.jobBrief`, `subBrief`, `classLines`) and every number is a past
 * range or a count, never the host's forecast for the thread that reads it. A clause with fewer than
 * `BRIEF_MIN` finished samples behind it is left out by the caller passing none; the first sentence always
 * stands. The bytes are held by brief.test.ts and budgeted in src/shared/promptBudget.ts.
 */

/** A clause stands on at least this many finished samples. */
export const BRIEF_MIN = 5
/** A subagent's role line stands on at least this many finished runs of its role. */
export const SUB_ROLE_MIN = 20

/** Minutes, each whole. */
export interface Span {
  middle: number
  low: number
  high: number
}

export interface JobFacts {
  /** whether it lists review rounds: a batch thread whose rule allows reviews */
  reviews: boolean
  /** the work before the first sign of a review, of jobs like it on its model */
  work?: Span | null
  /** one review round, its fixes, a landing: minutes in the middle */
  round?: number | null
  fixes?: number | null
  landing?: number | null
  /** the rounds such jobs usually take */
  rounds?: number | null
  /** landings waiting at the merge queue now: a count */
  ahead?: number | null
  /** how its model's stated minutes have run: what builds that said `said` took */
  level?: { said: number; took: number } | null
}

const FIRST = 'Keeping your expected time true is part of this job.'
const STAGED = 'After your build tasks, list each review round you expect, its fixes and the landing as tasks with minutes: "Review round 1 (10m)", "Fixes, round 1 (8m)", "Land (4m)".'
const LANDING_ONLY = 'After your build tasks, list the landing as a task with its minutes, as in "Land (4m)".'
const RESTATE = 'When scope grows, a step proves harder, findings come back or you are blocked, rename the tasks left with the minutes left and say why in your status; split a step over 30m.'

const span = (s: Span): string => `(${s.low} to ${s.high} for 8 in 10)`

/** The three lines that follow the sentence asking a build for its minutes. */
export function jobBrief(f: JobFacts): string {
  const parts: string[] = []
  if (f.work) parts.push(`${f.work.middle} min of work${f.reviews ? ' before review' : ''} ${span(f.work)}`)
  if (f.reviews && f.round) {
    parts.push(`a review round ${f.round} min`)
    if (f.fixes) parts.push(`its fixes ${f.fixes}`)
  }
  // A landing after another length is a bare number, as the fixes are.
  if (f.landing) parts.push(`landing ${f.landing}${parts.length ? '' : ' min'}`)
  const rounds = f.reviews && f.rounds ? (f.rounds === 1 ? '1 round is usual' : `${f.rounds} rounds are usual`) : ''
  const like = parts.length ? ` Jobs like it on your model: ${parts.join(', ')}${rounds ? `; ${rounds}` : ''}.` : rounds ? ` For jobs like it on your model, ${rounds}.` : ''
  const ahead = f.ahead ? ` ${f.ahead === 1 ? '1 landing waits' : `${f.ahead} landings wait`} ahead.` : ''
  const level = f.level ? ` Your model's builds said ${f.level.said} min and took ${f.level.took}.` : ''
  return `${FIRST}${like}${ahead}${level}\n${f.reviews ? STAGED : LANDING_ONLY}\n${RESTATE}`
}

/** The brief with no number in it: what a thread gets before the estimator is up or where it faults. */
export const bareBrief = (reviews: boolean): string => jobBrief({ reviews })

export interface SubFacts {
  /** the minutes its parent ended its title with */
  parent?: number | null
  /** what past agents of its role took on its model: `role` as a plural noun ("reviewers") */
  past?: (Span & { role: string }) | null
}

/** The plural a role's past runs are named by. */
export const roleWords = (agentType?: string | null): string => `${agentType || 'implementer'}s`

/** The line appended to a subagent's task; empty where neither its parent gave minutes nor its role is known. */
export function subBrief(f: SubFacts): string {
  if (!f.parent && !f.past) return ''
  const parent = f.parent ? `Your parent expects this in about ${f.parent} min. ` : ''
  const past = f.past ? `Past ${f.past.role} on your model took ${f.past.middle} min ${span(f.past)}. ` : ''
  return `${parent}${past}If it will run past 10 min, keep a task list with your own minutes, as in "Read the diff (4m)", and rename it when that changes.`
}

/** The sentence a thread that may spawn is given (threads.ts `spawnNote`). */
export const PARENT_LINE = `End a subagent's title with the minutes you expect it to take, as in "Review the payment flow (10m)".`

/** A model family as a master reads it. */
export const familyWords = (family: string): string => (family === 'gpt' ? 'GPT' : family.charAt(0).toUpperCase() + family.slice(1))

/** A whole job of a type on a model, in a master's `plan_threads` answer. */
export function classLine(f: { type: string; family: string; job: Span; returns?: number | null }): string {
  const a = /^[aeiou]/i.test(f.type) ? 'An' : 'A'
  const returns = f.returns ? `, with ${f.returns} return${f.returns === 1 ? '' : 's'}` : ''
  return `${a} ${f.type} job on ${familyWords(f.family)} took ${f.job.middle} min from start to landing in the middle (${f.job.low} to ${f.job.high})${returns}.`
}

/** What a master is asked for beside the class lines. */
export const MASTER_GIVE = "Give each thread the whole job's minutes, rounds and landing in them."
/** When a master states its plan again: the end of `plan_threads`' answer, and of a report of a thread sent back or added. */
export const MASTER_AGAIN = 'Call again the moment a thread is added, sent back or dropped, and say why in your status.'
