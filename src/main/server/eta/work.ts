import { leftOf, type Model } from './model'
import type { Length } from './outlook'
import type { StepKind } from './kinds'
import type { Milestone, TrackStep } from './track'

/**
 * How much work a thread has left, as worked time (docs/agents/etas.md
 * "The work left"). Pure: the thread's track, what the model has learned,
 * and nothing of the clock. The waits and the wall time are estimate.ts.
 *
 * Three readings are made:
 *
 * - from the steps: each step not done is given the length steps of its
 *   kind have had (`step/<kind>/<family>`), scaled by this thread's own
 *   pace over the steps it has finished; the step in progress is reduced
 *   by what has passed of it and never to nothing (model.ts `leftOf`).
 * - from the whole: threads of its type and model with a list of its size
 *   (or, with no list, a brief of its size) have run so long; what is left
 *   is the middle of those still possible now that it has worked this long.
 * - from the thread's own minutes, when it gave any (`estimate_steps`):
 *   each corrected by how estimates of that kind have run
 *   (`ratio/<kind>/<family>`) and by how this thread's own have run so far.
 *
 * The first two are put together with weights fitted to the threads already
 * finished (`Blend`, from the seed): which reading to believe changes with
 * how much of the list is done, and the fit knows it. The thread's own
 * minutes are then weighed against that by spread: estimates that have
 * proven close count for nearly all of the answer, ones never yet judged
 * for about half. Last, the answer is set right by how it has done at the
 * same point of a thread on this host (`calib/<bucket>`).
 */

export interface WorkFacts {
  /** Only the steps before review. Never use a whole turn to time this part. */
  buildOnly?: boolean
  milestone?: Milestone
  /** the thread type ('implementation', 'planning', …) */
  type: string
  /** the model's family (kinds.ts `familyOf`) */
  family: string
  /** its version and effort under the family (kinds.ts `tierOf`); absent: the family's own reading */
  tier?: string
  /** ms worked in this run so far */
  worked: number
  steps: readonly TrackStep[]
  /** the length of the message that began the run, in characters */
  brief: number
  /** the run is the thread's first: the work its first message asks for (absent: not known) */
  first?: boolean
  /** the thread is one of a master's batch (absent: not known) */
  batch?: boolean
  /** the harness that runs it, and which words asked it for its minutes (track.ts `words`): how its own minutes run is read by them (`ownLevel`) */
  harness?: string
  words?: number
  /** it is a master (kinds.ts `Who`) */
  master?: boolean
  /** it is a subagent (kinds.ts `Who.sub`): no review or landing is counted after its list, and it waits in no merge queue */
  sub?: boolean
  /** messages that reached the run while it worked */
  steers: number
  /** a merge_branch call is out */
  landing: boolean
  /** the review round its status names and the cap it names, and how long the round has run (worked ms) */
  review?: { round: number; cap: number; since: number }
  /** its messages say its review has no round limit */
  noLimit?: boolean
  /** its messages name a round limit */
  capped?: boolean
  /** where its run stands past the work itself: worked ms since its review began; since the call to land that is
   *  out now (absent: none is out); since its first call to land, whatever became of it (`tried`: a refused call
   *  leaves the run in its landing part, with work to do before the next call); and the review rounds begun */
  phase?: { review?: number; land?: number; tried?: number; rounds: number }
  /** its result is a landing, by its host's word (a batch thread that works toward a branch); absent: not known, and runs like it say how often */
  lands?: boolean
}

export interface StepLeft {
  /** the step's place in the list */
  index: number
  /** ms of work from now until this step ends */
  until: number
}

/** The review and the landing counted after a thread's own list (`tailOf`): when each ends, in ms of work from now, and whether the run is in it. */
export interface TailLeft {
  /** `rounds`: how many rounds a review of runs like it has, in the middle, and never fewer than it has begun */
  review?: { until: number; rounds: number; on: boolean }
  /** `from`: when it is expected to call to land (0 once it has called, a refused call too: the next is near); `on`: a call is out now */
  land?: { from: number; until: number; on: boolean }
}

export interface WorkLeft {
  /** ms of work left: the middle */
  left: number
  /** the same before the calibration set it right (what the calibration learns from) */
  raw: number
  /** the range 8 in 10 land inside */
  low: number
  high: number
  /** each step not done, in order, with when it ends */
  steps: StepLeft[]
  /** what the reading rests on most */
  from: 'estimates' | 'history'
  /** how many finished steps or threads stand behind it */
  samples: number
  /** how the thread's own estimates of these kinds have run (1.4 is 40% over), when it gave any */
  ratio?: number
  /** its review has no round limit: how much the far end of the range is to be widened for it, in ms (added last, after any wait: estimate.ts) */
  allowance?: number
  /** and how much of `left` was added for it, over the reading: ms */
  more?: number
  /** what the blend was fitted on, for a row of its training (replay.ts) */
  features: number[]
  /** it is the start reading (`startLength`): the answer before the run has worked, judged into no bucket */
  start?: boolean
  /** its review and its landing, where they are counted after its own list: parts of `left`, never added to it */
  tail?: TailLeft
}

/** The fitted weights (seed.json `blend`): one list for a thread with a task list, one for a thread with none, and each fit's spread. */
export interface Blend {
  listed: number[]
  bare: number[]
  sd: { listed: number; bare: number }
}

/** How many finished steps of its own a thread needs before its pace counts half. */
const PACE_SHRINK = 2
/**
 * The spread taken for a thread's own minutes (ln units): 1.2 until five runs of its model have been judged, 0.8
 * after. Set right for level, a thread's minutes land within about 2.2 times of the truth either way, 8 times in
 * 10 (ln spread 0.74 to 0.90 over the trials), and five judged runs settle the level.
 */
export const ESTIMATE_SD = 1.2
export const ESTIMATE_SD_JUDGED = 0.8
const LEVEL_JUDGED = 5
/** How many samples a level's starting value counts for. */
const LEVEL_SEED_WEIGHT = 3

/**
 * How a model's own minutes have run, before this host has judged any:
 * the middle of what a run took over what its thread said, from trials on
 * thirty past briefs (.temp-code/reports/eta/thread-estimates.md §3, §6).
 * Under the first words (1) a thread said about three times the truth;
 * under the words of 2026-12-07 (2), Opus 1.6 times and GPT-6.2 Sol 0.7.
 * Fable could not be tried: a quarter under the first words (one real
 * run), a half taken under the second.
 */
const LEVEL_SEED: Record<number, Record<string, number>> = {
  1: { opus: 0.29, gpt: 0.41, fable: 0.24 },
  2: { opus: 0.61, gpt: 1.42, fable: 0.5 },
  // The words of 2026-12-08 ask for the minutes as the second did and add the habit of restating them: untried on
  // the thirty briefs, so the second's values, learned apart from the first run on.
  3: { opus: 0.61, gpt: 1.42, fable: 0.5 },
  // The words of 2026-12-17 follow the same sentence with the brief (brief.ts): they start from what the third's
  // level was measured at on this host over its nine days (scripts/eta-plans.ts), learned apart from there.
  4: { opus: 0.33, gpt: 0.71, fable: 0.77 }
}

/** The key a run's own minutes are judged under: the words that asked for them, the model's family, the harness. */
export const levelKey = (f: Pick<WorkFacts, 'family' | 'harness' | 'words'>): string => `ownLevel/w${f.words ?? 1}/${f.family}${f.harness ? `/${f.harness}` : ''}`

/**
 * What a thread's own minutes are multiplied by: how runs of its model
 * have gone against the minutes their threads gave, on this host, pulled
 * toward the trials' value by how few it has judged (three samples'
 * worth; never toward 1: an unjudged Opus thread would read three times
 * long). The correction is the host's: telling a thread its bias did not
 * work (Opus ignored it, Sol overshot).
 */
export function ownLevel(f: Pick<WorkFacts, 'family' | 'harness' | 'words'>, model: Model): { ratio: number; judged: number } {
  const seeds = LEVEL_SEED[f.words ?? 1] ?? LEVEL_SEED[1]
  const seed = seeds[f.family] ?? Math.exp(Object.values(seeds).reduce((sum, r) => sum + Math.log(r), 0) / Object.values(seeds).length)
  // The harness's own runs first, then the family's on any harness.
  const own = model.get(levelKey(f))
  const stat = own && own.n > 0 ? own : model.get(levelKey({ ...f, harness: undefined }))
  const n = stat?.n ?? 0
  return { ratio: Math.exp(((stat?.mean ?? 0) * n + Math.log(seed) * LEVEL_SEED_WEIGHT) / (n + LEVEL_SEED_WEIGHT)), judged: n }
}
/** The key a restatement is judged under: as `levelKey`, in a tree of its own (a sample counts at every parent of its key, and a restatement is no sample of the first minutes' level). */
export const restateKey = (f: Pick<WorkFacts, 'family' | 'harness' | 'words'>): string => `restate/w${f.words ?? 1}/${f.family}${f.harness ? `/${f.harness}` : ''}`
/**
 * The spread taken for minutes a thread said again (ln units), until five of its model's restatements have been
 * judged: well under a first guess's 1.2. A thread that says again what is left is inside the step and knows what
 * history cannot (a test failed, a queue, another round), and history knows only the step's kind: where the two
 * disagree by far, weighing them alike read a thread's "3h left" as 50 minutes. At 0.5 its word counts for about
 * four fifths of the answer. How sure a restatement truly is is not known (the history holds six), so from five
 * judged on the spread is the one those restatements have had, a third at the least.
 */
export const RESTATE_SD = 0.5
const RESTATE_SD_LEAST = 0.33

/**
 * What minutes a thread said again are multiplied by, and how sure they are: how its model's restatements have
 * run against what they said was left (judged at each step's end, `restateKey`), pulled toward the level of its
 * first minutes by how few have been judged (`ownLevel`: three samples' worth). The host corrects a
 * restatement as it corrects a first estimate; it is asked for fresh minutes, never told its bias.
 */
export function restateLevel(f: Pick<WorkFacts, 'family' | 'harness' | 'words'>, model: Model): { ratio: number; sd: number; judged: number } {
  const level = ownLevel(f, model)
  const own = model.get(restateKey(f))
  const stat = own && own.n > 0 ? own : model.get(restateKey({ ...f, harness: undefined }))
  const n = stat?.n ?? 0
  const ratio = Math.exp(((stat?.mean ?? 0) * n + Math.log(level.ratio) * LEVEL_SEED_WEIGHT) / (n + LEVEL_SEED_WEIGHT))
  const sd = stat && n >= LEVEL_JUDGED ? Math.max(Math.sqrt(stat.m2 / (n - 1)), RESTATE_SD_LEAST) : RESTATE_SD
  return { ratio, sd, judged: n }
}
/** The spread of the fitted reading when the seed gives none. */
const BLEND_SD = 1.1
/** After the last step: the report and the turn's end. */
const TAIL_MS = 60_000
/** How many of its samples a calibration bucket needs before it is believed, and before it is believed half. */
const CALIB_MIN = 20

export const briefBucket = (chars: number): string => (chars < 400 ? 'b0' : chars < 2_000 ? 'b1' : chars < 6_000 ? 'b2' : 'b3')
export const sizeBucket = (tasks: number): string => (tasks <= 3 ? 't1' : tasks <= 6 ? 't4' : tasks <= 9 ? 't7' : tasks <= 14 ? 't10' : 't15')
/** Threads like it: with a task list, those of its type and model whose list was its size; with none yet, every one of its type and model with a brief of its size. */
/**
 * The end of a key under the family: the effort, and under it the version (kinds.ts `tierOf`). A length is
 * **kept** at the whole path (`deep`) and **read** at the effort: on the box's history, reading at the version too
 * made the answer better early in a run and worse late (docs/agents/etas.md "Version and effort"), and reading at
 * the effort made no cell worse. The version's level fills all the same, for the day a new model is unlike its family.
 */
const tier = (f: { tier?: string }, deep: boolean): string => (f.tier ? `/${deep ? f.tier : f.tier.split('/')[0]}` : '')
export const runKey = (f: Pick<WorkFacts, 'type' | 'family' | 'brief' | 'tier'>, tasks: number, deep = false): string =>
  tasks > 0 ? `run/${f.type}/${f.family}/${sizeBucket(tasks)}${tier(f, deep)}` : `runAll/${f.type}/${f.family}/${briefBucket(f.brief)}${tier(f, deep)}`
/**
 * The start table's key: a run of five minutes or more by its thread's type, whether the thread is in a batch,
 * and whether the run is its first. A level not known ends the path there. (The brief's size under these made
 * the start answer worse, 62.0% of the run off against 60.1%, and a thread waiting to start has no brief to read.)
 */
export function startKey(f: Pick<WorkFacts, 'type' | 'first' | 'batch' | 'master' | 'capped'>): string {
  // A master's runs are its batch's, a kickoff and then the wakes: read apart from a chat's here. (In the running
  // answer's keys a type of its own moved two of the six cells a tenth of a point the wrong way: left as it was.)
  const path = ['start', f.master ? 'master' : f.type]
  if (f.batch !== undefined) {
    path.push(f.batch ? 'batch' : 'solo')
    if (f.first !== undefined) {
      path.push(f.first ? 'first' : 'later')
      // A run whose messages name a round limit for its review is a level of its own: the few that did ran twice
      // as long (85 min against 45 in the middle). One that names none stays where it was, so a thread reads the
      // same class waiting to start, where its messages are not yet known, and once started.
      if (f.capped) path.push('capped')
    }
  }
  return path.join('/')
}

/** Until a run has worked this long it is read from the start table. Under the earliest mark the replay judges (a quarter of five minutes), so the running answer is as it was. */
export const START_MS = 60_000
/** A run counts in the start table from this length: nobody waits on a time for a shorter one (replay.ts REPLAY_MIN_MS). */
export const START_MIN_MS = 5 * 60_000
/** How few runs a start class needs before it is read. */
const START_RUNS = 5
/** The least spread taken for a start class (ln units), and the share of runs outside each end of its range. */
const START_SD = 0.8
const START_TAIL = 0.08

/**
 * How long a run that has not worked yet will take: the answer for a
 * thread waiting to start, one the master will start, and a thread's own
 * first minute (docs/agents/etas.md "The start"). The running answer reads
 * every run alike, most of them a follow-up of two minutes, so before a
 * run had worked it said a third of the truth for runs of five minutes or
 * more and a twelfth for runs of an hour or more. This reads runs of five
 * minutes or more alone, by class. Null with too few like it.
 */
export function startLength(f: Pick<WorkFacts, 'type' | 'first' | 'batch' | 'master' | 'capped'>, model: Model): Length | null {
  const read = model.read(startKey(f))
  if (!read) return null
  // The class's own runs; where it has few of its last level (few briefs name a round limit), those of the level
  // above, which the reading leans on already.
  const n = read.n >= START_RUNS || !f.capped ? read.n : (model.get(startKey({ ...f, capped: false }))?.n ?? 0)
  return n >= START_RUNS ? { median: read.median, sd: Math.max(read.sd, START_SD), n } : null
}

/** The parts of a run that are not its work: its review, from the first sign of one, and its landing, from its first call to land. */
export type PhasePart = 'work' | 'review' | 'land' | 'reviewed' | 'landed' | 'rounds'
/**
 * Runs like it, for the parts of a run: its thread's type (a master's apart), whether it is in a batch, whether
 * the run is its first, whether its messages name a round limit, its model's family. A level with few runs leans
 * on the one above it (model.ts SHRINK).
 */
export const phaseKey = (part: PhasePart, f: Pick<WorkFacts, 'type' | 'first' | 'batch' | 'master' | 'family' | 'capped'>): string =>
  // Each part is a tree of its own: a key with few samples leans on its parents (model.ts `read`), and a length, a
  // share and a count of rounds must never lean on one another.
  [`phase-${part}`, f.master ? 'master' : f.type, f.batch ? 'batch' : 'solo', f.first === false ? 'later' : 'first', f.capped ? 'capped' : 'free', f.family].join('/')

/**
 * What one landing takes, from its call to its answer, by the quarter of the day it was made in (UTC, so no zone
 * is asked): the line at the merge queue is not the same at every hour. A quarter with few landings leans on all
 * of them (`landing`).
 */
export const landingKey = (at: number): string => `landing/u${Math.floor(new Date(at).getUTCHours() / 6) * 6}`

/** A share kept as a length is: each sample e for yes and 1 for no, so the middle's logarithm is the share (and it fades, seeds and leans on its parent as every key does). */
export const shareSample = (yes: boolean): number => (yes ? Math.E : 1)
export const shareOf = (model: Model, key: string): number => Math.min(Math.max(Math.log(model.read(key)?.median ?? 1), 0), 1)

export interface PhasesLeft {
  /** ms left of the work itself, of its review and of its landing: each the middle, the two that have not begun counted by how often runs like it have one */
  work: number
  review: number
  land: number
}

/**
 * What is left read by a run's parts: the work, then the review, then the
 * landing, each from finished runs like it (docs/agents/etas.md "Review and
 * landing from the start"). A part not begun counts by how often runs like
 * it have one, and whole where the host says the run lands (`lands`). Null
 * where no run like it is known.
 */
export function phasesLeft(f: WorkFacts, model: Model, /** count a part not begun whole, as a run that has one */ whole = false): PhasesLeft | null {
  const work = model.read(phaseKey('work', f))
  if (!work) return null
  const review = model.read(phaseKey('review', f))
  const land = model.read(phaseKey('land', f))
  // In its landing part: a call to land is out, or one was made and refused (the part runs from the first call to the run's end).
  const tried = f.phase?.tried ?? f.phase?.land
  const landing = tried !== undefined || f.landing
  const reviewing = !landing && f.phase?.review !== undefined
  const lands = f.lands ?? undefined
  const landLeft = !land || (lands === false && !landing) ? 0 : landing ? leftOf(land.median, land.sd, tried ?? 0) : (lands || whole ? 1 : shareOf(model, phaseKey('landed', f))) * meanOf(land)
  const reviewLeft = landing || !review ? 0 : reviewing ? leftOf(review.median, review.sd, f.phase!.review!) : (whole ? 1 : shareOf(model, phaseKey('reviewed', f))) * meanOf(review)
  return { work: landing || reviewing ? 0 : Math.max(leftOf(work.median, work.sd, f.worked), 1_000), review: reviewLeft, land: landLeft }
}

/** How often runs like it must have a part before it is counted as a step of one not yet in it. */
const TAIL_SHARE = 0.5
/** The most of what is left that the steps after the list may take while the work itself is not over. */
const TAIL_MOST = 0.9

/**
 * The review and the landing as steps of their own after a thread's list
 * (docs/agents/etas.md "Review and landing from the start"): parts of the
 * time already said, never added to it. The answer for the whole run has
 * them in it, since the runs it is read from had them; this says where in
 * that time they lie, by how the three parts of runs like it compare. A
 * part is counted when the run is in it; before the thread has a list,
 * when most runs like it have one; and a landing whenever the host says
 * the thread lands. Never one the thread lists itself (a task named for a
 * review or a landing: its own list carries it), and no review for a
 * thread whose list names none: of the runs a quarter of the way in whose
 * list named no review, one in six then had one. A counted part takes the
 * place of a run that has one (its whole length, not its length times how
 * often runs have it: counted by the share, the review's end was put at
 * 0.76 of where it was). `share`: how much of what is left the counted
 * parts take, which the listed steps give up.
 */
export function tailOf(f: WorkFacts, model: Model, left: number): { tail: TailLeft; share: number } | null {
  // A subagent's result is its report to the thread above: it has no review and no landing of its own to count.
  if (f.sub || f.buildOnly) return null
  const p = phasesLeft(f, model, true)
  if (!p) return null
  // A call to land is out now; or one was made and refused, and the thread works toward the next.
  const calling = f.phase?.land !== undefined || f.landing
  const landing = calling || f.phase?.tried !== undefined
  const reviewing = !landing && f.phase?.review !== undefined
  const lists = (kind: StepKind): boolean => f.steps.some((s) => s.kind === kind)
  const bare = f.steps.length === 0
  const review = !lists('review') && !landing && p.review > 0 && (reviewing || (bare && shareOf(model, phaseKey('reviewed', f)) >= TAIL_SHARE))
  const land = !lists('land') && p.land > 0 && (landing || f.lands === true || (f.lands === undefined && bare && shareOf(model, phaseKey('landed', f)) >= TAIL_SHARE))
  if (!review && !land) return null
  const r = review ? p.review : 0
  const l = land ? p.land : 0
  const total = p.work + r + l
  // While the work is not over it keeps a tenth of the time at least.
  const share = Math.min((r + l) / total, p.work > 0 ? TAIL_MOST : 1)
  const landShare = r + l > 0 ? (share * l) / (r + l) : 0
  const rounds = model.read(phaseKey('rounds', f))
  return {
    tail: {
      ...(review ? { review: { until: left * (1 - landShare), rounds: Math.max(Math.round(rounds?.median ?? 1), f.phase?.rounds ?? 0, 1), on: reviewing } } : {}),
      ...(land ? { land: { from: landing ? 0 : left * (1 - landShare), until: left, on: calling } } : {})
    },
    // Once a part has begun the list's own steps keep their times: the list lags the thread, and is not squeezed for it.
    share: landing || reviewing ? 0 : share
  }
}

export const stepKey = (kind: StepKind, f: Pick<WorkFacts, 'family' | 'tier'>, deep = false): string => `step/${kind}/${f.family}${tier(f, deep)}`
export const ratioKey = (kind: StepKind, f: Pick<WorkFacts, 'family' | 'tier'>, deep = false): string => `ratio/${kind}/${f.family}${tier(f, deep)}`

/** Where a thread stands, for the calibration: how much of its list is done, in thirds; with no list, how long it has worked. */
export function calibKey(f: WorkFacts): string {
  const total = f.steps.length
  if (!total) return `calib/none/${f.worked < 10 * 60_000 ? 'early' : 'on'}`
  const done = f.steps.filter((s) => s.status === 'completed').length / total
  return `calib/list/${done < 0.34 ? 'a' : done < 0.67 ? 'b' : 'c'}`
}

/** Two readings of one length weighed by their spreads (each a middle and an sd of logs): the surer one counts for more. */
export function weigh(a: { median: number; sd: number }, b: { median: number; sd: number }): { median: number; sd: number } {
  const wa = 1 / (a.sd * a.sd)
  const wb = 1 / (b.sd * b.sd)
  return { median: Math.exp((Math.log(a.median) * wa + Math.log(b.median) * wb) / (wa + wb)), sd: Math.sqrt(1 / (wa + wb)) }
}

/** The mean of a log-normal from its middle and spread: what a sum of many such adds up by. */
const meanOf = (r: { median: number; sd: number }): number => r.median * Math.exp(Math.min(r.sd * r.sd, 2.5) / 2)

/** ln of a length in minutes, floored at half a minute. */
const ln = (ms: number): number => Math.log(Math.max(ms, 30_000) / 60_000)

const dot = (w: readonly number[], x: readonly number[]): number => w.reduce((sum, v, i) => sum + v * (x[i] ?? 0), 0)

export function workLeft(f: WorkFacts, model: Model, blend?: Blend | null): WorkLeft | null {
  const open = f.steps.map((s, index) => ({ s, index })).filter(({ s }) => s.status !== 'completed')
  const done = f.steps.filter((s) => s.status === 'completed')
  const listed = f.steps.length > 0

  // From the whole: threads like it, given it has worked this long.
  const whole = model.read(f.buildOnly ? phaseKey('work', f) : runKey(f, f.steps.length))
  const fromWhole = whole ? Math.max(leftOf(whole.median, whole.sd, f.worked), 1_000) : null

  // The thread's pace: how its finished steps ran against steps of their kind.
  let logs = 0
  let judged = 0
  for (const s of done) {
    const usual = s.took !== undefined && s.took > 0 ? model.read(stepKey(s.kind, f)) : null
    if (!usual) continue
    logs += Math.log(Math.max(s.took!, 5_000) / usual.median)
    judged++
  }
  const pace = Math.exp(logs / (judged + PACE_SHRINK))

  // From the steps, by their kinds: each open step's share, and their sum.
  const shares: number[] = []
  let known = 0
  for (const { s } of open) {
    const usual = model.read(stepKey(s.kind, f))
    if (!usual) {
      shares.push(0)
      continue
    }
    known += usual.n
    const reading = { median: usual.median * pace, sd: usual.sd }
    const since = s.status === 'in_progress' && s.began !== undefined ? f.worked - s.began : 0
    let share = s.status === 'in_progress' ? leftOf(reading.median, reading.sd, since) * Math.exp(Math.min(reading.sd * reading.sd, 2.5) / 4) : meanOf(reading)
    // A review in progress whose status names its round and its cap cannot run past the rounds it has left.
    if (s.status === 'in_progress' && s.kind === 'review' && f.review) share = Math.min(share, roundsLeft(f.review, model))
    shares.push(share)
  }
  const fromSteps = open.length && shares.every((x) => x > 0) ? shares.reduce((a, b) => a + b, 0) + TAIL_MS : null

  // The two put together: by the fitted weights, else by an even hand.
  const features = [
    1,
    ln(f.worked),
    fromSteps ? ln(fromSteps) : 0,
    fromWhole ? ln(fromWhole) : 0,
    listed ? done.length / f.steps.length : 0,
    Math.log(open.length + 1),
    open.some(({ s }) => s.kind === 'review') ? 1 : 0,
    f.landing ? 1 : 0,
    open.some(({ s }) => s.status === 'in_progress') ? 1 : 0,
    Math.min(f.steers, 5)
  ]
  // A review with no round limit: a loop that passes two rounds runs two more in the middle and four more one time
  // in four, so the far end is to take four long rounds more, and the time itself two usual rounds (below).
  const round = f.noLimit && !f.buildOnly ? model.read('review-round') : null
  const allowance = f.noLimit && !f.buildOnly ? Math.round(4 * (round ? round.median * Math.exp(round.sd) : 30 * 60_000)) : 0
  const more = f.noLimit && !f.buildOnly ? Math.round(NO_LIMIT_ROUNDS * (round?.median ?? 20 * 60_000)) : 0

  // Before it has worked, with no list: the start table's answer, whole. (The features are the running reading's:
  // what was truly left at this moment still teaches its fit.)
  const start = !f.buildOnly && !listed && f.worked < START_MS ? startLength(f, model) : null
  if (start) {
    const base = Math.max(leftOf(start.median, start.sd, f.worked), 60_000)
    const after = tailOf(f, model, base + more)
    return {
      left: base + more,
      raw: base,
      low: Math.min(leftOf(start.median, start.sd, f.worked, START_TAIL), base),
      high: Math.max(leftOf(start.median, start.sd, f.worked, 1 - START_TAIL), base) + more,
      steps: [],
      from: 'history',
      samples: Math.round(start.n),
      ...(allowance ? { allowance } : {}),
      ...(more ? { more } : {}),
      features,
      start: true,
      ...(after ? { tail: after.tail } : {})
    }
  }

  let history: { median: number; sd: number } | null = null
  const weights = blend && !f.buildOnly ? (listed ? blend.listed : blend.bare) : null
  if (weights?.length && (listed ? fromSteps && fromWhole : fromWhole)) {
    history = { median: Math.exp(dot(weights, features)) * 60_000, sd: listed ? blend!.sd.listed : blend!.sd.bare }
  } else if (fromSteps && fromWhole) {
    history = { median: Math.exp((Math.log(fromSteps) + Math.log(fromWhole)) / 2), sd: BLEND_SD }
  } else if (fromSteps ?? fromWhole) {
    history = { median: (fromSteps ?? fromWhole)!, sd: BLEND_SD }
  }

  // The thread's own minutes for the steps it put them on.
  const own = ownMinutes(f, model, open, shares)
  if (!history && !own) return null
  const said = history && own?.whole ? weigh(history, own.whole) : (own?.whole ?? history!)

  // Each open step's share of the answer: its own minutes where it has them, its kind's length elsewhere.
  const parts = open.map((_, i) => own?.parts[i] ?? shares[i])
  const sum = parts.reduce((a, b) => a + b, 0)
  let until = 0
  const steps: StepLeft[] =
    sum > 0
      ? open.map(({ index }, i) => {
          until += (parts[i] / sum) * Math.max(said.median - TAIL_MS, said.median * 0.9)
          return { index, until }
        })
      : []

  // Set right by how the same reading has done at this point of a thread before, and given the range those misses
  // have had: the far side and the near side each by its own spread, since a thread runs long by more than it
  // runs short, and each by how long the thread has worked, since a thread an hour in misses unlike one five minutes in.
  const key = calibKey(f)
  const calib = f.buildOnly ? null : model.get(key)
  let left = said.median
  // The range is history's, with or without minutes of the thread's own: no run has yet shown they narrow it.
  let up = (history ?? said).sd
  let down = up
  if (calib && calib.n >= CALIB_MIN) {
    left = said.median * Math.exp((calib.mean * calib.n) / (calib.n + CALIB_MIN))
    const sd = Math.sqrt(calib.m2 / (calib.n - 1))
    up = sideSpread(model, sideKey(key, 'Up', f.worked)) ?? sd
    down = sideSpread(model, sideKey(key, 'Down', f.worked)) ?? sd
  }
  if (!f.buildOnly) left = phaseEstimate(f, model, left)
  const base = left
  left += more
  // Its review and its landing, where they are counted after its list: the listed steps end that much sooner. The
  // listed steps are scaled from the reading itself: what a review with no round limit adds is no part of them.
  const after = tailOf(f, model, left)
  const scale = (base / said.median) * (1 - (after?.share ?? 0))
  return {
    left,
    raw: said.median,
    low: base * Math.exp(-RANGE_DOWN_Z * down),
    high: base * Math.exp(RANGE_UP_Z * up) + more,
    steps: steps.map((s) => ({ index: s.index, until: s.until * scale })),
    from: own && own.count * 2 >= open.length ? 'estimates' : 'history',
    samples: Math.round(own ? own.samples : listed ? known : (whole?.n ?? 0)),
    ...(own ? { ratio: own.ratio } : {}),
    ...(allowance ? { allowance } : {}),
    ...(more ? { more } : {}),
    features,
    ...(after ? { tail: after.tail } : {})
  }
}

/**
 * How wide the range is drawn, in spreads of the answer's misses on each
 * side of the time. It is meant to hold the truth 8 times in 10 in each of
 * six cells: a quarter, half and three quarters of the way through a run,
 * for every run and for runs of an hour or more. These two are the least
 * that do over the whole history (scripts/eta-replay.ts prints each cell's
 * share and the range's width): the far side is held by long runs a
 * quarter of the way in, the near side by every run three quarters in. The
 * range is wide, about a third of the time below it and four times above:
 * nothing a thread shows tells a quarter of a long run from the end of a
 * short one, and the range says so.
 */
/** How many usual review rounds a review with no round limit adds to a thread's time. */
export const NO_LIMIT_ROUNDS = 2
export const RANGE_UP_Z = 1.6
export const RANGE_DOWN_Z = 1.7
/** A build job's range sits at its 10th and 90th points (job.ts `ends`): a reader that turns its far end back into a spread divides by this. */
export const JOB_RANGE_Z = 1.2816

/** How long a thread has worked, in three bands: the range's two sides are kept by it. */
const workedBand = (worked: number): string => (worked < 15 * 60_000 ? 'w0' : worked < 60 * 60_000 ? 'w15' : 'w60')

/** A bucket's key for one side of the range, by how long the thread has worked: `calibUp/list/a/w15` beside `calib/list/a` (a tree of its own, since a sample counts at every parent of its key: `calibUp/list/a` is every band together). */
const sideKey = (key: string, side: 'Up' | 'Down', worked: number): string => `${key.replace(/^calib\//, `calib${side}/`)}/${workedBand(worked)}`

/**
 * A side's spread from its samples (each exp of a miss's distance from the time, on that side): the mean distance
 * of a half-normal is its spread times sqrt(2/pi). The band's own samples when it has enough, else every band's.
 */
function sideSpread(model: Model, key: string): number | null {
  const own = model.get(key)
  const stat = own && own.n >= SIDE_MIN ? own : model.get(key.slice(0, key.lastIndexOf('/')))
  return stat && stat.n >= SIDE_MIN ? Math.max(stat.mean * Math.sqrt(Math.PI / 2), 0.1) : null
}
/** How many misses a side needs before its spread is believed. */
const SIDE_MIN = 10

/**
 * One answer judged against the truth, into the calibration: what the
 * reading before correction missed by (the bucket's lean), and on which
 * side of the time shown the truth fell and how far (the range's two
 * spreads). `worked` is how long the thread had worked when it answered.
 * Every answer counts alike: the replay judges each finished run at a
 * quarter, half and three quarters of its length, and the host the
 * answers it gave nearest those (host.ts).
 */
export function calibrate(add: (key: string, value: number) => void, key: string, answer: { raw: number; left: number; worked: number; more?: number }, truth: number): void {
  // The lean is the reading's own: what was added on top of it for a review with no round limit is taken off the truth, or the bucket would learn that addition and it would be counted twice.
  // Where the truth was shorter than the addition alone, nothing is left to judge the reading by: the lean learns nothing from it.
  const base = truth - (answer.more ?? 0)
  if (!answer.more || base > 30_000) add(key, Math.exp(missOf(answer.raw, base)))
  const off = missOf(answer.left, truth)
  add(sideKey(key, off >= 0 ? 'Up' : 'Down', answer.worked), Math.exp(Math.abs(off)))
}

/**
 * The reading from the thread's own minutes: every open step that has an
 * estimate, corrected by the ratio its kind has run at and by the ratio
 * this thread's own judged estimates have run at; a step with none takes
 * its kind's share. Null when no open step has an estimate.
 */
function ownMinutes(
  f: WorkFacts,
  model: Model,
  open: readonly { s: TrackStep; index: number }[],
  shares: readonly number[]
): { whole: { median: number; sd: number } | null; parts: (number | undefined)[]; count: number; samples: number; ratio: number } | null {
  if (!open.some(({ s }) => s.est && s.est.minutes > 0)) return null
  // Its model's level: what runs like it took over the minutes their threads gave.
  const level = ownLevel(f, model)
  const levelSd = level.judged >= LEVEL_JUDGED ? ESTIMATE_SD_JUDGED : ESTIMATE_SD
  // How this thread's own estimates have run, against what that level already expects of them.
  let restated: ReturnType<typeof restateLevel> | undefined
  let logs = 0
  let judged = 0
  for (const s of f.steps) {
    if (s.status !== 'completed' || !s.est || s.took === undefined || !(s.est.minutes > 0)) continue
    // Against the level of the kind of estimate it was: a restatement that ran as restatements run is no sign the thread runs long.
    const expected = s.est.minutes * 60_000 * (s.est.re ? (restated ??= restateLevel(f, model)).ratio : level.ratio)
    const took = s.began !== undefined ? Math.max(s.took - Math.max(s.est.worked - s.began, 0), 5_000) : s.took
    logs += Math.log(Math.max(took, 5_000) / expected)
    judged++
  }
  const mine = Math.exp(logs / (judged + PACE_SHRINK))
  const parts: (number | undefined)[] = []
  let sum = 0
  let variance = 0
  let sds = 0
  let count = 0
  // What stands behind the reading: the runs of its model judged here.
  const samples = level.judged
  let ratios = 0
  let complete = true
  open.forEach(({ s }, i) => {
    if (!s.est || !(s.est.minutes > 0)) {
      parts.push(undefined)
      if (!(shares[i] > 0)) complete = false
      sum += shares[i]
      return
    }
    // Minutes said again are read at the level restatements have run at, and are surer than a first guess.
    const again = s.est.re ? (restated ??= restateLevel(f, model)) : null
    const ratio = again ? again.ratio * mine : level.ratio * mine
    const sd = again ? again.sd : levelSd
    const median = s.est.minutes * 60_000 * ratio
    // An estimate says what is left from when it was said: what has passed of the step since then comes off.
    const since = s.status === 'in_progress' ? Math.max(f.worked - Math.max(s.est.worked, s.began ?? s.est.worked), 0) : 0
    const left = s.status === 'in_progress' ? leftOf(median, sd, since) : median * Math.exp((sd * sd) / 8)
    parts.push(left)
    sum += left
    variance += (left * sd) ** 2
    sds += sd
    count++
    ratios += ratio
  })
  if (!complete || !(sum > 0)) return { whole: null, parts, count, samples, ratio: ratios / count }
  // A thread that runs long runs long on every step: the steps' misses lean the same way, so their sum is not much surer than one of them.
  const sd = Math.max(Math.sqrt(variance) / sum, (sds / count) * 0.7)
  return { whole: { median: sum + TAIL_MS, sd }, parts, count, samples, ratio: ratios / count }
}

/**
 * The most a review can still take: what is left of the round it is in and
 * every round after it up to the cap, each at the long end of what a round
 * has taken (`review-round`; half an hour before any is known).
 */
function roundsLeft(review: NonNullable<WorkFacts['review']>, model: Model): number {
  const round = model.read('review-round')
  const long = round ? round.median * Math.exp(round.sd) : 30 * 60_000
  const after = Math.max(review.cap - review.round, 0)
  return Math.max(long - review.since, long * 0.2) + after * long
}

/** What a reading missed by, for the calibration: ln(true / said). */
export const missOf = (said: number, truth: number): number => Math.log(Math.max(truth, 30_000) / Math.max(said, 30_000))

// ── fitting the blend ─────────────────────────────────────────────────

/** One finished point of a finished thread: the features the reading had and what was truly left. */
export interface BlendRow {
  listed: boolean
  features: number[]
  truth: number
}

/** Least squares with a small ridge on every weight but the first (the constant), by elimination. */
function ridge(rows: readonly BlendRow[], lambda = 1): { weights: number[]; sd: number } | null {
  const k = rows[0]?.features.length ?? 0
  if (!k || rows.length < k * 10) return null
  const A = Array.from({ length: k }, () => new Array<number>(k).fill(0))
  const b = new Array<number>(k).fill(0)
  for (const r of rows) {
    const y = ln(r.truth)
    for (let i = 0; i < k; i++) {
      b[i] += r.features[i] * y
      for (let j = 0; j < k; j++) A[i][j] += r.features[i] * r.features[j]
    }
  }
  for (let i = 1; i < k; i++) A[i][i] += lambda
  A[0][0] += 1e-9
  for (let c = 0; c < k; c++) {
    let p = c
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    ;[A[c], A[p]] = [A[p], A[c]]
    ;[b[c], b[p]] = [b[p], b[c]]
    if (Math.abs(A[c][c]) < 1e-12) return null
    for (let r = c + 1; r < k; r++) {
      const m = A[r][c] / A[c][c]
      for (let d = c; d < k; d++) A[r][d] -= m * A[c][d]
      b[r] -= m * b[c]
    }
  }
  const weights = new Array<number>(k).fill(0)
  for (let c = k - 1; c >= 0; c--) {
    let s = b[c]
    for (let d = c + 1; d < k; d++) s -= A[c][d] * weights[d]
    weights[c] = s / A[c][c]
  }
  let sq = 0
  for (const r of rows) sq += (ln(r.truth) - dot(weights, r.features)) ** 2
  return { weights: weights.map((w) => Math.round(w * 1e4) / 1e4), sd: Math.round(Math.sqrt(sq / rows.length) * 1e3) / 1e3 }
}

/** The weights that best put the readings together over these rows; null with too few. */
export function fitBlend(rows: readonly BlendRow[]): Blend | null {
  const listed = ridge(rows.filter((r) => r.listed && r.features[2] !== 0 && r.features[3] !== 0))
  const bare = ridge(rows.filter((r) => !r.listed && r.features[3] !== 0))
  if (!listed || !bare) return null
  return { listed: listed.weights, bare: bare.weights, sd: { listed: listed.sd, bare: bare.sd } }
}

// One duration from each event to a clean finish. Keep events in distinct
// trees so a rare later round cannot inherit the duration of the entire job.
export function remainingKey(m: Milestone, family: string): string {
  return `remaining-${m.kind}-${m.round}/${m.capped ? 'capped' : 'free'}/${m.resumed ? 'resumed' : 'active'}/${family}`
}

export function phaseEstimate(f: WorkFacts, model: Model, left: number): number {
  const m = f.milestone
  if (!m || !f.first || f.type !== 'implementation' || f.sub || f.noLimit || f.landing || f.phase?.tried !== undefined ||
      f.tier?.startsWith('persistent/') || !f.steps.some((s) => s.status !== 'completed')) return left
  if (left < 5 * 60_000 || f.worked > 2 * left) return left
  const prior = model.read(remainingKey(m, f.family))
  // Until four comparable finishes, borrow the review duration the host
  // already knows. Only do so when the review is required or has begun.
  const known = prior && prior.n >= 4
  // For an uninterrupted first review, require both a long build and
  // comparable finishes. A requested review alone says little about length.
  if (m.kind === 'review' && !m.resumed && m.round === 1 && (!known || m.worked < 20 * 60_000)) return left
  const fallback = !known && (m.kind === 'review' || m.capped) ? model.read(phaseKey('review', f)) : null
  const length = known ? prior : fallback
  if (!length) return left
  const elapsed = Math.max(f.worked - m.worked, 0)
  const remaining = leftOf(length.median, length.sd, elapsed)
  // A phase is a second reading, never an extra task. Its influence fades
  // as the work outlasts the phase.
  const weight = (known ? Math.min(prior.n / (prior.n + 8), 0.6) : 0.35) * Math.max(0, 1 - elapsed / length.median)
  return left * Math.pow(Math.min(2, Math.max(1, remaining / left)), weight)
}
