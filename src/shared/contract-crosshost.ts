import { StandInRequest } from './contract-work-home'
import { z } from 'zod'
import { LinkedTaskSchema } from './contract-work-links'
import { ProjectLinkFactsSchema } from './projectLinks'
import { AGENT_TYPES, REASONING_LEVELS } from './catalog'
import { ThreadTypeSchema } from './domain'
import { PermissionPolicySchema, type SessionStatus } from './events'
import { fitLine } from './fitLine'
import { EffectiveRulesSchema } from './rules'
import { BRIDGE_FORWARD_MAX_MS, FORWARD_MAX_MS, type ForwardAsker } from './forwarding'
import { RunSettingsSchema, SeatSchema, TestTaskSchema } from './modelTests'

// Threads on another host (docs/box.md "Threads across hosts"). A thread
// on either host starts a thread, or spawns a subagent, on the other and
// supervises it from there, so work that needs Xcode, the simulator or a
// Mac app runs on the Mac and work that needs the box's checkouts runs
// there. Two transports carry the same thread.* methods, and one handler
// serves both (remote/crossHostThreads.ts):
//
//  - box → Mac: the Mac bridge's reverse RPC (contract-macbridge.ts,
//    remote/peerCalls.ts). The Mac registers the `threads` offer on its
//    admin link to the box and the box sends `peer.call` pushes naming
//    the methods below.
//  - Mac → box: the methods below as ordinary admin requests on the box's
//    listener, sent on the Mac's own peer link (remote/peers.ts); the
//    caller is the environment id that link registered with, never what
//    the params say.
//
// The app tools that reach them stay local (crossHostAgents.ts routes a
// `<host>:<id>` agent id to whichever transport reaches that host).

/** The offer a Mac makes in `peer.register` when it will run threads for a host. */
export const CROSS_HOST_OFFER = 'threads'
/** A host that takes a batch's start idempotently under its caller's id (`childId`, crossHostThreads.ts
 *  `underChildId`): named in its registration's offers and its hello's features. Only such a host is sent a start
 *  again (crossHostAgents.ts `resendStarts`); an older one starts a new thread under its own id each time. */
export const START_ONCE = 'threads.startOnce'
/**
 * A host that asks the one reach rule (work/scope.ts `reach`) at every model read of a thread it holds, and applies a
 * source's fence to what it is told automatically (A R7-S5): named in its registration's offers and its hello's
 * features. A reader takes a fenced source's words only from a host that names it; a sender keeps a fenced source's
 * words (its settle's reply, its posts) from a receiver that does not.
 */
export const CROSS_HOST_REACH = 'threads.reach'
export { CROSS_HOST_PRESS } from './moveFeature'
/** A host that starts a thread from another's work kept on the box (`ThreadStartArgs.wip`, startAgain.ts): named in its
 *  registration's offers. An older one would drop `wip` and start the thread on a bare checkout, so none is sent it. */
export const START_AGAIN = 'threads.startAgain'

/** A host that serves `thread.trial` (a model-test attempt run for another computer): named in its registration's
 *  offers and its hello's features. An older one is never placed an attempt (modelTests/place.ts). */
export const TRIAL_OFFER = 'threads.trial'

export const CROSS_HOST_PEER_METHODS = [
  'thread.start',
  'thread.spawn',
  'thread.send',
  'thread.list',
  'thread.events',
  'thread.check',
  'thread.wait',
  'thread.interrupt',
  'thread.answer',
  'thread.pause',
  'thread.resume',
  'thread.archive',
  'thread.adopt',
  'thread.read',
  'thread.rules',
  'thread.join',
  'thread.askRule',
  'thread.fleet',
  'thread.claim',
  'thread.trial'
] as const
export type CrossHostPeerMethod = (typeof CROSS_HOST_PEER_METHODS)[number]
export const isCrossHostPeerMethod = (m: string): m is CrossHostPeerMethod =>
  (CROSS_HOST_PEER_METHODS as readonly string[]).includes(m)

/** One thread.wait rides a peer call no longer than this; the box loops, so a dropped link is seen within a window. */
export const CROSS_HOST_WAIT_WINDOW_MS = 60_000
/** Travel time on top of what the Mac may spend on one call. */
export const CROSS_HOST_CALL_SLACK_MS = 30_000
/** A plain call (start, send, list, events, check, interrupt, answer) gets this long. */
export const CROSS_HOST_CALL_MS = 120_000
/** Threads one `thread.list` may name; a caller with more asks again (crossHostAgents.ts `statesOf`). */
export const THREAD_LIST_MAX = 200
/** thread.events answers at most this many rows per call. */
export const CROSS_HOST_EVENTS_MAX = 500
/** A row's text (assistant text, tool input/result) is cut to this many characters on the wire. */
export const CROSS_HOST_ROW_TEXT_MAX = 4_000
/** The settled report's reply tail. */
export const CROSS_HOST_REPLY_MAX = 8_000

// ── agent ids ────────────────────────────────────────────────────────
// A thread on another host is named `<environmentId>:<sessionId>` wherever
// an agent id is handed to a model, so every later call routes to that host
// without the model knowing. A local id has no colon (nanoid alphabet), an
// environment id is `env_<22 chars>` (remote/environment.ts).

const ENV_ID = /^env_[A-Za-z0-9_-]{22}$/
const SESSION_ID = /^[A-Za-z0-9_-]{1,200}$/

export interface RemoteAgentId {
  environmentId: string
  sessionId: string
}

export const encodeAgentId = (environmentId: string, sessionId: string): string =>
  `${environmentId}:${sessionId}`

/** The host and session an agent id names, or null for a local id (no colon). Malformed ids throw. */
export function decodeAgentId(agentId: string): RemoteAgentId | null {
  const at = agentId.indexOf(':')
  if (at < 0) return null
  const environmentId = agentId.slice(0, at)
  const sessionId = agentId.slice(at + 1)
  if (!ENV_ID.test(environmentId) || !SESSION_ID.test(sessionId))
    throw new Error(`not an agent id: ${agentId}`)
  return { environmentId, sessionId }
}

export const isRemoteAgentId = (agentId: string): boolean => {
  try {
    return decodeAgentId(agentId) !== null
  } catch {
    return false
  }
}

// ── what the box names in a call ─────────────────────────────────────

/** The box thread behind a call: shown on the Mac's thread as its origin, and the owner every later call must match. */
export const CrossHostCallerSchema = z.object({
  projectPress: z.literal(true).optional(),
  /** The box carried this call, and `permission` is this host's terms for the asker: no thread of it starts above that
   *  (crossHostThreads.ts `forwardedCaller` sets it; one a host sends itself only lowers its own start). */
  carried: z.literal(true).optional(),
  /** The box's environment id. */
  environmentId: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  title: z.string().max(300),
  /** The box thread's permission: what the thread on the Mac inherits. */
  permission: PermissionPolicySchema,
  /** What the calling host knows as an owner (CROSS_HOST_OWNER_PROTOCOL); absent from an older one. */
  protocol: z.number().int().min(0).max(1000).optional(),
  /** Whether the box thread is a master now, read there as it calls: a former master's word is a starter's. Absent from an older host. */
  master: z.boolean().optional(),
  /** Whether the calling thread runs inside the Work fence (Work scope, or marked), as its host stamped it: the thread's
   *  host reads it by the one reach rule (work/scope.ts `reach`). Absent from an older host: not fenced. */
  fenced: z.boolean().optional(),
  /** The sector of a stand-in asking for a linked code thread's words. */
  standIn: StandInRequest.shape.job.optional(),
  /** The calling thread's own workspace on its host, which a read's grant is checked against (the job's link rows on
   *  the thread's host, with the authenticated peer): never the workspace of the start that made the thread. Absent
   *  from an older host, or a thread outside every workspace: no grant, its state alone. */
  workspace: z.object({ id: z.string().min(1).max(200), linkId: z.string().max(200).nullable().optional() }).optional(),
  /** Whether a routine may run above the calling thread, as its host traced it (work/scope.ts `routineMayRun`): such a
   *  reader keeps the older reach. Absent from an older host: a routine's. */
  routine: z.boolean().optional()
})
export type CrossHostCaller = z.infer<typeof CrossHostCallerSchema>

const providerArg = z.enum(['claude', 'codex', 'cursor', 'grok', 'opencode', 'pi', 'omp', 'fx', 'muse', 'antigravity'])
const reasoningArg = z.enum(REASONING_LEVELS)

// ── Work across hosts (docs/agents/work.md "Scope") ─────────────────────
// A Work thread keeps its fence on every host. Whatever one host asks of
// another for Work rides `thread.start` inside `work`, with `firstMessage`
// left EMPTY. A host from before Work reads `firstMessage` as required and
// non-empty, so it refuses the call as malformed; it would otherwise drop
// the `work` key it does not know and start an ordinary code thread, which
// loads the person's own MCP servers. A host that knows Work never starts a
// thread from an empty message either. Three asks:
//
//  - `start`: a Work thread starts a thread there. The host makes it a Work
//    thread of its own Work workspace for that job, or refuses.
//  - `probe`: would a Work thread of this workspace be kept one there? A
//    move asks before a row leaves (sessions.ts freezeForMove). Starts nothing.
//  - `call`: a Work tool's call to the same module there (`ctx.peer`), run
//    under that host's bridge policy for the caller. Starts nothing.

/** The Work workspace a thread belongs to, as another host can match it: by sector and, for custom sectors, owner. All null: a Work Chat. */
export const WorkHomeSchema = z.object({
  sectorOwner: z.string().optional(),
  /** The LifeOS sector the workspace links to. */
  sector: z.string().min(1).max(64).nullable(),
  workspaceLinkId: z.string().max(200).nullable(),
  workspaceName: z.string().max(300).nullable(),
  /** The workspace's folder on the caller, for the path map. */
  workspacePath: z.string().max(2_000).nullable().optional()
})
export type WorkHome = z.infer<typeof WorkHomeSchema>

/**
 * A host's ask about workspace links (docs/agents/workspace-links.md): `rows`, the job host's rows that name the
 * asking host's workspaces; `changed`, the job host telling the code host to pull now; `call`, a linked code thread's
 * read of a job there. The link itself is the grant, checked on the job host against its own rows and the asking
 * peer: no bridge policy applies, as none lends a desktop.
 */
export const LinkCallSchema = z.object({
  tool: z.string().min(1).max(80),
  args: z.record(z.string(), z.unknown()),
  job: z.string().min(1).max(200),
  code: z.object({ workspaceId: z.string().min(1).max(200), linkId: z.string().max(200).nullable().optional() }),
  sessionId: z.string().min(1).max(200)
})
export type LinkCall = z.infer<typeof LinkCallSchema>

export const ThreadWorkSchema = z.discriminatedUnion('kind', [
  WorkHomeSchema.extend({
    kind: z.literal('start'),
    message: z.string().min(1).max(200_000),
    /** The caller's host checks the whole line. Absence proves nothing. An ordinary grant also needs a line free of routines. */
    starter: z.object({ projectPress: z.boolean(), noRoutine: z.literal(true).optional() }).optional(),
    /** The link mark of the Work thread that starts it, which a Work child keeps on any host (work/scope.ts stampScope):
     *  the host and code workspace the chain was started for. Its host's reach rule then asks that link at every read. */
    mark: z.object({ host: z.string().min(1).max(200), workspaceId: z.string().min(1).max(200) }).optional()
  }),
  WorkHomeSchema.extend({ kind: z.literal('probe') }),
  z.object({ kind: z.literal('link'), op: z.enum(['rows', 'changed', 'call']), call: LinkCallSchema.optional() }),
  z.object({
    kind: z.literal('call'),
    /** The pillar, and the verb of its method `work.<module>.<verb>`. */
    module: z.string().min(1).max(40),
    verb: z.string().min(1).max(80),
    args: z.unknown(),
    /** The caller reads the reply's `lost` member (Sol R16-O2): a writer's unknown outcome crosses as itself only to a caller that asked; an older caller gets the error it always got. */
    takesLost: z.literal(true).optional()
  })
])
export type ThreadWork = z.infer<typeof ThreadWorkSchema>

/** A workspace as a link names it (docs/agents/workspace-links.md): its host, its id there, its cross-host link id. */
export const LinkSideSchema = z.object({ host: z.string().min(1).max(200), workspaceId: z.string().min(1).max(200), linkId: z.string().max(200).nullable().optional() })

/**
 * A start across a workspace link. `code`: a thread of a job (`from`) starts a code thread in a linked code workspace
 * here; its message rides here with `firstMessage` empty, so a host from before links refuses it as malformed rather
 * than start an unmarked thread. `work`: a code thread (`from`) starts a Work thread in a linked job here, `jobId`,
 * beside `work: {kind: 'start'}`, which carries the message and the job's sector, by which a host that does not hold
 * the job finds or makes its stand-in.
 */
const CodeLinkSchema = z.object({
  standIn: StandInRequest.shape.job.optional(),
  kind: z.literal('code'), message: z.string().min(1).max(200_000), from: LinkSideSchema,
  workspaceId: z.string().min(1).max(200), projectId: z.string().max(200).nullable().optional(),
  /** The code workspace's cross-host link id: a computer that holds its own copy of the repo finds it by this. */
  codeLinkId: z.string().min(1).max(200).nullable().optional(),
  /** The starter's own repo, when the starter is a thread the job started in one (`from` is then the job its mark
   *  names, on whichever host that lives): the job's home must confirm its link too, as well as the target's. */
  starter: LinkSideSchema.optional(),
  /** The job's sector, when the thread is to carry its job there (its tools as well as its fence): the far host checks
   *  it against the link its home confirms. Absent, or on a host that cannot run the job, the older marked thread. */
  sector: z.string().min(1).max(64).optional()
})
export const ThreadLinkSchema = z.discriminatedUnion('kind', [
  CodeLinkSchema,
  // A separate discriminator makes a peer from before task starts reject the call even after a downgrade.
  CodeLinkSchema.extend({
    kind: z.literal('task'),
    task: LinkedTaskSchema.extend({ host: z.string().min(1).max(200), grant: z.string().min(1).max(200) })
  }),
  z.object({ kind: z.literal('work'), from: LinkSideSchema, jobId: z.string().min(1).max(200) })
])
export type ThreadLink = z.infer<typeof ThreadLinkSchema>

/** thread.start: app.startThread's fields, plus where on the box the caller works (translated on the Mac). */
export const ThreadStartArgsSchema = z
  .object({
  threadType: ThreadTypeSchema,
  provider: providerArg,
  model: z.string().max(200).optional(),
  reasoning: reasoningArg.optional(),
  context1m: z.boolean().optional(),
  /** The thread's first message. Empty exactly when `work` is set: that is what makes a host from before Work refuse a Work call. */
  firstMessage: z.string().max(200_000),
  title: z.string().max(300).optional(),
  /** The plan file on the box, when the type executes one; sent as text, since the Mac may not have it. */
  planPath: z.string().max(2_000).optional(),
  /** The box path the thread would work in (its project cwd); the Mac maps it onto its own checkout. */
  cwd: z.string().max(2_000),
  /** The box's work root, so `<root>/<name>` maps onto the Mac's work root when no map names it. */
  workRoot: z.string().max(2_000).optional(),
  /** The master (on the box) whose batch the thread belongs to: the caller when it is a master, the caller's own when it is a batch thread. */
  masterId: z.string().max(64).optional(),
  /** The thread's id, chosen by the caller of a batch's start: asked again after a lost answer, the same thread answers.
   *  A host from before it ignores it and picks its own. */
  childId: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
  /** The host the master runs on (an environment id), sent with `masterId`: a host that is neither it nor the caller
   *  refuses the start, since nothing there could register with a master two hops away. A host from before it ignores it. */
  masterHost: z.string().max(64).optional(),
  /** That master's standing rules as its threads obey them (standingRules.ts): this host keeps them and the thread's first message carries them. */
  rules: EffectiveRulesSchema.optional(),
  /** When the caller read `rules`, by its clock: a start sent again after a lost answer carries the time it was first
   *  read, so this host keeps a newer word it heard since (masterRules.ts `setMirror`). A host from before it sends none. */
  rulesAt: z.number().optional(),
  /** The caller's project (shared/projectLinks.ts): the far host finds or creates its linked copy and the thread lands in it. */
  project: ProjectLinkFactsSchema.optional(),
  /** Work's ask of this host (above); absent for a code thread's start. */
  work: ThreadWorkSchema.optional(),
  /** A start across a workspace link (above); absent otherwise. */
  link: ThreadLinkSchema.optional(),
  /** A plain start into another repo of the starter's job: the thread takes that computer's New threads access for the
   *  repo, as the same start does at home, not the starter's. A host from before it gives the starter's. */
  placeAccess: z.literal(true).optional(),
  /** Start again (startAgain.ts): the thread starts in a worktree of the work the box keeps for `thread`
   *  (`refs/docket/wip/<thread>` in the mirror of `project`), with that thread's notes. */
  wip: z.object({ project: z.string().min(1).max(200), thread: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/) }).optional()
  })
  .superRefine((args, ctx) => {
    if (args.work && args.firstMessage !== '') ctx.addIssue({ code: 'custom', path: ['firstMessage'], message: 'a call for a job leaves firstMessage empty' })
    if (args.link && args.link.kind !== 'work' && (args.work || args.firstMessage !== '')) ctx.addIssue({ code: 'custom', path: ['firstMessage'], message: 'a start across a link leaves firstMessage empty' })
    if (args.link?.kind === 'task' &&
        (!args.masterId || !args.childId || args.masterHost !== args.link.from.host || args.planPath || args.wip || args.project || args.workRoot || args.cwd !== '/'))
      ctx.addIssue({ code: 'custom', path: ['link'], message: 'a linked task needs a batch child and carries no local paths' })
    if (args.link?.kind === 'work' && args.work?.kind !== 'start') ctx.addIssue({ code: 'custom', path: ['link'], message: "a repo thread's start in a job rides work: {kind: 'start'}" })
    if (!args.work && !args.link && args.firstMessage.length < 1) ctx.addIssue({ code: 'custom', path: ['firstMessage'], message: 'a thread starts with a message' })
  })
export type ThreadStartArgs = z.infer<typeof ThreadStartArgsSchema>

/** The `thread.start` args of a Work ask that starts no thread (`probe`, `call`): the fields the method requires, none of them read but the caller's work root, which a probe maps the workspace's folder by. */
export const workAskArgs = (work: Extract<ThreadWork, { kind: 'probe' | 'call' | 'link' }>, workRoot?: string): ThreadStartArgs => ({ threadType: 'chat', provider: 'claude', firstMessage: '', cwd: '/', ...(workRoot ? { workRoot } : {}), work })

/** What a `probe` answers. */
export interface WorkProbeResult {
  work: {
    /** This receiver recognises both the project stamp and the sender's owner binding. */
    projectMove?: 1
    /** The Work switch there. */
    enabled: boolean
    /** Whether that host has the Work workspace the probe named (always true for a Work Chat). */
    home: boolean
    /** Why it would not keep the thread, in words. */
    why?: string
  }
}
/** What a `call` answers. */
export interface WorkCallResult {
  /** `lost`: the far writer's outcome is unknown under the op id it was sent (Sol R14-S1) — the one answer that is neither a result nor a refusal, carried as the reply's own member, never a sentence to match */
  work: { result: unknown; lost?: string }
}

/**
 * A Work thread's subagent on another host (thread.spawn's `work`): the
 * parent's workspace as that host can match it, and the task. The task rides
 * here with the top-level `task` left EMPTY, as a Work start's message does:
 * a host from before Work requires a non-empty task and refuses the call,
 * where it would otherwise drop `work` and spawn a code thread.
 */
export const ThreadSpawnWorkSchema = WorkHomeSchema.extend({ task: z.string().min(1).max(200_000) })
export type ThreadSpawnWork = z.infer<typeof ThreadSpawnWorkSchema>

/** thread.spawn's `link`: a start's `code` link, which carries the task as its message. */
export const ThreadSpawnLinkSchema = CodeLinkSchema
/** thread.spawn: one subagent, already resolved against the box thread's rules. */
export const ThreadSpawnArgsSchema = z
  .object({
  provider: providerArg,
  model: z.string().max(200),
  reasoning: reasoningArg,
  context1m: z.boolean(),
  agentType: z.enum(AGENT_TYPES),
  /** The child's task. Empty exactly when `work` or `link` is set: that is what makes a host that knows neither refuse the spawn. */
  task: z.string().max(200_000),
  title: z.string().max(300),
  /** The spawner gave no title: `title` is the task's first line, and this host writes one from the task (SessionRegistry.titleFromTask). */
  autoTitle: z.boolean().optional(),
  useWorktree: z.boolean(),
  cwd: z.string().max(2_000),
  workRoot: z.string().max(2_000).optional(),
  /** false: the spawner opted the child out of the project preamble (projectPreamble.ts). */
  preamble: z.boolean().optional(),
  /** The caller's project (shared/projectLinks.ts): the child lands in this host's linked copy. */
  project: ProjectLinkFactsSchema.optional(),
  /** A Work thread's subagent (above); absent for a code thread's. */
  work: ThreadSpawnWorkSchema.optional(),
  /** A subagent of a thread a job started in a repo: it runs in this host's copy of that repo, marked as its parent is. */
  link: ThreadSpawnLinkSchema.optional(),
  /** The standing rules the child obeys, as its parent's host resolved them (standingRules.ts): its first message carries them, since this host holds no row for its parent. */
  rules: EffectiveRulesSchema.optional(),
  /** The spawner is a prototype thread or sits under one: the child lands nothing, and this host, which holds no row for its parent, keeps that by the child's id (landsNothing.ts). */
  noMerge: z.boolean().optional()
  })
  .superRefine((args, ctx) => {
    if (args.work && args.link) ctx.addIssue({ code: 'custom', path: ['link'], message: 'a spawn is one of work and link' })
    if ((args.work || args.link) && args.task !== '') ctx.addIssue({ code: 'custom', path: ['task'], message: 'a Work or linked spawn leaves task empty' })
    if (!args.work && !args.link && args.task.length < 1) ctx.addIssue({ code: 'custom', path: ['task'], message: 'a subagent starts with a task' })
  })
export type ThreadSpawnArgs = z.infer<typeof ThreadSpawnArgsSchema>

export const ThreadSendArgsSchema = z.object({
  sessionId: z.string().min(1).max(200),
  message: z.string().min(1).max(200_000),
  /** The caller takes an answer made once the message is on the thread, its harness yet to take it (`ThreadSendResult.went`),
   *  and asks for the rest. An older host drops the field and answers once the harness has it. */
  early: z.literal(true).optional(),
  /** Asks where an earlier message went, by the name its answer gave (`went`); nothing is sent, and `message` is not read. */
  outcomeOf: z.string().min(1).max(64).optional()
})
/** thread.send's answer. `went`: the message is on the thread and its harness has not taken it yet; ask again with `outcomeOf`. */
export interface ThreadSendResult {
  ok: true
  kind?: 'sent' | 'steered' | 'queued'
  paused?: boolean
  went?: string
}
export const ThreadListArgsSchema = z.object({
  /** The threads to describe; absent: every thread this caller started or spawned here. */
  sessionIds: z.array(z.string().min(1).max(200)).max(THREAD_LIST_MAX).optional()
})
export const ThreadEventsArgsSchema = z.object({
  sessionId: z.string().min(1).max(200),
  afterSeq: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(CROSS_HOST_EVENTS_MAX).optional()
})
export const ThreadCheckArgsSchema = z.object({ sessionId: z.string().min(1).max(200) })
export const ThreadWaitArgsSchema = z.object({
  sessionId: z.string().min(1).max(200),
  /** How long this call may wait before answering the state as it stands (≤ CROSS_HOST_WAIT_WINDOW_MS). */
  deadlineMs: z.number().int().min(0).max(CROSS_HOST_WAIT_WINDOW_MS)
})
/** thread.interrupt: `queuedOnly` (a caller stopped or archived on its host) takes the thread out of the queue only while
 *  it still waits to start there, and leaves one that started. */
export const ThreadInterruptArgsSchema = z.object({ sessionId: z.string().min(1).max(200), queuedOnly: z.boolean().optional() })
/** thread.pause / thread.resume: a master's cascade reaching a batch thread on this host. */
export const ThreadPauseArgsSchema = z.object({ sessionId: z.string().min(1).max(200) })
/** thread.archive: the batch's archive reaching a thread here; a live one is stopped first. `atRest` (a root prototype: by
 *  its own done rule, `prototypeRest`): only while it is
 *  idle or done with no landing in flight, else refused (the end's archive: it started again since its owner looked). */
// sessionIds goes through the relay's ownership check. No sessionId on this
// form, so a host from before reversible archives refuses even the check.
export const ThreadArchiveArgsSchema = z.union([
  z.object({ sessionId: z.string().min(1).max(200), atRest: z.boolean().optional() }),
  z.object({
    sessionIds: z.tuple([z.string().min(1).max(200)]), masterId: z.string().min(1).max(200),
    action: z.enum(['check', 'take', 'restore']), stamp: z.string().max(64).optional(), dormantExclude: z.array(z.string()).optional()
  })
])
/** thread.adopt: an unarchived root of this host, in no batch, joins the caller's batch (`batch.adopt` with a `<envId>:<sessionId>` id). */
export const ThreadAdoptArgsSchema = z.object({
  sessionId: z.string().min(1).max(200),
  /** The master on the caller's host. */
  masterId: z.string().min(1).max(200),
  /** The job a job's master carries: the host adopts a thread of that very job into its batch, and no other. */
  job: z.object({ sector: z.string().min(1).max(64), sectorOwner: z.string().min(1).max(200).optional() }).optional(),
  /** That master's standing rules (standingRules.ts): the adopted thread hears them at its next turn. */
  rules: EffectiveRulesSchema.optional(),
  /** When the caller read `rules` (as `thread.start`'s `rulesAt`): an older word than the one kept changes nothing. */
  rulesAt: z.number().optional()
})
/** thread.rules: a master on the caller's host changed its standing rules; its threads here hear what changed (masterRules.ts setMirror). */
export const ThreadRulesArgsSchema = z.object({
  masterId: z.string().min(1).max(200),
  rules: EffectiveRulesSchema,
  /** When the caller read `rules` (as `thread.start`'s `rulesAt`). */
  rulesAt: z.number().optional()
})
export type ThreadRulesArgs = z.infer<typeof ThreadRulesArgsSchema>
/** thread.join: a thread the caller's host made in the batch of a master it does not hold (the board's add on that
 *  host) asks the host that holds the master to take it in, as `batch.adopt` would (thread.adopt back on the caller). */
export const ThreadJoinArgsSchema = z.object({
  /** The caller's thread: its own `caller.sessionId`. */
  sessionId: z.string().min(1).max(200),
  masterId: z.string().min(1).max(200)
})
export type ThreadJoinArgs = z.infer<typeof ThreadJoinArgsSchema>
/** thread.askRule: a question on the caller's host, in the batch of a master this host holds (`masterId`) or under a
 *  thread here (`parentId`, a subagent this host spawned there): the ask setting as this host's rows say it now. */
export const ThreadAskRuleArgsSchema = z
  .object({ masterId: z.string().min(1).max(200).optional(), parentId: z.string().min(1).max(200).optional() })
  .refine((a) => !!a.masterId !== !!a.parentId, 'name the master or the parent')
export type ThreadAskRuleArgs = z.infer<typeof ThreadAskRuleArgsSchema>
/** What thread.askRule answers: `never`, `interview`, or null (no master's word here: the question asks him). */
export interface ThreadAskRuleResult {
  ask: 'never' | 'interview' | null
  /** With `ask: null`: the master is not on this host, and is `masterId` on `host` (the host that owns the thread
   *  here it was reached through): the asker reads it itself when it holds that master, else asks that host. Absent
   *  from an older host. */
  further?: { masterId: string; host?: string }
}
/** What thread.join answers: whether this host holds the master and took the thread in. */
export interface ThreadJoinResult {
  joined: boolean
  why?: string
}
/**
 * thread.read: an `@thread:<host>:<id>` reference in a message on the
 * caller's host. Any thread here, not only one the caller started: the
 * person picked it in the composer. Answers its digest (mirror.ts), the
 * same text a reference on this host would get.
 */
export const ThreadReadArgsSchema = z.object({ sessionId: z.string().min(1).max(200) })
export const ThreadAnswerArgsSchema = z.object({
  sessionId: z.string().min(1).max(200),
  requestId: z.string().min(1).max(200),
  /** A structured question's answers; absent for an approval. */
  answers: z.array(z.array(z.string().max(10_000)).max(50)).max(50).optional(),
  /** An approval's decision. */
  allow: z.boolean().optional()
})

export type ThreadSendArgs = z.infer<typeof ThreadSendArgsSchema>
export type ThreadListArgs = z.infer<typeof ThreadListArgsSchema>
export type ThreadEventsArgs = z.infer<typeof ThreadEventsArgsSchema>
export type ThreadCheckArgs = z.infer<typeof ThreadCheckArgsSchema>
export type ThreadWaitArgs = z.infer<typeof ThreadWaitArgsSchema>
export type ThreadInterruptArgs = z.infer<typeof ThreadInterruptArgsSchema>
export type ThreadAnswerArgs = z.infer<typeof ThreadAnswerArgsSchema>
export type ThreadPauseArgs = z.infer<typeof ThreadPauseArgsSchema>
export type ThreadArchiveArgs = z.infer<typeof ThreadArchiveArgsSchema>
export type ThreadAdoptArgs = z.infer<typeof ThreadAdoptArgsSchema>
export type ThreadReadArgs = z.infer<typeof ThreadReadArgsSchema>

// ── the fleet: threads see each other through the box (lane N2, src/main/server/fleet/) ──

/**
 * Who reads across the fleet, as the box says it to a thread's host: the computer the thread runs on, that
 * computer's kind on the box's bindings (`box` for a box thread), and the reader's fence. The asking host fills
 * `scope` and `sector`; the box sets the rest from the socket the ask came on, never from the ask.
 */
/** A job by its home computer, its workspace there (null from a stand-in) and its sector. */
const KeptJobSchema = z.object({ host: z.string().min(1).max(200), workspaceId: z.string().min(1).max(200).nullable(), sector: z.string().max(80).nullable() })
export const FleetReaderSchema = z.object({
  host: z.string().min(1).max(200),
  kind: z.enum(['giver', 'own', 'given', 'managed', 'admin', 'box']),
  scope: z.enum(['code', 'work']),
  /** Inside the Work fence: a Work thread, or a code thread a job's thread started. */
  fenced: z.boolean(),
  /** A Work reader's job, by its sector or the link id of its workspace. */
  sector: z.string().max(80).nullable().optional(),
  /** The job a fenced reader carries, by its home there (a project or marked thread's too); absent from an older host. */
  job: KeptJobSchema.nullable().optional(),
  workspace: z.object({ id: z.string().min(1).max(200), linkId: z.string().max(200).nullable().optional() }).optional(),
  /** Whether a routine runs above the reader (CrossHostCaller `routine`); absent: a routine's. */
  routine: z.boolean().optional()
})
export type FleetReader = z.infer<typeof FleetReaderSchema>

/** thread.fleet: list, search or read the threads of his computers. On the box it answers its own and asks the others. */
export const FleetArgsSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('list'),
    /** One project across hosts by its link id; null: every project. */
    linkId: z.string().max(200).nullable(),
    reader: FleetReaderSchema.partial().optional()
  }),
  z.object({ op: z.literal('search'), query: z.string().min(1).max(500), reader: FleetReaderSchema.partial().optional() }),
  z.object({
    op: z.literal('read'),
    /** The computer the thread runs on; the box passes the read on when it is another's. */
    host: z.string().min(1).max(200),
    sessionId: z.string().min(1).max(200),
    /** The thread around one row (`<host>:<id>@<seq>`); an older host reads the whole. */
    seq: z.number().int().min(0).optional(),
    reader: FleetReaderSchema.partial().optional()
  }),
  /** The owner's workspace names, identities and link state for a proposal. */
  z.object({ op: z.literal('linkRows') }),
  /**
   * Whether a job keeps its threads to itself (fleet/keptJobs.ts): a computer that holds one of its threads asks the
   * box, and the box asks the job's home.
   */
  z.object({ op: z.literal('keptJob'), job: KeptJobSchema })
])
export type FleetArgs = z.infer<typeof FleetArgsSchema>
/** The thread reads. The host asks for link rows and a job's limit separately. */
export type FleetReadArgs = Exclude<FleetArgs, { op: 'keptJob' | 'linkRows' }>

/** A thread as the fleet lists it. `job`: the line its words come under for this reader (`materialLineOf`). */
export interface FleetThreadRow {
  threadId: string
  host: string
  hostName: string
  title: string
  threadType: string | null
  status: SessionStatus
  model: string
  updated: string
  job?: string
}
/** A search hit: one a thread, its best row. */
export interface FleetHit {
  threadId: string
  host: string
  hostName: string
  title: string
  snippet: string
  at: string
  job?: string
}
/** A computer the box could not ask, and why. */
export interface FleetMissed {
  host: string
  hostName: string
  why: string
}
export interface LinkRows {
  host: string
  workspaces: Pick<import('./domain').WorkspaceMeta, 'id' | 'name' | 'path' | 'githubRepo' | 'linkId' | 'kind' | 'home' | 'sector'>[]
  links: import('./contract-work-links').WorkspaceLink[]
}
export type LinkCatalog = { op: 'linkRows'; hosts: LinkRows[]; missed: string[] }
export type FleetAnswer =
  | LinkCatalog
  | { op: 'list'; rows: FleetThreadRow[]; missed: FleetMissed[]; kept?: string[] }
  | { op: 'search'; hits: FleetHit[]; missed: FleetMissed[]; kept?: string[] }
  | { op: 'read'; title: string; digest: string; material?: string }
  | { op: 'keptJob'; kept: boolean }

/** Rows a computer lists, and hits it answers, at most. */
export const FLEET_LIST_MAX = 100
export const FLEET_HITS_MAX = 20

/**
 * thread.claim: one branch of a linked project held by one thread, kept on the box. `claim` answers who holds it
 * when another thread does; `release` frees what the thread holds (a branch, or every branch it holds).
 */
/** A model-test attempt's id, as its home made it. */
const trialId = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/, 'Invalid id')
/**
 * thread.trial: one model-test attempt run here for the computer that keeps the tests (docs/agents/model-tests.md
 * "Where an attempt runs"). `start` hands the task, the seat and whether it is fenced, and this computer's own runner
 * makes its scratch copy, runs the thread under its own queue and keeps the result; `get` says how it stands, with
 * its kept words once it ended; `piece` reads the files it made; `stop` ends it and keeps what it did; `remove` clears it. Each answers only the
 * computer that started the attempt. Admitted as a thread start from that computer is (its cap here, never on a
 * managed computer), and never carried through the box for a third.
 */
export const TrialArgsSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('start'), attemptId: trialId, task: TestTaskSchema, seat: SeatSchema, fenced: z.boolean(), settings: RunSettingsSchema }),
  z.object({ op: z.literal('get'), attemptId: trialId }),
  /** A piece of a file or a page the attempt made, by its place in its result's list (modelTests/made.ts). */
  z.object({ op: z.literal('piece'), attemptId: trialId, of: z.enum(['files', 'pages']), index: z.number().int().min(0).max(1_000), from: z.number().int().min(0) }),
  z.object({ op: z.literal('stop'), attemptId: trialId }),
  z.object({ op: z.literal('remove'), attemptId: trialId })
])
export type TrialArgs = z.infer<typeof TrialArgsSchema>

export const ClaimArgsSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('claim'), linkId: z.string().min(1).max(200), branch: z.string().min(1).max(250), sessionId: z.string().min(1).max(200), title: z.string().max(300) }),
  z.object({ op: z.literal('release'), sessionId: z.string().min(1).max(200), branch: z.string().min(1).max(250).optional() })
])
export type ClaimArgs = z.infer<typeof ClaimArgsSchema>
export interface ClaimHolder {
  host: string
  hostName: string
  threadId: string
  title: string
}
export type ClaimAnswer = { ok: true } | { ok: false; holder: ClaimHolder }

/** The args schema of each thread.* method. */
export const THREAD_ARGS_SCHEMAS = {
  'thread.start': ThreadStartArgsSchema,
  'thread.spawn': ThreadSpawnArgsSchema,
  'thread.send': ThreadSendArgsSchema,
  'thread.list': ThreadListArgsSchema,
  'thread.events': ThreadEventsArgsSchema,
  'thread.check': ThreadCheckArgsSchema,
  'thread.wait': ThreadWaitArgsSchema,
  'thread.interrupt': ThreadInterruptArgsSchema,
  'thread.answer': ThreadAnswerArgsSchema,
  'thread.pause': ThreadPauseArgsSchema,
  'thread.resume': ThreadPauseArgsSchema,
  'thread.archive': ThreadArchiveArgsSchema,
  'thread.adopt': ThreadAdoptArgsSchema,
  'thread.read': ThreadReadArgsSchema,
  'thread.rules': ThreadRulesArgsSchema,
  'thread.join': ThreadJoinArgsSchema,
  'thread.askRule': ThreadAskRuleArgsSchema,
  'thread.fleet': FleetArgsSchema,
  'thread.claim': ClaimArgsSchema,
  'thread.trial': TrialArgsSchema
} as const satisfies Record<CrossHostPeerMethod, z.ZodType>

export type CrossHostArgs =
  | ThreadStartArgs
  | ThreadSpawnArgs
  | ThreadSendArgs
  | ThreadListArgs
  | ThreadEventsArgs
  | ThreadCheckArgs
  | ThreadWaitArgs
  | ThreadInterruptArgs
  | ThreadAnswerArgs
  | ThreadPauseArgs
  | ThreadArchiveArgs
  | ThreadAdoptArgs
  | ThreadReadArgs
  | ThreadRulesArgs
  | ThreadJoinArgs
  | ThreadAskRuleArgs
  | FleetArgs
  | ClaimArgs
  | TrialArgs

/** `peer.call` params for a thread.* method: the args plus the box thread asking. */
export interface CrossHostCallParams {
  caller: CrossHostCaller
  args: CrossHostArgs
  /** Set by the box on a call it carried from another computer (shared/forwarding.ts): the asker, which `caller` names. */
  forwarded?: ForwardAsker
}

/**
 * `thread.forward`: a call for a computer this one has no link to, sent to the box on its own link (docs/box.md
 * "Through the box"). `method` is a thread.* call, or a report (crossHost.*) back to the thread's asker.
 */
export const ThreadForwardSchema = z.object({
  target: z.string().min(1).max(200),
  method: z.string().min(1).max(100),
  params: z.unknown(),
  deadlineMs: z.number().int().positive().max(FORWARD_MAX_MS).optional()
})
export type ThreadForward = z.infer<typeof ThreadForwardSchema>

/**
 * `bridge.forward` (lane N3): a Mac bridge call (`mac.*`) for another of his computers, sent to the box on the asker's
 * own link. `callId` is the asker's own id for the call: the box carries it under a name of its own, and a `mac.cancel`
 * naming it reaches the same call (remote/bridgeForward.ts).
 */
export const BridgeForwardSchema = z.object({
  target: z.string().min(1).max(200),
  method: z.string().min(1).max(100),
  params: z.unknown(),
  deadlineMs: z.number().int().positive().max(BRIDGE_FORWARD_MAX_MS).optional(),
  callId: z.string().min(1).max(100).optional()
})
export type BridgeForward = z.infer<typeof BridgeForwardSchema>

// ── what the Mac answers ─────────────────────────────────────────────

/** What a host's reads say it knows (`CrossHostThreadState.protocol`). 1: thread.archive with `atRest` archives only
 *  while the thread is still at rest, and its reads say when a landing still runs (`landing`). A host older than it
 *  says none: its archive drops `atRest` and stops a live turn, and its idle may hide a landing. */
export const CROSS_HOST_PROTOCOL = 1
/** 2: thread.send takes a far writer's message as its thread's master's only on the caller's `master: true`; an older
 *  host takes it so whenever the thread still names the writer as its master, a former master too. */
export const CROSS_HOST_MASTER_WORD_PROTOCOL = 2
/** 3: a read of a kept start still being placed says `placing`, and no other read does: a read without it is a thread
 *  whose brief is stored, whatever its status (a harness that boots says `starting`). An older host's `starting` may be
 *  either. */
export const CROSS_HOST_PLACING_PROTOCOL = 3
/** What this host's reads say it knows: the newest of the steps above. */
export const CROSS_HOST_READS_PROTOCOL = 3
/** What an owner (the master's host) says it knows on every call it makes (`CrossHostCaller.protocol`). 1: a far
 *  landing's `hold` and `confirm` phases, matched by `holdId`. An owner that says none gets the older `ask`. */
export const CROSS_HOST_OWNER_PROTOCOL = 1

/** What a thread.list or thread.check row says of a thread on the Mac. */
export interface CrossHostThreadState {
  sessionId: string
  title: string
  provider: string
  model: string
  agentType: string
  threadType: string | null
  status: SessionStatus
  cwd: string
  idleForSeconds: number
  /** The box thread it was started or spawned by. */
  parentSessionId: string | null
  /** When this host read it, by this host's clock: the asker drops a state older than one it holds. Absent from a host older than 2026-12-07. */
  at?: number
  /** merge_branch still runs for it here (its call may have let go): it is not done. */
  landing?: true
  /** Stopped on a usage limit or a cut turn that this host resumes by itself (limitResume.ts): not done either. */
  resumes?: true
  /** Its last turn failed and nothing has run since (the row's `failure`, kept as the thread settles idle): not done,
   *  as its owner counts a failed thread of its own. Absent from an older host, which says nothing either way. */
  failed?: true
  /** Archived on its host by its owner's own call (thread.archive: the batch's Archive done or archive, whose reply may
   *  have been lost), and not restored since: a prototype leaves the batch on its owner as on a good reply. Absent on a
   *  thread he archived there by hand, which stays in its batch to come back when he restores it, and from an older
   *  host, whose word could be either. */
  archivedByBatch?: true
  /** Archived on its host by his own hand (not the batch's call), and not restored since: its owner keeps the member
   *  pointer, for his restore there, while taking it off the active board, out of Archive done's pick and off the
   *  end's wait. Absent from an older host, which says nothing of a hand archive. */
  archivedByHand?: true
  /** Its last turn ended on his Stop and it has finished none (the registry's `lastTurnStopped`, with no completed
   *  turn): not done, and "was stopped" to its owner, as a thread of its own stopped there is. Absent from an older
   *  host, which says nothing either way. */
  stopped?: true
  /** It has completed no turn yet (no `turn-complete`): its owner's batch counts it as not done, as every reader since
   *  this field holds the end on it. Absent from an older host. */
  kickoff?: true
  /** With `kickoff`: its brief has arrived (a message reached it), so its first turn ran and ended without completing
   *  (`failed`, `stopped`, or neither: a restart under an approval wait). Without it the brief is still on its way.
   *  Its owner reads the two as a thread of its own: an ordinary one blocks with the local reason, a prototype is judged
   *  by its own rule. Absent from a host before round 16, whose `kickoff` alone is read as a wait. */
  briefIn?: true
  /** A planner in its handoff: its plan is complete and its build is not yet its owner's (no build yet, or one this
   *  host still owes its owner word of, crossHost.child). Its owner counts it as not done, as a planner of its own with
   *  a complete plan and no build. Absent from an older host. */
  handoff?: true
  /** The stop on the books for it now (sessions.ts `limitStopId`), null with none: a give-up about another stop is
   *  over, and its owner drops it. Absent from an older host, which says nothing either way. */
  stop?: string | null
  /** Its last landing here, kept until another: an asker whose `landed` report was lost counts it from a read. */
  landed?: CrossHostLanded
  /** A batch start this host keeps and is still placing (its brief not stored, whether or not its row is made): the
   *  one placement fact, read by its owner's words (`check_agent`, `wait_for_agent`). A harness that boots says
   *  `starting` without it. Absent from an older host. */
  placing?: true
  /** With `placing`: what placement is doing that takes a while, in words ("cloning owner/name into <folder>", D3).
   *  Absent when there is nothing to say, and from an older host. */
  placingNote?: string
  /** The job did not come with it (`ThreadStartResult.job`): its owner tells its starter once. Absent from an older host. */
  job?: string
  /** A batch start this host answered `starting` and then refused in placement: the reason, listed once. Its owner
   *  drops the child and tells its starter why. Absent from an older host, which never answers `starting`. */
  refused?: string
  /** What this host knows (CROSS_HOST_PROTOCOL); absent from an older host. */
  protocol?: number
  /** Its scope as this host stamped it: its owner's record takes it from a read, which confirms a child registered with
   *  none. Absent from an older host, which says nothing either way. */
  scope?: 'code' | 'work'
  /** A job's thread that opened a repo to change: its owner's batch waits for its landing. Absent when it did not, and from an older host. */
  opensRepo?: true
  /** Whether it runs inside the Work fence as this host stamped it (Work scope, or marked): its owner's record takes it
   *  from a read. Absent from an older host, which says nothing either way. */
  fenced?: boolean
  /** Whether his other threads may read it, as this host judges it (work/scope.ts `opensNow`): its owner may then say its
   *  title. Absent from an older host: not known, and it is named by its id. */
  open?: boolean
  /** A message can require a press without changing the fence. An older host cannot clear this check for restart. */
  projectPress?: boolean
  /** A root prototype's looks as its own host reads them (looks.ts): absent from a host that holds none, or an older one. */
  prototype?: FarPrototype
}

/** A landing a thread made on its own host (merge_branch merged and pushed). */
export interface CrossHostLanded {
  sha: string
  branch: string
  target: string
  subjects: string[]
  /** When it landed, by this host's clock (absent from an older host). */
  at?: number
  /** The repository its checkout here reads, kept at landing (absent from an older host): where it landed. */
  repo?: string
}

/**
 * What a far prototype's host says of its looks, so its master's host judges it as its own host would: how many
 * are pinned, whether it still works (`looksAtWork`, its preview as that host knows it), how many it shows him,
 * whether Archive done may take it by that host's rule (`archivable`: settled cleanly, nothing to pick, no landing
 * or resume owed; absent from a host that cannot say, and then it stays), and the builds his picks started there,
 * each as a thread of the batch.
 */
export interface FarPrototype {
  pinned: number
  atWork: boolean
  showing: number
  archivable?: boolean
  builds: CrossHostThreadState[]
}

export interface ThreadStartResult {
  sessionId: string
  title: string
  /** Where the thread works on the Mac. */
  cwd: string
  projectId: string | null
  /** Set when the host made it a Work thread (a `work` start). */
  scope?: 'work'
  /** How its folder came to be there: a clone made for it, a local copy where a worktree failed; or, for a subagent and a thread of no repo, that no checkout was there and it runs in the work root. */
  cwdNote?: string
  /** A batch's start the host took and is still placing (crossHostThreads.ts `underChildId`): kept there under its id,
   *  listed as `starting` until made. Absent from an older host, which answers once it has made the thread. */
  starting?: true
  /** The job did not come with the thread: it has its repo's tools and not the job's, and why. Also on its state
   *  (`CrossHostThreadState.job`), for a start answered `starting`. Absent from an older host. */
  job?: string
  /** A spawn's: this host takes a batch's spawns side by side. Absent from an older host, which takes them one after another. */
  beside?: true
}
export type ThreadSpawnResult = ThreadStartResult

export interface ThreadPending {
  kind: 'question' | 'approval'
  requestId: string
  questions?: unknown
  toolName?: string
  title?: string
}

/** thread.wait and the settled part of thread.check. */
export interface ThreadWaitResult {
  /** A kept start still being placed when the wait ended (`CrossHostThreadState.placing`). */
  placing?: true
  /** With `placing`: what placement is doing (see CrossHostThreadState.placingNote). */
  placingNote?: string
  sessionId: string
  status: SessionStatus
  /** The thread's turn ended (idle, waiting, error, done, paused); false when the deadline passed first. */
  settled: boolean
  reply: string
  pending: ThreadPending | null
  title: string
  /** When this host read the state it answers, by its own clock: the reader holds every settle read by then. Absent
   *  from an older host. */
  at?: number
  /** Which settle this is, fixed on its host: the seq of the status row the thread settled on (`settleSeqOf`). The
   *  wait's answer, a check and the push of one settle carry the same one, so the reader drops a push of a settle a
   *  read already gave it. Absent while it runs, and from an older host. */
  settleSeq?: number
  /** The reach rule gave this reader the thread's state alone (work/scope.ts `reach`): no reply is withheld by its own
   *  silence, and a group wait asked again returns its held state uncollected (A R9-O3). Absent otherwise. */
  stateOnly?: true
}

export interface ThreadCheckResult extends CrossHostThreadState {
  /** Which settle this is, fixed on its host: the seq of the status row the thread settled on (`settleSeqOf`). The
   *  wait's answer, a check and the push of one settle carry the same one, so the reader drops a push of a settle a
   *  read already gave it. Absent while it runs, and from an older host. */
  settleSeq?: number
  currentTurn: { toolCalls: string[]; lastText: string }
  pending: ThreadPending | null
  tasks: { done: number; total: number } | null
}

export interface ThreadEventRow {
  seq: number
  ts: number
  /** The event, its long text fields cut to CROSS_HOST_ROW_TEXT_MAX. */
  event: Record<string, unknown>
}
export interface ThreadEventsResult {
  sessionId: string
  rows: ThreadEventRow[]
  /** The last seq on the Mac; more rows wait when it is past the last row here. */
  lastSeq: number
  status: SessionStatus
  /** Files under the thread's attachments directory on its host (screenshots, notes, what a computer-use run saved), at most CROSS_HOST_ATTACHMENTS_MAX. */
  attachments?: string[]
  /** The line naming a Work thread's job, which its words come under for this reader (work/scope.ts `reach`); absent
   *  when its words are the reader's as they are. */
  material?: string
}
/** What thread.read answers: the referenced thread's digest, cut to INLINE_DIGEST_MAX_CHARS on its host. */
export interface ThreadReadResult {
  sessionId: string
  title: string
  projectName: string | null
  digest: string
  /** The source's fence: false for a plain code thread, true inside the Work fence (a Work thread, a marked one). An
   *  older host leaves it out, which reads as fenced: the digest goes inline, never into a file (R1-S3). */
  fenced?: boolean
}
/** thread.read rides a send: a host that has not answered by then is unreachable. */
export const CROSS_HOST_READ_MS = 15_000
/** thread.events names at most this many files of the attachments directory. */
export const CROSS_HOST_ATTACHMENTS_MAX = 100

/** The alias a model may pass for the host: the thread's Mac, or the only one registered here. */
export const MAC_HOST_ALIAS = 'mac'
/** The other alias: the only saved host this process holds a link to (the box, from the Mac). */
export const BOX_HOST_ALIAS = 'box'
/** Any of his computers, this one too, by `needs`, his order and what is open (placement.ts, lane G6). */
export const ANY_HOST_ALIAS = 'any'

/** Threads another host may have live here at once, when this host has no Mac bridge cap (the box): `crossHost.maxThreads.<envId>`. */
export const CROSS_HOST_MAX_THREADS_PREFIX = 'crossHost.maxThreads.'
export const CROSS_HOST_DEFAULT_MAX_THREADS = 4
export const CROSS_HOST_MAX_THREADS_CAP = 32

// ── reports back to the host that asked (admin) ──────────────────────
// From the host running the thread to the host that started it: an RPC on
// the owner's listener when the runner holds a link to it (the Mac → the
// box), else a `peer.call` push down the owner's registered socket (the
// box → the Mac), served by crossHostAgents.ts onPeerPush.

export const CROSS_HOST_REPORT_METHODS = ['crossHost.settled', 'crossHost.landing', 'crossHost.status', 'crossHost.child'] as const
export type CrossHostReportMethod = (typeof CROSS_HOST_REPORT_METHODS)[number]
export const isCrossHostReportMethod = (m: string): m is CrossHostReportMethod =>
  (CROSS_HOST_REPORT_METHODS as readonly string[]).includes(m)

/** A thread this host runs for another settled: the owner wakes the thread that started it, as a local child's settle would. */
export const CrossHostSettledSchema = z.object({
  projectPress: z.literal(true).optional(),
  /** The running host's environment id. */
  from: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  /** The box thread it was spawned by (null for a thread started with app.startThread). */
  parentSessionId: z.string().max(200).nullable(),
  title: z.string().max(300),
  status: z.string().max(40),
  reply: z.string().max(2_000),
  pending: z
    .object({
      kind: z.enum(['question', 'approval']),
      requestId: z.string().max(200),
      questions: z.unknown().optional(),
      toolName: z.string().max(200).optional(),
      title: z.string().max(300).optional()
    })
    .nullable(),
  /** Whether his other threads may read it (`CrossHostThreadState.open`). */
  open: z.boolean().optional(),
  /** The settle ended a completed turn, by the running host's rule (masterNews.ts completedTurn). Absent from an older host. An owner older than 2026-12-07 marks the thread's master unread from it; a newer one marks nothing. */
  completedTurn: z.boolean().optional(),
  /** When the running host read the state it reports, by its own clock (CrossHostThreadState.at). */
  at: z.number().optional(),
  /** Which settle this is: the seq of the status row the thread settled on, as the wait's answer and a check say it
   *  (ThreadWaitResult.settleSeq). An owner whose read already gave the parent that settle takes it and wakes no one.
   *  Absent from an older host. */
  settleSeq: z.number().int().optional(),
  /** The running host gave up resuming the thread after a usage limit or a cut turn (limitResume.ts): which stop, by a
   *  stable id, what stopped it, and the tries it had. The owner applies it (no longer `resumes`) before it answers.
   *  Absent from an older host, and from every other settle. */
  gaveUp: z
    .object({
      stop: z.string().min(1).max(200),
      failure: z.string().max(300),
      made: z.number().int().min(0).max(100),
      /** Why the host gave up, and how many tries went in. Absent from an older host. */
      why: z.enum(['cap', 'stale', 'blind']).optional(),
      sent: z.number().int().min(0).max(100).optional()
    })
    .optional()
})
export type CrossHostSettled = z.infer<typeof CrossHostSettledSchema>

/**
 * A thread this host started for a thread its owner already holds in a batch (a far prototype's build, on his pick):
 * the owner records it beside its starter, in the same batch, so its settles, statuses and landing are a known
 * thread's. Sent when the thread is made and again until the owner answers (kept across a restart); the same one
 * twice is one child. `known: false`: the owner holds no such starter, and the runner stops sending.
 */
export const CrossHostChildSchema = z.object({
  from: z.string().min(1).max(200),
  /** The thread here it was started from: one the owner already holds. */
  starterId: z.string().min(1).max(200),
  /** The master on the owner whose batch both belong to. */
  masterId: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  title: z.string().max(300),
  status: z.string().max(40),
  cwd: z.string().max(4_000),
  provider: z.string().max(100),
  model: z.string().max(200),
  agentType: z.string().max(100),
  threadType: z.string().max(100).nullable(),
  /** Its scope as its host stamped it (a Work planner's build is Work): the owner keeps it with the record, so what
   *  the build says reaches a code master as words only when it is code. Absent from an older host: unknown, and its
   *  words reach no master that loads his own servers until a read says (`CrossHostThreadState.scope`). */
  scope: z.enum(['code', 'work']).optional(),
  /** Whether it runs inside the Work fence (a Work thread, or a code thread a job's thread started: marked): its words
   *  reach a master outside the fence as its state alone. The fence is the source's, not its scope. Absent from an older
   *  host: not known, and state alone until a read says (`CrossHostThreadState.fenced`). */
  fenced: z.boolean().optional(),
  /** Whether his other threads may read it (`CrossHostThreadState.open`). */
  open: z.boolean().optional()
})
export type CrossHostChild = z.infer<typeof CrossHostChildSchema>

/**
 * A batch thread this host runs for another said where it stands (`post_status`, any change of its State line) or
 * noted a decision while he was away: one entry of its master's timeline on the owner (batchTimeline.ts `said`),
 * so the master's account and what the master reads at its next wake hold every thread, wherever it runs. No wake.
 */
export const CrossHostStatusSchema = z.object({
  from: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  /** The master on the owner whose batch the thread belongs to. */
  masterId: z.string().min(1).max(200),
  title: z.string().max(300),
  kind: z.enum(['thread-status', 'decision']),
  text: z.string().min(1).max(600),
  /** When the thread said it, on the running host's clock. */
  at: z.number().int(),
  /** The row on the thread's own log that said it: where a press opens the thread, and the owner's receipt (a line
   *  told again after a lost answer is kept once). Absent from an older host. */
  seq: z.number().int().optional()
})
export type CrossHostStatus = z.infer<typeof CrossHostStatusSchema>

/** A landing's commit subjects: each at most this long, and at most this many. The receiver refuses past either, so the
 *  sender cuts (`landingSubjects`). */
export const LANDING_SUBJECT_MAX = 500
export const LANDING_SUBJECTS_MAX = 200
/** A landing's subjects as its owner takes them: the newest (`git log` lists them first), each one line cut at a word. */
export const landingSubjects = (subjects: readonly string[]): string[] => subjects.slice(0, LANDING_SUBJECTS_MAX).map((subject) => fitLine(subject, LANDING_SUBJECT_MAX))

/**
 * A batch thread this host runs for another is landing (merge_branch on
 * this host): `ask` before the fast-forward, which the owner answers
 * `{ hold: true }` under all-at-once (the branch is already pushed to
 * origin, the owner merges it from there at the end); `landed` after a
 * merge that went through, so the owner's land step counts it and fetches.
 */
export const CrossHostLandingSchema = z.object({
  from: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(200),
  /** The master on the owner whose batch the thread belongs to. */
  masterId: z.string().min(1).max(200),
  /**
   * `ask`: the hold as an older owner knows it (no `holdId`), taken at once. `hold`: a hold that stays provisional on
   * the owner (nothing its end merges) until a `confirm` of the same `holdId`; both are phases an owner older than
   * them refuses before it stores anything, and a host sends them only to an owner that says it knows them
   * (`CrossHostCaller.protocol` ≥ CROSS_HOST_OWNER_PROTOCOL). `landed`: after a merge that went through.
   */
  // A private shelf branch stays on its own host. A check asks whether
  // this batch would hold it, without creating a hold or pushing a branch.
  phase: z.enum(['ask', 'landed', 'hold', 'confirm', 'check']),
  branch: z.string().min(1).max(300),
  target: z.string().min(1).max(300),
  subjects: z.array(z.string().max(LANDING_SUBJECT_MAX)).max(LANDING_SUBJECTS_MAX),
  /** `landed`: the target's commit after the merge. `ask`/`hold` from a marked code thread's host: the one commit it checked and pushed, which a hold merges. */
  sha: z.string().max(64).optional(),
  /**
   * With `ask` or `hold`: the thread's Stop came while its landing asked (or its host restarted before the handshake
   * ended), so the owner lets go of the hold that landing recorded, if its end has not begun to merge it, and records
   * none. The answer is what holds now (`hold: false`: nothing). An owner that does not know the field answers an
   * `ask` with it as the ask it also is (`hold: true` under all-at-once), and the hold stands.
   */
  withdraw: z.boolean().optional(),
  /** With `hold`, `confirm` and their withdraw: the landing's own id, the same on every word of it. */
  holdId: z.string().min(1).max(64).optional(),
  /** The repository (owner/name) the thread's checkout on its host reads: where it actually lands. An owner counts
   *  no landing, nor holds a branch, in another repository or on another target than its code master's. */
  repo: z.string().min(1).max(300).optional(),
  /** `landed`: when it landed, by its host's clock: an earlier landing's receipt that comes late never takes the
   *  newer one's place on the owner. Absent from an older host. */
  at: z.number().int().optional()
})
export type CrossHostLanding = z.infer<typeof CrossHostLandingSchema>
export interface CrossHostLandingResult {
  hold: boolean
}

const req = <M extends string, P extends z.ZodType>(method: M, params: P) =>
  z.object({ id: z.string(), method: z.literal(method), params })

export const CrossHostRequestSchemas = [
  req('crossHost.settled', CrossHostSettledSchema),
  req('crossHost.landing', CrossHostLandingSchema),
  req('crossHost.status', CrossHostStatusSchema),
  req('crossHost.child', CrossHostChildSchema),
  // The thread.* methods as requests on a listener (the Mac → the box): the
  // caller inside `params` must be the environment the socket registered as.
  req('thread.start', z.object({ caller: CrossHostCallerSchema, args: ThreadStartArgsSchema })),
  req('thread.spawn', z.object({ caller: CrossHostCallerSchema, args: ThreadSpawnArgsSchema })),
  req('thread.send', z.object({ caller: CrossHostCallerSchema, args: ThreadSendArgsSchema })),
  req('thread.list', z.object({ caller: CrossHostCallerSchema, args: ThreadListArgsSchema })),
  req('thread.events', z.object({ caller: CrossHostCallerSchema, args: ThreadEventsArgsSchema })),
  req('thread.check', z.object({ caller: CrossHostCallerSchema, args: ThreadCheckArgsSchema })),
  req('thread.wait', z.object({ caller: CrossHostCallerSchema, args: ThreadWaitArgsSchema })),
  req('thread.interrupt', z.object({ caller: CrossHostCallerSchema, args: ThreadInterruptArgsSchema })),
  req('thread.answer', z.object({ caller: CrossHostCallerSchema, args: ThreadAnswerArgsSchema })),
  req('thread.pause', z.object({ caller: CrossHostCallerSchema, args: ThreadPauseArgsSchema })),
  req('thread.resume', z.object({ caller: CrossHostCallerSchema, args: ThreadPauseArgsSchema })),
  req('thread.archive', z.object({ caller: CrossHostCallerSchema, args: ThreadArchiveArgsSchema })),
  req('thread.adopt', z.object({ caller: CrossHostCallerSchema, args: ThreadAdoptArgsSchema })),
  req('thread.read', z.object({ caller: CrossHostCallerSchema, args: ThreadReadArgsSchema })),
  req('thread.rules', z.object({ caller: CrossHostCallerSchema, args: ThreadRulesArgsSchema })),
  req('thread.join', z.object({ caller: CrossHostCallerSchema, args: ThreadJoinArgsSchema })),
  req('thread.askRule', z.object({ caller: CrossHostCallerSchema, args: ThreadAskRuleArgsSchema })),
  // A call for a computer this one has no link to, carried by the box (shared/forwarding.ts).
  req('thread.forward', ThreadForwardSchema),
  req('thread.fleet', z.object({ caller: CrossHostCallerSchema, args: FleetArgsSchema })),
  req('thread.claim', z.object({ caller: CrossHostCallerSchema, args: ClaimArgsSchema })),
  req('thread.trial', z.object({ caller: CrossHostCallerSchema, args: TrialArgsSchema })),
  // A Mac bridge call for another of his computers, carried by the box (lane N3, remote/bridgeForward.ts).
  req('bridge.forward', BridgeForwardSchema)
] as const

/** What thread.adopt answers: the thread as it stands there, for the caller's record. */
export interface ThreadAdoptResult extends CrossHostThreadState {
  ok: true
}
