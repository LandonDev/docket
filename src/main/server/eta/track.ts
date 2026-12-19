import type { AgentEvent } from '@shared/events'
import { capIn } from './scores'
import { foldTodo, newTodoFold, type TodoFold } from '../todos'
import { estimateIn, kindOf, stripEstimate, type StepKind } from './kinds'

/**
 * What the estimator knows of one thread, folded from its rows as they are
 * appended (docs/agents/etas.md "The track"): its steps (the task list the
 * row's bar counts, todos.ts) with when each began and what it took, the
 * thread's own estimates, how long it has worked, its review rounds and its
 * landing in flight. The same fold runs over the history the correction is
 * seeded from (scripts/eta-replay.ts), so the replay measures this code.
 *
 * Time is kept twice: the wall clock, and the worked clock, which stands
 * still while the thread does (idle, stopped on a limit, paused, queued,
 * waiting on his answer). A step's length and a thread's are worked time;
 * the waits are added back as what is known of them (estimate.ts).
 */

/** The statuses whose time counts as work: a turn on, or its own background work and subagents out. */
const WORKING = new Set(['running', 'starting', 'watching'])
export const isWorking = (status: string): boolean => WORKING.has(status)

export interface TrackStep {
  name: string
  kind: StepKind
  status: 'pending' | 'in_progress' | 'completed'
  /** the worked clock and the wall clock when it began */
  began?: number
  beganAt?: number
  /** worked ms from its start to its end */
  took?: number
  endedAt?: number
  /** the thread's own estimate: minutes of work left in it, said at this worked time. `re`: it took the place of
   *  minutes the step already had, a restatement, said knowing more than the first was. `left`: its name said the
   *  minutes are what is left ("(4m left)") */
  est?: { minutes: number; worked: number; at: number; re?: true; left?: true }
  /** the minutes it first said for the step: a run's own minutes are the sum of these (`said` on its fact) */
  said?: number
}

export interface Milestone {
  kind: 'resume' | 'review'
  worked: number
  round: number
  capped: boolean
  resumed: boolean
}

export interface TrackRun {
  milestones?: Milestone[]
  /** Last open task closed. Repeating a completed list cannot renew the grace period. */
  closedAt?: number
  startedAt: number
  /** it is the thread's first run: the work its first message asks for, where a later run is most often a follow-up */
  first: boolean
  /** the length of the message that began it, in characters */
  brief: number
  /** messages that reached it while it worked */
  steers: number
  /** the most tasks its list has held */
  peak: number
  /** landings refused or held in it (a red gate, a held review) */
  heldLandings: number
  /** reviewer rounds begun in it */
  rounds: number
  /** what its messages say of reviews (`reviewAsk`): one is asked for, there is no round limit, or they name a limit */
  asks: boolean
  directReview?: boolean
  jobCap?: number
  noLimit: boolean
  capped?: boolean
  /** the worked clock at its first sign of a review (a reviewer spawned, a status that names one) and at its first call to land: where its work gave way to each (work.ts "phases") */
  reviewAt?: number
  landAt?: number
  /** a call of its to land answered "NOT LANDED YET" (it waited in line, or a message freed it) and the landing went
   *  on with no call on it: the worked clock stops while the thread waits, so its land phase is no landing's length */
  letGo?: true
  /** how many times it has changed minutes it had given (a rename of what is left): its restatements */
  restates?: number
  /** the worked clock when a call of its to land was last refused */
  heldAt?: number
  /** refusals the merge service marked as a red gate (a check failed before merge): the one cause an Update may name so */
  redGates?: number
  /** the newest red gate has had no landing go through after it: a cause still to tell (a landing clears it, `Etas.landed`) */
  redOpen?: true
}

export interface Track {
  todo: TodoFold
  steps: TrackStep[]
  status: string
  /** the wall time of the newest row folded */
  at: number
  /** the wall time of the newest row the work itself wrote (`WORK_ROWS`), folded or not: where it last showed life */
  seen: number
  /** ms of work counted since then: what a status that finds the stretch stale sets right (`strideOf`) */
  unseen: number
  /** ms worked in this run up to `at` */
  worked: number
  run: TrackRun | null
  /** a merge_branch call that has not answered: when it was made, and the worked clock then */
  landing: { callId: string; since: number; worked: number } | null
  /** the review round its status line names ("Review round 2 of 5"), with the cap it names, and the worked clock when the round began */
  review: { round: number; cap: number | null; at: number; worked: number } | null
  /** wall time of the newest reviewer spawned (a burst is one round) */
  lastReviewer: number
  /** when the thread last gave or changed an estimate */
  estimatedAt: number
  /** how many runs it has begun */
  runs: number
  /** which words asked it for its minutes (`ESTIMATE_WORDS_VERSION`): set by the host, which sent them; 1 where nothing was noted */
  words: number
  /** how many of its turns have ended (`turn-complete`), and the turn the newest message began (the count then):
   *  a message that reaches it mid-turn, or his answer to its question, begins none */
  turns: number
  /** A thread's turn by a name that holds across a restart (the rows are counted again from the first) and across
   *  hosts (no clock is in it): the batch's checks are owed again for a landing in a later turn than the last */
  turn: number
  /** when its newest turns began (the time of the message that began each), oldest first: which turn a moment
   *  on this host's clock fell in (`turnAt`). A landing is the turn it was asked for in, whenever it answers */
  starts: { turn: number; at: number }[]
  /** when it last came to rest (idle or done) and whether the turn before it completed; absent while it works */
  rest?: { at: number; turned: boolean }
  /** when a turn of its last completed and it came to rest: the newest end of a run its rows hold (kept while it works again) */
  ended?: number
}

/** What a fold may report: a step that ended, a run that ended. */
export type TrackFact =
  | { fact: 'step'; kind: StepKind; took: number; at: number; position: number; total: number; est?: number; estTook?: number; /** the estimate judged was a restatement, and which words asked the thread for its minutes */ re?: true; words?: number }
  | { fact: 'run'; first: boolean; /** the minutes the thread first gave its steps, summed (ms), when every one had some; and the words that asked for them */ said?: number; words: number; startedAt: number; took: number; wall: number; at: number; /** the turn that ended it completed (a stop mid-turn did not) */ turned: boolean; tasks: number; brief: number; steers: number; rounds: number; heldLandings: number; clean: boolean; /** the worked clock when its review began and when it first called to land, and whether its messages named a round limit */ reviewAt?: number; landAt?: number; /** a call to land let go and the landing went on without it (`Run.letGo`) */ letGo?: true; capped?: boolean; milestones?: Milestone[] }
  | { fact: 'landing'; took: number; at: number; ok: boolean }
  | { fact: 'round'; took: number; at: number }

export function newTrack(): Track {
  return { todo: newTodoFold(), steps: [], status: 'idle', at: 0, seen: 0, unseen: 0, worked: 0, run: null, landing: null, review: null, lastReviewer: 0, estimatedAt: 0, runs: 0, words: 1, turns: 0, turn: 0, starts: [] }
}

const TURN_STARTS_KEPT = 48

/**
 * The rows the work itself writes: a tool's call and result, the model's
 * words, a background job's end, a subagent's report. A thread whose
 * status says it works and that writes none of them for a long while has
 * stopped, whatever its status says (a harness that died, a host that
 * restarted and left the status until a reconcile): 47% of the worked
 * clock over the box's history was such a stretch
 * (.temp-code/reports/eta/thread-lengths.md §5).
 */
export const WORK_ROWS: ReadonlySet<string> = new Set(['tool-result', 'background-task', 'background-tasks', 'agent-report', 'assistant-text', 'thinking', 'tool-call', 'turn-complete', 'usage', 'compaction', 'status-update', 'agent-spawned'])
/** How long past its last sign of life a working stretch still counts as work, when a status ends it. */
export const STALE_MS = 30 * 60_000

/**
 * The time of the newest row before this one that the work itself wrote,
 * as SQL over the row's own table (`events` or `cold.events`): read with a
 * `status` row as its `prev`, so a track folded from stored rows knows
 * where the work last showed life (host.ts TRACK_PAYLOAD_SQL,
 * scripts/eta-history.ts). One seek on the primary key.
 */
export const prevWorkSql = (table: string): string =>
  `(SELECT p.ts FROM ${table} p WHERE p.session_id = events.session_id AND p.seq < events.seq AND json_valid(p.payload) AND json_extract(p.payload, '$.type') IN (${[...WORK_ROWS].map((t) => `'${t}'`).join(', ')}) ORDER BY p.seq DESC LIMIT 1)`

/**
 * How much of the stretch from the track's newest row to a row at `ts` was
 * work: all of it while the thread was working, unless the row that ends
 * it is a status that comes more than STALE_MS after the work's last sign
 * of life (the newest the track was told of, or the row's `prev`; a
 * thread's turn to working is one): then the clock stopped STALE_MS past
 * that sign, whatever was counted since it (`unseen`: a message in between
 * counted its stretch whole, and the status takes the surplus back, so
 * the answer may be below zero). A message alone ends no stretch early:
 * one that reaches a thread at work in a long silent wait (its subagent's
 * rows are not its own) is no sign that it had stopped.
 */
export function strideOf(t: Track, e: { type: string; prev?: unknown }, ts: number): number {
  if (!t.at || ts <= t.at || !isWorking(t.status)) return 0
  const prev = typeof e.prev === 'number' ? Math.min(e.prev, ts) : 0
  const life = Math.max(t.seen, prev)
  if (e.type !== 'status' || ts - life <= STALE_MS) return ts - t.at
  // The clock is to read what it read at that sign, and STALE_MS more: what lies between the track's newest row and
  // a later sign is still to count, and what was counted past an earlier one comes off (all of `unseen` for the
  // track's own sign; for a newer one the row carries, the part past it).
  if (life >= t.at) return life - t.at + STALE_MS
  return STALE_MS - (prev > t.seen ? Math.min(t.at - prev, t.unseen) : t.unseen)
}

/** A row the work wrote was appended at `ts` (host.ts tells of each, whether the fold reads it or not). */
export function sawWork(t: Track, ts: number): void {
  if (ts <= t.seen) return
  t.seen = ts
  // What the fold has counted past this sign is what is still unseen: nothing, for a row it has folded.
  t.unseen = isWorking(t.status) ? Math.max(t.at - ts, 0) : 0
}

/** The turn a moment fell in, by when the thread's turns began; undefined for a moment before the oldest start kept. */
export function turnAt(t: Pick<Track, 'starts'>, at: number): number | undefined {
  let turn: number | undefined
  for (const s of t.starts) if (s.at <= at) turn = s.turn
  return turn
}

/** Reviewers spawned within this long of each other are one round. */
const ROUND_BURST_MS = 3 * 60_000
const REVIEW_LINE = /\bround (\d+)(?: of (\d+))?/i
const PASSES = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']
const PASS_WORD = new RegExp(`\\b(${PASSES.join('|')}) (?:pass|round|read)\\b`, 'i')

/**
 * The review round a status line names, and the cap it names: the first
 * wording ("Review round 2 of 5"), and the plain words the review skills
 * post since 2026-12-07, which name no number ("In review: a reviewer is
 * reading the change" names none: the first pass, or the pass a review
 * already begun is in; "In review, second pass: fixing two things" the
 * second). `over` for the line that ends a review ("Reviewed and ready
 * to merge", "Review ended with two things left"). Null for a line that
 * says nothing of a review.
 */
export function reviewRound(line: string): { round: number | null; cap: number | null } | 'over' | null {
  // The end first, in the skills' own words: a line that merely begins "Reviewed" ("Reviewed the logs to see
  // whether it is ready to merge") ends nothing.
  if (/^\s*(reviewed\b[\w ]{0,20}\band ready to (merge|land)\b|review ended\b)/i.test(line)) return 'over'
  // The plain words next: the pass is named before the colon ("In review, second pass: …"), and what follows it
  // is the thread's own sentence, whatever rounds it speaks of.
  const head = /^\s*in review\b([^:]*)/i.exec(line)
  if (head) {
    const word = PASS_WORD.exec(head[1])
    const numbered = /\b(?:pass|round) (\d+)\b/i.exec(head[1])
    return { round: word ? PASSES.indexOf(word[1].toLowerCase()) + 1 : numbered ? Number(numbered[1]) : null, cap: null }
  }
  const m = REVIEW_LINE.exec(line)
  return m && /review|sol|council/i.test(line) ? { round: Number(m[1]), cap: m[2] ? Number(m[2]) : null } : null
}

const STEP_STATUS = new Set(['pending', 'in_progress', 'completed'])

/**
 * The steps after the list moved, each keeping its times and stamped at a
 * change of state. The task tools address a task by its number, so there a
 * step is its place in the list, whatever its name becomes (a task in
 * progress is named by its active form). A list written whole (TodoWrite,
 * update_plan) may reorder or replace: there a step is its name, and a
 * name not seen before is a new step with nothing carried over.
 */
function syncSteps(t: Track, ts: number, facts: TrackFact[], whole: boolean): void {
  const list = t.todo.list
  const taken = new Set<number>()
  const prevOf = (item: { name: string }, i: number): TrackStep | undefined => {
    if (!whole) return t.steps[i]
    // The same name at the same place first, then the same name anywhere not yet taken.
    const at = t.steps[i]?.name === item.name && !taken.has(i) ? i : t.steps.findIndex((p, j) => p.name === item.name && !taken.has(j))
    if (at < 0) return undefined
    taken.add(at)
    return t.steps[at]
  }
  const next: TrackStep[] = list.map((raw, i) => {
    // A step's name is the task's without the estimate it ends with: a changed estimate is the same step.
    const item = { status: raw.status, name: stripEstimate(raw.name) }
    const status = (STEP_STATUS.has(item.status) ? item.status : 'pending') as TrackStep['status']
    const prev = prevOf(item, i)
    const step: TrackStep = prev ? { ...prev, name: item.name, status } : { name: item.name, kind: kindOf(item.name), status }
    if (prev && prev.name !== item.name) step.kind = kindOf(item.name)
    const was = prev ? prev.status : 'pending'
    if (status === 'in_progress' && was !== 'in_progress') {
      step.began = t.worked
      step.beganAt = ts
      delete step.took
      delete step.endedAt
    }
    if (status === 'completed' && was !== 'completed') {
      step.endedAt = ts
      if (step.began !== undefined) {
        step.took = t.worked - step.began
        facts.push({
          fact: 'step',
          kind: step.kind,
          took: step.took,
          at: ts,
          position: i,
          total: list.length,
          // An estimate is judged from when it was said: what was left then against what it then took.
          ...(step.est ? { est: step.est.minutes * 60_000, estTook: t.worked - Math.max(step.began, step.est.worked), ...(step.est.re ? { re: true as const, words: t.words } : {}) } : {})
        })
      }
    }
    if (status === 'pending' && was !== 'pending') {
      delete step.began
      delete step.beganAt
      delete step.took
      delete step.endedAt
    }
    return step
  })
  if (t.run) {
    if (!next.length || next.some((s) => s.status !== 'completed')) delete t.run.closedAt
    else if (t.steps.some((s) => s.status !== 'completed')) t.run.closedAt = ts
  }
  t.steps = next
  if (t.run) t.run.peak = Math.max(t.run.peak, next.length)
}

function endRun(t: Track, ts: number, facts: TrackFact[], cut = false): void {
  const run = t.run
  if (!run) return
  const open = t.steps.some((s) => s.status !== 'completed')
  // Its own minutes for the whole run: what it first said for each step, when it said some for every one (a run
  // with a step it gave no minutes for took longer than what it said by that step, and would teach a level too high).
  const said = t.steps.length && t.steps.every((s) => s.said !== undefined) ? t.steps.reduce((sum, s) => sum + s.said!, 0) * 60_000 : 0
  facts.push({
    fact: 'run',
    ...(run.milestones ? { milestones: [...run.milestones] } : {}),
    first: run.first,
    ...(said > 0 ? { said } : {}),
    words: t.words,
    startedAt: run.startedAt,
    took: t.worked,
    wall: ts - run.startedAt,
    at: ts,
    turned: !cut && t.turns > t.turn,
    tasks: run.peak,
    brief: run.brief,
    steers: run.steers,
    rounds: run.rounds,
    heldLandings: run.heldLandings,
    clean: !open,
    ...(run.reviewAt !== undefined ? { reviewAt: run.reviewAt } : {}),
    ...(run.landAt !== undefined ? { landAt: run.landAt } : {}),
    ...(run.letGo ? { letGo: true as const } : {}),
    ...(run.capped ? { capped: true } : {})
  })
}

/**
 * Fold one row. `ts` is the row's time. Returns what ended with it (a step,
 * a run, a landing), for the samples the correction learns from.
 */
export function foldTrack(t: Track, e: AgentEvent | { type: string; [k: string]: unknown }, ts: number): TrackFact[] {
  const facts: TrackFact[] = []
  if ('parentCallId' in e && e.parentCallId) return facts
  // The worked clock runs to this row while the thread was working.
  const stride = strideOf(t, e, ts)
  t.worked += stride
  t.unseen += stride
  if (ts > t.at) t.at = ts
  if (WORK_ROWS.has(e.type)) sawWork(t, ts)
  const event = e as AgentEvent
  switch (event.type) {
    case 'user-text': {
      // A message that begins a turn: a call to land from the turn before is out no more (its answer may be past the
      // stored rows' cut, or never written); a landing that runs on is the merge service's to say (host.ts `landingLive`).
      if (t.turn !== t.turns) t.landing = null
      if (t.turn !== t.turns || !t.starts.length) {
        t.starts.push({ turn: t.turns, at: ts })
        if (t.starts.length > TURN_STARTS_KEPT) t.starts.shift()
      }
      t.turn = t.turns
      const chars = (e as { chars?: unknown }).chars
      const brief = typeof chars === 'number' ? chars : (event.text?.length ?? 0)
      const before = t.todo.list
      foldTodo(t.todo, event, ts)
      const fresh = t.todo.list !== before && t.todo.list.length === 0 && before.length > 0
      const ask = reviewAsk(e)
      const direct = 'directReview' in e ? !!e.directReview : reviewAsk({ text: event.text }).asks
      const cap = capIn(event.text ?? '')
      const request = (run: TrackRun) => {
        if (direct) run.directReview = true
        if (cap !== null) run.jobCap = cap
      }
      if (isWorking(t.status) && t.run) {
        t.run.steers++
        request(t.run)
        said(t.run, ask)
        break
      }
      const unfinished = t.steps.some((s) => s.status !== 'completed')
      // A message to a thread at rest begins a run, unless it takes up a list left unfinished (a resume after a limit, "continue").
      if (!t.run || fresh || !unfinished) {
        t.run = { startedAt: ts, first: t.runs++ === 0, brief, steers: 0, peak: 0, heldLandings: 0, rounds: 0, asks: ask.asks, noLimit: ask.limit === 'none', ...(ask.limit === 'capped' ? { capped: true } : {}) }
        t.worked = 0
        t.review = null
        t.lastReviewer = 0
        if (fresh || !unfinished) t.steps = []
      } else said(t.run, ask)
      request(t.run)
      syncSteps(t, ts, facts, false)
      break
    }
    case 'status': {
      const was = t.status
      t.status = event.status
      // Only time already excluded from the worked clock counts. A queue before work began isn't a restart.
      if (t.run && isWorking(t.status) && !isWorking(was) && t.worked > 0 && ts - t.run.startedAt - t.worked >= STALE_MS) {
        markPhase(t.run, 'resume', t.worked)
      }
      // A settle the registry stamped as his Stop (`stopped` on the row, sessions.ts) ends no turn, whatever the harness
      // reported of it (Codex reports a stopped turn complete): live, and in a track rebuilt from the rows.
      const cut = event.stopped === true
      // The turn is over: so is any call of its to land, answered in the rows or not.
      if (event.status === 'idle' || event.status === 'done' || event.status === 'error' || event.status === 'stopped') t.landing = null
      if (event.status === 'idle' || event.status === 'done') {
        if (was !== 'idle' && was !== 'done') t.rest = { at: ts, turned: !cut && t.turns > t.turn }
        if (isWorking(was) && !cut && t.turns > t.turn) t.ended = ts
      }
      else if (isWorking(event.status)) delete t.rest
      // The turn to working is the stretch's first sign of life.
      if (!isWorking(was) && isWorking(event.status)) sawWork(t, ts)
      foldTodo(t.todo, event, ts)
      // A run ends when the thread comes to rest after a turn. An error or a stop leaves it open: a resume goes on.
      if ((event.status === 'idle' || event.status === 'done') && isWorking(was) && t.run) {
        endRun(t, ts, facts, cut)
        if (!t.steps.some((s) => s.status !== 'completed')) t.run = null
      }
      break
    }
    case 'turn-complete':
      foldTodo(t.todo, event, ts)
      t.turns++
      break
    case 'tool-result': {
      foldTodo(t.todo, event, ts)
      if (t.landing && event.callId === t.landing.callId) {
        // The call's wait is over (its answer, or a steer that let it go while the landing runs on). Its first words
        // teach the history's landing length; whether the landing was refused is the merge service's word, not this
        // text's (`foldRefusal`): "NOT LANDED YET" is a call let go, and the landing it left may still go through.
        facts.push({ fact: 'landing', took: ts - t.landing.since, at: ts, ok: landedOk(String(event.output ?? '')) })
        // Let go: the landing waits its turn or runs on with no call, and the thread is free or ends its turn. Its run
        // teaches no land phase (replay.ts `learn`): the worked clock missed the wait.
        if (t.run && /^\s*NOT LANDED YET/.test(String(event.output ?? ''))) t.run.letGo = true
        t.landing = null
      }
      break
    }
    case 'tool-call': {
      if (event.partial) break
      if (typeof event.name === 'string' && event.name.endsWith('merge_branch')) {
        if (t.landing?.callId !== event.callId) t.landing = { callId: event.callId, since: ts, worked: t.worked }
        if (t.run && t.run.landAt === undefined) t.run.landAt = t.worked
        break
      }
      const before = t.todo.list
      foldTodo(t.todo, event, ts)
      if (t.todo.list !== before) syncSteps(t, ts, facts, event.name === 'TodoWrite' || event.name === 'update_plan')
      for (const [i, { minutes, left }] of estimatesIn(t, event, t.todo.list !== before)) {
        const step = t.steps[i]
        // The same minutes said again are the estimate that stands, from when it was first said (a list written whole
        // says every task's again at each call). But minutes newly said to be what is left ("(10m left)" over
        // "(10m)") are said again, whatever the number: once, since the next echo of them is the same words.
        if (!step || step.status === 'completed' || (step.est?.minutes === minutes && !(left && !step.est.left))) continue
        // Minutes given before and now changed: the thread says again what is left.
        const re = !!step.est
        if (re && t.run) t.run.restates = (t.run.restates ?? 0) + 1
        t.steps = t.steps.map((s, j) => (j === i ? { ...s, est: { minutes, worked: t.worked, at: ts, ...(re ? { re: true as const } : {}), ...(left ? { left: true as const } : {}) }, said: s.said ?? minutes } : s))
        t.estimatedAt = ts
      }
      break
    }
    case 'status-update': {
      const said = reviewRound(event.line ?? '')
      if (said === 'over') {
        // The review is done: its last round's length too, which no later round would have told.
        if (t.review && t.worked > t.review.worked) facts.push({ fact: 'round', took: t.worked - t.review.worked, at: ts })
        t.review = null
      } else if (said) {
        // A line that names no pass is the first, or says more of the pass the review is in.
        const round = said.round ?? t.review?.round ?? 1
        if (t.run && t.run.reviewAt === undefined) t.run.reviewAt = t.worked
        if (t.run) markPhase(t.run, 'review', t.worked, round)
        if (!t.review || round !== t.review.round) {
          // The round before it is over: what it took, the fixes after the read included.
          if (t.review && round === t.review.round + 1 && t.worked > t.review.worked) facts.push({ fact: 'round', took: t.worked - t.review.worked, at: ts })
          t.review = { round, cap: said.cap ?? t.review?.cap ?? null, at: ts, worked: t.worked }
        }
      }
      break
    }
    case 'agent-spawned':
      break
    default:
      break
  }
  return facts
}

/**
 * Whether a merge_branch answer says the branch landed. A landing that was reviewed first answers with the
 * review's line ahead of the merge's ("Reviewed by Sol: no blocking findings. master is at …": shared/review.ts
 * `reviewLine`), and one whose review timed out or failed says "merged without it": each is a landing, where
 * "… blocking findings — merge held" is not. Read from the answer's first words, since the history keeps forty
 * characters of it (scripts/eta-history.ts).
 */
export const landedOk = (output: string): boolean => /^\s*(merged|landed|fast-forward)|^\s*reviewed by [^:]{1,60}: no blocking|merged without it/i.test(output)

/**
 * A landing of the thread ended refused (mergeReview's `onFlightEnd`: a red gate, a held review, a refusal, its last
 * word): the run has work it did not count, and the host may ask for its minutes again (restate.ts `held`). A call a
 * steer let go, a cancel, a Stop and a branch held for the batch's end are none: the merge service says which.
 */
export function foldRefusal(t: Track, ts: number, gate = false): void {
  if (!t.run) return
  t.run.heldLandings++
  if (gate) {
    t.run.redGates = (t.run.redGates ?? 0) + 1
    t.run.redOpen = true
  }
  t.run.heldAt = workedAt(t, ts)
}

/**
 * A reviewer was spawned under the thread (the registry says which children are reviewers): a burst is one
 * round. One spawned while the thread's call to land is out is the landing's own second read (review before
 * merge): part of the landing, no round of the thread's review and no start of one.
 */
export function foldReviewer(t: Track, ts: number): void {
  if (t.landing) return
  if (ts - t.lastReviewer > ROUND_BURST_MS && t.run) t.run.rounds++
  if (t.run && t.run.reviewAt === undefined) t.run.reviewAt = workedAt(t, ts)
  if (t.run) markPhase(t.run, 'review', workedAt(t, ts), Math.max(t.run.rounds, 1))
  t.lastReviewer = ts
}

// Record the policy at the event, never the final round count. A status and
// its reviewer spawns can name the same round. Keep one observation per run and phase.
function markPhase(run: TrackRun, kind: Milestone['kind'], worked: number, round = 0): void {
  if (run.landAt !== undefined || round > 8 || round < 0) return
  const marks = run.milestones ??= []
  if (marks.some((m) => m.kind === kind && m.round >= round)) return
  marks.push({ kind, worked, round, capped: !!run.capped, resumed: marks.some((m) => m.kind === 'resume') })
}

/**
 * What a message says of reviews: whether it asks for one (/council,
 * /sol-loop), and what it says of the round limit: `none` when it says
 * there is none ("no round limit", or "no limit" in a message that speaks
 * of a review or of rounds), `capped` when it names a rule ("stop after 2
 * rounds", "3 rounds at most"), null when it says neither. A message that
 * says both lifts the limit: the words written for this thread win over a
 * standing rule in the same message. A live row is read whole, its
 * preamble with it (a batch's standing rules ride there); a row of the
 * history carries the facts already, read in SQL (`REVIEW_ASK_SQL`) so its
 * words stay in the database.
 */
export function reviewAsk(e: { [k: string]: unknown }): { asks: boolean; limit: 'none' | 'capped' | null } {
  if ('asks' in e || 'noLimit' in e || 'capped' in e) return { asks: !!e.asks, limit: e.noLimit ? 'none' : e.capped ? 'capped' : null }
  const preamble = (e.preamble as { text?: unknown } | undefined)?.text
  const text = `${typeof e.text === 'string' ? e.text : ''} ${typeof preamble === 'string' ? preamble : ''}`.toLowerCase()
  const has = (words: string): boolean => text.includes(words)
  const asks = has('sol-loop') || has('sol loop') || has('council')
  const none = has('no round limit') || (has('no limit') && (asks || has('round')))
  const capped = (has('stop after ') && has(' round')) || has(' rounds at most')
  return { asks, limit: none ? 'none' : capped ? 'capped' : null }
}

/**
 * The sentence that asks a build thread for its minutes (threads.ts
 * `buildListRules`) has a version: threads given the first one said 3.4
 * times the truth, and those given the words of 2026-12-07 ("your own
 * working minutes", version 2) 1.6 times, so how a model's minutes run is
 * learned apart for each (work.ts `ownLevel`). A thread's rows do not hold
 * the instructions it was sent, so the host notes the version as it sends
 * them (host.ts `Etas.asked`, `eta_words`) and sets it on the track; a
 * thread nothing was noted for was asked with the first. The words of
 * 2026-12-08 (version 3) ask for the same minutes in the same sentence and
 * add the habit of keeping them true as the work goes (rename what is left
 * the moment it changes, split a step over half an hour): the level starts
 * from the second's and is learned apart, so the two can be set side by
 * side. The words of 2026-12-17 (version 4) keep that sentence and follow it
 * with the brief (eta/brief.ts `jobBrief`): what jobs like it took by stage,
 * a list that names each review round, its fixes and the landing, and when
 * to say the minutes again. Its level starts from what version 3's was
 * measured at. A fifth wording takes a fifth number.
 */
export const ESTIMATE_WORDS_VERSION = 4

/** `reviewAsk` as SQL over a `user-text` row's payload: the same facts, each 0 or 1 (scripts/eta-history.ts, host.ts TRACK_PAYLOAD_SQL). */
const BRIEF_SQL = `lower(coalesce(json_extract(payload, '$.text'), '') || ' ' || coalesce(json_extract(payload, '$.preamble.text'), ''))`
const has = (words: string): string => `instr(${BRIEF_SQL}, '${words}') > 0`
const ASKS_SQL = `(${has('sol-loop')} OR ${has('sol loop')} OR ${has('council')})`
export const REVIEW_ASK_SQL = {
  asks: ASKS_SQL,
  direct: ASKS_SQL.replaceAll(BRIEF_SQL, "lower(coalesce(json_extract(payload, '$.text'), ''))"),
  noLimit: `(${has('no round limit')} OR (${has('no limit')} AND (${ASKS_SQL} OR ${has('round')})))`,
  capped: `((${has('stop after ')} AND ${has(' round')}) OR ${has(' rounds at most')})`
} as const

/** A message into a run: it may ask for a review, lift its round limit, or set one again. */
function said(run: TrackRun, ask: ReturnType<typeof reviewAsk>): void {
  run.asks ||= ask.asks
  if (ask.limit) {
    run.noLimit = ask.limit === 'none'
    run.capped = ask.limit === 'capped'
  }
}

/** The worked clock at `now`, past the newest row: a stretch still open counts whole, and is set right by the row that ends it (`strideOf`). */
export function workedAt(t: Track, now: number): number {
  return t.worked + (isWorking(t.status) && now > t.at ? now - t.at : 0)
}

/**
 * The estimates a task-list call carries, each with the step's place: a
 * task's name may end with the thread's minutes for it, "(40m)" (kinds.ts
 * `minutesIn`). A task made or renamed by the task tools is found by its
 * number; a list written whole gives each item's.
 */
type Said = NonNullable<ReturnType<typeof estimateIn>>
function estimatesIn(t: Track, event: Extract<AgentEvent, { type: 'tool-call' }>, grew: boolean): [number, Said][] {
  const input = (event.input ?? {}) as { subject?: unknown; activeForm?: unknown; taskId?: unknown; todos?: unknown; plan?: unknown }
  // The name the list itself takes for the task (todos.ts: its active form, else its subject) is read first, so
  // the list and the estimate never say two numbers for one task; then the other fields.
  const said = (...names: unknown[]): Said | null => {
    for (const name of names) {
      const est = estimateIn(name)
      if (est) return est
    }
    return null
  }
  if (event.name === 'TaskCreate') {
    const est = grew ? said(input.activeForm, input.subject) : null
    return est === null ? [] : [[t.todo.list.length - 1, est]]
  }
  if (event.name === 'TaskUpdate') {
    const i = t.todo.taskIdx.get(String(input.taskId))
    const est = said(input.activeForm, input.subject)
    return i === undefined || est === null ? [] : [[i, est]]
  }
  if (event.name !== 'TodoWrite' && event.name !== 'update_plan') return []
  let items = event.name === 'TodoWrite' ? input.todos : input.plan
  if (typeof items === 'string') {
    try {
      items = JSON.parse(items)
    } catch {
      return []
    }
  }
  if (!Array.isArray(items)) return []
  return items.flatMap((item, i): [number, Said][] => {
    const it = (item ?? {}) as { content?: unknown; activeForm?: unknown; step?: unknown }
    const est = said(it.activeForm, it.content, it.step)
    return est === null ? [] : [[i, est]]
  })
}
