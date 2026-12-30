import { z } from 'zod'
import { PlaybookPageSchema } from './playbook/page'
import { accountSchema } from './work/sectors'
import { LIST_IDS_MAX } from './wireBudgets'
import { M3aRequestSchemas } from './contract-m3a'
import { FsGitRequestSchemas } from './contract-fsgit'
import { CheckpointRequestSchemas } from './contract-checkpoint'
import { ModelTestsRequestSchemas } from './contract-modelTests'
import { LinearRequestSchemas } from './contract-linear'
import { GithubRequestSchemas } from './contract-github'
import { EnvironmentRequestSchemas, RemoteRequestSchemas } from './contract-remote'
import { HarnessRequestSchemas } from './contract-harness'
import { MemoryRequestSchemas } from './contract-memory'
import { AttachmentRequestSchemas } from './contract-attachments'
import type { AgentAppUpdate } from './agentApps'
import { PowerRequestSchemas } from './contract-power'
import { LimitRequestSchemas } from './contract-limits'
import { UserServerRequestSchemas } from './userServers'
import { HostLoadRequestSchemas } from './hostLoad'
import { RunningRequestSchemas } from './running'
import { HostFactsRequestSchemas } from './hostFacts'
import { SyncRequestSchemas } from './syncStatus'
import { CheckoutsRequestSchemas } from './checkouts'
import { SyncPolicyRequestSchemas } from './syncPolicy'
import { FleetRequestSchemas } from './fleetWant'
import { CodeRequestSchemas } from './contract-code'
import { SessionMoveRequestSchemas } from './contract-session-move'
import { MacBridgeRequestSchemas } from './contract-macbridge'
import { CrossHostRequestSchemas } from './contract-crosshost'
import { RelayRequestSchemas } from './contract-relay'
import { MacBridgeRulesRequestSchemas } from './contract-macbridge-rules'
import { ProjectPlanRequestSchemas } from './contract-projectplan'
import { BatchRequestSchemas, BatchRulesSchema } from './contract-batch'
import { LogRequestSchemas } from './contract-log'
import { ReviewPinsRequestSchemas, type ReviewPinsPush } from './contract-reviewPins'
import { ReviewsRequestSchemas, type ReviewsPush } from './contract-reviews'
import { ReviewViewRequestSchemas } from './contract-reviewView'
import { AskListRequestSchemas, type AskListPush } from './contract-askList'
import { ReviewHistoryRequestSchemas } from './contract-reviewHistory'
import { EtaRequestSchemas } from './contract-eta'
import { AppPlanThreadsRequestSchema, RunPlanRequestSchemas } from './contract-runplan'
import { LooksRequestSchemas } from './looks'
import { DesignSystemRequestSchemas } from './designSystem'
import { MacJobRequestSchemas } from './contract-macjobs'
import { HostRequestSchemas } from './contract-host'
import { HostDevicesRequestSchemas } from './contract-hostdevices'
import { ResourcesRequestSchemas } from './contract-resources'
import { SisterRequestSchemas } from './contract-sister'
import { ResourcesMadeRequestSchemas } from './contract-resources-made'
import { BoardRequestSchemas, type BoardPush } from './contract-board'
import { ResourcesPicturesRequestSchemas, type PicturesPush } from './contract-resources-pictures'
import { PortsRequestSchemas } from './contract-ports'
import { WipRequestSchemas } from './contract-wip'
import { DevServerRequestSchemas } from './contract-devservers'
import { AdmissionRequestSchemas } from './contract-admission'
import { DrainRequestSchemas } from './contract-drain'
import { KeeperRequestSchemas } from './contract-keeper'
import { HostUpdateRequestSchemas } from './contract-hostUpdate'
import { ReadinessRequestSchemas } from './contract-readiness'
import { ToolsRequestSchemas } from './contract-tools'
import { AppearanceRequestSchemas } from './contract-appearance'
import { WorkspaceLayoutRequestSchemas } from './contract-workspaceLayout'
import { AwayRequestSchemas } from './contract-away'
import { AntigravityRequestSchemas } from './contract-antigravity'
import { CopyThereRequestSchemas } from './contract-copyThere'
import { DevicesRequestSchemas } from './contract-devices'
import {
  AddonAddArgsSchema,
  AddonCallArgsSchema,
  AddonEditArgsSchema,
  AddonFindArgsSchema,
  AddonKeyArgsSchema,
  AddonRecipeArgsSchema,
  AddonRemoveArgsSchema,
  AddonRequestSchemas,
  AddonSignInToolArgsSchema
} from './contract-addons'
import { SkillRemoveArgsSchema, SkillRequestSchemas, SkillWriteArgsSchema } from './contract-skills'
import { AddonGrantRequestSchemas } from './contract-addonGrants'
import { ComputerRequestSchemas } from './contract-computer'
import { VideoRequestSchemas } from './contract-video'
import { ServersRequestSchemas, type ServersPush } from './contract-servers'
import { ProposalArgs } from './linkProposal'
import { LinkedTaskSchema } from './contract-work-links'
import { WorkRequestSchemas } from './contract-work'
import { CanvasKindSchema, CanvasSourceSchema, ContextChipSchema } from './work/canvas'
import { MAIL_CHAT_KINDS } from './work/mailChat'
import { SessionScopeSchema, WorkspaceKindSchema } from './work/ids'
import { AGENT_TYPES, REASONING_LEVELS } from './catalog'
import { AttachmentSchema, PermissionPolicySchema, SessionStatusSchema } from './events'
import { ProjectModeSchema, ThreadTypeSchema } from './domain'
import { EffectiveRulesSchema, OrchestrationRulesSchema, StandingPatchSchema, ThreadRulesSchema } from './rules'
import { RULE_ROLES } from './standingRules'
import { StartOnSchema, ThreadDefaultsSchema } from './defaults'
import { FORWARD_WORDS_MAX } from './forward'
import { PlanSettingsSchema } from './plans'
import { AppshotSettingsSchema } from './appshots'
import { AccountPinsSchema } from './contract-m3a'
import { TurnPassSchema } from './turnpass'
import { ReportFindingsSchema, ReviewSettingsSchema } from './review'
import { HostSettingsSchema } from './hostOrder'
import { ReviewBookSchema } from './reviewBook'
import { BuildConfigSchema } from './build'
import { CatalogLinkArgsSchema, CloneAllArgsSchema, EnsureLinkedArgsSchema, ProjectSettingsBundleSchema } from './projectLinks'
import type { BuildRun } from './build'
import type { EventRow, SessionMeta } from './events'

/** Git teardown options when a worktree project is archived or deleted. */
const ProjectCleanupSchema = z.object({
  worktree: z.boolean().optional(),
  localBranch: z.boolean().optional(),
  remoteBranch: z.boolean().optional()
})

/**
 * The websocket contract. One socket per client; JSON frames.
 * Client → server: requests ({ id, method, params }) answered by
 * ({ id, ok, result } | { id, ok: false, error }).
 * Server → client: pushes ({ push, ... }) for subscribed sessions.
 *
 * T3-style rule: the server never broadcasts blindly — a client only
 * receives events for sessions it subscribed to (plus session-meta
 * updates, which are cheap and drive the sidebar).
 */

const providerEnum = z.enum(['claude', 'codex', 'cursor', 'grok', 'opencode', 'pi', 'omp', 'fx', 'muse', 'antigravity'])
const reasoningEnum = z.enum(REASONING_LEVELS)

/** The longest folder name a successor's new worktree project takes. */
export const SUCCESSOR_FOLDER_MAX = 80

/** "New master from this…": what a successor master takes from the old one (src/main/server/masterSuccessor.ts). Each carry defaults on. */
export const SuccessorPickSchema = z.object({
  fromId: z.string().min(1),
  rules: z.boolean().optional(),
  steps: z.boolean().optional(),
  notes: z.boolean().optional(),
  /** A new worktree project of this name beside the old one's; omitted, the new master runs in the old project. */
  folder: z.string().min(1).max(SUCCESSOR_FOLDER_MAX).optional()
})
export type SuccessorPick = z.infer<typeof SuccessorPickSchema>

/** `session.successorPlan`'s answer: what the sheet opens on. */
export const SuccessorPlanSchema = z.object({
  title: z.string(),
  /** The next folder's name when the old master runs in a worktree project; null when it runs in a checkout. */
  folder: z.string().nullable(),
  /** What the old master has to carry. */
  carry: z.object({ rules: z.boolean(), steps: z.boolean(), notes: z.boolean() }),
  /** Its batch is open or its turn runs: it stays when the new one starts. */
  open: z.boolean()
})
export type SuccessorPlan = z.infer<typeof SuccessorPlanSchema>

export const CreateSessionParams = z.object({
  quietAway: z.literal(true).optional(),
  id: z.string().regex(/^[A-Za-z0-9_-]+$/).optional(),
  // provider/model/reasoning/permission omitted → the server fills them
  // from the thread defaults (workspace override, else global).
  provider: providerEnum.optional(),
  model: z.string().optional(),
  reasoning: reasoningEnum.optional(),
  agentType: z.enum(AGENT_TYPES).default('implementer'),
  /** required unless projectId is set (then derived from the project) */
  cwd: z.string().optional(),
  title: z.string().optional(),
  parentId: z.string().nullable().default(null),
  projectId: z.string().nullable().default(null),
  /** one-off chat outside a project: hang it off this workspace (cwd = its
   *  path); null keeps it outside every workspace whatever its cwd; omitted,
   *  the workspace whose folder is the cwd (an older caller's path-only create) */
  workspaceId: z.string().nullable().optional(),
  threadType: ThreadTypeSchema.nullable().default(null),
  /** planning handoff: seed an implementation/orchestration thread from this plan file */
  planPath: z.string().optional(),
  permission: PermissionPolicySchema.optional(),
  /** claude models with a 1M-capable window: start on the full window */
  context1m: z.boolean().optional(),
  /** orchestration: per-run conduct overrides + custom instructions */
  threadRules: ThreadRulesSchema.optional(),
  /** set this goal on the harness before the kickoff message (plan Start) */
  goal: z.string().optional(),
  /** the thread that starts this one through app_start_thread (told when a plan here completes) */
  startedBy: z.string().optional(),
  /** master threads: the master this root thread belongs to */
  masterId: z.string().optional(),
  /** that master's standing rules as the window read them, when the master lives on another host (the board's add sheet): kept here so the first message carries them (masterRules.ts setMirror; a host whose hello lists `rules.standing`) */
  masterRules: EffectiveRulesSchema.optional(),
  /** master threads: the sibling a queued thread waits for before it boots */
  after: z.string().optional(),
  /** Queue instead of booting when the host is over its running cap or
   *  `after` is unmet (scheduler.ts); a master's children always queue. */
  queue: z.boolean().optional(),
  /** Pin the new root thread as a master from its first spawn (the same
   *  flag `session.setMaster` sets; operate, like the rest of the create). */
  master: z.boolean().optional(),
  /** The thread's first message, stored as its first row in the same step
   *  (SessionRegistry.startWith): the thread and its brief, or neither. */
  firstMessage: z.string().min(1).optional(),
  /** The first message's files, as `session.send` carries them; read only with `firstMessage`. */
  attachments: z.array(AttachmentSchema).optional(),
  /** A window's draft folds its first send's steps into its create (Ask beside a file or a mail): the host runs
   *  them between the create and the first message, each as if the caller had sent it (its capability and the path
   *  fence), so the message reaches the host in one trip. A window sends them only to a host whose hello lists
   *  `create.steps` (HOST_FEATURES): an older host would drop them unread. */
  items: z.array(z.object({
    kind: CanvasKindSchema,
    source: CanvasSourceSchema,
    title: z.string().min(1).max(200),
    /** `source` is a file of another computer: the thread opens a copy of its own (`work.office.filesCopy`) */
    copy: z.boolean().optional()
  })).max(8).optional(),
  /** `work.mail.chat.adopt`'s fields: the thread is a mail chat before its first turn, or it does not start */
  mailAdopt: z.object({
    workspaceId: z.string().min(1).max(64),
    kind: z.enum(MAIL_CHAT_KINDS),
    mailThreadId: z.string().min(1).max(64).optional()
  }).optional(),
  /** The thread runs in a git worktree of its own, cut from its repo: a checkout of the thread's, never a project
   *  (`create.worktree`, HOST_FEATURES). `branch` is opened, or made from `baseRef`; with none, `name` names one. A job's
   *  thread has a worktree and a branch of its own in any case: these say what it is cut from. */
  worktree: z.object({ name: z.string().min(1).max(300), branch: z.string().max(300).optional(), baseRef: z.string().max(300).optional() }).optional(),
  /** `macBridge.thread.set`'s Mac: the thread takes that Mac's bridge before its first turn */
  bridge: z.object({ macPeer: z.string().min(1).max(200) }).optional(),
  /** `session.tune`'s speed, set before the first turn (a host whose hello lists `create.draft`, HOST_FEATURES) */
  tune: z.object({ fast: z.literal(true).optional(), ultrafast: z.literal(true).optional() }).optional(),
  /** `session.send`'s first message, run last as its own request (`create.draft`): a send that fails leaves the thread,
   *  and the answer's `sendError` says why, as create-then-send left it. Never with `firstMessage`. */
  send: z.object({ text: z.string().min(1), attachments: z.array(AttachmentSchema).optional(), ask: z.boolean().optional() }).optional(),
  /** Work (src/shared/work): 'work' asks for a Work thread; the host stamps
   *  the scope itself from the workspace, a Work Chat or a Work parent, and
   *  refuses what it cannot honour (work/scope.ts). */
  scope: SessionScopeSchema.optional(),
  /** Work: what the thread is about (a task, a mail, an event or a selection); the host links it in LifeOS. */
  about: ContextChipSchema.optional(),
  /** With scope 'work', start fenced in this job's repo. Without it, keep the old owner create. */
  fromJob: z.object({ host: z.string().min(1).max(200), workspaceId: z.string().min(1).max(200) }).optional(),
  /** "New master from this…": a master that follows this one, with what it carries (masterSuccessor.ts). Makes it a master. */
  successor: SuccessorPickSchema.optional()
})
export type CreateSessionParams = z.infer<typeof CreateSessionParams>
/** Pre-parse shape (defaults still optional) — what callers construct. */
export type CreateSessionInput = z.input<typeof CreateSessionParams>
/** `session.create`'s answer: the thread, and with `items`, each that did not open and why (the message went all the same). */
export type CreateSessionReply = SessionMeta & {
  itemsFailed?: { title: string; error: string }[]
  /** A folded `send` that did not go: its own error; the thread stays (createSteps.ts). */
  sendError?: string
}

export interface SessionBatchResult {
  attempted: string[]
  succeeded: string[]
  failed: { sessionId: string; error: string }[]
  /** `batch.archive`: threads on a host out of reach, also in `succeeded`: out of the batch, not yet archived (their
   *  host archives them once it answers, if still at rest) */
  away?: string[]
  /** `batch.archive` done: threads at work again when their host came to them: not archived, still in the batch */
  left?: string[]
  /** `batch.archive`: far starts an older host took without answering, also in `succeeded`: out of the batch here
   *  alone, whether they started there unknown */
  unknown?: string[]
}

/** One spawn_agent entry (single call or batch member). Deliberately
 *  loose: models mangle enums ("anthropic", agentType "worker"). The op
 *  aliases, resolves, and clamps instead of failing — a hard schema error
 *  here reads as "the app rejected the model". */
const SpawnAgentSpecSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoning: z.string().optional(),
  agentType: z.string().optional(),
  task: z.string().optional(),
  /** The agent's short name; omitted, the host titles it from the task. */
  title: z.string().optional(),
  useWorktree: z.boolean().optional(),
  context1m: z.boolean().optional(),
  /** Run on another host: `mac`, or an environment id (contract-crosshost.ts). */
  environmentId: z.string().optional(),
  /** What the host must have (placement.ts); with no environmentId, a Mac is picked. Read at the top level only. */
  needs: z.array(z.string()).optional(),
  /** `false`: start the child without the project preamble (projectPreamble.ts). */
  preamble: z.boolean().optional()
})

export const ArchiveResultSchema = z.object({
  kind: z.enum(['archive-check', 'restore-pending', 'archive-skipped']),
  stops: z.boolean().optional(),
  message: z.string(),
  stamp: z.string().optional()
})
export type ArchiveResult = z.infer<typeof ArchiveResultSchema>

/** Cap on a thread's notes text: a brief, never a transcript. */
export const NOTES_MAX_CHARS = 64_000

export const ClientRequestSchema = z.discriminatedUnion('method', [
  ...M3aRequestSchemas,
  ...FsGitRequestSchemas,
  ...CheckpointRequestSchemas,
  ...LinearRequestSchemas,
  ...GithubRequestSchemas,
  ...RemoteRequestSchemas,
  ...EnvironmentRequestSchemas,
  ...HarnessRequestSchemas,
  ...MemoryRequestSchemas,
  ...AttachmentRequestSchemas,
  ...PowerRequestSchemas,
  ...LimitRequestSchemas,
  ...UserServerRequestSchemas,
  ...HostLoadRequestSchemas,
  ...RunningRequestSchemas,
  ...HostFactsRequestSchemas,
  ...SyncRequestSchemas,
  ...CheckoutsRequestSchemas,
  ...SyncPolicyRequestSchemas,
  ...FleetRequestSchemas,
  ...CodeRequestSchemas,
  ...SessionMoveRequestSchemas,
  ...MacBridgeRequestSchemas,
  ...CrossHostRequestSchemas,
  // The relay (contract-relay.ts): a host's presence and the frames of its relayed lanes, over its link.
  ...RelayRequestSchemas,
  ...MacBridgeRulesRequestSchemas,
  // The project plan (contract-projectplan.ts): pin, ticks, milestone links.
  ...ProjectPlanRequestSchemas,
  // A master thread's batch (contract-batch.ts): its steps and its children.
  ...BatchRequestSchemas,
  // A master's work log (contract-log.ts): the batch timeline with the lines One Docket's master page adds.
  ...LogRequestSchemas,
  // Expected times (contract-eta.ts): a thread's, a batch's, a known kind of wait's, and the two tools over the bridge.
  ...EtaRequestSchemas,
  // A master's run plan (contract-runplan.ts): read it, his presses, and plan_threads over the bridge.
  ...RunPlanRequestSchemas,
  AppPlanThreadsRequestSchema,
  ...ReviewPinsRequestSchemas,
  ...ReviewsRequestSchemas,
  // A thread's review with its rounds, for its panel (contract-reviewView.ts).
  ...ReviewViewRequestSchemas,
  // The list of what he asked for (contract-askList.ts): its events, his presses, and the tool over the bridge.
  ...AskListRequestSchemas,
  ...ReviewHistoryRequestSchemas,
  // A prototype thread's looks (looks.ts): what it pinned, his pick, and the two bridge tools.
  ...LooksRequestSchemas,
  // Model tests (contract-modelTests.ts): tasks, runs and their attempts, kept on the settings home.
  ...ModelTestsRequestSchemas,
  // A workspace's design system (designSystem.ts): his setting, and what the repo says of its own.
  ...DesignSystemRequestSchemas,
  ...MacJobRequestSchemas,
  ...HostRequestSchemas,
  ...HostDevicesRequestSchemas,
  ...ResourcesRequestSchemas,
  // The sister of a master (contract-sister.ts): the phone reads her answers and no more.
  ...SisterRequestSchemas,
  // What threads made for him (contract-resources-made.ts): the Resources tab's list.
  ...ResourcesMadeRequestSchemas,
  ...BoardRequestSchemas,
  ...ResourcesPicturesRequestSchemas,
  ...PortsRequestSchemas,
  // Work in progress kept on the box (contract-wip.ts): a host's batch threads, at each settle.
  ...WipRequestSchemas,
  ...DevServerRequestSchemas,
  // Admission control (contract-admission.ts): the running cap and what it is sized from.
  ...AdmissionRequestSchemas,
  // An update's drain (contract-drain.ts): his two numbers and his Restart now.
  ...DrainRequestSchemas,
  // The keeper (contract-keeper.ts): open at login and keep running, per computer.
  ...KeeperRequestSchemas,
  // Update without a click (contract-hostUpdate.ts): install when idle, or on another of his computers' word.
  ...HostUpdateRequestSchemas,
  // Ready for work (contract-readiness.ts): what a computer lacks to run threads with nobody at it.
  ...ReadinessRequestSchemas,
  // Tools and the GitHub sign-in (contract-tools.ts): rows of the manage table.
  ...ToolsRequestSchemas,
  // Away from computer (contract-away.ts): the switch, its tally and the peer leg.
  ...AwayRequestSchemas,
  // Themes and the composer's models on every computer (contract-appearance.ts): a window's choice and the peer leg.
  ...AppearanceRequestSchemas,
  ...WorkspaceLayoutRequestSchemas,
  // Antigravity's Google sign-in on a host (contract-antigravity.ts): the link out, the code back to that host's agy.
  ...AntigravityRequestSchemas,
  // Open on… and Copy to… another computer (contract-copyThere.ts, lane N6).
  ...CopyThereRequestSchemas,
  // Computers set up from the giver (contract-devices.ts): the giver's claim and its record.
  ...DevicesRequestSchemas,
  // The add-on registry and the skills store (contract-addons.ts, contract-skills.ts): one copy, on the box.
  ...AddonRequestSchemas,
  ...AddonGrantRequestSchemas,
  ...SkillRequestSchemas,
  // Computer use (contract-computer.ts): the service's state, the live sessions, Stop, and the bridge's four tools.
  ...ComputerRequestSchemas,
  // Live video (contract-video.ts): a stream's id and ticket; its frames ride a socket of their own.
  ...VideoRequestSchemas,
  // Servers (contract-servers.ts): his external machines over SSH and SFTP, kept by a service of their own.
  ...ServersRequestSchemas,
  // Work (contract-work.ts): the switch, the bridge's two tool methods, and one contract file per pillar.
  ...WorkRequestSchemas,
  // refresh: re-probe the installed CLIs of the probed providers first.
  z.object({
    id: z.string(),
    method: z.literal('catalog.get'),
    params: z.object({ refresh: z.boolean().optional() }).optional()
  }),
  // The peer leg of what each host runs (server/peerCatalogs.ts): the
  // caller's visible catalog, answered `{ catalog }` with this host's. Each
  // entry is read on its own, so a provider one build lacks is skipped.
  z.object({
    id: z.string(),
    method: z.literal('catalog.exchange'),
    params: z.object({ from: z.string(), catalog: z.record(z.string(), z.unknown()) })
  }),
  // Per-provider health: binary found on the login-shell PATH, version.
  // `updates` adds each app's update facts, which read the vendor's newest version over the network.
  z.object({ id: z.string(), method: z.literal('doctor.get'), params: z.object({ updates: z.boolean().optional() }).optional() }),
  z.object({
    id: z.string(),
    method: z.literal('doctor.profile'),
    params: z.object({
      seconds: z.number().min(1).max(60).default(10),
      intervalUs: z.number().int().positive().default(1000)
    }).prefault({})
  }),
  // The warm harness processes (drivers/warm.ts): counts and ages, never a
  // session. `retire` kills them; the next thread start warms again.
  z.object({ id: z.string(), method: z.literal('harness.warm'), params: z.object({ retire: z.boolean().optional() }).optional() }),
  // → MasterRelease | null: master's release.json as this host last read it (local; src/main/deployDrift.ts).
  z.object({ id: z.string(), method: z.literal('deploy.master'), params: z.object({}).optional() }),
  // Update a provider's CLI in place; returns its fresh health row. On Windows, where a running binary cannot be
  // replaced, `when: 'idle'` (the default) updates once none of its threads is mid-turn, answering at once with the row's
  // `update.waitingOn`; `now` pauses those threads, updates and resumes them (drivers/heldUpdate.ts).
  z.object({
    id: z.string(),
    method: z.literal('providers.update'),
    params: z.object({ provider: providerEnum, when: z.enum(['idle', 'now']).optional() })
  }),
  // Install a provider's CLI it lacks with its vendor's user-level installer; returns its fresh health row.
  z.object({
    id: z.string(),
    method: z.literal('providers.install'),
    params: z.object({ provider: providerEnum })
  }),
  z.object({
    id: z.string(),
    method: z.literal('workspace.create'),
    params: z.object({
      /** The folder. A Work workspace has none to name: the host makes its own (work/scope.ts). */
      path: z.string().optional(),
      name: z.string().optional(),
      /** 'work': a Work workspace (src/shared/work/ids.ts); absent, a code workspace as before. */
      kind: WorkspaceKindSchema.optional(),
      /** The LifeOS sector the workspace links to, if any. */
      sector: z.string().nullable().optional(),
      sectorAccount: accountSchema.optional(),
      sectorOperation: z.string().uuid().optional()
    })
  }),
  z.object({ id: z.string(), method: z.literal('workspace.list') }),
  /** → WorkRoot: where new workspaces go on this host, for a client with no dialog here. */
  z.object({ id: z.string(), method: z.literal('workspace.root') }),
  z.object({
    id: z.string(),
    method: z.literal('workspace.delete'),
    params: z.object({ workspaceId: z.string() })
  }),
  // Sidebar logo: repo favicon / GitHub avatar as a data URL, else the git host.
  z.object({
    id: z.string(),
    method: z.literal('workspace.icon'),
    params: z.object({ workspaceId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.create'),
    params: z.object({
      workspaceId: z.string(),
      name: z.string(),
      mode: ProjectModeSchema,
      /** branch the worktree targets: adopted when it exists, created when
       *  it doesn't; omitted = auto tc/<slug> */
      branch: z.string().optional(),
      /** where a new branch forks from (a ref like origin/main); default: workspace HEAD */
      baseRef: z.string().optional()
    })
  }),
  z.object({ id: z.string(), method: z.literal('project.list') }),
  z.object({
    id: z.string(),
    method: z.literal('project.rename'),
    params: z.object({ projectId: z.string(), name: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.setAccounts'),
    params: z.object({ projectId: z.string(), pins: AccountPinsSchema })
  }),
  // Where a linked project's new threads start (defaults.ts StartOnSchema); null follows Thread defaults.
  z.object({
    id: z.string(),
    method: z.literal('project.setStartOn'),
    params: z.object({ projectId: z.string(), startOn: StartOnSchema.nullable() })
  }),
  // The workspace's name alone: its folder and path stay (sessions.ts renameWorkspace).
  z.object({
    id: z.string(),
    method: z.literal('workspace.rename'),
    params: z.object({ workspaceId: z.string(), name: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('workspace.setAccounts'),
    params: z.object({ workspaceId: z.string(), pins: AccountPinsSchema })
  }),
  // Project preambles (projectPreamble.ts): the project's own text, or
  // the workspace default its projects without one fall back to.
  z.object({
    id: z.string(),
    method: z.literal('project.setPreamble'),
    params: z.object({ projectId: z.string(), preamble: z.string().nullable(), enabled: z.boolean() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('workspace.setPreamble'),
    params: z.object({ workspaceId: z.string(), preamble: z.string().nullable(), enabled: z.boolean() })
  }),
  // One project across hosts (shared/projectLinks.ts, CLAUDE.md "One
  // project across hosts"): the linker on the peer holder stamps this
  // host's rows with the ids their copies share; a cross-host start (or a
  // picker) finds or creates this host's copy of a linked project; a
  // linked project's settings are one bundle on its home (the box).
  z.object({ id: z.string(), method: z.literal('catalog.link'), params: CatalogLinkArgsSchema }),
  /** → EnsureLinkedResult (wireSchemas.ts) */
  z.object({ id: z.string(), method: z.literal('project.ensureLinked'), params: EnsureLinkedArgsSchema }),
  /** → CloneAllResult (wireSchemas.ts): each linked project's copy found or cloned here, in turn (D3) */
  z.object({ id: z.string(), method: z.literal('project.cloneAll'), params: CloneAllArgsSchema }),
  /** → ProjectSettingsBundle */
  z.object({ id: z.string(), method: z.literal('project.settings.get'), params: z.object({ projectId: z.string() }) }),
  z.object({
    id: z.string(),
    method: z.literal('project.settings.set'),
    params: z.object({ projectId: z.string(), bundle: ProjectSettingsBundleSchema })
  }),
  // Read marks (CLAUDE.md "Read and unread: the host's mark"): the person saw
  // these threads up to `at` (the updatedAt they saw; absent = as each stands),
  // or wants them unread again. One call carries a client's coalesced marks.
  z.object({
    id: z.string(),
    method: z.literal('session.markRead'),
    params: z.object({
      items: z.array(z.object({
        sessionId: z.string(),
        at: z.number().int().nonnegative().optional(),
        unreadVersion: z.number().int().safe().nonnegative().optional()
      })).max(5000)
    })
  }),
  // → null: he opened a server beside a thread (servers/used.ts): the thread's row keeps it, and a job's thread has its tab
  z.object({ id: z.string(), method: z.literal('session.server'), params: z.object({ sessionId: z.string(), serverId: z.string().min(1).max(64), title: z.string().trim().min(1).max(80) }) }),
  z.object({
    id: z.string(),
    method: z.literal('session.markUnread'),
    params: z.object({ sessionIds: z.array(z.string()).max(5000) })
  }),
  // He clears a Needs you by hand (needEnds.ts `needCleared`): each thread's own need at the status
  // he saw and the held sends he saw, hidden and never performed; `undo` takes the same marks back.
  // His press alone (server/needClear.ts): no thread, tool or computer clears one.
  z.object({
    id: z.string(),
    method: z.literal('session.clearNeed'),
    params: z.object({
      items: z.array(z.object({
        sessionId: z.string(),
        own: SessionStatusSchema.optional(),
        sends: z.array(z.string().max(200)).max(200).optional()
      })).max(500),
      undo: z.boolean().optional()
    })
  }),
  // A master thread (CLAUDE.md "Master threads"): pin a root thread as one, or unpin it. Many per project.
  z.object({
    id: z.string(),
    method: z.literal('session.setMaster'),
    params: z.object({ sessionId: z.string(), master: z.boolean() })
  }),
  // "New master from this…": the sheet's suggestion (SuccessorPlan); the start is `session.create { successor }`.
  z.object({
    id: z.string(),
    method: z.literal('session.successorPlan'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.setBranch'),
    params: z.object({
      projectId: z.string(),
      /** existing name switches the checkout; a new one is created from baseRef */
      branch: z.string(),
      baseRef: z.string().optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.archive'),
    params: z.object({
      projectId: z.string(),
      archived: z.boolean(),
      cleanup: ProjectCleanupSchema.optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.delete'),
    params: z.object({ projectId: z.string(), cleanup: ProjectCleanupSchema.optional() })
  }),
  // Changed files in the project's working tree (git-derived).
  z.object({
    id: z.string(),
    method: z.literal('project.changes'),
    params: z.object({ projectId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.diff'),
    params: z.object({ projectId: z.string(), path: z.string() })
  }),
  // All file paths in a project's working tree (@-mention autocomplete).
  z.object({
    id: z.string(),
    method: z.literal('project.files'),
    params: z.object({ projectId: z.string() })
  }),
  // Read a file the app owns or a project contains (plan documents).
  z.object({
    id: z.string(),
    method: z.literal('file.read'),
    params: z.object({ path: z.string() })
  }),
  // ── file service (docs/PLAN-3.md M11) — project-scoped, cwd-jailed ──
  z.object({
    id: z.string(),
    method: z.literal('fs.list'),
    params: z.object({ projectId: z.string(), dir: z.string().default('') })
  }),
  z.object({
    id: z.string(),
    method: z.literal('fs.read'),
    params: z.object({ projectId: z.string(), path: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('fs.write'),
    params: z.object({ projectId: z.string(), path: z.string(), content: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('fs.create'),
    params: z.object({ projectId: z.string(), path: z.string(), kind: z.enum(['file', 'dir']) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('fs.rename'),
    params: z.object({ projectId: z.string(), path: z.string(), to: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('fs.delete'),
    params: z.object({ projectId: z.string(), path: z.string() })
  }),
  // Per-connection watcher subscription; events arrive as file-event pushes.
  z.object({
    id: z.string(),
    method: z.literal('fs.watch'),
    params: z.object({ projectId: z.string(), subscribe: z.boolean() })
  }),
  // ── git flow (docs/PLAN-3.md M12) — always `git -C <project cwd>` ───
  z.object({
    id: z.string(),
    method: z.literal('project.commit'),
    params: z.object({
      projectId: z.string(),
      message: z.string().min(1),
      /** commit only these paths; omitted = everything changed */
      paths: z.array(z.string()).optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.push'),
    params: z.object({ projectId: z.string(), targetBranch: z.string().optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.log'),
    params: z.object({ projectId: z.string(), limit: z.number().default(20) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('project.branches'),
    params: z.object({ workspaceId: z.string() })
  }),
  // `git show <ref>:<path>` — the diff surface's left (original) side;
  // ref defaults to HEAD, the Branch rail passes the merge base.
  z.object({
    id: z.string(),
    method: z.literal('project.show'),
    params: z.object({ projectId: z.string(), path: z.string(), ref: z.string().optional() })
  }),
  // ── branch compare / merge (Branch rail) ─────────────────────────────
  // No target → the server's default (origin/HEAD, main, master, …); the
  // result names the target it used, or is null when no other branch qualifies.
  z.object({
    id: z.string(),
    method: z.literal('project.compare'),
    params: z.object({ projectId: z.string(), target: z.string().optional() })
  }),
  // Bring the target's commits into this checkout (merge or rebase).
  // Conflicts abort and come back as { ok: false, conflicts }.
  z.object({
    id: z.string(),
    method: z.literal('project.mergeFrom'),
    params: z.object({
      projectId: z.string(),
      target: z.string(),
      mode: z.enum(['merge', 'rebase']).default('merge')
    })
  }),
  // Land this branch on a local target: in the checkout holding it when
  // one exists (and is clean), else via merge-tree without any checkout.
  z.object({
    id: z.string(),
    method: z.literal('project.mergeInto'),
    params: z.object({ projectId: z.string(), target: z.string() })
  }),
  // ── build (Build rail) ───────────────────────────────────────────────
  // Config mirrors turnpass.*: workspace default, optional project override.
  z.object({
    id: z.string(),
    method: z.literal('build.get'),
    params: z.object({ workspaceId: z.string(), projectId: z.string().optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('build.set'),
    params: z.object({
      workspaceId: z.string(),
      projectId: z.string().optional(),
      config: BuildConfigSchema.nullable()
    })
  }),
  // What a project would run: override → workspace → detected → null.
  // `branch` points detection at that branch's checkout instead.
  z.object({
    id: z.string(),
    method: z.literal('build.effective'),
    params: z.object({ projectId: z.string(), branch: z.string().optional() })
  }),
  // Branches a project can build without switching its checkout.
  z.object({
    id: z.string(),
    method: z.literal('build.targets'),
    params: z.object({ projectId: z.string() })
  }),
  // The build branch vs origin: ahead/behind as last fetched, and whether
  // origin has moved since (ls-remote).
  z.object({
    id: z.string(),
    method: z.literal('build.remote'),
    params: z.object({ projectId: z.string(), branch: z.string().optional() })
  }),
  // Fetch origin/<branch> (progress arrives as `sync` pushes) and
  // fast-forward the local branch where it lives; resolves with the new
  // remote status.
  z.object({
    id: z.string(),
    method: z.literal('build.pull'),
    params: z.object({ projectId: z.string(), branch: z.string().optional() })
  }),
  // Detected defaults for a path (settings placeholders).
  z.object({
    id: z.string(),
    method: z.literal('build.detect'),
    params: z.object({ path: z.string() })
  }),
  // `branch` (default: the project's own) picks where the build runs — a
  // checkout holding it, else an app-managed detached build worktree.
  z.object({
    id: z.string(),
    method: z.literal('build.run'),
    params: z.object({ projectId: z.string(), branch: z.string().optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('build.cancel'),
    params: z.object({ projectId: z.string() })
  }),
  // Last run + buffered log lines, so a re-opened panel replays.
  z.object({
    id: z.string(),
    method: z.literal('build.status'),
    params: z.object({ projectId: z.string() })
  }),
  // Code Vision (docs/PLAN-4.md follow-up): last editor of a method range.
  z.object({
    id: z.string(),
    method: z.literal('project.blame'),
    params: z.object({
      projectId: z.string(),
      path: z.string(),
      startLine: z.number().int().positive(),
      endLine: z.number().int().positive()
    })
  }),
  // ── language servers (docs/PLAN-3.md M13) — lifecycle only; the LSP
  // protocol itself rides a dedicated /lsp/<serverId> WS path.
  z.object({
    id: z.string(),
    method: z.literal('lsp.ensure'),
    params: z.object({ projectId: z.string(), lang: z.enum(['java', 'web', 'idea']) })
  }),
  z.object({ id: z.string(), method: z.literal('lsp.status') }),
  // ── IntelliJ engine (docs/PLAN-4.md M15): EULA gate for intellij-server.
  z.object({ id: z.string(), method: z.literal('idea.eula') }),
  z.object({ id: z.string(), method: z.literal('idea.acceptEula') }),
  z.object({ id: z.string(), method: z.literal('idea.checkUpdate') }),
  // ── debugger (docs/PLAN-4.md M20): bridge a DAP TCP port into a WS tunnel.
  z.object({
    id: z.string(),
    method: z.literal('dap.connect'),
    params: z.object({ port: z.number().int().positive() })
  }),
  // ── AI ghost text (docs/PLAN-3.md M14) — fill-in-the-middle over the
  // user's existing Claude auth; the app holds no credentials.
  z.object({
    id: z.string(),
    method: z.literal('fim.complete'),
    params: z.object({
      projectId: z.string(),
      path: z.string(),
      prefix: z.string(),
      suffix: z.string()
    })
  }),
  // Orchestration rules: structured conduct bounds + routing table. Global
  // (workspaceId null) with whole-object per-workspace overrides.
  z.object({
    id: z.string(),
    method: z.literal('rules.get'),
    params: z.object({ workspaceId: z.string().nullable().default(null) })
  }),
  // Thread defaults (provider/model/reasoning/security for new threads):
  // global with whole-object per-workspace overrides, same as rules.*.
  z.object({
    id: z.string(),
    method: z.literal('defaults.get'),
    params: z.object({ workspaceId: z.string().nullable().default(null) })
  }),
  // Every scope's defaults in one ask: the global set (null) and each workspace named, keyed by id ('' for the global
  // set), each as defaults.get answers it. A window's catalog refresh asks this of a host whose hello lists
  // `defaults.list` (HOST_FEATURES) in place of one defaults.get a workspace.
  z.object({
    id: z.string(),
    method: z.literal('defaults.list'),
    params: z.object({ workspaceIds: z.array(z.string()).max(500) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('defaults.set'),
    params: z.object({
      workspaceId: z.string().nullable().default(null),
      defaults: ThreadDefaultsSchema.nullable()
    })
  }),
  // Plan settings (plans.ts): what happens when a plan is complete. Global
  // with whole-object per-project overrides. A global follower names its home.
  z.object({
    id: z.string(),
    method: z.literal('plans.get'),
    params: z.object({ projectId: z.string().nullable().default(null) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('plans.set'),
    params: z.object({
      projectId: z.string().nullable().default(null),
      settings: PlanSettingsSchema.nullable()
    })
  }),
  // Start the implementation thread from a finished plan: the one function
  // behind the auto-start, the plan view's button and the phone's sheet.
  z.object({
    id: z.string(),
    method: z.literal('plan.implement'),
    params: z.object({
      sessionId: z.string(),
      provider: providerEnum.optional(),
      model: z.string().optional(),
      reasoning: reasoningEnum.optional(),
      context1m: z.boolean().optional(),
      permission: PermissionPolicySchema.optional(),
      threadType: z.enum(['implementation', 'orchestration']).optional(),
      goal: z.string().optional(),
      threadRules: ThreadRulesSchema.optional()
    })
  }),
  // Completed-turn pass: actions the model runs after every settled turn
  // (verify / build / commit / push). The workspace holds the default; a
  // projectId targets that project's override instead (get: null =
  // inherits; set null: back to inheriting).
  z.object({
    id: z.string(),
    method: z.literal('turnpass.get'),
    params: z.object({ workspaceId: z.string(), projectId: z.string().optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('turnpass.set'),
    params: z.object({
      workspaceId: z.string(),
      projectId: z.string().optional(),
      pass: TurnPassSchema.nullable()
    })
  }),
  // Review before merge (shared/review.ts): global set, whole-object
  // per-project override; get answers the override, the global set and
  // the effective one so a dialog shows what a project inherits. A global follower names its home.
  z.object({
    id: z.string(),
    method: z.literal('review.get'),
    params: z.object({ projectId: z.string().nullable().default(null) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('review.set'),
    params: z.object({
      projectId: z.string().nullable().default(null),
      settings: ReviewSettingsSchema.nullable()
    })
  }),
  // His order of computers and the Mac releases run on (shared/hostOrder.ts): one global set homed on the box. get
  // also lists the computers he may order, which only the box knows, so a follower asks its home.
  z.object({
    id: z.string(),
    method: z.literal('hosts.get'),
    params: z.object({}).default({})
  }),
  z.object({
    id: z.string(),
    method: z.literal('hosts.set'),
    params: z.object({ settings: HostSettingsSchema.nullable() })
  }),
  // His playbook page (shared/playbook/page.ts; docs/agents/master-playbook.md): everywhere (workspaceId null) and per
  // workspace, homed on the box. get answers the page stored for the scope, whether the scope has one, and its home.
  // set and addLine are his own press alone (playbook/press.ts): his window, or a client key of his that may approve.
  z.object({
    id: z.string(),
    method: z.literal('playbook.get'),
    params: z.object({ workspaceId: z.string().nullable().default(null) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('playbook.set'),
    params: z.object({ workspaceId: z.string().nullable().default(null), page: PlaybookPageSchema.nullable() })
  }),
  // What past batches in a workspace did on this computer, as counted facts (playbook/facts.ts): by a master's thread
  // for a card beside the run plan's rows, or by the workspace's key (`code:<linkId>`, `job:<sector>`) for his page,
  // which has no thread. Counts and plain sentences; none under eight cases.
  z.object({
    id: z.string(),
    method: z.literal('playbook.facts'),
    params: z.object({ sessionId: z.string().optional(), workspaceKey: z.string().min(1).max(256).optional() })
  }),
  // The home computes the text and its evidence. A press names the preview it showed, never a proposed line.
  z.object({
    id: z.string(),
    method: z.literal('playbook.suggestions.list'),
    params: z.object({ workspaceId: z.string().min(1) }).strict()
  }),
  z.object({
    id: z.string(),
    method: z.literal('playbook.suggestions.accept'),
    params: z.object({ workspaceId: z.string().min(1), id: z.string().regex(/^[a-f0-9]{64}$/), reach: z.enum(['master', 'batch']).optional() }).strict()
  }),
  z.object({
    id: z.string(),
    method: z.literal('playbook.suggestions.dismiss'),
    params: z.object({ workspaceId: z.string().min(1), id: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
  }),
  // One line from a message of his: the text (his words, or a part of them), where it reaches, and the message it came from.
  z.object({
    id: z.string(),
    method: z.literal('playbook.addLine'),
    params: z.object({
      workspaceId: z.string().nullable().default(null),
      text: z.string().min(1).max(4000),
      reach: z.enum(['master', 'batch']).optional(),
      from: z.object({ sessionId: z.string(), seq: z.number().int(), at: z.number() }).optional()
    })
  }),
  // His kinds of review and which each kind of work gets (shared/reviewBook.ts): one book homed on the box. Only a
  // press of his saves it (server/reviews/recipes.ts).
  z.object({
    id: z.string(),
    method: z.literal('reviewRecipes.get'),
    params: z.object({}).default({})
  }),
  z.object({
    id: z.string(),
    method: z.literal('reviewRecipes.set'),
    params: z.object({ book: ReviewBookSchema.nullable() })
  }),
  // The person merges past a held review ("Merge anyway" on the card).
  z.object({
    id: z.string(),
    method: z.literal('review.override'),
    params: z.object({ sessionId: z.string(), runId: z.string() })
  }),
  // The codex bridge's merge_branch and report_findings (apptools.ts).
  z.object({
    id: z.string(),
    method: z.literal('app.mergeBranch'),
    params: z.object({
      sessionId: z.string(),
      repo: z.string().min(1).optional(),
      branch: z.string().optional(),
      push: z.boolean().optional(),
      cancel: z.boolean().optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.reportFindings'),
    params: ReportFindingsSchema.extend({ sessionId: z.string() })
  }),
  // The codex bridge's batch_gate (batch.ts): the master's gate once, then the release.
  z.object({
    id: z.string(),
    method: z.literal('app.batchGate'),
    params: z.object({ sessionId: z.string(), notes: z.string().optional(), release: z.boolean().optional() })
  }),
  // The codex bridge's deploy_watch (batch.ts): a report to the master when the box's deploy ends.
  z.object({
    id: z.string(),
    method: z.literal('app.deployWatch'),
    params: z.object({ sessionId: z.string() })
  }),
  // The codex bridge's batch_rules (batch.ts): read the rules, or set some of them.
  z.object({
    id: z.string(),
    method: z.literal('app.batchRules'),
    params: z.object({ sessionId: z.string(), rules: BatchRulesSchema.partial().extend({ standing: StandingPatchSchema.optional(), startAgainAfter: BatchRulesSchema.shape.startAgainAfter.unwrap().nullable().optional() }).optional() })
  }),
  // The codex bridge's adopt_thread (batch.ts): an existing root thread joins the master's batch.
  z.object({
    id: z.string(),
    method: z.literal('app.adoptThread'),
    params: z.object({ sessionId: z.string(), threadId: z.string() })
  }),
  // The codex bridge's move_thread (batch.ts): the master moves a thread of its batch to another computer (lane N5).
  z.object({
    id: z.string(),
    method: z.literal('app.moveThread'),
    params: z.object({ sessionId: z.string(), threadId: z.string().max(400), to: z.string().max(200), endJobs: z.boolean().optional() })
  }),
  // The codex bridge's archive_threads (batch.ts): the master archives threads of its batch.
  z.object({
    id: z.string(),
    method: z.literal('app.archiveThreads'),
    params: z.object({ sessionId: z.string(), which: z.enum(['done', 'all']).optional(), threadIds: z.array(z.string()).max(100).optional() })
  }),
  // The codex bridge's restart_elsewhere (batch.ts, startAgain.ts): a far thread started again on another computer.
  z.object({
    id: z.string(),
    method: z.literal('app.restartElsewhere'),
    params: z.object({ sessionId: z.string(), threadId: z.string().max(300), environmentId: z.string().max(200).optional() })
  }),
  // The bridge's playbook (orchestration.ts playbookFor): one chapter of the master's playbook, read-only.
  z.object({
    id: z.string(),
    method: z.literal('app.playbook'),
    params: z.object({ sessionId: z.string(), chapter: z.string().max(200).optional() })
  }),
  // The codex bridge's needs_you (batch.ts): the master raises, clears or lists what only he can do.
  z.object({
    id: z.string(),
    method: z.literal('app.needsYou'),
    params: z.object({
      sessionId: z.string(),
      title: z.string().max(200).optional(),
      detail: z.string().max(2_000).optional(),
      expiresInMinutes: z.number().positive().max(10_080).optional(),
      check: z.string().min(1).max(1024).optional(),
      clear: z.string().optional()
    })
  }),
  // The codex and muse bridge's add-on and skill tools (addons.ts, skills.ts):
  // the tool's arguments with the bridge's sessionId. The registry core and
  // the skills store core answer them; until then the switch's unknown method.
  z.object({ id: z.string(), method: z.literal('app.addonList'), params: z.object({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.addonAdd'), params: AddonAddArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.addonRemove'), params: AddonRemoveArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.addonFind'), params: AddonFindArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.addonCall'), params: AddonCallArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.addonSignIn'), params: AddonSignInToolArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.addonKey'), params: AddonKeyArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.addonEdit'), params: AddonEditArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.addonRecipe'), params: AddonRecipeArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.skillList'), params: z.object({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.skillWrite'), params: SkillWriteArgsSchema.extend({ sessionId: z.string() }) }),
  z.object({ id: z.string(), method: z.literal('app.skillRemove'), params: SkillRemoveArgsSchema.extend({ sessionId: z.string() }) }),
  // Appshots (M10): global capture settings, one settings-table row.
  z.object({
    id: z.string(),
    method: z.literal('appshots.get'),
    params: z.object({})
  }),
  z.object({
    id: z.string(),
    method: z.literal('appshots.set'),
    params: z.object({ settings: AppshotSettingsSchema })
  }),
  z.object({
    id: z.string(),
    method: z.literal('rules.set'),
    // rules null clears the scope (global → defaults, override → gone).
    params: z.object({
      workspaceId: z.string().nullable().default(null),
      rules: OrchestrationRulesSchema.nullable()
    })
  }),
  // Slash commands the provider's harness understands in this cwd
  // (Claude skills/commands, codex prompts, cursor commands).
  z.object({
    id: z.string(),
    method: z.literal('commands.list'),
    params: z.object({ provider: providerEnum, cwd: z.string() })
  }),
  // Persist pasted bytes (screenshots) so they have a path like any file.
  z.object({
    id: z.string(),
    method: z.literal('attachment.save'),
    params: z.object({ name: z.string(), dataBase64: z.string() })
  }),
  // Data URL for an attachment/image (transcript thumbnails).
  z.object({
    id: z.string(),
    method: z.literal('attachment.read'),
    params: z.object({ path: z.string() })
  }),
  z.object({ id: z.string(), method: z.literal('session.create'), params: CreateSessionParams }),
  // Unarchived sessions by default; `archived: true` lists the archived ones,
  // `scope: 'work'` Work's threads alone (the Work column's archived list).
  // A remote connection gets one page (`SessionPage` in wire.ts) and walks
  // the rest with `cursor`; a local one gets the whole array, as before.
  // `ids` (a host that says `list.ids`): these threads, each with its tree and
  // the masters above, archived or not, and nothing for one no list names; the
  // other narrowings are not read then, and every connection gets it in pages.
  z.object({
    id: z.string(),
    method: z.literal('session.list'),
    params: z
      .object({
        archived: z.boolean().optional(),
        projectId: z.string().optional(),
        scope: z.literal('work').optional(),
        ids: z.array(z.string()).max(LIST_IDS_MAX).optional(),
        cursor: z.string().optional()
      })
      .optional()
  }),
  // What the session list did since `afterSeq` of `generation` (the
  // server's listChanges.ts): the metas that changed and the ids that
  // left, or `reset` when the log cannot say, and the client lists whole.
  // `afterSeq: 0` with no generation asks for the head alone.
  z.object({
    id: z.string(),
    method: z.literal('session.changes'),
    params: z.object({ afterSeq: z.number().int().nonnegative(), generation: z.string().optional() })
  }),
  // One renderer-measured stall line for <userData>/logs/stalls.log.
  z.object({ id: z.string(), method: z.literal('stall.report'), params: z.object({ line: z.string() }) }),
  z.object({
    id: z.string(),
    method: z.literal('session.events'),
    // `tail`: only the last N user turns (the renderer paints those first and
    // asks for the rest with `beforeSeq`); a shorter log comes back whole.
    params: z.object({
      sessionId: z.string(),
      afterSeq: z.number().int().default(0),
      // The time (`ts`) of the row the reader holds at `afterSeq`. A host that lost rows in a crash gives their seqs
      // again: with this a resume from such a cursor starts over (`reset`) instead of skipping the new rows. An older
      // host ignores it; without it the host still resets a cursor past its log.
      afterTs: z.number().int().optional(),
      beforeSeq: z.number().int().optional(),
      tail: z.number().int().positive().optional(),
      // At most this many rows from afterSeq on: the renderer walks a long
      // head in slices so no one call reads a 40k-row log in one go.
      limit: z.number().int().positive().optional(),
      // Subscribe this socket first, in the same request: a cold open over
      // a remote link costs one round trip instead of two. The page says
      // `subscribed: true`; an older host ignores the flag.
      subscribe: z.boolean().optional(),
      // The thread is on screen in the asking window (its pane, or a press
      // whose pane is mounting): the host serves the ask on its interactive
      // lane (lane.ts). It changes a lane, never a right; an older host
      // ignores it.
      shown: z.boolean().optional()
    })
  }),
  // One persisted row whole, bodies and all: what a remote connection asks
  // for when a row it holds with an OmittedBody opens (wire.ts).
  z.object({
    id: z.string(),
    method: z.literal('session.rowBody'),
    params: z.object({ sessionId: z.string(), seq: z.number().int().positive() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.send'),
    // Model/reasoning ride along per message; a change restarts the harness
    // with resume, so a thread has no fixed model. A provider change goes
    // further: native resume can't cross harnesses, so the registry starts a
    // fresh native session seeded with a transcript handoff.
    params: z.object({
      quietAway: z.boolean().optional(),
      sessionId: z.string(),
      text: z.string(),
      provider: providerEnum.optional(),
      model: z.string().optional(),
      reasoning: reasoningEnum.optional(),
      attachments: z.array(AttachmentSchema).optional(),
      /** this send starts a new pass (the board's pass button) */
      newPass: z.boolean().optional(),
      /** sent as a question (the composer's Ask): the harness answers and changes nothing */
      ask: z.boolean().optional()
    })
  }),
  // "Send to thread…" and "Report to Docket": one message of another thread
  // put into this one as the person's own (src/main/server/forward.ts).
  // Asked of the RECEIVING thread's host. `from` names the message: a thread
  // of that host by its row (`seq`), one on another host with its words,
  // title, writer and scope carried by the caller.
  z.object({
    id: z.string(),
    method: z.literal('session.forward'),
    params: z.object({
      sessionId: z.string(),
      /** his own line; may be empty */
      words: z.string().max(FORWARD_WORDS_MAX),
      from: z.object({
        sessionId: z.string(),
        seq: z.number().int().positive().optional(),
        environmentId: z.string().optional(),
        text: z.string().optional(),
        title: z.string().optional(),
        wrote: z.enum(['person', 'thread']).optional(),
        work: z.boolean().optional(),
        /** the row's own forward mark, carried with its words from another computer: false says text of his shaped like a forward is his words */
        forward: z.boolean().optional()
      }),
      /** "Report to Docket": the message and its thread go as a report */
      report: z.boolean().optional()
    })
  }),
  // Send to thread's picker: which files of a message of a thread on this host would stay behind if it went to
  // `sessionId`, by the host's own read rule (forward.ts forwardFilesLeft). Answers ForwardFilesLeft.
  z.object({
    id: z.string(),
    method: z.literal('session.forwardFiles'),
    params: z.object({ sessionId: z.string(), from: z.object({ sessionId: z.string(), seq: z.number().int().positive() }) })
  }),
  // Also send to: his message copied to a master he picked, delivered as its composer would (forward.ts
  // deliverToMaster). The host takes it only while the thread is still an unarchived master.
  z.object({
    id: z.string(),
    method: z.literal('session.alsoSend'),
    params: z.object({ sessionId: z.string(), text: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.interrupt'),
    // The visible root's whole run by default (the strip's Stop); `subtree`
    // stops this thread and what it started, never its parent (a menu's Stop
    // on a subagent).
    params: z.object({ sessionId: z.string(), subtree: z.boolean().optional() })
  }),
  // The composer of an idle thread gained focus: open the upstream socket its
  // next turn will ride (one per account per minute). Answers whether it was
  // asked (false: the thread is mid-turn and already holds one). `boot` (the
  // person's pointer or keystroke in the composer) boots a thread whose
  // harness is down, within the host's bounds (sessions.ts focusBoot). A
  // `draft` (an unsent new thread, no session yet) opens the socket the
  // router would pick for a fresh thread of that project and model.
  z.object({
    id: z.string(),
    method: z.literal('session.preconnect'),
    params: z.union([
      z.object({ sessionId: z.string(), boot: z.boolean().optional() }),
      z.object({ draft: z.object({ provider: z.string(), model: z.string(), projectId: z.string() }) })
    ])
  }),
  // The thread this socket's window shows in its focused pane, or null when
  // the window loses focus (src/main/server/focus.ts): its requests and
  // pushes go first on this host. One per connection; a closed socket drops it.
  z.object({
    id: z.string(),
    method: z.literal('request.cancel'),
    // A bulk read this same socket sent and no longer wants (a newer query
    // replaced it): the host's lane drops it while it waits, or tells a running
    // search to stop, and its answer is never sent. Any other id is refused
    // (src/main/server/lane.ts). An older host answers a bad request, which the
    // window ignores.
    params: z.object({ id: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.focus'),
    // `shown`: the thread the window's focused pane displays, whatever the
    // window's focus or the person's attention; only the push coalescer
    // reads it (index.ts). An older host ignores it.
    // `zone`: the desktop's timezone (an IANA name), so a time the host writes into text for an agent
    // or a notice is his (src/main/server/zone.ts). Said by the desktop alone; an older host ignores it.
    params: z.object({ sessionId: z.string().nullable(), shown: z.string().nullable().optional(), zone: z.string().max(64).optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.pause'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.resume'),
    params: z.object({ sessionId: z.string() })
  }),
  // Start one queued thread now, past the host's cap and its `after`
  // (the strip's Start now; scheduler.ts).
  z.object({
    id: z.string(),
    method: z.literal('session.start'),
    params: z.object({ sessionId: z.string() })
  }),
  // A proof's seam (local; isolated instances only, TEMP_CODE_E2E_STATUS=1):
  // set a thread's status without a harness, so a pause has something to
  // pause and a batch something done (scripts/e2e-cross-host-threads.ts).
  z.object({
    id: z.string(),
    method: z.literal('session.markStatus'),
    params: z.object({ sessionId: z.string(), status: z.enum(['running', 'idle', 'done']) })
  }),
  // A proof's seam (local; isolated instances only, TEMP_CODE_E2E_STATUS=1): a
  // shell call and its output as the thread's own rows, so the host's watchers
  // (the ledger, a dev server's port) see a command no harness ran
  // (scripts/e2e-port-forward.ts).
  z.object({
    id: z.string(),
    method: z.literal('session.proofShellCall'),
    params: z.object({ sessionId: z.string(), callId: z.string(), command: z.string(), output: z.string() })
  }),
  z.object({ id: z.string(), method: z.literal('session.continueAllErrors') }),
  z.object({ id: z.string(), method: z.literal('session.pauseAllRunning') }),
  z.object({ id: z.string(), method: z.literal('session.resumeAllPaused') }),
  /** One action over many threads, four at a time, each id answered:
   *  the rail's Pause all, Resume all, Stop all and Archive done. A
   *  subagent's id acts on its root. `cleanup` is dead: an older client
   *  still sends it and the host ignores it — a batch archive never
   *  deletes anything (I R15); a thread's resources are removed only from
   *  its Resources, by name (`resources.remove` with ids).
   *  `continueLimit` and `continueAsFallback` are the limits strip's two
   *  presses (src/shared/limitStrip.ts): of the ids given, the threads
   *  stopped on a usage limit go on, as they are or as Opus 5.6. */
  z.object({
    id: z.string(),
    method: z.literal('session.batch'),
    params: z.object({
      /** `unqueue` is the half of a Stop he confirmed as "remove from the queue": each thread leaves the queue
       *  only while it is still queued with no start in flight; one that has started is left running and
       *  answered in `failed` (`QUEUE_LEFT_BEHIND`). An action of its own, not a field on `stop`, so a host or
       *  relay from before it refuses the request where it would have dropped a field and stopped the turn. */
      action: z.enum(['pause', 'resume', 'stop', 'unqueue', 'archive', 'continueLimit', 'continueAsFallback']),
      ids: z.array(z.string()),
      /** Ignored since round 15: kept in the schema so an older client's request still archives (plain). */
      cleanup: z.boolean().optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.subscribe'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.unsubscribe'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.rename'),
    params: z.object({ sessionId: z.string(), title: z.string().min(1).max(120) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.setThreadRules'),
    params: z.object({ sessionId: z.string(), threadRules: ThreadRulesSchema.nullable() })
  }),
  // A thread's working notes (src/main/server/threadNotes.ts): the file
  // beside its attachments, mirrored in the database. `get` answers a
  // ThreadNotesDoc; `set` is the person's whole-text edit from the panel.
  z.object({
    id: z.string(),
    method: z.literal('session.notes.get'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.notes.set'),
    params: z.object({ sessionId: z.string(), text: z.string().max(NOTES_MAX_CHARS) })
  }),
  // The codex bridge's update_notes (scripts/app-mcp-bridge.mjs): one
  // section replaced or appended, same as the claude tool.
  z.object({
    id: z.string(),
    method: z.literal('app.updateNotes'),
    params: z.object({
      sessionId: z.string(),
      section: z.string().min(1).max(80),
      mode: z.enum(['replace', 'append']).optional(),
      content: z.string().max(NOTES_MAX_CHARS)
    })
  }),
  // The codex bridge's post_status (scripts/app-mcp-bridge.mjs): the caller's status, posted as a thing happens.
  z.object({
    id: z.string(),
    method: z.literal('app.postStatus'),
    params: z.object({ sessionId: z.string(), status: z.string(), summary: z.string().optional() })
  }),
  // The bridge's ask_user_question (scripts/app-mcp-bridge.mjs ASK_TOOLS): a question card for a harness with no ask of
  // its own, answered when he answers (apptools.ts appAskUser); `call` is the bridge's MCP id, which app.askCancel names.
  z.object({
    id: z.string(),
    method: z.literal('app.askUser'),
    params: z.object({ sessionId: z.string(), call: z.union([z.string(), z.number()]), questions: z.unknown() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.askCancel'),
    params: z.object({ sessionId: z.string(), call: z.union([z.string(), z.number()]) })
  }),
  // The codex bridge's note_decision (scripts/app-mcp-bridge.mjs): one away row on the caller.
  z.object({
    id: z.string(),
    method: z.literal('app.noteDecision'),
    params: z.object({ sessionId: z.string(), decision: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.archive'),
    // removeResources is ignored. Only an explicit resources.remove may remove anything.
    params: z.object({
      sessionId: z.string(), archived: z.boolean(), removeResources: z.boolean().optional(),
      report: z.boolean().optional(), confirmBatch: z.string().max(64).optional(), dormantExclude: z.array(z.string()).optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.delete'),
    params: z.object({ sessionId: z.string() })
  }),
  // Drop the live handle (if any) and reset an errored session to idle;
  // the next send lazily starts a fresh harness that resumes via nativeId.
  z.object({
    id: z.string(),
    method: z.literal('session.restart'),
    params: z.object({ sessionId: z.string() })
  }),
  // The failure card's "Route automatically": re-pick the thread's account
  // fresh (a dead one is out of routing) and respawn there on the next send.
  // With `account`, his pick of an Antigravity thread's Google account on its
  // host instead (docs/agents/antigravity.md "Holding and switching"). Answers { account, moved }.
  z.object({
    id: z.string(),
    method: z.literal('session.reroute'),
    params: z.object({ sessionId: z.string(), account: z.string().min(1).optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.continue'),
    // With a model, every restarted thread in the tree switches to it first.
    params: z.object({
      sessionId: z.string(),
      provider: providerEnum.optional(),
      model: z.string().optional(),
      reasoning: reasoningEnum.optional(),
      /** Compact the conversation first (the failure card's Compact and retry). */
      compact: z.boolean().optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.approve'),
    params: z.object({ sessionId: z.string(), requestId: z.string(), allow: z.boolean() })
  }),
  // Message queue: messages composed while a turn runs wait in a
  // per-session FIFO and auto-send as turns settle. Steer sends into the
  // live turn instead (providers that can't steer front-queue).
  z.object({
    id: z.string(),
    method: z.literal('queue.list'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('queue.add'),
    params: z.object({
      quietAway: z.boolean().optional(),
      sessionId: z.string(),
      text: z.string().min(1),
      provider: providerEnum.optional(),
      model: z.string().optional(),
      reasoning: reasoningEnum.optional(),
      attachments: z.array(AttachmentSchema).optional(),
      /** Into the live turn now (the composer's Steer); the answer says `steered` when it went. */
      steer: z.boolean().optional(),
      /** Sent as a question (the composer's Ask): the harness answers and changes nothing. */
      ask: z.boolean().optional(),
      /** A board's order (Run again, End review and land), never an answer: refused while the master waits on a
       *  question (`ORDER_WAITS_ON_QUESTION`), and never taken as one later from the queue. An older host ignores it. */
      order: z.boolean().optional(),
      /** An order's own id, made by the client at the press: the host writes it on the user row and the master's
       *  account carries it on the order's entry (`TimelineEntry.orderId`), so a client whose answer was lost knows the
       *  order by it, never by its words. Ignored without `order`; an older host drops it. */
      orderId: z.string().min(1).max(64).optional()
    })
  }),
  // /compact first in the queue, ahead of what waits there, in one step (the composer's Queue compact). A method of
  // its own, so a host that does not know it refuses it rather than queuing the compact last.
  z.object({
    id: z.string(),
    method: z.literal('queue.compactNext'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('queue.remove'),
    params: z.object({ sessionId: z.string(), messageId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('queue.update'),
    // Text and the per-message run settings edit independently; null clears
    // a setting so the message follows the thread again.
    params: z.object({
      sessionId: z.string(),
      messageId: z.string(),
      text: z.string().min(1).optional(),
      provider: providerEnum.nullable().optional(),
      model: z.string().nullable().optional(),
      reasoning: reasoningEnum.nullable().optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('queue.reorder'),
    params: z.object({ sessionId: z.string(), order: z.array(z.string()) })
  }),
  // Send a queued message NOW, into the running turn where the provider
  // supports it; otherwise it jumps to the front of the queue.
  z.object({
    id: z.string(),
    method: z.literal('queue.steer'),
    params: z.object({ sessionId: z.string(), messageId: z.string() })
  }),
  // Answer a pending question-request; answers[i] = chosen labels (or typed
  // text) for questions[i], null = dismissed.
  z.object({
    id: z.string(),
    method: z.literal('session.answer'),
    params: z.object({
      sessionId: z.string(),
      requestId: z.string(),
      answers: z.array(z.array(z.string())).nullable()
    })
  }),
  // Change the approval policy mid-thread; the harness restarts with resume
  // on the next send, same as a model change.
  z.object({
    id: z.string(),
    method: z.literal('session.permission'),
    params: z.object({ sessionId: z.string(), permission: PermissionPolicySchema })
  }),
  // Session tuning: fast mode / 1M context / model. Harness restarts with
  // resume on the next send. A model of another provider is ignored here
  // (send() switches the harness); the same provider's model lands at once.
  z.object({
    id: z.string(),
    method: z.literal('session.tune'),
    params: z.object({
      sessionId: z.string(),
      fast: z.boolean().optional(),
      ultrafast: z.boolean().optional(),
      context1m: z.boolean().optional(),
      model: z.string().min(1).optional()
    })
  }),
  // Change the thread's type mid-conversation. The harness restarts with
  // resume on the next send, which also carries the new type's instructions.
  z.object({
    id: z.string(),
    method: z.literal('session.retype'),
    params: z.object({ sessionId: z.string(), threadType: ThreadTypeSchema })
  }),
  // Goal (claude /goal, codex thread goals): a finish condition the agent
  // works toward until the harness confirms it is met. The fold onto
  // SessionMeta.goal comes only from harness-confirmed goal events.
  z.object({
    id: z.string(),
    method: z.literal('session.setGoal'),
    params: z.object({ sessionId: z.string(), condition: z.string().min(1) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('session.clearGoal'),
    params: z.object({ sessionId: z.string() })
  }),
  // Compact the conversation in place (claude /compact, codex
  // thread/compact/start); progress arrives as compaction events.
  z.object({
    id: z.string(),
    method: z.literal('session.compact'),
    params: z.object({ sessionId: z.string() })
  }),
  // Kill the background tasks a watching thread waits on: every watching
  // member of the tree drops its harness and settles idle. Running turns
  // are left alone.
  z.object({
    id: z.string(),
    method: z.literal('session.killBackground'),
    params: z.object({ sessionId: z.string() })
  }),
  // Stop one live background task (SessionMeta.background.tasks[].id) of a
  // thread with a live harness; the task's settle arrives as usual.
  z.object({
    id: z.string(),
    method: z.literal('session.stopTask'),
    params: z.object({ sessionId: z.string(), taskId: z.string() })
  }),
  // → TaskLog: one running item's output from `from` on (taskLog.ts): a log
  // its command names (`source`), else the file the CLI writes it to, the
  // host's keep of what the call streams, or the call's output in the transcript.
  z.object({
    id: z.string(),
    method: z.literal('session.taskLog'),
    params: z.object({
      sessionId: z.string(),
      taskId: z.string(),
      from: z.number().int().min(0).optional(),
      /** Which of the item's sources to read (an index into `BackgroundTask.sources`); absent reads its own output. */
      source: z.number().int().min(0).optional(),
      /** Read the source the host itself opens first (the item's `opens`), whatever `source` says: for a reader
       *  with no list to choose from, a transcript's record of a task that ended. Sent with `source: 0`, which is
       *  what a host from before this field reads. */
      first: z.boolean().optional()
    })
  }),
  // Live context-window usage breakdown (claude: the /context data);
  // null when the provider has no live handle or no accounting; `{ failed: true }`
  // when the harness was asked and its read failed (a host from before it answers null).
  z.object({
    id: z.string(),
    method: z.literal('session.context'),
    params: z.object({ sessionId: z.string() })
  }),
  // App tools over WS (docs/PLAN-2.md M10): what the in-process claude
  // toolset does, reachable by the codex stdio bridge. sessionId is the
  // calling thread — validated against the registry like any other method.
  z.object({
    id: z.string(),
    method: z.literal('app.listThreads'),
    params: z.object({ sessionId: z.string(), allProjects: z.boolean().default(false), hosts: z.enum(['all']).optional(), query: z.string().max(500).optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.linksPropose'),
    params: ProposalArgs.extend({ sessionId: z.string() }).strip()
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.linkedWorkspaces'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.readThread'),
    params: z.object({ sessionId: z.string(), threadId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.htmlPreview'),
    params: z.object({
      sessionId: z.string(),
      parts: z.unknown().optional(),
      html: z.string().min(1).max(512_000).optional(),
      path: z.string().min(1).max(4096).optional(),
      width: z.number().int().min(240).max(1600).optional(),
      appearance: z.enum(['dark', 'light']).optional()
    })
  }),
  // The in-app browser for a bridge thread (browser/bridgeTools.ts): the token's own thread, never one an argument names.
  z.object({
    id: z.string(),
    method: z.literal('app.browserTools'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.browser'),
    params: z.object({ sessionId: z.string(), tool: z.string().max(40), args: z.record(z.string(), z.unknown()) })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.htmlRender'),
    params: z.object({
      sessionId: z.string(),
      parts: z.unknown().optional(),
      html: z.string().min(1).max(512_000).optional(),
      path: z.string().min(1).max(4096).optional(),
      title: z.string().min(1).max(200),
      height: z.number().int().min(80).max(2000).optional()
    })
  }),
  // What each kit part takes, or the free page's rules: a thread asks when it needs them.
  z.object({
    id: z.string(),
    method: z.literal('app.pageGuide'),
    params: z.object({ sessionId: z.string(), part: z.string().max(40).optional(), free: z.boolean().optional() })
  }),
  // A stored agent page by id, for the desktop showing a thread of another
  // host: the Mac's asset handler asks the thread's host over the peer link.
  z.object({
    id: z.string(),
    method: z.literal('page.read'),
    params: z.object({
      sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
      pageId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)
    })
  }),
  // A slice of a media file by its token (server/media.ts), for the desktop
  // showing a thread of another host: the Mac's asset handler streams the
  // bytes over the peer link in these ranges.
  z.object({
    id: z.string(),
    method: z.literal('media.read'),
    params: z.object({
      token: z.string().regex(/^[a-f0-9]{32}$/),
      offset: z.number().int().min(0),
      length: z.number().int().min(1).max(2 * 1024 * 1024)
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.citeSource'),
    params: z.object({
      sessionId: z.string(),
      url: z.string().min(1).max(2000),
      claim: z.string().min(1).max(300),
      title: z.string().max(300).optional()
    })
  }),
  // plan_complete over WS (the codex bridge): the planner says its plan is done.
  z.object({
    id: z.string(),
    method: z.literal('app.planComplete'),
    params: z.object({ sessionId: z.string(), title: z.string().optional(), summary: z.string().optional() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.startThread'),
    params: z.object({
      linkedTask: LinkedTaskSchema.optional(),
      sessionId: z.string(),
      threadType: ThreadTypeSchema,
      provider: providerEnum,
      model: z.string().optional(),
      reasoning: reasoningEnum.optional(),
      context1m: z.boolean().optional(),
      projectId: z.string().optional(),
      planPath: z.string().optional(),
      seedThreadIds: z.array(z.string()).optional(),
      firstMessage: z.string(),
      title: z.string().optional(),
      /** Start it on another host: `mac`, or an environment id (contract-crosshost.ts). */
      environmentId: z.string().optional(),
      /** What the host must have (placement.ts); with no environmentId, a Mac is picked. */
      needs: z.array(z.string()).optional(),
      /** A workspace across a link (docs/agents/workspace-links.md): a linked code workspace from a Work thread, a linked job from a code thread. */
      workspaceId: z.string().optional(),
      /** A master only: the sibling batch thread this one waits for. */
      after: z.string().optional(),
      /** Born pinned as a master (docs/agents/master-threads.md); this host only. */
      master: z.boolean().optional(),
      /** With master: a successor of this master, carrying its rules, steps, notes and folder (masterSuccessor.ts). */
      from: z.string().optional(),
      /** In a master's batch: the recipe row that picks the model when the call names none (standingRules.ts). */
      role: z.enum(RULE_ROLES).optional()
    })
  }),
  // Orchestration over WS — the codex bridge's spawn/supervise path. Same
  // ops the in-process claude toolset wraps; sessionId is the caller and
  // every agentId is validated to be that caller's own child.
  z.object({
    id: z.string(),
    method: z.literal('app.spawnAgent'),
    params: SpawnAgentSpecSchema.extend({
      sessionId: z.string(),
      // A batch: up to 16 entries, each its own task; top-level fields
      // are defaults. The op refuses an over-long or half-empty batch.
      agents: z.array(SpawnAgentSpecSchema).optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.sendToAgent'),
    params: z.object({ sessionId: z.string(), agentId: z.string(), message: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.checkAgent'),
    params: z.object({ sessionId: z.string(), agentId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.waitForAgent'),
    params: z.object({
      sessionId: z.string(),
      agentId: z.string().optional(),
      agentIds: z.array(z.string()).optional(),
      mode: z.enum(['any', 'all']).optional(),
      timeoutSeconds: z.number().optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.answerAgent'),
    params: z.object({
      sessionId: z.string(),
      agentId: z.string(),
      requestId: z.string(),
      answers: z.array(z.array(z.string())).optional(),
      /** An approval on another host (a `<host>:<id>` agent): true allows, false denies. */
      allow: z.boolean().optional()
    })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.interruptAgent'),
    params: z.object({ sessionId: z.string(), agentId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.listAgents'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.listHosts'),
    params: z.object({ sessionId: z.string() })
  }),
  z.object({
    id: z.string(),
    method: z.literal('app.listLimits'),
    params: z.object({ sessionId: z.string() })
  })
])
/** `ui`: a person's click (send, approve, answer, stop, pause, resume, start
 *  now, archive) that the host runs in its interactive lane (src/main/server/lane.ts).
 *  Rides beside `method` on the frame; the schema strips it, the socket reads it. */
export type RequestLane = 'ui'
export type ClientRequest = z.infer<typeof ClientRequestSchema> & { lane?: RequestLane }

/** The peer holding the shared copy, and whether it answers now. */
export type SettingsHome = { name: string; online: boolean }

/** What `review.get` answers: the override, global set, effective set, source and optional home. */
export type ReviewState = import('./review').ReviewScope & { home?: SettingsHome }

/** What `plans.get` answers: the effective settings, override flag and optional home. */
export type PlanState = import('./plans').PlanScope & { home?: SettingsHome }

/** A thread's notes as `session.notes.get` answers and the `notes` push carries. */
export interface ThreadNotesDoc {
  text: string
  /** When the text last changed; null when the thread has no notes yet. */
  updatedAt: number | null
  /** The notes.md on the thread's host, or null when it has no directory yet. */
  path: string | null
}

export interface LoopLag {
  meanMs: number
  maxMs: number
  ewmaMs: number
}

export interface InFlightRequest {
  method: string
  ageMs: number
}

/** session.taskLog: one running item's output from `from` on, and the offset to ask from next. */
export interface TaskLog {
  /** file: a file on the host (a log its command names, or the one the CLI writes the task to); live: the host's keep of
   *  what a running call streams; transcript: the starting call's output; none: nothing yet. */
  source: 'file' | 'live' | 'transcript' | 'none'
  data: string
  next: number
  /** When that source last grew (epoch ms): a file's last write, the keep's last piece. Absent for the transcript and none. */
  lastAt?: number
  /** A named log's file name (the last part of its path): a reader shows it, and `lastAt`, with the text, so bytes a
   *  later run wrote there read as that file at that time. Absent for the item's own output. */
  name?: string
  /** The item's own output was read in place of the source asked for (that log is not there or cannot be read): the
   *  reader shows it as "Output". */
  own?: boolean
  /** A file source's own identity: it changes when the path holds another file (a log removed and made again), and a
   *  reader that held an offset into the old one starts over. */
  file?: string
  /** A file source's mark of the bytes just before `next`, and of those just before `from` as they stand now: a
   *  `seam` that differs from the last read's `mark` says the file was written over in place since (and maybe grew
   *  past the old place), and a reader starts over from its tail. Absent where there is nothing before. */
  mark?: string
  seam?: string
}

export interface DoctorProfileResult {
  path: string
  bytes: number
  seconds: number
  samples: number
}

export interface DoctorReport {
  found: boolean
  path?: string
  version?: string
  error?: string
  /** an agent app's installer, newest version and how Docket updates it (drivers/binaries.ts) */
  update?: AgentAppUpdate
  /** running threads that started on a version other than the installed one, newest first (`withOlderThreads`) */
  olderThreads?: { version: string; count: number }[]
}

export interface GatewayTimings {
  n: number
  out: { n: number; p50: number; p95: number; max: number }
  byte: { n: number; p50: number; p95: number; max: number }
}

export type DoctorGetResult = Record<z.infer<typeof providerEnum>, DoctorReport> & {
  java: DoctorReport & {
    jdtls: boolean
    ideaServer?: { dist: boolean; accepted: boolean; build: string }
  }
  loop: LoopLag
  inFlight: InFlightRequest[]
  /** Where the gateway's byte path runs: its own utility process (that pid, respawned `restarts` times) or the host's main process. */
  gateway?: { mode: 'child' | 'in-process'; pid: number; restarts: number; port: number; timings?: GatewayTimings }
  /** Where helper children (git, gh, ps) fork from: the exec broker's process (that pid, respawned `restarts` times) or the host's main process. */
  execBroker?: { mode: 'child' | 'in-process'; pid: number; restarts: number }
  /** The add-on host's utility process (addons/addonHost.ts): its pid while one serves, how often it was respawned, and whether it is down after three exits in a minute. */
  addonHost?: { pid: number | null; restarts: number; down: boolean }
  /** Folder watches the host holds for file trees (treewatch.ts; one inotify watch each on Linux), its ceiling, and each tree's share. */
  watches?: { held: number; ceiling: number; roots: { root: string; held: number; partial: boolean }[] }
  /** Watches the kernel refused since boot (ENOSPC, EMFILE), each with what covers it instead (watchGuard.ts). */
  watchFailures?: { what: string; error: string; fallback: string; at: number }[]
  /** Windows: how folders on mapped drives are read (files/places/winDir.ts): in one go by the folder reader, or row by row and why. */
  folderReader?: { mode: 'one read' | 'row by row' | 'not started'; words: string; why?: string }
  /** scripts/app-mcp-bridge.mjs (apptools.ts `appBridgeDoctor`): without it no Codex, Muse or Antigravity thread reaches the app tools. */
  appBridge?: DoctorReport
  /** The Servers service (docs/agents/servers.md): whether it runs, its build and which code that is, and how many servers it holds a connection to. */
  servers?: { state: import('./contract-servers').ServersServiceState['state']; build: string | null; updateWaits: boolean; since: number | null; connections: number; words: string }
  /** The box's operator door (localCaller.ts `operatorState`): while open, every local socket presses as the owner; it closes itself 15 minutes after root made its file. */
  operatorDoor?: { state: 'open' | 'expired' | 'shut'; file: string; until?: string; since?: string }
  /** The move to Docket's names at this launch (src/main/dataMove.ts): the folder and database it runs on, what it changed, and what stays on the old names and why. */
  dataMove?: { userData: string; db: string; did: string[]; held: string[] }
  /** A copy made its own at this launch (src/main/freshMove.ts): where everything copied went, and the Keychain sign-ins left. The window opens the setup screen. */
  startFresh?: { aside: string; left: string[] }
  /** Which machine this host runs on, whether another registers under its id, and what it holds for its peers (remote/peerIdentity.ts). */
  identity?: import('./hardware').DoctorIdentity
}

export type ServerResponse =
  { id: string; ok: true; result: unknown } | { id: string; ok: false; error: string }

/** One waiting message in a session's queue. */
export interface QueuedMessage {
  id: string
  text: string
  ts: number
  provider?: string
  model?: string
  reasoning?: string
  attachments?: import('./events').Attachment[]
  /** The held-back boot's first message (a queued thread's): already on the
   *  transcript as the user row, so the composer's queue skips it. */
  stored?: boolean
  /** A steer that waits for the next turn (the harness could not take it
   *  mid-turn): the id its `steer` rows name, kept until it is sent. */
  steerId?: string
  /** Sent as a question (the composer's Ask). */
  ask?: boolean
  /** A forward (Send to thread…): its text is data, never a command, whatever its words lead with. */
  forward?: boolean
  /** A board order (Run again, End review and land, Ask for a status): never a card's answer, so Send now waits while
   *  the thread has an open question (sessions.ts `queueSteer`). */
  order?: boolean
}

/** queue.add's answer: the message waits in the list, or was steered into the live turn. */
export type QueueAddResult = { kind: 'queued'; item: QueuedMessage } | { kind: 'steered'; id: string }

/** session.forward's answer: a turn of its own; into the open turn (the row's steer stamp says when the harness read it); or held in a paused thread's queue. */
export type ForwardResult = { kind: 'sent' | 'steered' | 'queued' }

/** session.forwardFiles's answer: the names of the message's files that would not go with it. */
export type ForwardFilesLeft = { left: string[] }

export type ServerPush =
  | ReviewPinsPush
  | ReviewsPush
  | AskListPush
  | BoardPush
  | PicturesPush
  // A slow socket dropped background pushes; resume lists and mounted logs.
  | { push: 'resync' }
  // First frame on every socket: which environment answered, the contract
  // it speaks and what this caller may do (plan 5jtfkIC45Cbr).
  | {
      push: 'hello'
      environmentId: string
      /** The computer's one name (src/main/hostLabel.ts): his choice, else the Computer Name, else the short hostname; absent on an older host. Every client shows it. */
      name?: string
      /** The machine's stamp (src/main/hardwareId.ts), what a client folds an old identity of this computer by; absent on an older host or a failed read. */
      hardware?: string
      contract: number
      caps: import('./capabilities').Capability[]
      /** What this host takes beyond the contract number (capabilities.ts HOST_FEATURES); absent on an older host. */
      features?: string[]
      key?: { id: string; name: string }
      /** What the host runs (release number, version, commit, platform); the deploy-drift mark reads it. */
      build?: import('./deployDrift').BuildFacts
      /** Hosts reachable through this one (contract-relay.ts), with their presence; this host's own id is never in it. Absent on a host that relays nothing. */
      hosts?: import('./contract-relay').HostPresence[]
      /** On a relayed lane: the environment id of the host that carried the socket. */
      via?: string
      /** On a relayed lane: this host's presence as the carrier sees it, at open time. */
      presence?: import('./contract-relay').HostPresence
    }
  // A relayed host's presence changed (contract-relay.ts): the whole list, to
  // every remote client socket of the carrier, direct lanes and relayed ones alike.
  | { push: 'presence'; hosts: import('./contract-relay').HostPresence[] }
  // The computer's name changed (host.name.set from any window): the hello's `name`, said again.
  | { push: 'host-name'; name: string }
  /** One computer's presence or facts moved (hostFacts.ts): its whole entry as `hosts.facts` answers it. */
  | { push: 'hosts'; host: import('./hostFacts').HostEntry }
  /** His order of computers or their marks moved (`hosts.set`): both whole, as `hosts.facts` answers them. */
  | { push: 'hosts-order'; order: string[]; marks?: Record<string, import('./hostOrder').HostMark>; held?: string[]; balance?: boolean }
  /** Copies waiting on this computer for his press moved (copy.held): the whole list, to its own windows alone. */
  | { push: 'copies-held'; held: import('./copyThere').HeldCopy[] }
  | { push: 'workspaces'; workspaces: import('./domain').WorkspaceMeta[] }
  | { push: 'projects'; projects: import('./domain').ProjectMeta[] }
  | { push: 'event'; row: EventRow }
  | { push: 'session'; session: SessionMeta }
  // Remote connections only (wire.ts PushCoalescer): the pushes of about
  // 100 ms as one frame per kind. `events` holds one session's rows in
  // order, `sessions` the newest meta per session, `live-edits` the edits
  // in order, `builds` one entry per run with its lines joined. A local
  // connection keeps the singular frames above.
  | { push: 'events'; sessionId: string; rows: EventRow[] }
  | { push: 'sessions'; sessions: SessionMeta[] }
  | { push: 'live-edits'; items: Omit<Extract<ServerPush, { push: 'live-edit' }>, 'push'>[] }
  | { push: 'builds'; items: Omit<Extract<ServerPush, { push: 'build' }>, 'push'>[] }
  | { push: 'queue'; sessionId: string; items: QueuedMessage[] }
  // A thread's notes changed (the harness's update_notes, the person's
  // edit, or the file edited behind the mirror). Every client gets it,
  // the phone included (NotesPush in the Swift contract).
  | { push: 'notes'; sessionId: string; doc: ThreadNotesDoc }
  // A thread's undo checkpoint changed (checkpointTurns.ts: a turn settled,
  // or edits after it were written). To the sockets subscribed to that
  // thread; the review strip reads `checkpoint.status` again. Not in the
  // phone's subset.
  | { push: 'checkpoint-changed'; sessionId: string }
  // A master's batch changed a step (batch.ts: a child landed, the gate or
  // the release moved). A socket that never asked for a board (the phone's
  // BatchPush, an older desktop) gets the whole state on every change.
  // A linked computer's own link hears it only once it asked
  // `batch.masters`, only when more than a step's output moved, and
  // without that output (boardWatch.ts `withoutOutput`).
  | { push: 'batch'; state: import('./contract-batch').BatchState }
  // The same change for the sockets watching that master (boardWatch.ts),
  // each step's log as the lines since the last push; a socket that has
  // asked for a board hears only these.
  | { push: 'batch-delta'; state: import('./contract-batch').BatchPushState }
  // One child's board digest changed (boardDigest.ts), at most every 250 ms
  // per child; only to the sockets watching its master.
  // `rev`: the row left with the forecast of that number: a desktop holds it until the `board-eta` of the same
  // number arrives and draws the two together (the phone applies each frame as it comes).
  | { push: 'board'; masterId: string; sessionId: string; digest: import('./contract-batch').BoardDigest; rev?: number }
  // The master's own status moved (its line, its time, or when the batch
  // last moved; boardDigest.ts), coalesced with the digests; only to the
  // sockets watching it.
  | { push: 'board-status'; masterId: string; status: import('./contract-batch').MasterStatus | null }
  // The batch's outlook moved (when it is done, what has not started; eta/host.ts), looked at every half
  // minute; only to the sockets watching the master. The phone's board hears it too.
  | { push: 'board-eta'; masterId: string; eta: import('./contract-eta').BatchEta; /** the forecast's number, as on the rows that left with it */ rev?: number }
  // A batch's finish as shown moved, came or went (null; eta/host.ts `onFinish`): to every socket, so a master's
  // brief that reads no board (the Masters page, the menu bar) keeps `MasterBrief.eta` current. Rare: a held
  // finish says nothing. The phone's Masters page asks again when it hears one.
  | { push: 'master-eta'; masterId: string; eta: import('./contract-eta').Eta | null }
  // A master's run plan moved, or how it reads (contract-runplan.ts): a window that shows it asks `runPlan.get`.
  | import('./contract-runplan').RunPlanPush
  | import('./contract-runplan').RunPlanLivePush
  // A master's status line the host could read only once its reader came back (boardDigest.ts `onLineRead`): to the
  // sockets that asked `batch.masters`, so a brief answered without it (the Mac's menu bar, the Masters pages) takes
  // it with no new post. Rare: only a read that was pending.
  | { push: 'master-line'; masterId: string; line: string | null; lineAt: number | null }
  // What he has seen of a master's account moved (batchTimeline.ts `markSeen`): to the sockets watching it, so
  // two windows and the phone draw one split.
  | { push: 'board-seen'; masterId: string; seen: import('./contract-batch').FeedSeen }
  // A prototype thread's looks changed (looks.ts: a look pinned or replaced, his pick). Every client gets it,
  // as it gets a thread's notes. Not in the phone's subset yet (lane P1).
  | { push: 'looks'; sessionId: string; looks: import('./looks').ThreadLooks }
  // A model-test run moved (contract-modelTests.ts): his windows read it again. It names no thread.
  | import('./contract-modelTests').ModelTestsPush
  | { push: 'session-removed'; sessionIds: string[] }
  // A thread (`id`, with its subagents `sessionIds`) moved to environment `to`
  // (contract-session-move.ts); sent ahead of the session-removed for it.
  | { push: 'session-moved'; id: string; sessionIds: string[]; to: string }
  // Once per boot, when threads cut mid-turn by the last shutdown came back
  // (resumeAfterBoot.ts): how many, and the boot's time the toast dedupes by.
  // Sent to every open socket when the resume finishes and to each later socket after hello.
  | { push: 'boot-resume'; count: number; at: number }
  // The page a window's dial asked for on its URL (src/shared/resumeAsk.ts), right after the hello, or why it was
  // refused; the socket carries the thread's rows from then on. Remote window sockets only, never the phone's.
  | { push: 'resume'; sessionId: string; page?: import('./wire').EventsPage; refused?: string }
  // Aliax accounts: the whole snapshot, whenever it is rebuilt.
  | { push: 'accounts'; snapshot: import('./accounts').AccountsSnapshot }
  // Master's release number as this host last read it from GitHub (deployDrift.ts); local sockets only.
  | { push: 'deploy-master'; master: import('./deployDrift').MasterRelease | null }
  // Account sync (thread V): an owner rotated a grant; only sockets that
  // pulled (another host's main process) get these, never a renderer.
  | { push: 'account'; from: string; transfer: import('aliax-core/sync').Transfer }
  // Account sync: a host deleted profiles; the same sockets as `account`.
  | { push: 'accounts-removed'; from: string; removed: import('./accounts').AccountRemoval[] }
  /** The box to every computer at Remove (devices/farewell.ts): the threads that computer queued here leave the line. */
  | { push: 'asker-removed'; envId: string }
  // The Mac bridge (contract-macbridge.ts): `peer.call` to a registered Mac's
  // link only; `macBridge.*` to the Mac's own local sockets only.
  | import('./contract-macbridge').MacBridgePush
  // Deploy and publish from the app (contract-host.ts): to the sockets that asked for the job's log.
  | import('./contract-host').HostLogPush
  // Devices on a Mac (contract-hostdevices.ts): to a socket with a viewer open, every 30 s.
  | import('./contract-hostdevices').HostDevicesPush
  // Memory sync (contract-memory.ts): a receiver's nudge down a driver's link.
  | import('./contract-memory').MemoryNudgePush
  | import('./contract-harness').HarnessNudgePush
  // One status a sync kind (syncStatus.ts): the box, down the link of a computer that keeps the asked records; it runs those legs.
  | import('./syncStatus').SyncNowPush
  | import('./syncPolicy').SyncPolicyPush
  | import('./fleetWant').FleetPush
  // A release landed (releaseAnnounce.ts): the box, down every Mac's link, after its deploy or a batch's publish; the Mac checks the feed at once.
  | { push: 'release-available'; from: string; version: string }
  // A host packed a green commit's code (codeOffer.ts): down every Mac's link; the Mac asks for the manifest and the bytes over that link (codeUpdates.ts).
  | { push: 'code-available'; from: string; commit: string; release: number; subject: string }
  // Keep awake (keepAwake.ts): whether this host has live threads, down every registered link on a change and every minute; the Mac holds its display awake while a peer says live.
  | { push: 'live-work'; from: string; live: boolean }
  // Another machine registered under this socket's environment id (remote/peerIdentity.ts): down the socket it took the id from.
  | { push: 'peer.identity'; from: string; shared: import('./hardware').IdentityShared | null }
  // Away from computer (contract-away.ts): the state and the stretch's tally, to every client socket.
  | import('./contract-away').AwayPush
  // Themes and the composer's models (contract-appearance.ts): to every client socket when a field moved.
  | import('./contract-appearance').AppearancePush
  | import('./contract-workspaceLayout').WorkspaceLayoutPush
  | { push: 'workspaceLayout.clear' }
  // Computers set up from the giver (contract-devices.ts): a letter waiting, a computer's news.
  | import('./contract-devices').DevicesPush
  // The add-on registry and the skills store (contract-addons.ts, contract-skills.ts): every row
  // after any change, and this host's add-on status, to every client socket; the Mac's
  // link hears the box's and follows (remote/storeSync.ts).
  | import('./contract-addons').AddonsPush
  | import('./contract-addons').AddonStatusPush
  // Add-on grants (contract-addonGrants.ts): every grant view of this host, never a value, to every client socket.
  | import('./contract-addonGrants').AddonGrantsPush
  | import('./contract-skills').SkillsPush
  // Computer use (contract-computer.ts): the service's state and the live sessions, to every client socket.
  | import('./contract-computer').ComputerPush
  // Settings → Computer use (contract-computer.ts): the threshold and the learned apps, to every client socket.
  | import('./contract-computer').ComputerSettingsPush
  // The live preview (contract-computer.ts): frames, clicks and its state, to the asking socket only.
  | import('./contract-computer').ComputerFramePush
  | import('./contract-computer').ComputerClickPush
  | import('./contract-computer').ComputerPreviewPush
  // The thread's computer history (contract-computer.ts): a call that changed, to the sockets that read its key only.
  | import('./contract-computer').ComputerHistoryPush
  | import('./contract-video').VideoWatchersPush
  | ServersPush
  // Work (contract-work.ts): the switch's state and every pillar's pushes, to every client socket.
  | import('./contract-work').WorkPush
  // Thread resources (contract-resources.ts): a thread's ledger rows after any change.
  | import('./contract-resources').ResourcesPush
  // A master's sister (contract-sister.ts): to the sockets that asked `sister.get` for that master, and no other.
  | import('./contract-sister').SisterPush
  // Dev servers forwarded to the Mac (contract-ports.ts): the host's list and stream frames down a Mac's link, the Mac's forwards to its renderer.
  | import('./contract-ports').PortsPush
  // The Dev Server button (contract-devservers.ts): a run's state plus any new log lines, to every client.
  | import('./contract-devservers').DevRunPush
  // Watcher spine (M11): project-relative path, debounced ~100 ms.
  | { push: 'file-event'; projectId: string; path: string; kind: 'changed' | 'created' | 'deleted' }
  // Build rail: run state plus any new log lines (batched ~50 ms). A new
  // run id means the renderer starts a fresh log.
  | { push: 'build'; projectId: string; run: BuildRun; lines?: string[] }
  // build.pull progress: git's latest progress line and its percent, if any.
  | { push: 'sync'; projectId: string; branch: string; line: string; percent: number | null }
  // Live change stream (docs/PLAN-5.md M22): disk-truth diffs while a
  // session runs. Ephemeral — never persisted; renderer state only.
  | {
      push: 'live-edit'
      cwd: string
      sessionIds: string[]
      edit: {
        path: string
        kind: 'changed' | 'created' | 'deleted'
        adds?: number
        dels?: number
        diff: string | null
        bytes?: number
        burst?: boolean
        settled?: boolean
        ts: number
      }
    }

export type ServerFrame = ServerResponse | ServerPush
