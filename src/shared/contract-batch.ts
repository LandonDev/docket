import { z } from 'zod'
import { START_AGAIN_RULE_MAX, START_AGAIN_RULE_MIN } from './startAgain'
import { AgentEtaSchema, EtaCauseSchema, EtaMoveWhySchema, EtaPastSchema, EtaSchema, ThreadEtaSchema } from './contract-eta'
import { DigestLooksSchema } from './looks'

/**
 * A master thread's batch over the wire (CLAUDE.md "Master threads"). A
 * thread pinned as a master (`SessionMeta.isMaster`, `session.setMaster`)
 * starts, watches and steers a batch of root threads that carry its id in
 * `masterId`. The batch's own work happens outside the children, in the
 * steps the master writes: the built-in kinds (land every branch, one gate
 * on the merged tree, the release, the Mac publish, the box deploy) and
 * `shell` steps of its own (a build, a deploy to a dev server, a smoke
 * test), then tell the person or archive the done children. The master
 * sets the rules with `batch_rules` when it opens the batch; a person can
 * set them over `batch.setRules`; the engine (src/main/server/batch.ts)
 * runs the steps when the last child is done.
 */

const request = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const BatchStepKindSchema = z.enum(['land', 'gate', 'release', 'publish', 'deploy', 'shell'])
export type BatchStepKind = z.infer<typeof BatchStepKindSchema>

export const BatchStepStatusSchema = z.enum(['pending', 'running', 'passed', 'failed', 'skipped'])
export type BatchStepStatus = z.infer<typeof BatchStepStatusSchema>

/** How many log lines a step keeps (the newest). */
export const BATCH_STEP_LOG_LINES = 200

/**
 * One step the master wrote. The built-in kinds keep the app's behaviour
 * (batch.ts); `shell` runs `run` through the login shell in `cwd` (default
 * the project checkout) on the host's gate queue, exit 0 passes. `when`
 * is `all-done` (the end of the batch, the default) or `each-landing`
 * (again after every landing, e.g. a dev-server deploy).
 */
export const BatchStepSpecSchema = z.object({
  /** unique in the list; the board and `batch.stopStep` name it */
  id: z.string().min(1).max(64),
  /** what the board shows: "Gate", "Deploy to dev", "Smoke test" */
  name: z.string().min(1).max(80),
  kind: BatchStepKindSchema,
  /** shell: the command line, run through the login shell */
  run: z.string().max(4_000).optional(),
  /** shell: the working directory; default the project checkout */
  cwd: z.string().max(2_000).optional(),
  when: z.enum(['all-done', 'each-landing']).optional()
})
export type BatchStepSpec = z.infer<typeof BatchStepSpecSchema>

export const BatchStepSchema = z.object({
  /** the spec's id */
  id: z.string(),
  name: z.string(),
  kind: BatchStepKindSchema,
  status: BatchStepStatusSchema,
  /** Still in the console, no longer a request for action. */
  resolved: z.boolean().optional(),
  /** one line for the step's row: "3 of 5 branches landed", the failed step's last log line, why it was skipped */
  detail: z.string(),
  /** when the step last changed, or null while pending */
  at: z.number().int().nullable(),
  /** epoch ms the step started running */
  startedAt: z.number().int().optional(),
  /** epoch ms the step passed, failed or was skipped */
  endedAt: z.number().int().optional(),
  /** land: branches merged of total; gate: the tier's steps done of total with the running one as label; publish and deploy: their stage */
  progress: z.object({ done: z.number().int(), total: z.number().int(), label: z.string().optional() }).optional(),
  /** the step's console lines as they arrive, the newest BATCH_STEP_LOG_LINES kept */
  log: z.array(z.string()),
  /** how many lines the step has logged since it began; `log` holds the last of them, so its first line is number `logCount - log.length` (absent on a row written before the count: read `log.length`) */
  logCount: z.number().int().optional()
})
export type BatchStep = z.infer<typeof BatchStepSchema>

/** A step as the `batch` push carries it: the telemetry with only the log
 *  lines since the last push, `from` the first one's number since the step
 *  began. A client that holds fewer lines than `from` asks `batch.get` for
 *  the whole state; one that holds more drops the overlap. */
export const BatchStepDeltaSchema = BatchStepSchema.omit({ log: true }).extend({
  log: z.object({ from: z.number().int(), lines: z.array(z.string()) })
})
export type BatchStepDelta = z.infer<typeof BatchStepDeltaSchema>

/** The steps every batch has unless the master writes others: land, the gate, the release. */
export const DEFAULT_BATCH_STEPS: readonly BatchStepSpec[] = [
  { id: 'land', name: 'Land', kind: 'land' },
  { id: 'gate', name: 'Gate', kind: 'gate' },
  { id: 'release', name: 'Release', kind: 'release' }
]

/**
 * What happens when the batch is done, decided by the master (the
 * `batch_rules` tool) or the person (`batch.setRules`): the steps, run by
 * the app in the order written, then `then`.
 */
export const BatchRulesSchema = z.object({
  /** merge each branch when its thread lands, or hold every merge until all are done */
  land: z.enum(['as-they-finish', 'all-at-once']),
  /** the steps in order; a list without a `land` step gets one at the front */
  steps: z.array(BatchStepSpecSchema).max(32),
  /** when every step is done: notify the person, or also archive the done children */
  then: z.enum(['notify', 'archive-children']),
  /** one line the master writes, e.g. "Land all seven, gate once, release, then tell me" */
  summary: z.string().optional(),
  /** minutes a thread's computer may stay offline before the engine starts it again elsewhere (startAgain.ts); absent: off */
  startAgainAfter: z.number().int().min(START_AGAIN_RULE_MIN).max(START_AGAIN_RULE_MAX).optional()
})
export type BatchRules = z.infer<typeof BatchRulesSchema>

export const DEFAULT_BATCH_RULES: BatchRules = {
  land: 'as-they-finish',
  steps: [...DEFAULT_BATCH_STEPS],
  then: 'notify'
}

/**
 * The rules of a batch that came from a job (docs/agents/workspace-links.md "A batch that came from a job"): a Work
 * master's, whose code threads it started across a link, and a marked code master's. Its threads land, each through
 * its own merge_branch, and the list is the land step alone until he writes more.
 */
export const JOB_BATCH_RULES: BatchRules = { land: 'as-they-finish', steps: [DEFAULT_BATCH_STEPS[0]], then: 'notify' }

/** Who sets a batch's rules: the master's `batch_rules` tool, or his own press (`batch.setRules`). */
export type RulesBy = 'thread' | 'person'

const sameStep = (a: BatchStepSpec, b: BatchStepSpec): boolean => a.id === b.id && a.kind === b.kind && (a.run ?? '') === (b.run ?? '') && (a.cwd ?? '') === (b.cwd ?? '') && (a.when ?? 'all-done') === (b.when ?? 'all-done')

/**
 * Why the rules of such a batch are refused, or null.
 *
 * - A Work master has no code checkout: its batch lands as they finish, each code thread on its own host, and its
 *   list is the land step alone, whoever asks.
 * - A marked code master has its project's checkout, so every kind of step can run there. A step is a command the
 *   app runs with no approval, and this master's words came from a job: only he writes the list (the board). The
 *   thread sets how the batch lands, what follows and its summary, and may rename a step; it adds, changes, drops
 *   and reorders none, since a step he put first (a gate before a deploy) guards the ones after it.
 */
export function jobBatchProblem(master: 'work' | 'marked', next: Pick<BatchRules, 'land' | 'steps'>, had: readonly BatchStepSpec[], by: RulesBy): string | null {
  if (master === 'work') {
    if (next.land !== 'as-they-finish') return "a Work master's batch lands as they finish: each code thread lands its own branch, on its own host, through merge_branch"
    const other = next.steps.find((s) => s.kind !== 'land')
    return other
      ? `a Work master's batch has the land step alone, and "${other.id}" is a ${other.kind} step, which runs in a code project's checkout. For such steps start a master in the linked code workspace (app_start_thread with workspaceId and master: true); he adds its steps from its board`
      : null
  }
  if (by === 'person') return null
  const after = (steps: readonly BatchStepSpec[]): BatchStepSpec[] => steps.filter((s) => s.kind !== 'land')
  const [now, was] = [after(next.steps), after(had)]
  if (now.length === was.length && now.every((s, i) => sameStep(s, was[i]))) return null
  const added = now.find((s) => !was.some((h) => sameStep(h, s)))
  return `${added ? `"${added.id}" is a ${added.kind} step, which the app runs with no approval. ` : ''}In a batch a job's thread started, only he writes the steps, from the board: this thread adds, changes, drops and reorders none. It sets how the batch lands, what follows and its summary; leave \`steps\` out, and ask him for a step`
}

/**
 * A workspace project's ship steps (docs/agents/master-threads.md), as the engine reads them on the job's home:
 * written by his press alone (`work.projects.setSteps`), never by a thread. `order` is his project order.
 */
export interface ProjectShip {
  id: string
  name: string
  order: number
  steps: BatchStepSpec[]
}

/**
 * Why a master's steps are refused where its own project has ship steps, or null. The project's steps are the
 * batch's: a master sets how the batch lands, what follows, its summary and a step's display name, and adds,
 * changes, drops and reorders none. His board edits them on the project, not on the batch.
 */
export function shipStepsProblem(next: readonly BatchStepSpec[], ship: ProjectShip, by: RulesBy): string | null {
  const after = (steps: readonly BatchStepSpec[]): BatchStepSpec[] => steps.filter((s) => s.kind !== 'land')
  const [now, his] = [after(next), after(ship.steps)]
  if (now.length === his.length && now.every((s, i) => sameStep(s, his[i]))) return null
  if (by === 'person') return `${ship.name} has ship steps of its own: change them in the project's settings`
  const added = now.find((s) => !his.some((h) => sameStep(h, s)))
  return `${added ? `"${added.id}" is a ${added.kind} step, which the app runs with no approval. ` : ''}${ship.name}'s ship steps are his, set on the project: this thread adds, changes, drops and reorders none. It sets how the batch lands, what follows and its summary; leave \`steps\` out, and ask him for a step`
}

/** The land step every list has: the list's own, else the default at the front. */
export function withLandStep(steps: readonly BatchStepSpec[]): BatchStepSpec[] {
  return steps.some((s) => s.kind === 'land') ? [...steps] : [DEFAULT_BATCH_STEPS[0], ...steps]
}

/**
 * Why a steps list is refused, or null: ids unique and plain, one step
 * per built-in kind, `run` on every shell step and on nothing else.
 */
export function stepsProblem(steps: readonly BatchStepSpec[]): string | null {
  const ids = new Set<string>()
  const kinds = new Set<BatchStepKind>()
  for (const s of steps) {
    if (!/^[A-Za-z0-9][\w.-]*$/.test(s.id)) return `step id "${s.id}" must be letters, digits, dots, dashes or underscores`
    if (ids.has(s.id)) return `step id "${s.id}" is used twice`
    ids.add(s.id)
    if (s.kind === 'shell') {
      if (!s.run?.trim()) return `shell step "${s.id}" has no run`
    } else {
      if (kinds.has(s.kind)) return `two ${s.kind} steps; one per built-in kind`
      kinds.add(s.kind)
      if (s.run) return `step "${s.id}" is ${s.kind}, which takes no run`
    }
  }
  return null
}

/**
 * A thing only he can do, raised by the master with its `needs_you` tool (a
 * sign-in code, a publish press): the board's Needs you list and one notice
 * to his phone. At most NEEDS_YOU_OPEN_MAX open; an item past `expiresAt`
 * is gone (the host drops it at its next read, a client hides it at once).
 */
export const NeedsYouSchema = z.object({
  id: z.string(),
  title: z.string(),
  detail: z.string().optional(),
  /** when the master raised it, epoch ms */
  at: z.number().int(),
  expiresAt: z.number().int().optional()
})
export type NeedsYou = z.infer<typeof NeedsYouSchema>
export const NEEDS_YOU_OPEN_MAX = 5
/** The id of the one need the host raises for a master's run plan (`Batches.planNeed`). */
export const PLAN_NEED_ID = 'plan'

/** One thread of the batch as the board draws it: on this host or another (`environmentId`), with the state the host last saw. */
export const BatchChildSchema = z.object({
  asks: z.boolean().optional(),
  /** its turn is over, and a landing of it or a subagent under it still works: not done (mastersRules.ts `batchThreadStatus`) */
  busy: z.boolean().optional(),
  /** the host's own session id; a child on another host is keyed `<environmentId>:<sessionId>` in `landed`, `pending` and `held` */
  sessionId: z.string(),
  environmentId: z.string(),
  title: z.string(),
  status: z.string(),
  threadType: z.string().nullable(),
  provider: z.string(),
  model: z.string(),
  /** the child's effort when the host knows it (a far child adopted before its host said) */
  reasoning: z.string().optional(),
  /** a child on another host: when its host last answered, and whether the link to it is down */
  seenAt: z.number().optional(),
  linkDown: z.boolean().optional()
})
export type BatchChild = z.infer<typeof BatchChildSchema>

/** The child that blocks a batch's end, with why. */
export const BatchBlockedSchema = z.object({
  sessionId: z.string(),
  why: z.enum(['errored', 'stopped', 'failed', 'unreachable', 'paused', 'no-turn', 'interrupted']),
  /** `unreachable`: the host the child lives on */
  environmentId: z.string().optional()
})

/** What `batch.get` answers. */
export const BatchStateSchema = z.object({
  masterId: z.string(),
  rules: BatchRulesSchema,
  /** the rules' steps in order, each with its telemetry (a `land` step first) */
  steps: z.array(BatchStepSchema),
  /** children whose branch has landed on the project branch */
  landed: z.array(z.string()),
  /** A later turn can fail after a landing. Zero for a landing recorded before the host kept times. */
  landedAt: z.record(z.string(), z.number().int()).optional(),
  /** children not yet landed (queued, running, waiting, done but unmerged) */
  pending: z.array(z.string()),
  /** under `all-at-once`: children whose merge_branch was held, their branch recorded, in landing order */
  held: z.array(z.string()),
  /** the child that blocks the batch's end (errored, stopped, idle on a failed turn, or on a host out of reach), with why; null when nothing blocks */
  blocked: BatchBlockedSchema.nullable(),
  /** the children the host counts done (done, or idle on a completed turn
   *  with no failure; a complete plan only once its build exists; a far
   *  child as `<env>:<session>`): what Archive done archives (additive: an
   *  older host leaves it out) */
  done: z.array(z.string()).optional(),
  /** when the engine finished the last step the rules named; null until then */
  finishedAt: z.number().int().nullable(),
  /** when the batch was last all done, with an end of its own or none; kept when a later landing clears
   *  `finishedAt`. Where the next pass's count starts (batchPass.ts). Additive: an older host leaves it out */
  doneAt: z.number().int().optional(),
  /** every child of the batch, local and on other hosts, oldest first (additive: an older host leaves it out) */
  children: z.array(BatchChildSchema).optional(),
  /** what the master raised that only he can do, oldest first, none expired (additive) */
  needs: z.array(NeedsYouSchema).optional(),
  /** every landing the batch recorded, a thread no longer named in `landed` (archived, or gone from its host)
   *  included: what a master's brief counts (additive: an older host leaves it out) */
  landedCount: z.number().int().optional()
})
export type BatchState = z.infer<typeof BatchStateSchema>

/** What the `batch` push carries: the state with each step's log as a delta (BatchStepDeltaSchema); `batch.get` stays the whole answer. */
export const BatchPushStateSchema = BatchStateSchema.omit({ steps: true }).extend({ steps: z.array(BatchStepDeltaSchema) })
export type BatchPushState = z.infer<typeof BatchPushStateSchema>

/** One task of a child's current list, as its host's fold has it. */
export const BoardTodoSchema = z.object({ content: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) })
export type BoardTodo = z.infer<typeof BoardTodoSchema>

/**
 * Why a child only waits, where its host knows (boardDigest.ts): its
 * merge_branch in the host's gate queue behind `ahead` runs (`behind`: what
 * goes first when that is a batch's gate or its release); queued for its
 * sibling `sessionId` (`title`); queued for a free slot under the running
 * cap; stopped on a usage limit (`until` when the host knows the reset); or,
 * for a child on another host, the link to `host` (the board reads that one
 * off `BatchChild.linkDown`). batchWords.ts `waitWords` says it.
 */
export const BoardWaitSchema = z.object({
  kind: z.enum(['gate-queue', 'sibling', 'slot', 'limit', 'host-link']),
  ahead: z.number().int().optional(),
  behind: z.enum(['gate', 'release']).optional(),
  sessionId: z.string().optional(),
  title: z.string().optional(),
  until: z.number().int().optional(),
  host: z.string().optional()
})
export type BoardWait = z.infer<typeof BoardWaitSchema>

/**
 * What a board row shows beyond the child's meta, from its host's own
 * folds (boardDigest.ts): the current task list, its last words, the first
 * line under its notes' State, the question it waits on, the failure's
 * summary, and since when it is in its status. Every field is absent when
 * there is nothing to say.
 */
export const BoardDigestSchema = z.object({
  todos: z.array(BoardTodoSchema).optional(),
  last: z.string().optional(),
  state: z.string().optional(),
  question: z.string().optional(),
  failure: z.string().optional(),
  /** when the child took its current status (time in state), epoch ms; absent when the rows read do not reach the change */
  since: z.number().int().optional(),
  /** when the thread wrote `state` (its newest `status-update` row): a line newer than his seen mark reads as new; absent before it wrote one, and from an older host */
  stateAt: z.number().int().optional(),
  /** why it only waits, when it does and the host knows */
  wait: BoardWaitSchema.optional(),
  /** a prototype's looks (looks.ts): the newest round as small pictures, and whether it is showing them ("Showing you N looks", under Needs you) */
  looks: DigestLooksSchema.optional(),
  /** when its result and each step left is expected (contract-eta.ts); absent with no basis */
  eta: ThreadEtaSchema.optional(),
  /** for a row at rest whose host keeps its times: how they went (contract-eta.ts `EtaPast`); absent from a host that kept none for it */
  past: EtaPastSchema.optional(),
  /** the times of its subagents at work, at any depth, by session id (contract-eta.ts `AgentEta`): a subagent with no time is absent, and so is the field with none */
  agents: z.record(z.string(), AgentEtaSchema).optional()
})
export type BoardDigest = z.infer<typeof BoardDigestSchema>

/** A status, a master's or a thread's: one sentence of at most this many characters, so the board's head and a
 *  feed entry show it whole in a 400px pane and on the phone (it was 140 until the design council of 2026-12-07:
 *  a cut update can flip its meaning, and a phone has no hover). */
export const STATUS_MAX_CHARS = 100
/** A needs-you item's title and detail, at most. */
export const NEEDS_TITLE_MAX = 60
export const NEEDS_DETAIL_MAX = 80
/** A timeline fact's text and title, at most. */
export const TIMELINE_LINE_MAX = 140

// One line cut at a word (fitLine.ts: a file of its own, so a first paint that needs the cut loads no schema).
export { fitLine } from './fitLine'

/** How old a master's status may grow, once its batch has moved since, before it reads stale. */
export const STATUS_STALE_MS = 10 * 60_000

/**
 * A master's status as the board heads it (boardDigest.ts): the first line
 * of its notes' State, in its own words, with when it wrote it (its newest
 * `status-update` row, events.ts) and when its batch last moved (a child's
 * status changed, a step began or ended). A client ticks `stale` itself
 * with `statusStale`; the host tells the master once (boardDigest.ts
 * `tellStale`), and wakes a settled one whose status has stood fifteen
 * minutes over news it has not read (src/main/server/statusWake.ts).
 */
export const MasterStatusSchema = z.object({
  line: z.string(),
  at: z.number().int(),
  movedAt: z.number().int().nullable(),
  stale: z.boolean(),
  /** the status is a summary he asked for (statusSummary.ts): it stands for the updates before it */
  summary: z.literal(true).optional()
})
export type MasterStatus = z.infer<typeof MasterStatusSchema>

/** The stale rule: the batch moved after the status was written, and the status is older than STATUS_STALE_MS. */
export function statusStale(at: number, movedAt: number | null, now: number): boolean {
  return movedAt !== null && movedAt > at && now - at > STATUS_STALE_MS
}

/**
 * One master as the Mac's menu bar item and the Masters page list it
 * (docs/agents/menu-bar-masters.md, docs/agents/master-threads.md "The
 * Masters page"): what `batch.masters` answers for each unarchived master of
 * the host, and what the pushes a link already carries keep current after
 * that (src/shared/mastersMenu.ts `foldMasterPush`).
 */
export const MasterBriefSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** A subagent is waiting even if its root is still running. */
  asks: z.boolean().optional(),
  /** the master's own SessionStatus */
  status: z.string(),
  /** its status line in its own words and when it wrote it; null with none */
  line: z.string().nullable(),
  lineAt: z.number().int().nullable(),
  /** what it raised that only he can do, none expired */
  needs: z.array(NeedsYouSchema),
  /** its newest failed step, with when it failed; null with none */
  failedStep: z.object({ name: z.string(), at: z.number().int() }).nullable(),
  /** a step of its batch's end running now, with when it started: the master is at work while it runs, even with its
   *  own harness gone and every thread settled. Absent with none, and from an older host; additive */
  runningStep: z.object({ name: z.string(), at: z.number().int() }).optional(),
  /** its batch's threads still out (a turn on, queued or paused), each with the state its host last said and the
   *  host it lives on; one that is `waiting` waits on his answer */
  threads: z.array(z.object({ id: z.string(), title: z.string(), status: z.string(), host: z.string(), asks: z.boolean().optional() })),
  /** its trailing failed turn while it still shows; `cap` a usage cap, which is not his to fix */
  failure: z.object({ summary: z.string(), cap: z.boolean(), at: z.number().int().optional() }).nullable(),
  landedAt: z.record(z.string(), z.number().int()).optional(),
  updatedAt: z.number().int(),
  /** `SessionMeta.readAt`; absent from a host older than the mark */
  readAt: z.number().int().optional(),
  /** the master whose batch it sits in, when it is a sub-master (its meta's `masterId`); additive */
  parent: z.string().optional(),
  /** when its batch is expected done (contract-eta.ts `BatchEta.finish`); absent with no basis; additive */
  eta: EtaSchema.optional(),
  /** the thread that blocks its batch's end, as the engine last decided (`BatchState.blocked`), with its title and
   *  the host it lives on: a batch nobody works on that cannot finish. Absent while nothing blocks; additive */
  blocked: z.object({ id: z.string(), title: z.string(), why: z.string(), host: z.string().optional() }).optional(),
  /** what its batch has landed and when it finished: how many landings in all, the newest titles first
   *  (MASTER_LANDED_TITLES at most, of the threads the host can still name: a batch archived at its end names
   *  none), and when the engine finished the batch's last step (null while it has not). Absent while nothing has
   *  landed and the batch has not finished, and from a host older than the Masters page */
  landed: z.object({ titles: z.array(z.string()), count: z.number().int(), at: z.number().int().nullable() }).optional(),
  /** when its batch was last all done (`BatchState.doneAt`, else `finishedAt`): where the count of its current pass
   *  starts (batchPass.ts). Absent for a batch that has never rested, and from an older host; additive */
  doneAt: z.number().int().optional()
})
/** How many landed titles a brief names: a row's one line says two and counts the rest. */
export const MASTER_LANDED_TITLES = 2
export type MasterBrief = z.infer<typeof MasterBriefSchema>

/**
 * What `batch.masters` answers: the host's masters, and every root thread here that is out of a batch whose master
 * this host does not hold (`out`): the host's own word of its threads in other hosts' batches, whole, so a client
 * that was not listening (a link down) takes the answer as what stands now.
 */
export const MasterBriefsSchema = z.object({
  masters: z.array(MasterBriefSchema),
  out: z.array(z.object({ id: z.string(), title: z.string(), status: z.string(), masterId: z.string(), asks: z.boolean().optional() })),
  /** this host keeps each brief's `eta` current with the `master-eta` push. Absent from a host that sent `eta` in
   *  this answer alone (the build before the push): its finish is as of the ask and is not shown as current */
  etaLive: z.literal(true).optional()
})
export type MasterBriefs = z.infer<typeof MasterBriefsSchema>

/**
 * What `batch.board` answers: the master's children on this host as their
 * metas (the registry's index by master, decorated), a digest per child,
 * and the batch's whole state (its `children` names the ones on other
 * hosts). The asking socket hears the `board` and `batch` pushes for this
 * master for the next minute (BOARD_WATCH_MS), and for as long as its
 * `session.focus` is the master; a board shown beside the focused pane
 * asks again inside the minute.
 */
export interface BatchBoard {
  children: import('./events').SessionMeta[]
  digests: Record<string, BoardDigest>
  state: BatchState
  /** the master's own status; null before it wrote one (absent from an older host). Moves as the `board-status` push. */
  status?: MasterStatus | null
  /** when the batch is done and what has not started (contract-eta.ts); absent from an older host. Moves as the `board-eta` push. */
  eta?: import('./contract-eta').BatchEta
  /** what he has seen of the master's account (absent from an older host). Moves as the `board-seen` push. */
  seen?: FeedSeen
  /** the master has run a batch: its timeline holds a thread's start, a landing or a step. Its account keeps the
   *  board once the last thread is gone, whatever its status says now (absent from an older host). */
  past?: boolean
}

/** How long one `batch.board` keeps its socket hearing the master's pushes. */
export const BOARD_WATCH_MS = 60_000

/** A step nobody has run: pending, no log. */
export const emptyStep = (spec: BatchStepSpec): BatchStep => ({
  id: spec.id,
  name: spec.name,
  kind: spec.kind,
  status: 'pending',
  detail: '',
  at: null,
  log: []
})

/** The batch nobody has run yet: every step pending, nothing landed. */
export function emptyBatch(masterId: string, children: readonly string[] = [], rules: BatchRules = DEFAULT_BATCH_RULES): BatchState {
  return {
    masterId,
    rules: { ...rules, steps: rules.steps.map((s) => ({ ...s })) },
    steps: withLandStep(rules.steps).map(emptyStep),
    landed: [],
    pending: [...children],
    held: [],
    blocked: null,
    finishedAt: null
  }
}

/** One line of the rules for a card or a tool answer: "land as they finish · Gate · Release · then notify". */
export function rulesLine(rules: BatchRules): string {
  const parts = [rules.land === 'all-at-once' ? 'land all at once' : 'land as they finish']
  for (const s of rules.steps) if (s.kind !== 'land') parts.push(s.when === 'each-landing' ? `${s.name} (each landing)` : s.name)
  parts.push(rules.then === 'archive-children' ? 'then archive the children' : 'then notify')
  return parts.join(' · ')
}

/**
 * One line of a master's timeline (`batch.timeline`, batchTimeline.ts):
 * `status`, the master's own status in its words (`text`); `message`, his
 * message to the master (its first TIMELINE_MESSAGE_CHARS characters, and
 * `seq`, its row on the master, which the chat scrolls to);
 * `thread-status`, a batch thread's status in its words (`sessionId`,
 * `title` as it was then, `text`) and `decision`, a choice it made without
 * him (`note_decision`): the master's account folds both behind its own
 * updates; `started`, `landed`, `errored`, `limited` (stopped on a usage
 * limit), a batch thread (`sessionId`, `title`; `text` the failure's
 * summary); `step`, a batch step began or ended (`stepId`, `title` its name,
 * `stepStatus`, `text` its detail); `away`, Away turned on or off (`on`)
 * for the master's kind of thread; `eta`, an expected time moved
 * (contract-eta.ts), a line among the threads' own.
 */
export const TimelineKindSchema = z.enum(['status', 'message', 'thread-status', 'decision', 'started', 'landed', 'errored', 'limited', 'step', 'away', 'eta'])
export type TimelineKind = z.infer<typeof TimelineKindSchema>

export const TimelineEntrySchema = z.object({
  kind: TimelineKindSchema,
  at: z.number().int(),
  text: z.string().optional(),
  sessionId: z.string().optional(),
  title: z.string().optional(),
  stepId: z.string().optional(),
  stepStatus: BatchStepStatusSchema.optional(),
  on: z.boolean().optional(),
  /** kind `eta`: an expected time moved (the thread's, or the batch's with no `sessionId`): the new time, the one before, and why. Said by etaWords.ts `etaMoveWords`. A status row: the finish as it stood when the status was written */
  eta: z.number().int().optional(),
  was: z.number().int().optional(),
  why: EtaMoveWhySchema.optional(),
  cause: EtaCauseSchema.optional(),
  /** the row the entry was read from, which a press scrolls a transcript to: a `message`'s and a `status`'s on the
   *  master's log, a `thread-status`'s and a `decision`'s on that thread's own log; absent on a fact with no row */
  seq: z.number().int().optional(),
  /** a `thread-status`'s, a `decision`'s, an `errored`'s and a `limited`'s source: inside the Work fence (true: a Work
   *  thread, or a marked code thread) or outside it (false), as its host kept it when the fact was recorded; absent
   *  where its fence is not known (an older fact, a far thread its host registered without it: `wordsReach`). A far
   *  thread's record, once its host says its fence, outweighs what a fact says (batchTimeline.ts `sourceWork`). */
  work: z.boolean().optional(),
  /** `work` was kept as the source's fence (Work scope or marked), not its scope alone as facts from before the fence
   *  were (A R7-S6): only such a fact's `false` is trusted once its source is gone. */
  fenceKnown: z.literal(true).optional(),
  /** a `status` the master wrote as a summary at his press: it stands for its `count` updates up to `through` */
  summary: z.object({ through: z.number().int(), count: z.number().int() }).optional(),
  /** a `message` that was a board order: the id its client made at the press (`queue.add` `orderId`), by which a
   *  client whose answer was lost knows it is that order; its words are clipped to one line and may repeat another's */
  orderId: z.string().optional()
})
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>

/**
 * What Summarize has done to a master's account (statusSummary.ts), kept by the host as the seen mark is, so every
 * client folds the same lines away: `through`, every entry at or before it is archived behind the newest summary
 * (0 with none): it is drawn only in the account's history; `asking`, he pressed Summarize at `at` and the master
 * has until `until` to write it (absent with none asked, and once it is written or the wait is over).
 */
export const FeedSummarySchema = z.object({
  through: z.number().int(),
  asking: z.object({ at: z.number().int(), until: z.number().int() }).optional()
})
export type FeedSummary = z.infer<typeof FeedSummarySchema>

/** Whether a timeline entry is archived behind a summary: it is at or before what the newest one covers. */
export const archivedBy = (summary: Pick<FeedSummary, 'through'> | null | undefined, at: number): boolean => !!summary && at <= summary.through

/**
 * What he has seen of a master's account (batchTimeline.ts `FeedSeen`): `at`, every update of the master's at
 * or before it is seen; `also`, the times of the updates newer than `at` that he has seen one by one (an update
 * is seen when it was before him, and the ones he did not reach stay unseen whatever is seen above them; absent
 * with none and from an older host); `lookedAt`, when one of his screens last said he looked. The host keeps
 * it, as it keeps a thread's read mark, so every client draws one split. It moves with `batch.seen` and goes out
 * as the `board-seen` push.
 */
export const FeedSeenSchema = z.object({
  at: z.number().int(),
  lookedAt: z.number().int(),
  also: z.array(z.number().int()).optional()
})
/** How many updates seen one by one a call may add. What the mark keeps is not capped: an update he read stays read
 *  until the mark's `at` passes it, and there are no more of them than the master has posted. */
export const FEED_SEEN_CALL_MAX = 200

/** Whether `next` is the newer of two answers about one master's mark. `at` only moves forward, and above one `at`
 *  the updates seen one by one only grow in number, so a mark with fewer is the older answer whatever its clock says
 *  (two calls can land in one millisecond). */
export function newerSeen(next: FeedSeen, held: FeedSeen): boolean {
  if (next.at !== held.at) return next.at > held.at
  const [more, had] = [next.also?.length ?? 0, held.also?.length ?? 0]
  return more !== had ? more > had : next.lookedAt > held.lookedAt
}

/** Whether the master's update of time `at` is unseen by this mark. */
export function updateUnseen(seen: Pick<FeedSeen, 'at' | 'also'>, at: number): boolean {
  return at > seen.at && !seen.also?.includes(at)
}
export type FeedSeen = z.infer<typeof FeedSeenSchema>

/** His newest stretch away for the master's kind of thread: `since` he left (Away on), `until` he came back (Away off), null while he is still away. */
export const AwayStretchSchema = z.object({
  since: z.number().int(),
  until: z.number().int().nullable()
})
export type AwayStretch = z.infer<typeof AwayStretchSchema>

/**
 * What `batch.timeline` answers: a page newest first, and the `before` that
 * asks for the next older page (null at the start). `away` is his newest
 * stretch away (null when he never left; absent from an older host): the
 * board marks the entries since he left under it.
 */
export const BatchTimelineSchema = z.object({
  entries: z.array(TimelineEntrySchema),
  before: z.number().int().nullable(),
  away: AwayStretchSchema.nullable().optional(),
  /** what he has seen of the account (absent from an older host) */
  seen: FeedSeenSchema.optional(),
  /** what Summarize has archived, and whether a summary is being written (absent from an older host) */
  summary: FeedSummarySchema.optional()
})
export type BatchTimeline = z.infer<typeof BatchTimelineSchema>

/** How much of his message a timeline line keeps. */
export const TIMELINE_MESSAGE_CHARS = 120
/** A timeline page's default and greatest length. */
export const TIMELINE_PAGE = 50
export const TIMELINE_PAGE_MAX = 200

/** What `batch.adopt` answers: the threads now in the batch, and each refusal with its reason. */
export const BatchAdoptResultSchema = z.object({
  adopted: z.array(z.string()),
  refused: z.array(z.object({ sessionId: z.string(), why: z.string() })),
  state: BatchStateSchema
})
export type BatchAdoptResult = z.infer<typeof BatchAdoptResultSchema>

export const BatchRequestSchemas = [
  // → BatchState
  request('batch.get', z.object({ masterId: z.string() })),
  // → BatchBoard: the board in one answer; the socket hears the master's `board` and `batch` pushes for BOARD_WATCH_MS.
  request('batch.board', z.object({ masterId: z.string() })),
  // → MasterBriefs: every unarchived master of this host, for the Mac's menu bar item (a host whose hello lists
  //   `masters`) and the phone's Masters page, which asks each host it holds a socket to, one reached through a relay
  //   on its own lane; a host older than the read refuses it, and its masters are then not listed.
  request('batch.masters', z.object({}).optional()),
  // → { children: SessionMeta[] }: the root threads carrying this masterId, unarchived.
  request('batch.children', z.object({ masterId: z.string() })),
  // → BatchTimeline: the master's status updates and what happened between them, newest first;
  //   `before` (epoch ms, exclusive) is the last answer's, to page back.
  request(
    'batch.timeline',
    z.object({ masterId: z.string(), before: z.number().int().optional(), limit: z.number().int().min(1).max(200).optional() })
  ),
  // → BatchState: set some or all of the rules; every change is the `batch` push.
  request('batch.setRules', z.object({ masterId: z.string(), rules: BatchRulesSchema.partial() })),
  // → { stopped: boolean }: stop a running step that can be stopped (a shell step's process group, the Mac's publish job).
  request('batch.stopStep', z.object({ masterId: z.string(), stepId: z.string() })),
  // → FeedSeen: the master's updates up to `at` have all been on one of his screens (or he pressed Mark seen), and
  //   the ones of the times in `also` each have; `at` only moves forward, never past now. A call that moves nothing
  //   (the mark's own `at`) says he looked.
  request('batch.seen', z.object({ masterId: z.string(), at: z.number().int(), also: z.array(z.number().int()).max(FEED_SEEN_CALL_MAX).optional() })),
  // → FeedSummary: his press on Summarize. The host sends the master his order with the updates to cover, and
  //   answers at once with `asking`; the summary arrives as the master's next status, and the timeline's next
  //   answer says what it archived. A second press while one is asked joins it. Refused in plain words when the
  //   master cannot take the order now (stopped, paused, waiting on a question) or there is nothing to sum up.
  request('batch.summarize', z.object({ masterId: z.string() })),
  // → BatchState: he clears a needs-you item himself (the board's Dismiss); an id not open changes nothing.
  request('batch.clearNeed', z.object({ masterId: z.string(), id: z.string() })),
  // → BatchAdoptResult: existing unarchived root threads join the batch: this host's by id, another
  //   host's as `<envId>:<sessionId>` (adopted there over the link); a master, a subagent, a thread
  //   of another batch or a host out of reach is refused, each id with its reason.
  request('batch.adopt', z.object({ masterId: z.string(), sessionIds: z.array(z.string()).min(1).max(200) })),
  // → SessionBatchResult: archive the batch's children (done = done, or idle after a turn; all = every one,
  //   live ones stopped first); the master stays. A BATCH ARCHIVE NEVER DELETES ANYTHING (I R15): `removeResources`
  //   is dead — an older client still sends it and the host ignores it; a thread's worktrees, simulators and dev
  //   instances are removed only from its Resources, by name. Done reads each
  //   again at its turn and a far one is archived only while at rest there: one at work again is in `left`.
  request(
    'batch.archive',
    z.object({ masterId: z.string(), which: z.enum(['done', 'all']), removeResources: z.boolean().optional() })
  ),
  // → BatchDoneResult: Archive done's eligibility as it stands now, asked when the board's menu opens. A member
  //   he archived by hand on its host is read at the press with a side-effect-free peek, never trusted from the
  //   cache: one he restored there counts; one still archived, or on a host out of reach, stays out. Nothing is
  //   written, so the board's own display may lag a restore until the next full read.
  request('batch.done', z.object({ masterId: z.string() }))
] as const

/** `batch.done`'s answer: the shelved member ids Archive done may take now — rows he restored on their own hosts
 *  that the board's shelf cache has not caught up with. Only those: the live pushed list is the count for ordinary
 *  rows, and this answer can never put back an id that list dropped (I R13-S4). */
export const BatchDoneResultSchema = z.object({ done: z.array(z.string()) })
export type BatchDoneResult = z.infer<typeof BatchDoneResultSchema>
