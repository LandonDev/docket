import { z } from 'zod'
import { StartOnSchema } from './defaults'
import { DesignSystemSchema } from './designSystem'
import { ThreadLooksSchema } from './looks'
import { SectorKeySchema, SessionScopeSchema, WorkspaceKindSchema } from './work/ids'
import { WorkSettingsSchema } from './work/scope'
import { PillarIdSchema } from './work/ids'
import { ThreadOutcomeSchema } from './work/threadRecord'
import { WorkingOnSchema } from './work/working'
import { ServersUsedSchema } from './servers/used'
import { ServersStateSchema } from './contract-servers'
import { HostFactsSchema, type HostsAnswer } from './hostFacts'
import { HostMarkSchema } from './hostOrder'
import { SyncStatusSchema, type SyncAnswer } from './syncStatus'
import type { SessionMovePreview, SessionMoveResult } from './contract-session-move'
import type { FleetWants } from './fleetWant'
import { TellGroupSchema, type TellHow, type TellOpen, type TellRow } from './work/tell'
import { DigestLevelsSchema, type DigestDay, type DigestList, type DigestSettings } from './contract-work-digest'
import { ActKindSchema, HeldRefSchema } from './work/acts'
import { DecisionResultSchema, OutboxItemSchema, OutboxRequestSchema, ToolHintsSchema, ToolRuleSchema, type DecisionResult, type OutboxGrant, type OutboxItem, type OutboxRequest, type ToolRulesCard, type WorkResult } from './contract-work-outbox'
import { LifeosKeyStateSchema, LifeosStateSchema, type LifeosStateName, type LifeosStatus } from './contract-work-lifeos'
import { AwayDecidedSchema, AwayStateSchema } from './away'
import type { CaptureFiled, CaptureState } from './contract-work-capture'
import { SearchHitSchema } from './contract-work-search'
import type { SearchAnswer, SearchGroup } from './work/search'
import type { MoneyActed, MoneyOwed, MoneyPicture, MoneyRead, MoneyReceived, MoneyState, MoneySums } from './contract-work-money'
import type { TasksDone } from './contract-work-tasks'
import type { MessagesAttemptAnswer, MessagesDraftsAnswer, MessagesSearchAnswer, MessagesSendAnswer, MessagesUnansweredAnswer, MessagesUnread } from './contract-work-messages'
import type { PrepPage, PrepUpcoming } from './contract-work-prep'
import { WorkspaceLinkSchema, type LinksAnswer } from './contract-work-links'
import type { ReviewKept, ReviewReady, ReviewSettled } from './contract-work-review'
import type { ClashLeave, ClashMiles } from './contract-work-clashes'
import type { ClashAnswered, ClashList } from './work/clashes'
import type { TrackerOverview } from './work/tracker'
import { CHAT_SOURCES } from './work/messages'
import type { ReceiptFields } from './work/money'
import { CanvasItemSchema, CanvasSourceSchema, type CanvasItem } from './work/canvas'
import { CHIP_KINDS, ContextChipSchema } from './work/canvas'
import type { MentionAnswer } from './work/mentions'
import { ENTRY_KINDS, FILE_VERBS, MAKE_KINDS, PLACE_KINDS, PLACE_STATES, type FileEntry, type FilePlace } from './work/files'
import { OWN_FORMS } from './work/fileForms'
import type { OfficeLiveAddress } from './contract-work-office'
import { FileSearchFilterSchema, FolderRefSchema, type FileBytes as FilesReadBytes, type FileDone, type FilePreview, type FilesHome, type FilesListing, type FilesOpened, type FilesPlaces, type SavedFileSearch } from './contract-work-files'
import type { WorkspaceWorkSettings } from './work/scope'
import type { LifeosJwtAnswer } from './contract-work-lifeos'
import type { MailChatFound, MailSendAnswer, MailWaiting } from './contract-work-mail'
import type { GuestAttemptAnswer, GuestCreated, GuestCreatedAgain } from './contract-work-guests'
import type { PdfView } from './contract-work-pdf'
import type { DeckView, ShowLive, ShowPressAnswer } from './contract-work-slides'
import type { MediaRange } from './contract-fsgit'
import { FrameTableSchema, type MediaView } from './contract-work-media'
import type { Meeting, MeetingRecordingRange } from './contract-work-meetings'
import type { FormResponses, FormState, FormView } from './contract-work-forms'
import type { DashboardView } from './contract-work-dashboards'
import type { FormListRow, MsFormResponses, MsFormView } from './contract-work-msforms'
import type { TemplatesList } from './contract-work-templates'
import { TEMPLATE_FORMS, TEMPLATE_KINDS, type TemplateMade } from './work/templates'
import type { HealthReport, Lapse } from './work/health'
import { WINVM_STATES, type WinvmPush, type WinvmState } from './contract-work-winvm'
import type { HistoryBranch, HistoryCompare, HistoryVersions, HistoryWrite } from './contract-work-history'
import type { DocOpen, DocsPush, DocThreadRow } from './contract-work-docs'
import type { SheetsPush, SheetView } from './contract-work-sheets'
import type { PreviewAnswer } from './contract-work-formats'
import { BROWSER_DRIVERS, PortalSourceSchema, type BrowserState } from './contract-work-browser'
import { PLAY_TAKES, ROUTINE_KINDS, ROUTINE_RUN_STATES, RoutineEndsSchema, RoutineJobOpenSchema, type PlayRow, type PlaysPush, type RoutineRow, type RoutineRun } from './contract-work-routines'
import type { DraftEdit, EditOp, HouseRule, RuleProposal, RulesPage, VoiceFacts } from './contract-work-rules'
import { GUEST_DOWNLOADS, GUEST_ROLES, type GuestLinkRow } from './contract-work-guests'
import { GUEST_WAYS } from './work/guestProof'
import type { AccountPins, AccountProvider, AccountsSnapshot } from './accounts'
import { BatchPushStateSchema, BatchStateSchema, BoardDigestSchema, FeedSeenSchema, MasterStatusSchema, type BatchBoard } from './contract-batch'
import { BatchEtaSchema, EtaSchema } from './contract-eta'
import { ComputerHistoryCallSchema, ComputerServiceStateSchema, ComputerSessionRowSchema, PREVIEW_END_REASONS, type ComputerSessionsAnswer } from './contract-computer'
import { VIDEO_REFUSALS, VideoWatcherSchema, type VideoOpenAnswer } from './contract-video'
import type { DeployStatus, HostJobPhase, HostJobStatus } from './contract-host'
import { HostJobSchema } from './contract-host'
import { HostDevicesReportSchema, type HostDevicesHost } from './contract-hostdevices'
import type { MacBridgeThreadState } from './contract-macbridge'
import {
  THREAD_RESOURCE_KINDS,
  type ThreadResource,
  type ThreadResourceKind,
  type ThreadResourceRemoval
} from './contract-resources'
import type { BuildFacts } from './deployDrift'
import type { PortForwardInfo } from './contract-ports'
import type { PlanSettings } from './plans'
import { PlanSettingsSchema } from './plans'
import type { ReviewSettings } from './review'
import { ReviewSettingsSchema } from './review'
import type { BuildOutput, BuildRun, BuildStatus } from './build'
import {
  AGENT_TYPES,
  REASONING_LEVELS,
  type AgentType,
  type ModelInfo,
  type ProviderId,
  type ProviderInfo,
  type Reasoning
} from './catalog'
import type { Capability } from './capabilities'
import { PowerStateSchema, ScreenStateSchema, type HostPresence } from './contract-relay'
import type { AttachmentRange } from './contract-attachments'
import { MADE_KINDS, type MadeList, type MadeRow, type ResourceView } from './contract-resources-made'
import type { RunPlanResult } from './contract-runplan'
import type { SisterView } from './contract-sister'
import type {
  QueuedMessage,
  QueueAddResult,
  ForwardResult,
  ForwardFilesLeft,
  ServerPush,
  SessionBatchResult,
  TaskLog,
  DoctorGetResult,
  ThreadNotesDoc
} from './contract'
import type {
  FsMedia,
  FsPage,
  FsPagePart,
  FsProjectFile,
  GitHubPrDiff,
  GitHubPrFile,
  GitHubWorkItemComment,
  GitHubWorkItemDetails,
  GitHubWorkItemThread
} from './contract-fsgit'
import type {
  GithubInboxAuth,
  GithubInboxChecks,
  GithubInboxItem,
  GithubInboxPerson,
  GithubInboxRepo,
  GithubInboxReviewDecision,
  GithubInboxSnapshot
} from './contract-github'
import type {
  NoteSearchHit,
  NoteSearchResult,
  ProjectSearchMatch,
  ProjectSearchResult,
  SessionSearchHit,
  SessionSearchResult
} from './contract-m3a'
import {
  AudienceSchema,
  CapabilitySchema,
  PushEventSchema,
  WebhookEventSchema,
  type PushStatus,
  type RemoteKey,
  type RemotePairing,
  type RemoteSession,
  type RemoteStatus
} from './contract-remote'
import {
  type FsEntry,
  ProjectModeSchema,
  ThreadTypeSchema,
  type FileChange,
  type ProjectMeta,
  type WorkspaceIcon,
  type WorkspaceMeta
} from './domain'
import {
  AgentEventSchema,
  BackgroundWorkSchema,
  BusySchema,
  FailureSchema,
  AttachmentSchema,
  NoticeKindSchema,
  PermissionPolicySchema,
  SessionStatusSchema,
  ToolPreviewSchema,
  type AgentEvent,
  type EventRow,
  type NoticeKind,
  type SessionMeta,
  type ToolPreview
} from './events'
import type { EventsPage, OmittedBody, SessionChanges, SessionPage } from './wire'
import type { HarnessEnvironmentStatus, HarnessSyncStatus } from './contract-harness'
import type { MemoryConflict, MemoryEnvironmentStatus, MemorySyncStatus } from './contract-memory'
import {
  MAC_METHODS,
  MacBridgePolicySchema,
  type MacBridgeActivity,
  type MacBridgeActivityHost,
  type MacBridgeCall,
  type MacBridgeHeld,
  type MacBridgeLoad
} from './contract-macbridge'

/**
 * The server → client shapes as zod, for clients that are not this
 * renderer: scripts/gen-swift-contract.ts turns them (and the request
 * params of src/shared/contract.ts) into the Swift package under
 * ios/TempCodeContract, and scripts/capture-swift-fixtures.ts parses every
 * captured frame with them before it becomes a fixture.
 *
 * The interfaces in events.ts, domain.ts, contract.ts, contract-remote.ts
 * and wire.ts stay the source of truth. Each schema here is pinned to its
 * interface by a type-level `Mirror` check at the bottom of the file: a
 * field added to SessionMeta without a line here fails the typecheck, and
 * so fails the release gate, before any Swift could drift.
 *
 * Numbers: a field is `.int()` only where the server computes an integer
 * (`Date.now()`, sequence numbers, counts); the Swift side maps integer to
 * Int and number to Double. Bodies: the remote profile (wire.ts) widens a
 * tool result's `output`, a preview's `lines` and `output` to
 * `string | OmittedBody`; the `Wire*` schemas carry that widening.
 */

// ── type pins ───────────────────────────────────────────────────────────

type Flat<T> = { [K in keyof T]: T[K] }
type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type IsObject<T> = [T] extends [object]
  ? [T] extends [(...args: never) => unknown]
    ? false
    : true
  : false
type AllTrue<T> = T[keyof T] extends true ? true : false
/** `A` and `B` are mutually assignable and, at every object level, have the
 *  same keys, so an optional field added to one side is a difference too.
 *  Arrays compare by element. (The usual identity trick is not used: it
 *  gives up on deep types and answered both ways here.) Already checked
 *  pairs stop recursive types from walking the same fields forever. */
type SeenPair<A, B, Seen> = Seen extends [infer SA, infer SB]
  ? Equal<A, SA> extends true
    ? Equal<B, SB>
    : false
  : false
type Pin<A, B, Seen = never> = [A] extends [B]
  ? [B] extends [A]
    ? true extends SeenPair<A, B, Seen>
      ? true
      : PinKeys<A, B, Seen | [A, B]>
    : false
  : false
type PinKeys<A, B, Seen> = [NonNullable<A>] extends [(infer AU)[]]
  ? [NonNullable<B>] extends [(infer BU)[]]
    ? Pin<AU, BU, Seen>
    : false
  : IsObject<NonNullable<A>> extends true
    ? Equal<keyof NonNullable<A>, keyof NonNullable<B>> extends true
      ? AllTrue<{
          [K in keyof NonNullable<A>]-?: Pin<
            NonNullable<A>[K],
            NonNullable<B>[K & keyof NonNullable<B>],
            Seen
          >
        }>
      : false
    : true
/** The schema's output type is the interface: the same keys at every level, the same types. */
type Mirror<S extends z.ZodType, T> = Pin<z.infer<S>, T>
type Expect<T extends true> = T
/** A phone's narrowed view of `T`: every value of `T` is a value the schema reads (fields it leaves out are ignored). */
type Reads<S extends z.ZodType, T> = [T] extends [z.infer<S>] ? true : false
/** `K` of `T` kept opaque on the wire: a client never reads inside it. */
type Opaque<T, K extends keyof T> = Flat<Omit<T, K> & { [P in K]?: unknown }>

// ── catalog ─────────────────────────────────────────────────────────────

export const ProviderIdSchema = z.enum([
  'claude',
  'codex',
  'cursor',
  'grok',
  'opencode',
  'pi',
  'omp',
  'fx',
  'muse',
  'antigravity'
])
export const ReasoningSchema = z.enum(REASONING_LEVELS)
export const AgentTypeSchema = z.enum(AGENT_TYPES)
export const AccountProviderSchema = z.enum(['claude', 'codex', 'cursor', 'meta', 'muse', 'antigravity'])
export const AccountPinsSchema = z.partialRecord(AccountProviderSchema, z.string())

// ── accounts on the wire (the phone's subset of accounts.ts) ────────────
// The desktop's ProfileView and UsageReport carry more; the phone reads the
// fields the chip, the menu's rows, the headroom bar and the Usage page need
// and ignores the rest (createdAt, syncedAt, …).

/** The account fields the phone reads; the desktop's ProfileView carries more. */
export const AccountProfileSchema = z.object({
  name: z.string(),
  email: z.string().optional(),
  nickname: z.string().optional(),
  color: z.string().optional(),
  active: z.boolean(),
  duplicate: z.boolean().optional(),
  static: z.boolean().optional(),
  /** `key` for an API key (Meta): no usage windows, nothing to sign in to. */
  kind: z.enum(['key']).optional(),
  /**
   * The environment id of the one host this login works on (an Antigravity account
   * stays on the computer that signed in, docs/agents/antigravity.md); absent for an
   * account any host may use.
   */
  host: z.string().optional(),
  /** The account's own id, the same on every host that holds it: Usage counts it once. */
  accountId: z.string().optional()
})
export const UsageWindowSchema = z.object({
  label: z.string(),
  usedPercent: z.number(),
  resetsAt: z.number().int().optional(),
  periodMs: z.number().int().optional()
})
export const UsageReportSchema = z.object({
  profileName: z.string(),
  windows: z.array(UsageWindowSchema),
  note: z.string().optional(),
  expired: z.boolean().optional(),
  rateLimit: z.object({ provider: z.string(), until: z.number().int().optional() }).optional(),
  /** The plan and its price: how much the account counts in Usage's sums. */
  plan: z.object({ name: z.string(), monthlyUsd: z.number().optional() }).optional()
})
export const AccountHeadroomSchema = z.object({
  room: z.number().nullable(),
  resetsAt: z.number().int().optional(),
  throttledUntil: z.number().int().optional(),
  ratePerMin: z.number(),
  tier: z.string().optional(),
  seenAt: z.number().int().nullable()
})
export const ProviderAccountsSchema = z.object({
  pinned: z.string().nullable(),
  profiles: z.array(AccountProfileSchema),
  reports: z.array(UsageReportSchema),
  note: z.string().optional(),
  headroom: z.record(z.string(), AccountHeadroomSchema).optional(),
  routing: z
    .object({ models: z.array(z.string()), closed: z.record(z.string(), z.object({ out: z.boolean().optional(), models: z.array(z.string()).optional() })) })
    .optional()
})
export const AccountsSnapshotSchema = z.object({
  updatedAt: z.number().int(),
  /**
   * Keyed by provider id (claude, codex, cursor, meta, muse, antigravity, …): the
   * phone reads any provider the host reports by its name, so a new one needs no
   * edit there, and an older host's snapshot, with fewer keys, decodes the same.
   */
  providers: z.record(z.string(), ProviderAccountsSchema)
})

export const ModelInfoSchema = z.object({
  id: z.string(),
  label: z.string(),
  reasoning: z.array(ReasoningSchema),
  defaultReasoning: ReasoningSchema.optional(),
  context: z.number().int().optional(),
  largeContext: z.number().int().optional(),
  speedTiers: z.array(z.string()).optional(),
  minCodexVersion: z.string().optional(),
  vendor: z.enum(['meta']).optional()
})
export const ProviderInfoSchema = z.object({
  id: ProviderIdSchema,
  label: z.string(),
  models: z.array(ModelInfoSchema),
  defaultModel: z.string(),
  experimental: z.boolean().optional()
})
/** `catalog.get` → one entry per provider. */
export const CatalogSchema = z.record(ProviderIdSchema, ProviderInfoSchema)

// ── bodies off the wire (wire.ts) ───────────────────────────────────────

export const OmittedBodySchema = z.object({
  omitted: z.literal(true),
  bytes: z.number().int(),
  lines: z.number().int(),
  head: z.string()
})
/** A body slot on the remote profile: the text, or its OmittedBody. */
export const BodySchema = z.union([z.string(), OmittedBodySchema])

const previewLines = ToolPreviewSchema.shape.lines.unwrap()
export const WireToolPreviewSchema = ToolPreviewSchema.extend({
  lines: z.union([previewLines, OmittedBodySchema]).optional(),
  output: BodySchema.optional()
})

type ToolCallEvent = Extract<AgentEvent, { type: 'tool-call' }>
type ToolResultEvent = Extract<AgentEvent, { type: 'tool-result' }>
export type WireToolPreview = Flat<
  Omit<ToolPreview, 'lines' | 'output'> & {
    lines?: NonNullable<ToolPreview['lines']> | OmittedBody
    output?: string | OmittedBody
  }
>
/** An AgentEvent as a remote connection sees it (wire.ts projectEvent). */
export type WireAgentEvent =
  | Exclude<AgentEvent, ToolCallEvent | ToolResultEvent>
  | Flat<Omit<ToolCallEvent, 'preview'> & { preview?: WireToolPreview }>
  | Flat<Omit<ToolResultEvent, 'output'> & { output: string | OmittedBody }>

type EventBranch = z.ZodObject<{ type: z.ZodLiteral<string> }>
const eventBranches = AgentEventSchema.options as unknown as readonly EventBranch[]
const wireEventBranches = eventBranches.map((branch) => {
  switch (branch.shape.type.value) {
    case 'tool-result':
      return branch.extend({ output: BodySchema })
    case 'tool-call':
      return branch.extend({ preview: WireToolPreviewSchema.optional() })
    default:
      return branch
  }
})
/** Every row kind of events.ts, with the remote profile's body slots widened. */
export const WireAgentEventSchema = z.discriminatedUnion(
  'type',
  wireEventBranches as unknown as [EventBranch, ...EventBranch[]]
) as unknown as z.ZodType<WireAgentEvent>

export const EventRowSchema = z.object({
  sessionId: z.string(),
  seq: z.number().int(),
  ts: z.number().int(),
  event: WireAgentEventSchema,
  ephemeral: z.boolean().optional()
})
export type WireEventRow = Flat<Omit<EventRow, 'event'> & { event: WireAgentEvent }>

export const EventsPageSchema = z.object({
  rows: z.array(EventRowSchema),
  moreBefore: z.boolean(),
  moreAfter: z.boolean(),
  reset: z.boolean(),
  subscribed: z.boolean().optional()
})
export type WireEventsPage = Flat<Omit<EventsPage, 'rows'> & { rows: WireEventRow[] }>

// ── sessions, projects, workspaces ──────────────────────────────────────

const OpenedRepoSchema = z.object({
  linkId: z.string(), sector: z.string(), workspaceId: z.string(), projectId: z.string().nullable(),
  base: z.string(), target: z.string(), cwd: z.string()
})
export const SessionMetaSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  projectId: z.string().nullable(),
  workspaceId: z.string().nullable(),
  threadType: ThreadTypeSchema.nullable(),
  planPath: z.string().nullable(),
  provider: ProviderIdSchema,
  model: z.string(),
  reasoning: ReasoningSchema,
  agentType: AgentTypeSchema,
  title: z.string(),
  cwd: z.string(),
  status: SessionStatusSchema,
  pinned: z.boolean(),
  archived: z.boolean(),
  permission: PermissionPolicySchema,
  fast: z.boolean(),
  ultrafast: z.boolean(),
  context1m: z.boolean(),
  busySince: z.number().int().nullable(),
  pausedAt: z.number().int().nullable(),
  frozenActiveElapsed: z.number().int().nullable(),
  nativeId: z.string().nullable(),
  account: z.string().nullable().optional(),
  activity: z.string().nullable().optional(),
  statusDetail: z.string().nullable().optional(),
  activityKind: z.enum(['think', 'investigate', 'edit']).nullable().optional(),
  background: BackgroundWorkSchema.nullable().optional(),
  busyWith: BusySchema.nullable().optional(),
  awaiting: z.array(z.string()).optional(),
  lastEventAt: z.number().int().nullable().optional(),
  tasks: z
    .object({
      done: z.number().int(),
      total: z.number().int(),
      current: z.string().nullable().optional()
    })
    .nullable()
    .optional(),
  goal: z
    .object({ condition: z.string(), iterations: z.number().int(), setAt: z.number().int() })
    .nullable()
    .optional(),
  context: z
    .object({ tokens: z.number().int(), window: z.number().int().nullable() })
    .nullable()
    .optional(),
  canContinue: z.boolean().optional(),
  failure: FailureSchema.nullable().optional(),
  treeCanContinue: z.boolean().optional(),
  agentAsks: z.boolean().optional(),
  serverAsks: z.boolean().optional(),
  treeHasLiveWork: z.boolean().optional(),
  landing: z.boolean().optional(),
  treeHasPaused: z.boolean().optional(),
  treeFrozenActiveElapsed: z.number().int().nullable().optional(),
  /** An orchestration run's tune (rules.ts): a large settings object no remote client reads. */
  threadRules: z.unknown().optional(),
  planCompletedAt: z.number().int().nullable().optional(),
  implementationId: z.string().nullable().optional(),
  planThreadId: z.string().nullable().optional(),
  startedBy: z.string().nullable().optional(),
  isMaster: z.boolean().optional(),
  masterId: z.string().nullable().optional(),
  after: z.string().nullable().optional(),
  readAt: z.number().int().optional(),
  unreadVersion: z.number().int().nonnegative().optional(),
  unreported: z.boolean().optional(),
  clearedNeed: z.object({ at: z.number().int(), own: SessionStatusSchema.optional(), sends: z.array(z.string()).optional() }).optional(),
  scope: SessionScopeSchema.optional(),
  routineRunId: z.string().nullable().optional(),
  projectPress: z.literal(true).optional(),
  openedRepo: OpenedRepoSchema.optional(),
  farStarter: z.enum(['clean', 'no-project', 'project', 'unknown']).optional(),
  linkFrom: z.object({ host: z.string(), workspaceId: z.string(), by: z.enum(['thread', 'owner']), projectSector: z.string().optional(), projectPress: z.literal(true).optional() }).optional(),
  workOutcome: ThreadOutcomeSchema.nullable().optional(),
  working: WorkingOnSchema.nullable().optional(),
  servers: ServersUsedSchema.optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})

/** Remote clients read the first checkout. Only the host needs the full list. */
export type WireSessionMeta = Opaque<Omit<SessionMeta, 'openedRepos'>, 'threadRules'>

export const SessionPageSchema = z.object({
  sessions: z.array(SessionMetaSchema),
  cursor: z.string().nullable()
})
export type WireSessionPage = Flat<Omit<SessionPage, 'sessions'> & { sessions: WireSessionMeta[] }>
/** `session.changes` on the phone: the flat shape of both members of
 *  `SessionChanges` (the reset answer simply omits the arrays). The generator's
 *  union support is string-tagged, so the discriminated-on-boolean union
 *  stays one object here; `WireSessionChangesPins` keeps it honest. */
export const SessionChangesSchema = z.object({
  reset: z.boolean(),
  seq: z.number().int(),
  generation: z.string(),
  sessions: z.array(SessionMetaSchema).optional(),
  removed: z.array(z.string()).optional()
})
export type WireSessionChanges = {
  reset: boolean
  seq: number
  generation: string
  sessions?: WireSessionMeta[]
  removed?: string[]
}
/** Both members of the server's `SessionChanges` are assignable to the flat wire shape. */
type Assignable<A, B> = [A] extends [B] ? true : false
type SessionChangesReset = Extract<SessionChanges, { reset: true }>
type SessionChangesDelta = Flat<
  Omit<Extract<SessionChanges, { reset: false }>, 'sessions'> & { sessions: WireSessionMeta[] }
>
export type WireSessionChangesPins = [
  Expect<Assignable<SessionChangesReset, WireSessionChanges>>,
  Expect<Assignable<SessionChangesDelta, WireSessionChanges>>
]

/** `session.reroute` → where the thread landed (sessions.ts `reroute`): the
 *  account it is on now, and whether that is a move. */
export const RerouteAnswerSchema = z.object({ account: z.string().nullable(), moved: z.boolean() })
export type RerouteAnswer = { account: string | null; moved: boolean }

/** `review.override` → the merge past a held review (mergeBranch.ts `MergeResult`). */
export const ReviewOverrideAnswerSchema = z.object({
  sha: z.string(),
  merged: z.boolean(),
  pushed: z.boolean()
})
export type ReviewOverrideAnswer = { sha: string; merged: boolean; pushed: boolean }

export const WorkspaceMetaSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  git: z.boolean(),
  accountPins: AccountPinsSchema.optional(),
  githubRepo: z.string().nullable().optional(),
  githubRepoCheckedAt: z.number().int().nullable().optional(),
  preamble: z.string().nullable().optional(),
  preambleEnabled: z.boolean().optional(),
  designSystem: DesignSystemSchema.nullable().optional(),
  linkId: z.string().nullable().optional(),
  kind: WorkspaceKindSchema.optional(),
  sector: z.string().nullable().optional(),
  home: z.string().nullable().optional(),
  createdAt: z.number().int()
})

export const WorkspaceIconSchema = z.object({
  dataUrl: z.string().nullable(),
  host: z.enum(['github', 'gitlab', 'bitbucket']).nullable()
})

export const ProjectMetaSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  mode: ProjectModeSchema,
  branch: z.string().nullable(),
  cwd: z.string(),
  archived: z.boolean(),
  accountPins: AccountPinsSchema.optional(),
  preamble: z.string().nullable().optional(),
  preambleEnabled: z.boolean().optional(),
  linkId: z.string().nullable().optional(),
  linkNote: z.string().nullable().optional(),
  settingsUpdatedAt: z.number().int().nullable().optional(),
  startOn: StartOnSchema.nullable().optional(),
  lifeosProjectId: z.string().nullable().optional(),
  createdAt: z.number().int()
})

/** `project.ensureLinked`'s answer: this host's copy of a linked project, or why there is none. */
export const EnsureLinkedResultSchema = z.object({
  /** where the copy's threads run; null when this host has no checkout for it */
  cwd: z.string().nullable(),
  /** the copy was already here (false: created by this call, or would be) */
  exists: z.boolean(),
  project: ProjectMetaSchema.nullable(),
  /** what kept the copy from being made, or what was done instead (a local copy for a failed worktree) */
  note: z.string().nullable()
})
export type EnsureLinkedResult = z.infer<typeof EnsureLinkedResultSchema>

/** `project.cloneAll`'s answer: each project's own, in the order asked. */
export const CloneAllResultSchema = z.object({
  results: z.array(EnsureLinkedResultSchema.extend({ projectLinkId: z.string() }))
})
export type CloneAllResult = z.infer<typeof CloneAllResultSchema>

export const FileChangeSchema = z.object({
  path: z.string(),
  adds: z.number().int(),
  dels: z.number().int(),
  status: z.enum(['modified', 'added', 'deleted', 'untracked', 'renamed'])
})

export const QueuedMessageSchema = z.object({
  id: z.string(),
  text: z.string(),
  ts: z.number().int(),
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoning: z.string().optional(),
  attachments: z.array(AttachmentSchema).optional(),
  /** the held-back boot's first message: already on the transcript as the user row, so the composer's queue skips it */
  stored: z.boolean().optional(),
  /** a steer waiting for the next turn: the id its `steer` rows name */
  steerId: z.string().optional(),
  /** sent as a question (the composer's Ask) */
  ask: z.boolean().optional(),
  /** a forward: its text is data, never a command */
  forward: z.boolean().optional(),
  /** a board order: never a card's answer, so Send now waits while one is open (sessions.ts queueSteer) */
  order: z.boolean().optional()
})

/** queue.add's answer: the message waits in the list, or went into the live turn. */
export const QueueAddResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('queued'), item: QueuedMessageSchema }),
  z.object({ kind: z.literal('steered'), id: z.string() })
])

/** session.forward's answer. */
export const ForwardResultSchema = z.object({ kind: z.enum(['sent', 'steered', 'queued']) })

/** session.forwardFiles's answer. */
export const ForwardFilesLeftSchema = z.object({ left: z.array(z.string()) })

// ── search ─────────────────────────────────────────────────────────────

export const SessionSearchHitSchema = z.object({
  sessionId: z.string(),
  seq: z.number().int(),
  role: z.enum(['user', 'assistant']),
  snippet: z.string(),
  ts: z.number().int(),
  rank: z.number().optional(),
  source: z.enum(['notes']).optional()
})
export const SessionSearchResultSchema = z.object({
  hits: z.array(SessionSearchHitSchema),
  truncated: z.boolean()
})
export const ProjectSearchMatchSchema = z.object({
  path: z.string(),
  relative: z.string(),
  line: z.number().int(),
  column: z.number().int(),
  preview: z.string(),
  mtime: z.number().int().optional()
})
export const ProjectSearchResultSchema = z.object({
  matches: z.array(ProjectSearchMatchSchema),
  truncated: z.boolean()
})
export const NoteSearchHitSchema = z.object({
  id: z.string(),
  title: z.string(),
  snippet: z.string(),
  updatedAt: z.number().int(),
  sourceCwd: z.string().optional()
})
export const NoteSearchResultSchema = z.object({
  hits: z.array(NoteSearchHitSchema),
  truncated: z.boolean()
})

// ── GitHub ─────────────────────────────────────────────────────────────

// ── the 2026-10-21/22 features: what each method answers and each push carries ──
// (CLAUDE.md "Master threads", "Thread notes", "Plans", "Review before merge",
// "Thread resources", the restart ledger, the launch mirror, devices, deploy,
// the Mac bridge's thread switch, accounts). The interface each pins to is
// named beside it.

// master threads (contract-batch.ts, contract.ts)
export const SessionBatchResultSchema = z.object({
  attempted: z.array(z.string()),
  succeeded: z.array(z.string()),
  failed: z.array(z.object({ sessionId: z.string(), error: z.string() })),
  /** batch.archive: far threads only taken out of the batch, their host out of reach (also in `succeeded`) */
  away: z.array(z.string()).optional(),
  /** batch.archive done: threads at work again when their host came to them, not archived and still in the batch */
  left: z.array(z.string()).optional(),
  /** batch.archive: far starts an older host took without answering (also in `succeeded`): out of the batch here
   *  alone, whether they started there unknown */
  unknown: z.array(z.string()).optional()
})
// The phone reads only the branch note and the acknowledgement. The move push handles routing.
export const SessionMovePreviewPhoneSchema = z.object({ branch: z.string().nullable(), detached: z.boolean(), dirty: z.int() })
export const SessionMovePhoneSchema = z.object({ sessionId: z.string() })
export const SessionStartedSchema = z.object({ started: z.boolean() })
export const BatchChildrenSchema = z.object({ children: z.array(SessionMetaSchema) })

/** Where a thread that began stands, as the plan's host last heard. */
const planStands = { status: SessionStatusSchema.optional(), landed: z.boolean().optional(), stale: z.boolean().optional(), gone: z.boolean().optional(), archived: z.boolean().optional() }
/** `runPlan.get` as the phone reads it: what the plan holds and how it reads now. It presses nothing, so the briefs, the approvals, the models and the change log stay on the host. */
export const RunPlanPhoneSchema = z.object({
  plan: z
    .object({
      seq: z.number().int(),
      note: z.string().optional(),
      itself: z.boolean().optional(),
      rounds: z.array(z.object({ id: z.string(), name: z.string().optional(), note: z.string().optional(), begins: z.enum(['landed', 'rest', 'press']) })),
      threads: z.array(
        z.object({
          id: z.string(),
          round: z.string(),
          title: z.string(),
          threadType: ThreadTypeSchema,
          master: z.boolean().optional(),
          after: z.array(z.string()).optional(),
          thenBuild: z.boolean().optional(),
          holdAt: z.number().int().optional(),
          held: z.object({ why: z.string() }).optional(),
          dropped: z.object({ at: z.number().int() }).optional(),
          runs: z.array(z.object({ sessionId: z.string(), host: z.string(), at: z.number().int() }))
        })
      )
    })
    .nullable(),
  view: z
    .object({
      state: z.enum(['proposed', 'edited', 'started', 'running', 'done']),
      threads: z.array(
        z.object({
          id: z.string(),
          state: z.enum(['proposed', 'changed', 'waiting', 'due', 'starting', 'held', 'queued', 'running', 'rest', 'landed', 'dropped']),
          waits: z.object({ after: z.array(z.string()).optional(), atOnce: z.boolean().optional() }).optional(),
          sessionId: z.string().optional(),
          host: z.string().optional(),
          title: z.string().optional(),
          ...planStands
        })
      ),
      rounds: z.array(z.object({ id: z.string(), state: z.enum(['released', 'ready', 'held', 'press', 'paused']), holding: z.array(z.string()) })),
      waitLine: z.object({ title: z.string() }).optional()
    })
    .nullable(),
  shown: z.string().optional(),
  begins: z.enum(['now', 'starter', 'ask']).optional(),
  joined: z
    .array(z.object({ sessionId: z.string(), host: z.string(), title: z.string(), threadType: ThreadTypeSchema, master: z.boolean().optional(), round: z.string().nullable(), ...planStands }))
    .optional()
})
/** `sister.get` as the phone reads it: her answers alone. It asks her nothing. */
export const SisterPhoneSchema = z.object({
  exchanges: z.array(
    z.object({
      id: z.number().int(),
      question: z.string(),
      askedAt: z.number(),
      answer: z.string(),
      state: z.enum(['queued', 'reading', 'answering', 'done', 'stopped', 'failed']),
      unknown: z.object({ settle: z.string() }).nullable(),
      error: z.string().nullable()
    })
  ),
  more: z.boolean()
})
export const BatchStoppedSchema = z.object({ stopped: z.boolean() })
/** What `batch.board` answers (contract-batch.ts `BatchBoard`): the phone's board reads it as the desktop's does. */
export const BatchBoardSchema = z.object({
  children: z.array(SessionMetaSchema),
  digests: z.record(z.string(), BoardDigestSchema),
  state: BatchStateSchema,
  status: MasterStatusSchema.nullable().optional(),
  eta: BatchEtaSchema.optional(),
  seen: FeedSeenSchema.optional(),
  past: z.boolean().optional()
})
/** What `session.taskLog` answers (contract.ts `TaskLog`): the phone follows a running item's output by it. */
export const TaskLogSchema = z.object({
  source: z.enum(['file', 'live', 'transcript', 'none']),
  data: z.string(),
  next: z.number().int(),
  lastAt: z.number().int().optional(),
  name: z.string().optional(),
  own: z.boolean().optional(),
  file: z.string().optional(),
  mark: z.string().optional(),
  seam: z.string().optional()
})


// thread resources (contract-resources.ts); a port's forwards (contract-ports.ts)
export const PortForwardInfoSchema = z.object({
  environmentId: z.string(),
  hostName: z.string().nullable(),
  macPort: z.number().int().nullable(),
  error: z.string().nullable()
})
export const ThreadResourceKindSchema = z.enum(THREAD_RESOURCE_KINDS)
export const ThreadResourceSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  environmentId: z.string(),
  kind: ThreadResourceKindSchema,
  identifier: z.string(),
  label: z.string(),
  branch: z.string().nullable(),
  createdAt: z.number().int(),
  removeRequestedAt: z.number().int().nullable(),
  removedAt: z.number().int().nullable(),
  note: z.string().nullable(),
  pid: z.number().int().nullable().optional(),
  callId: z.string().nullable().optional(),
  /** port: `callId` is the listener's by an identity the host verified; absent, a guess (a prototype's preview needs it) */
  callSure: z.boolean().optional(),
  what: z.string().nullable().optional(),
  forwards: z.array(PortForwardInfoSchema).optional()
})
export const ThreadResourceRemovalSchema = z.object({
  id: z.string(),
  outcome: z.enum(['removed', 'waiting', 'failed']),
  note: z.string().nullable()
})
export const ResourcesListSchema = z.object({ resources: z.array(ThreadResourceSchema) })
export const ResourcesRemovedSchema = z.object({ results: z.array(ThreadResourceRemovalSchema) })

// devices on a Mac (contract-hostdevices.ts has the report; the hosts row is an interface)
export const HostDevicesHostSchema = z.object({ environmentId: z.string(), name: z.string(), local: z.boolean() })
export const HostDevicesOkSchema = z.object({ ok: z.literal(true) })
export const HostDeviceOpenedSchema = z.object({ ok: z.literal(true), opened: z.enum(['devices', 'xcode']) })

// deploy from the app (contract-host.ts)
export const HostJobPhaseSchema = z.enum(['idle', 'pending', 'running', 'done'])
export const HostJobStatusSchema = z.object({
  job: HostJobSchema,
  phase: HostJobPhaseSchema,
  target: z.string().nullable(),
  startedAt: z.number().int().nullable(),
  finishedAt: z.number().int().nullable(),
  exit: z.number().int().nullable(),
  stoppable: z.boolean(),
  id: z.string().nullable().optional(),
  built: z.string().optional()
})
export const DeployStatusSchema = HostJobStatusSchema.extend({
  job: z.literal('deploy'),
  installed: z.boolean(),
  installHint: z.string(),
  version: z.string(),
  last: z.string().optional(),
  unbound: z.string().optional()
})
export const HostLogSnapshotSchema = z.object({ text: z.string(), status: HostJobStatusSchema })

// the Mac bridge's thread switch (contract-macbridge.ts MacBridgeThreadState)
export const MacBridgeThreadStateSchema = z.object({
  sessionId: z.string(),
  macPeer: z.string().nullable(),
  inherited: z.boolean(),
  online: z.boolean(),
  registered: z.array(z.string()),
  held: z.number().int().optional()
})

export const GithubInboxAuthSchema = z.object({
  state: z.enum(['ok', 'missing-gh', 'logged-out', 'error']),
  message: z.string()
})
export const GithubInboxPersonSchema = z.object({
  login: z.string(),
  avatarUrl: z.string()
})
export const GithubInboxChecksSchema = z
  .enum(['SUCCESS', 'FAILURE', 'PENDING', 'ERROR', 'EXPECTED'])
  .nullable()
export const GithubInboxReviewDecisionSchema = z.enum([
  '',
  'APPROVED',
  'CHANGES_REQUESTED',
  'REVIEW_REQUIRED'
])
export const GithubInboxItemSchema = z.object({
  kind: z.enum(['issue', 'pr']),
  repo: z.string(),
  number: z.number().int(),
  title: z.string(),
  url: z.string(),
  state: z.enum(['open', 'closed', 'merged']),
  draft: z.boolean(),
  updatedAt: z.string(),
  author: GithubInboxPersonSchema.nullable(),
  assignees: z.array(GithubInboxPersonSchema),
  labels: z.array(z.object({ name: z.string(), color: z.string() })),
  reviewDecision: GithubInboxReviewDecisionSchema,
  headRefName: z.string(),
  baseRefName: z.string(),
  checks: GithubInboxChecksSchema,
  reviewRequested: z.array(z.string())
})
export const GithubInboxRepoSchema = z.object({
  repo: z.string(),
  fetchedAt: z.number().int(),
  error: z.string().nullable(),
  items: z.array(GithubInboxItemSchema)
})
export const GithubInboxSnapshotSchema = z.object({
  viewer: z.string().nullable(),
  auth: GithubInboxAuthSchema,
  fetchedAt: z.number().int().nullable(),
  refreshing: z.boolean(),
  repos: z.array(GithubInboxRepoSchema)
})

export const GitHubWorkItemDetailsSchema = z.object({
  body: z.string(),
  author: z.string(),
  authorAvatarUrl: z.string(),
  baseRefName: z.string(),
  headRefName: z.string(),
  reviewDecision: z.string()
})
export const GitHubWorkItemCommentSchema = z.object({
  id: z.string(),
  kind: z.string(),
  author: z.string(),
  authorAvatarUrl: z.string(),
  body: z.string(),
  createdAt: z.string(),
  url: z.string(),
  state: z.string(),
  path: z.string(),
  line: z.number().int().nullable(),
  resolved: z.boolean(),
  threadId: z.string(),
  get replies(): z.ZodArray<z.ZodLazy<typeof GitHubWorkItemCommentSchema>> {
    return z.array(z.lazy(() => GitHubWorkItemCommentSchema))
  }
})
export const GitHubWorkItemThreadSchema = z.object({
  comments: z.array(GitHubWorkItemCommentSchema),
  truncated: z.boolean(),
  reviewDecision: z.string(),
  baseRefName: z.string(),
  headRefName: z.string()
})
export const GitHubPrFileSchema = z.object({
  path: z.string(),
  additions: z.number().int(),
  deletions: z.number().int()
})
export const GitHubPrDiffSchema = z.object({
  additions: z.number().int(),
  deletions: z.number().int(),
  files: z.array(GitHubPrFileSchema),
  patch: z.string(),
  truncated: z.boolean()
})

// ── remote access ───────────────────────────────────────────────────────

export const RemoteStatusSchema = z.object({
  environmentId: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  port: z.number().int(),
  configuredPort: z.number().int(),
  running: z.boolean(),
  error: z.string().nullable(),
  origin: z.string(),
  publicOrigin: z.string(),
  learnedOrigin: z.string().nullable(),
  contract: z.number().int(),
  stuckMinutes: z.number().int()
})

export const PushStatusSchema = z.object({
  registered: z.boolean(),
  relay: z.enum(['ok', 'none', 'failed']),
  error: z.string().nullable(),
  events: z.array(PushEventSchema),
  updatedAt: z.number().int().nullable()
})

export const RemoteKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  audience: AudienceSchema,
  caps: z.array(CapabilitySchema),
  kind: z.enum(['bearer', 'browser']),
  createdAt: z.number().int(),
  lastUsedAt: z.number().int().nullable(),
  revokedAt: z.number().int().nullable(),
  createdBy: z.string(),
  webhookUrl: z.string().nullable(),
  events: z.array(WebhookEventSchema).nullable()
})

export const RemotePairingSchema = z.object({
  id: z.string(),
  name: z.string(),
  audience: AudienceSchema,
  caps: z.array(CapabilitySchema),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
  consumedAt: z.number().int().nullable(),
  consumedBy: z.string().nullable()
})

export const RemoteSessionSchema = z.object({
  id: z.string(),
  keyId: z.string(),
  keyName: z.string(),
  caps: z.array(CapabilitySchema),
  userAgent: z.string().nullable(),
  createdAt: z.number().int(),
  lastSeenAt: z.number().int(),
  expiresAt: z.number().int()
})

/** `remote.keys.create` → the key and, once only, its token. */
export const CreatedKeySchema = z.object({
  key: RemoteKeySchema,
  token: z.string(),
  webhookSecret: z.string().optional()
})
/** `remote.pairings.create` → the pairing, its code and the link. */
export const CreatedPairingSchema = z.object({
  pairing: RemotePairingSchema,
  code: z.string(),
  url: z.string()
})

// ── the HTTP side of pairing (remote/listener.ts) ───────────────────────

/** What a host runs (src/shared/deployDrift.ts BuildFacts): release.json `n`, `1.0.N`, the commit, the platform, whether it is headless. */
export const BuildFactsSchema = z.object({
  release: z.number().int(),
  version: z.string(),
  sha: z.string().nullable(),
  platform: z.string(),
  headless: z.boolean().optional(),
  worker: z.boolean().optional()
})

/** The relay's host rows (contract-relay.ts HostPresence): a host reachable through this one and its state. */
export { PowerStateSchema, ScreenStateSchema }
export const HostPresenceSchema = z.object({
  environmentId: z.string(),
  name: z.string(),
  hardware: z.string().optional(),
  platform: z.string(),
  link: z.enum(['up', 'down']),
  since: z.number().int(),
  screen: ScreenStateSchema,
  power: PowerStateSchema,
  saver: z.boolean().optional(),
  lastSeenAt: z.number().int().nullable(),
  build: BuildFactsSchema.nullable(),
  features: z.array(z.string()).optional(),
  kind: z.enum(['giver', 'own', 'given', 'managed', 'admin']).optional(),
  managed: z.object({ by: z.string(), sector: z.string() }).optional()
})

/** `GET /api/hello`: public, with `key` when the bearer was accepted. */
export const HelloResponseSchema = z.object({
  environmentId: z.string(),
  /** The hostname, version and build come only with a credential the host accepted. */
  name: z.string().optional(),
  version: z.string().optional(),
  build: BuildFactsSchema.optional(),
  contract: z.number().int(),
  key: z
    .object({
      id: z.string(),
      name: z.string(),
      caps: z.array(CapabilitySchema),
      audience: AudienceSchema
    })
    .optional(),
  /** Hosts reachable through this one with their presence (contract-relay.ts); with a credential the host accepted. */
  hosts: z.array(HostPresenceSchema).optional()
})
/** `POST /api/pair` with `kind: 'key'`: the raw key, readable once. */
export const PairKeyResponseSchema = z.object({
  key: z.string(),
  keyId: z.string(),
  name: z.string(),
  caps: z.array(CapabilitySchema),
  audience: AudienceSchema,
  environmentId: z.string()
})
/** `POST /api/ticket`: a single-use ticket for `/ws?ticket=…`. */
export const TicketResponseSchema = z.object({ ticket: z.string(), expiresIn: z.number().int() })
/** Any `/api/*` failure body. */
export const HttpErrorSchema = z.object({ error: z.string() })

/** fs.media: a file the viewer shows as media, served over `tempcode-asset://file` (and `/asset/file` remotely). */
export const FsMediaSchema = z.object({
  kind: z.enum(['image', 'video', 'audio']),
  mime: z.string(),
  url: z.string(),
  size: z.number().int(),
  mtimeMs: z.number()
})

export type HelloResponse = z.infer<typeof HelloResponseSchema>
export type PairKeyResponse = z.infer<typeof PairKeyResponseSchema>
export type TicketResponse = z.infer<typeof TicketResponseSchema>

// ── a host's activity, as the phone reads it (iOS thread 21) ─────────────
// The sync lines (contract-harness.ts, contract-memory.ts) and the Mac
// bridge's calls past the prompt (contract-macbridge.ts); the devices and
// the deploy job above are the subset's own.

/** `{ ok: true }`: the answer of every method that only acts. */
export const OkSchema = z.object({ ok: z.literal(true) })


export const HarnessEnvironmentStatusSchema = z.object({
  id: z.string(),
  name: z.string(),
  connected: z.boolean(),
  running: z.boolean(),
  files: z.number().int().nullable(),
  sets: z.record(z.string(), z.number().int()).nullable(),
  syncedAt: z.number().int().nullable(),
  lastAttemptAt: z.number().int().nullable(),
  error: z.string().nullable(),
  held: z.object({ files: z.number().int(), from: z.array(z.string()) }).optional()
})
export const HarnessSyncStatusSchema = z.object({
  enabled: z.boolean(),
  skipped: z.number().int(),
  environments: z.array(HarnessEnvironmentStatusSchema),
  pathMap: z.object({ roots: z.record(z.string(), z.string()), prefixes: z.record(z.string(), z.string()) })
})
export const MemoryEnvironmentStatusSchema = z.object({
  id: z.string(),
  name: z.string(),
  connected: z.boolean(),
  running: z.boolean(),
  files: z.number().int().nullable(),
  syncedAt: z.number().int().nullable(),
  lastAttemptAt: z.number().int().nullable(),
  error: z.string().nullable(),
  conflicts: z.number().int()
})
export const MemoryConflictSchema = z.object({
  path: z.string(),
  of: z.string(),
  host: z.string(),
  at: z.number().int()
})
export const MemorySyncStatusSchema = z.object({
  enabled: z.boolean(),
  skipped: z.number().int(),
  environments: z.array(MemoryEnvironmentStatusSchema),
  conflicts: z.array(MemoryConflictSchema)
})

export const MacBridgeHeldSchema = z.object({
  reason: z.enum(['cap', 'load', 'computer']),
  position: z.number().int(),
  load: z.number(),
  limit: z.number(),
  cores: z.number().int(),
  maxRunning: z.number().int(),
  running: z.number().int(),
  computer: z.number().int().optional(),
  maxComputer: z.number().int().optional()
})
export const MacBridgeLoadSchema = z.object({
  load: z.number(),
  cores: z.number().int(),
  limit: z.number(),
  pinned: z.boolean(),
  resumeBelow: z.number(),
  busy: z.boolean(),
  sampledAt: z.number().int()
})
export const MacBridgeCallSchema = z.object({
  id: z.string(),
  environmentId: z.string(),
  hostName: z.string(),
  sessionId: z.string(),
  threadTitle: z.string(),
  kind: z.enum(['read', 'run', 'write', 'computer']),
  method: z.enum([...MAC_METHODS, 'mac.computer']),
  command: z.string().optional(),
  argv: z.array(z.string()).optional(),
  cwd: z.string().optional(),
  path: z.string().optional(),
  computer: z.object({ app: z.string(), window: z.string().nullable() }).optional(),
  status: z.enum(['held', 'running', 'paused']),
  held: MacBridgeHeldSchema.optional(),
  interactive: z.literal(true).optional(),
  createdAt: z.number().int()
})
/** An ask waiting on another of his computers, as the box shows it (shared/farAsks.ts `FarAsk`, lane D1a). */
export const FarAskSchema = z.object({
  computer: z.string(),
  computerName: z.string(),
  target: z.enum(['giver', 'own', 'given', 'managed', 'box']),
  floor: z.string().nullable(),
  request: z.object({
    id: z.string(),
    environmentId: z.string(),
    hostName: z.string(),
    sessionId: z.string(),
    threadTitle: z.string(),
    kind: z.enum(['read', 'run', 'write', 'computer']),
    method: z.enum([...MAC_METHODS, 'mac.computer']),
    command: z.string().optional(),
    argv: z.array(z.string()).optional(),
    cwd: z.string().optional(),
    path: z.string().optional(),
    computer: z.object({ app: z.string(), window: z.string().nullable(), actions: z.array(z.string()) }).optional(),
    createdAt: z.number().int(),
    expiresAt: z.number().int()
  })
})
export const MacBridgeActivityHostSchema = z.object({
  environmentId: z.string(),
  name: z.string(),
  policy: MacBridgePolicySchema,
  registered: z.boolean(),
  maxRunning: z.number().int(),
  maxThreads: z.number().int(),
  running: z.number().int(),
  held: z.number().int(),
  threads: z.number().int(),
  pending: z.number().int()
})
export const MacBridgeActivitySchema = z.object({
  hosts: z.array(MacBridgeActivityHostSchema),
  load: MacBridgeLoadSchema,
  calls: z.array(MacBridgeCallSchema),
  at: z.number().int()
})

// ── pushes a remote socket receives ─────────────────────────────────────

const push = <P extends string, S extends z.ZodRawShape>(
  name: P,
  shape: S
): z.ZodObject<{ push: z.ZodLiteral<P> } & S> => z.object({ push: z.literal(name), ...shape })

export const HelloPushSchema = push('hello', {
  environmentId: z.string(),
  name: z.string().optional(),
  hardware: z.string().optional(),
  contract: z.number().int(),
  caps: z.array(CapabilitySchema),
  features: z.array(z.string()).optional(),
  key: z.object({ id: z.string(), name: z.string() }).optional(),
  build: BuildFactsSchema.optional(),
  hosts: z.array(HostPresenceSchema).optional(),
  via: z.string().optional(),
  presence: HostPresenceSchema.optional()
})
export const ResyncPushSchema = push('resync', {})
/** A relayed host's presence changed: the whole list (contract-relay.ts). */
export const PresencePushSchema = push('presence', { hosts: z.array(HostPresenceSchema) })
/** The computer's one name moved (src/main/hostLabel.ts). */
export const HostNamePushSchema = push('host-name', { name: z.string() })
/** A computer as `hosts.facts` answers it and the `hosts` push carries it (hostFacts.ts `HostEntry`). */
export const HostEntrySchema = HostPresenceSchema.extend({ facts: HostFactsSchema, own: z.literal(true).optional() })
/** `hosts.facts`: every computer the host knows, and his order of them. */
export const HostsAnswerSchema = z.object({ hosts: z.array(HostEntrySchema), order: z.array(z.string()), marks: z.record(z.string(), HostMarkSchema).optional(), held: z.array(z.string()).optional(), balance: z.boolean().optional() })
/** One computer's presence or facts moved: its `hosts.facts` entry (hostFacts.ts). */
export const HostsPushSchema = push('hosts', { host: HostEntrySchema })
/** `sync.status` and `sync.now` (syncStatus.ts): every computer the box knows, in his order, with its records. */
export const SyncComputerSchema = z.object({
  environmentId: z.string(),
  name: z.string(),
  link: z.enum(['up', 'down']),
  own: z.literal(true).optional(),
  records: z.array(SyncStatusSchema)
})
export const SyncAnswerSchema = z.object({ computers: z.array(SyncComputerSchema) })
/** `fleet.wants` as the phone reads it (fleetWant.ts): each computer's open want, without who asked, and the holds. */
export const FleetWantPhoneSchema = z.object({
  id: z.string(),
  docket: z.object({ when: z.enum(['idle', 'now']) }).optional(),
  apps: z.array(z.string()).optional(),
  at: z.number(),
  gated: z.literal(true).optional()
})
export const FleetHoldSchema = z.object({ item: z.string(), version: z.string(), failedOn: z.string(), why: z.string().optional(), at: z.number() })
export const FleetWantsPhoneSchema = z.object({ wants: z.record(z.string(), FleetWantPhoneSchema), holds: z.array(FleetHoldSchema) })
/** An agent app as `doctor.get {updates: true}` says it (contract.ts `DoctorReport`, agentApps.ts `AgentAppUpdate`). */
export const DoctorAppPhoneSchema = z.object({
  found: z.boolean(),
  version: z.string().optional(),
  update: z
    .object({
      newest: z.string().optional(),
      behind: z.boolean(),
      canUpdate: z.boolean(),
      command: z.string().optional(),
      why: z.string().optional(),
      waitingOn: z.number().int().optional()
    })
    .optional(),
  olderThreads: z.array(z.object({ version: z.string(), count: z.number().int() })).optional()
})
/** `doctor.get` as the phone reads it: the agent apps alone, each absent on a host too old to report it. */
export const DoctorAppsPhoneSchema = z.object({
  claude: DoctorAppPhoneSchema.optional(),
  codex: DoctorAppPhoneSchema.optional(),
  muse: DoctorAppPhoneSchema.optional(),
  antigravity: DoctorAppPhoneSchema.optional(),
  cursor: DoctorAppPhoneSchema.optional()
})
/** His order of computers moved: the whole order (environment ids, first is first). */
export const HostsOrderPushSchema = push('hosts-order', { order: z.array(z.string()), marks: z.record(z.string(), HostMarkSchema).optional(), held: z.array(z.string()).optional(), balance: z.boolean().optional() })
/** Copies waiting on this computer for his press (copy.held, lane N6). */
export const CopiesHeldPushSchema = push('copies-held', {
  held: z.array(z.object({ id: z.string(), name: z.string(), size: z.number(), from: z.string().nullable(), at: z.number() }))
})
export const WorkspacesPushSchema = push('workspaces', { workspaces: z.array(WorkspaceMetaSchema) })
export const ProjectsPushSchema = push('projects', { projects: z.array(ProjectMetaSchema) })
export const EventsPushSchema = push('events', {
  sessionId: z.string(),
  rows: z.array(EventRowSchema)
})
export const SessionsPushSchema = push('sessions', { sessions: z.array(SessionMetaSchema) })

export const LiveEditSchema = z.object({
  cwd: z.string(),
  sessionIds: z.array(z.string()),
  edit: z.object({
    path: z.string(),
    kind: z.enum(['changed', 'created', 'deleted']),
    adds: z.number().int().optional(),
    dels: z.number().int().optional(),
    diff: z.string().nullable(),
    bytes: z.number().int().optional(),
    burst: z.boolean().optional(),
    settled: z.boolean().optional(),
    ts: z.number().int()
  })
})
export const LiveEditsPushSchema = push('live-edits', { items: z.array(LiveEditSchema) })

export const BuildOutputSchema = z.object({
  path: z.string(),
  abs: z.string(),
  size: z.number().int(),
  mtimeMs: z.number(),
  fresh: z.boolean()
})
export const BuildRunSchema = z.object({
  id: z.string(),
  status: z.enum(['running', 'ok', 'failed', 'cancelled']),
  command: z.string(),
  cwd: z.string(),
  branch: z.string().nullable(),
  startedAt: z.number().int(),
  endedAt: z.number().int().optional(),
  exitCode: z.number().int().optional(),
  outputs: z.array(BuildOutputSchema)
})
export const BuildUpdateSchema = z.object({
  projectId: z.string(),
  run: BuildRunSchema,
  lines: z.array(z.string()).optional()
})
export const BuildsPushSchema = push('builds', { items: z.array(BuildUpdateSchema) })
export const QueuePushSchema = push('queue', {
  sessionId: z.string(),
  items: z.array(QueuedMessageSchema)
})
/** A thread's notes as `session.notes.get` answers and the `notes` push carries (contract.ts ThreadNotesDoc). */
export const ThreadNotesDocSchema = z.object({
  text: z.string(),
  updatedAt: z.number().nullable(),
  path: z.string().nullable()
})
export const NotesPushSchema = push('notes', { sessionId: z.string(), doc: ThreadNotesDocSchema })
/** A prototype's looks moved (a look pinned, a pick, a note): every client follows (looks.ts). */
export const LooksPushSchema = push('looks', { sessionId: z.string(), looks: ThreadLooksSchema })
export const ModelTestsPushSchema = push('tests.run', { runId: z.string() })
export const SessionRemovedPushSchema = push('session-removed', { sessionIds: z.array(z.string()) })
export const SessionMovedPushSchema = push('session-moved', { id: z.string(), sessionIds: z.array(z.string()), to: z.string() })
export const BootResumePushSchema = push('boot-resume', { count: z.number().int(), at: z.number().int() })
/** The whole accounts snapshot, to every socket, whenever it rebuilds (index.ts); headroom changes at most every 5 s. */
export const AccountsPushSchema = push('accounts', { snapshot: AccountsSnapshotSchema })
export const BatchPushSchema = push('batch', { state: BatchStateSchema })
// The pushes a socket watching a master's board hears (boardWatch.ts): the phone's board is one.
export const BatchDeltaPushSchema = push('batch-delta', { state: BatchPushStateSchema })
export const BoardPushSchema = push('board', { masterId: z.string(), sessionId: z.string(), digest: BoardDigestSchema, rev: z.number().int().optional() })
export const BoardStatusPushSchema = push('board-status', { masterId: z.string(), status: MasterStatusSchema.nullable() })
/** The batch's outlook moved (when it is done, what has not started): the phone's board draws its times from it. */
export const BoardEtaPushSchema = push('board-eta', { masterId: z.string(), eta: BatchEtaSchema, rev: z.number().int().optional() })
/** A batch's finish as shown moved, came or went: the phone's Masters page keeps `MasterBrief.eta` current by it. */
export const MasterEtaPushSchema = push('master-eta', { masterId: z.string(), eta: EtaSchema.nullable() })
/** A master's status line read only late: a brief answered without it takes it (the phone's Masters page asks again). */
export const MasterLinePushSchema = push('master-line', { masterId: z.string(), line: z.string().nullable(), lineAt: z.number().int().nullable() })
/** A master's run plan, or what its page shows of it, moved: a phone that shows it asks `runPlan.get`. */
export const RunPlanPushSchema = push('run-plan', { masterId: z.string(), rev: z.number().int(), seq: z.number().int(), state: z.enum(['proposed', 'edited', 'started', 'running', 'done']), toApprove: z.number().int() })
export const RunPlanLivePushSchema = push('run-plan-live', { masterId: z.string(), shown: z.string() })
/** What he has seen of a master's account moved: the desktop and the phone draw one split. */
export const BoardSeenPushSchema = push('board-seen', { masterId: z.string(), seen: FeedSeenSchema })
export const ResourcesPushSchema = push('resources', {
  sessionId: z.string(),
  resources: z.array(ThreadResourceSchema)
})
export const HostDevicesPushSchema = push('host.devices', { report: HostDevicesReportSchema })
export const HostLogPushSchema = push('host-log', {
  job: HostJobSchema,
  append: z.string().optional(),
  reset: z.boolean().optional(),
  status: HostJobStatusSchema
})
export const MacBridgeHeldPushSchema = push('macBridge.held', { sessionId: z.string(), held: z.number().int() })
/** Work (contract-work.ts): the switch's state on the host, to every client. The phone reads it (milestone 46), and a pillar's pushes join the subset the same way. */
export const WorkPushSchema = push('work', { settings: WorkSettingsSchema })

// ── Work on the phone (milestone 46): the Outbox, Results, LifeOS's state and Away ──
export const UndoSpecSchema = z.object({ pillar: PillarIdSchema, verb: z.string(), args: z.unknown(), label: z.string().optional() })
export const WorkResultSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  rootId: z.string(),
  workspaceId: z.string().nullable(),
  kind: z.string(),
  summary: z.string(),
  account: z.string().nullable(),
  ref: z.unknown(),
  undo: UndoSpecSchema.nullable(),
  undoneAt: z.number().int().nullable(),
  createdAt: z.number().int()
})
export const OutboxGrantSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  kind: ActKindSchema,
  matcher: z.unknown(),
  label: z.string(),
  madeFrom: HeldRefSchema,
  routineId: z.string().nullable(),
  createdAt: z.number().int(),
  removedAt: z.number().int().nullable()
})
export const ToolRuleRowSchema = z.object({
  tool: z.string(),
  words: z.string(),
  description: z.string(),
  hints: ToolHintsSchema,
  suggested: z.enum(['runs', 'held']),
  rule: ToolRuleSchema.nullable(),
  changed: z.boolean()
})
export const ToolRulesCardSchema = z.object({
  addonId: z.string(),
  name: z.string(),
  workspaceId: z.string().nullable(),
  forWork: z.boolean(),
  lifeos: z.boolean(),
  unreviewed: z.number().int(),
  tools: z.array(ToolRuleRowSchema)
})
export const OutboxListSchema = z.object({ items: z.array(OutboxItemSchema), waiting: z.number().int() })
/** `work.outbox.decide`'s answer: each item's result for a press on items, or the request as it stands for a press on a request. */
export const OutboxDecideAnswerSchema = z.object({ results: z.array(DecisionResultSchema).optional(), request: OutboxRequestSchema.optional() })
/** `work.outbox.undoSend`'s answer: whether it came back, and the item as it stands. */
export const OutboxUndoSendSchema = z.object({ back: z.boolean(), item: OutboxItemSchema.optional() })
export const LifeosStatusSchema = z.object({ lifeos: LifeosStateSchema, keys: z.array(LifeosKeyStateSchema), sectorGeneration: z.number().optional() })
export const AwaySnapshotSchema = z.object({
  state: AwayStateSchema,
  decided: AwayDecidedSchema,
  spacesHeld: z.boolean().optional(),
  /** This host's workspaces by the key Away knows them by: only in the answer to an `away.get` that asked for `places`. */
  places: z.array(z.object({ workspaceId: z.string(), key: z.string(), name: z.string() })).optional()
})
/** Something in the Outbox changed: how many wait, and the item that changed (no picture). To keys that can approve. */
export const WorkOutboxPushSchema = push('work.outbox', { waiting: z.number().int(), unreviewed: z.number().int(), failed: z.number().int().optional(), item: OutboxItemSchema.optional() })
/** A Result was made or undone. */
export const WorkOutboxResultPushSchema = push('work.outbox.result', { result: WorkResultSchema })
/** A thread's request was made, answered, declined or ran out. To keys that can approve. */
export const WorkOutboxRequestPushSchema = push('work.outbox.request', { request: OutboxRequestSchema })
/** This host's LifeOS sign-in and its sector keys. */
export const WorkLifeosPushSchema = push('work.lifeos', { status: LifeosStatusSchema })
/** The capture pillar (contract-work-capture.ts): the phone's voice note reads where it went last, then files. */
export const CaptureStateSchema = z.object({
  host: z.string(),
  last: SectorKeySchema.nullable(),
  homes: z.array(SectorKeySchema),
  jobs: z.array(z.object({ sector: SectorKeySchema, name: z.string() })).optional(),
  connected: z.boolean(),
  lifeos: z.enum(LifeosStateSchema.options.map((o) => o.shape.state.value) as [LifeosStateName, ...LifeosStateName[]]).optional()
})
export const CaptureFiledSchema = z.object({
  taskId: z.string(),
  kept: z.array(z.string()),
  threadId: z.string().optional(),
  threadError: z.string().optional()
})
/** Work search (docs/agents/work-search.md "The wire"): one host's answer to `work.search.query`, at either speed. The hit is the
 * contract's own, so the phone sends back to `work.search.opened` the very hit it was given. */
export const SearchAnswerSchema = z.object({
  groups: z.array(z.object({ source: z.string(), kind: z.string(), label: z.string(), hits: z.array(SearchHitSchema), more: z.boolean() })),
  pending: z.array(z.object({ source: z.string(), kind: z.string() })),
  quiet: z.array(z.object({ cause: z.string(), line: z.string() })),
  searched: z.number().int().optional(),
  deeper: z.array(z.string()).optional()
})
/** The money pillar (contract-work-money.ts): the phone's receipt reads which jobs a host keeps, asks the one parser for its own reader's lines, then sends the scan. */
export const MoneyStateSchema = z.object({
  host: z.string(),
  jobs: z.array(z.object({ workspaceId: z.string(), name: z.string(), sector: SectorKeySchema.nullable(), made: z.boolean(), categories: z.array(z.string()) }))
})
export const MoneyReceiptFieldsSchema = z.object({
  amount: z.number().nullable(),
  date: z.string().nullable(),
  who: z.string().nullable(),
  category: z.string().nullable()
})
export const MoneyReceivedSchema = z.object({
  id: z.string(),
  state: z.enum(['partial', 'reading', 'ready', 'filed', 'dropped']),
  suggested: z.boolean().optional()
})
/** Away from computer: the state and the stretch's tally, on each change. */
export const AwayPushSchema = push('away', { state: AwayStateSchema, decided: AwayDecidedSchema, spacesHeld: z.boolean().optional() })

// ── house rules (contract-work-rules.ts, milestone 39) on the phone ──
export const HouseRuleSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  text: z.string(),
  on: z.boolean(),
  proposalId: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})
export const EditOpSchema = z.object({ op: z.enum(['=', '-', '+']), text: z.string() })
export const DraftEditSchema = z.object({ draftId: z.string(), to: z.string(), subject: z.string(), sentAt: z.number().int(), ops: z.array(EditOpSchema) })
export const RuleProposalSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  text: z.string(),
  line: z.string(),
  state: z.enum(['open', 'later', 'dismissed', 'added']),
  ruleId: z.string().nullable(),
  edits: z.array(DraftEditSchema),
  updatedAt: z.number().int()
})
export const RulesPageSchema = z.object({ rules: z.array(HouseRuleSchema), proposals: z.array(RuleProposalSchema) })
export const VoiceFactsSchema = z.object({ on: z.boolean(), count: z.number().int().nullable(), since: z.number().int().nullable(), from: z.array(z.string()), error: z.string().optional() })
/** A workspace's rules or proposals changed: a page on screen reads again. */
export const WorkRulesPushSchema = push('work.rules', { workspaceId: z.string() })

// ── guest links (contract-work-guests.ts, milestone 31) in the phone's Settings → Work ──
export const GuestLinkRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  // What the phone reads of a link's item: a LifeOS row's or a file's (whose host and path it leaves alone).
  source: z.object({ at: z.string(), table: z.enum(['docs', 'sheets', 'projects']), id: z.string() }),
  title: z.string(),
  role: z.enum(GUEST_ROLES),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
  revokedAt: z.number().int().nullable(),
  by: z.enum(['owner', 'agent']),
  lastOpenedAt: z.number().int().nullable(),
  open: z.number().int(),
  downloads: z.array(z.enum(GUEST_DOWNLOADS)).optional(),
  lastDownload: z.object({ format: z.enum(GUEST_DOWNLOADS), at: z.number().int() }).nullable().optional(),
  // Who may open it, and who proved an email under it; both absent for a link with no rule.
  access: z.discriminatedUnion('kind', [z.object({ kind: z.literal('anyone') }), z.object({ kind: z.literal('emails'), emails: z.array(z.string()) }), z.object({ kind: z.literal('domain'), domains: z.array(z.string()) })]).optional(),
  people: z.array(z.object({ id: z.string(), email: z.string(), name: z.string(), via: z.enum(GUEST_WAYS), provedAt: z.number().int(), lastSeenAt: z.number().int().nullable(), open: z.number().int(), removedAt: z.number().int().nullable() })).optional(),
  peopleCount: z.number().int().optional()
})
/** A host's guest links changed. */
export const WorkGuestsPushSchema = push('work.guests', {})
// ── Work on the phone, milestone 47: LifeOS's screens and a thread's items ──
// A phone view of a pillar's answer keeps only the fields the phone draws; its pin (`Reads`) holds
// that every one of them is still in the server's type, with the same meaning.
export const LifeosJwtAnswerSchema = z.object({
  ok: z.boolean(),
  jwt: z.string().optional(),
  expiresAt: z.number().int().optional(),
  url: z.string().optional(),
  state: z.string().optional()
})
export const MailSendAnswerSchema = z.object({ id: z.string(), via: z.enum(['hold', 'owner']) })
/** `work.mail.waiting`: a workspace's Waiting on settings; `days` null when LifeOS did not answer (`error`). */
export const MailWaitingSchema = z.object({ days: z.number().nullable(), routine: z.boolean(), routineId: z.string().optional(), error: z.string().optional() })
/** `work.mail.sendNow`: when the mail goes now, after LifeOS's undo time. */
export const MailSendNowSchema = z.object({ sendAt: z.number() })
/** `work.mail.cancel`: false when the mail was already on its way. */
export const MailCancelSchema = z.object({ back: z.boolean() })
/** `work.mail.chat.find`: the job's chats about one mail, newest first. */
export const MailChatFoundSchema = z.object({ sessionIds: z.array(z.string()) })
/** `video.open`'s answer, flat for the phone (its own union is tagged by a boolean): a stream and its ticket, or why not. */
export const VideoOpenWireSchema = z.object({
  ok: z.boolean(),
  stream: z.string().optional(),
  ticket: z.string().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  fps: z.number().int().optional(),
  drive: z.boolean().optional(),
  reason: z.enum(VIDEO_REFUSALS).optional()
})
/** `computer.sessions`: this host's service and every thread being driven on it, as the `computer` push carries them. */
export const ComputerSessionsAnswerSchema = z.object({ service: ComputerServiceStateSchema, sessions: z.array(ComputerSessionRowSchema) })
export const RulesForDraftSchema = z.object({ workspaceId: z.string().nullable(), proposals: z.array(RuleProposalSchema) })
export const WorkspaceWorkSettingsWireSchema = z.object({ mayUseDesktop: z.array(z.string()), model: z.string().optional(), reasoning: z.string().optional(), voice: z.boolean(), windowsVm: z.boolean().optional(), oneKind: z.boolean().optional(), keepThreads: z.boolean().optional() })
export const GuestTicketSchema = z.object({ url: z.string(), expiresAt: z.number().int() })
/** A link made: the address once; a repeat of the phone's attempt key answers `again` and no address (guests/attempts.ts). */
export const GuestCreatedSchema = z.object({ link: GuestLinkRowSchema, url: z.string().optional(), again: z.literal(true).optional() })
export const CanvasItemsSchema = z.object({ items: z.array(CanvasItemSchema) })
/** `work.canvas.mentions` (src/shared/work/mentions.ts): what the composer's `@` offers, each hit the chip a pick puts in the box, and the kinds that could not be searched. */
export const MentionHitSchema = z.object({ chip: ContextChipSchema, detail: z.string().optional(), at: z.number().optional() })
export const MentionAnswerSchema = z.object({ hits: z.array(MentionHitSchema), failed: z.array(z.enum(CHIP_KINDS)) })
/** A thread's open items changed: the whole list, in tab order; `opened` the one an open just showed. */
export const WorkCanvasPushSchema = push('work.canvas', { sessionId: z.string(), items: z.array(CanvasItemSchema), opened: z.string().optional() })
/** A mail's file on its way to the host (`work.canvas.fetch`): `total` null while LifeOS's store has not said. */
export const WorkCanvasFetchPushSchema = push('work.canvas.fetch', { sessionId: z.string(), itemId: z.string(), received: z.number(), total: z.number().nullable() })
/** `work.canvas.fetch`: the fetched file's size on the host. */
export const CanvasFetchedSchema = z.object({ size: z.number() })
/** `work.canvas.read`: a range of a fetched file, base64. */
export const CanvasBytesSchema = z.object({ data: z.string(), size: z.number() })
/** `work.canvas.keep`: Save to workspace's copy, its path and the name it took ("Budget (1).xlsx"). */
export const CanvasKeptSchema = z.object({ path: z.string(), name: z.string() })
/** Bytes of a file the phone draws itself (a PDF, a deck's render), a frame at a time. */
export const FileBytesSchema = z.object({ data: z.string(), size: z.number(), rev: z.string() })
/** `work.pdf.first`: the first page as one picture of the version the view named. */
export const PdfFirstPageSchema = z.object({ png: z.string(), rev: z.string(), width: z.number(), pages: z.number().int().optional() })
export const Base64DataSchema = z.object({ data: z.string() })
/** A slice of a media file by its token (`media.read`, admin): the phone's path to a proxy, an original or a picture. */
export const MediaRangeSchema = z.object({ dataBase64: z.string(), mime: z.string(), size: z.number(), mtimeMs: z.number() })
/** `fs.page`: any file inside the host's fence, by the token its bytes are read with. */
export const FsPageSchema = z.object({ token: z.string(), path: z.string(), web: z.boolean() })
/** `fs.pagePart` as the phone reads it: a slice, or `redirect` for a folder; one struct, since Swift cannot tell two bare objects apart. */
export const FsPagePartPhoneSchema = z.object({
  dataBase64: z.string().optional(),
  mime: z.string().optional(),
  size: z.number().optional(),
  mtimeMs: z.number().optional(),
  redirect: z.boolean().optional()
})
/** `attachment.readRange`: raw bytes of any file inside the host's fence. */
export const AttachmentRangeSchema = z.object({ dataBase64: z.string(), size: z.number() })
export const PageReadSchema = z.object({ html: z.string() })
export const FsEntrySchema = z.object({ name: z.string(), kind: z.enum(['file', 'dir']), size: z.number() })
export const FsProjectFileSchema = z.object({ name: z.string(), path: z.string(), relative: z.string() })
/** Resources made for him (contract-resources-made.ts): a row, and what one opens as. */
export const MadeOpenSchema = z.discriminatedUnion('at', [
  z.object({ at: z.literal('saved') }),
  z.object({ at: z.literal('page'), sessionId: z.string(), pageId: z.string() }),
  z.object({ at: z.literal('looks'), sessionId: z.string() }),
  z.object({ at: z.literal('markdown'), path: z.string() }),
  z.object({ at: z.literal('work'), workspaceId: z.string(), source: z.unknown() })
])
export const MadeVersionSchema = z.object({
  id: z.string(),
  title: z.string(),
  madeAt: z.number(),
  changedAt: z.number(),
  open: MadeOpenSchema,
  shown: z.literal(true).optional(),
  about: z.string().optional()
})
export const MadeRowSchema = z.object({
  id: z.string(),
  kind: z.enum(MADE_KINDS),
  title: z.string(),
  by: z.object({ sessionId: z.string(), title: z.string(), provider: z.string(), model: z.string(), reasoning: z.string().nullable() }),
  house: z.object({ masterId: z.string().nullable(), projectId: z.string().nullable(), workspaceId: z.string().nullable() }),
  madeAt: z.number(),
  changedAt: z.number(),
  count: z.object({ n: z.number(), noun: z.string() }).optional(),
  thumb: z.string().optional(),
  previews: z.object({ light: z.string(), dark: z.string() }).optional(),
  filed: z.boolean().optional(),
  pinned: z.boolean().optional(),
  seen: z.boolean().optional(),
  archived: z.boolean().optional(),
  private: z.boolean().optional(),
  open: MadeOpenSchema,
  shown: z.literal(true).optional(),
  about: z.string().optional(),
  earlier: z.array(MadeVersionSchema).optional()
})
export const MadeListPhoneSchema = z.object({ rows: z.array(MadeRowSchema), next: z.string().optional() })
/** `resources.made.change` as the phone reads it, for `open` alone: one of these fields says which viewer. */
export const MadeViewPhoneSchema = z.object({
  html: z.string().optional(),
  page: z.object({ sessionId: z.string(), pageId: z.string(), title: z.string(), kit: z.number() }).optional(),
  set: z.string().optional(),
  text: z.string().optional(),
  workspaceId: z.string().optional(),
  source: z.unknown().optional(),
  about: z.string().optional()
})
/** A set of pictures as the phone draws it: `src` is an asset address of the set's own computer. */
export const PictureSetPhoneSchema = z.object({
  title: z.string(),
  pictures: z.array(z.object({ id: z.string(), w: z.number().optional(), h: z.number().optional(), label: z.string().optional(), caption: z.string().optional(), src: z.string() }))
})
/** A box on a page as shares of its width and height, origin top left (`Bbox`): x0, y0, x1, y1. */
const PdfBoxPhoneSchema = z.array(z.number())
const PdfValuePhoneSchema = z.union([z.string(), z.boolean(), z.null()])
/** One field of a form as the phone's reader draws and fills it (`PdfField`); where a value came from, the newest first. */
export const PdfFieldPhoneSchema = z.object({
  key: z.string(),
  label: z.string(),
  /** text, checkbox, choice, signature or date (`PDF_FIELD_TYPES`): a string, since Swift cannot name a member enum `Type` */
  type: z.string(),
  page: z.number().int(),
  bbox: PdfBoxPhoneSchema,
  value: PdfValuePhoneSchema,
  proposed: PdfValuePhoneSchema.optional(),
  state: z.enum(['empty', 'proposed', 'accepted', 'needs-owner']),
  provenance: z.array(z.object({ label: z.string(), quote: z.string().optional() })),
  options: z.array(z.string()).optional()
})
/** A highlight (`PdfMark`): one box per line of the words under it, and his note. */
export const PdfMarkPhoneSchema = z.object({ id: z.string(), page: z.number().int(), quads: z.array(PdfBoxPhoneSchema), text: z.string(), note: z.string().optional(), by: z.string(), at: z.number() })
export const PdfPhoneViewSchema = z.object({
  itemId: z.string(),
  name: z.string(),
  size: z.number(),
  rev: z.string(),
  missing: z.object({ asOf: z.number() }).optional(),
  /** absent from a host before the reader's highlights and fields (M3b): the phone draws none */
  fields: z.array(PdfFieldPhoneSchema).optional(),
  marks: z.array(PdfMarkPhoneSchema).optional(),
  xfaOnly: z.boolean().optional(),
  formError: z.string().optional()
})
export const DeckPhoneViewSchema = z.object({
  itemId: z.string(),
  name: z.string(),
  rev: z.string(),
  slides: z.array(
    z.object({
      key: z.string(),
      /** the slide's id, by which one slide's own picture is read first (`work.slides.slide`) */
      id: z.number().int().optional(),
      /** its own picture's rev and size: the first slide is read alone, pinned to that rev, before the whole render */
      pic: z.object({ rev: z.string(), size: z.number() }).optional(),
      number: z.number().int().nullable(),
      title: z.string(),
      /** the speaker notes, under the slide in the phone's reader */
      notes: z.string().optional(),
      hidden: z.boolean(),
      from: z.enum(['file', 'proposed']),
      page: z.number().int(),
      change: z.string().nullable(),
      tint: z.enum(['add', 'del']).nullable()
    })
  ),
  changes: z.array(z.object({ id: z.string(), kind: z.enum(['changed', 'added', 'removed', 'moved']), slideId: z.number().int(), label: z.string() })),
  renders: z.object({ file: z.object({ rev: z.string(), size: z.number(), pages: z.number().int() }).nullable(), proposed: z.object({ rev: z.string(), size: z.number(), pages: z.number().int() }).nullable() }),
  renderError: z.string().optional()
})
export const MediaPlaySchema = z.discriminatedUnion('via', [
  z.object({ via: z.literal('original'), url: z.string(), mime: z.string(), table: FrameTableSchema }),
  z.object({ via: z.literal('proxy'), url: z.string(), table: FrameTableSchema, why: z.string() }),
  z.object({ via: z.literal('hls'), init: z.string(), segments: z.array(z.object({ start: z.number(), duration: z.number() })), ended: z.boolean(), mime: z.string(), table: FrameTableSchema, why: z.string() }),
  z.object({ via: z.literal('image'), url: z.string(), width: z.number(), height: z.number(), converted: z.string().optional() }),
  z.object({ via: z.literal('tiles'), preview: z.string(), width: z.number(), height: z.number(), tile: z.number(), overlap: z.number(), levels: z.number().int(), minLevel: z.number().int(), format: z.literal('jpg') })
])
export const MediaPhoneNoteSchema = z.object({
  id: z.string(),
  kind: z.enum(['comment', 'chapter']),
  anchor: z.object({ versionId: z.string(), frame: z.number().int().optional(), durationFrames: z.number().int().optional() }),
  body: z.string(),
  by: z.string(),
  state: z.enum(['kept', 'suggested']),
  resolved: z.boolean(),
  parentId: z.string().optional(),
  createdAt: z.number().int()
})
export const MediaPhoneViewSchema = z.object({
  itemId: z.string(),
  kind: z.enum(['video', 'image']),
  versions: z.array(
    z.object({
      id: z.string(),
      n: z.number().int(),
      name: z.string(),
      state: z.enum(['probing', 'preparing', 'ready', 'failed']),
      error: z.string().optional(),
      plays: z.array(MediaPlaySchema)
    })
  ),
  notes: z.array(MediaPhoneNoteSchema),
  rev: z.number().int()
})
export const MeetingPhoneSchema = z.object({
  itemId: z.string(),
  title: z.string(),
  status: z.string(),
  error: z.string().optional(),
  durationSec: z.number(),
  speakers: z.array(z.object({ id: z.string(), label: z.string(), name: z.string().nullable() })),
  segments: z.array(z.object({ id: z.string(), speaker: z.string().nullable(), start: z.number(), end: z.number().nullable(), text: z.string() })),
  /** the recording, when there is one to play: the phone reads it by range (`work.meetings.recording`) */
  media: z.object({ kind: z.enum(['audio', 'video']) }).optional(),
  /** the tasks it yielded, each waiting on his word until he files or drops it (`work.meetings.decide`) */
  notes: z
    .object({
      actions: z.array(
        z.object({ id: z.string(), text: z.string(), due: z.string().optional(), state: z.enum(['proposed', 'filed', 'rejected']), at: z.number().nullable() })
      )
    })
    .nullable()
    .optional()
})
export const MeetingAnswerSchema = z.object({ meeting: MeetingPhoneSchema.nullable() })
/** `work.meetings.decide`: the meeting after his word, and each task LifeOS would not file with why. */
export const MeetingDecideAnswerSchema = z.object({ meeting: MeetingPhoneSchema, failed: z.array(z.object({ id: z.string(), error: z.string() })) })
/** `work.meetings.recording`: a range of the original recording, its name and whole size. */
export const MeetingRecordingRangeSchema = z.object({ name: z.string(), size: z.number(), dataBase64: z.string() })
export const FormResponsesSchema = z.object({ rev: z.number().int(), columns: z.array(z.object({ id: z.string(), label: z.string() })), rows: z.array(z.array(z.string())), count: z.number().int(), cut: z.boolean() })
/** The sheet a dashboard's numbers come from (contract-work-dashboards.ts `DashSheet`): the phone opens it where it has its place (M5b). */
export const DashSheetPhoneSchema = z.discriminatedUnion('at', [
  z.object({ at: z.literal('lifeos'), table: z.literal('sheets'), id: z.string() }),
  z.object({ at: z.literal('file'), host: z.string(), path: z.string() }),
  z.object({ at: z.literal('msform'), host: z.string(), workspaceId: z.string(), formId: z.string(), tenant: z.string() })
])
/** Where a block's numbers come from: what it counts in words, and its sheet; a figure an agent set from a service has none. */
export const DashFromPhoneSchema = z.object({ counts: z.string(), sheet: DashSheetPhoneSchema.optional(), sheetTitle: z.string().optional() })
export const DashBlockPhoneSchema = z.discriminatedUnion('kind', [
  z.object({ id: z.string(), kind: z.literal('heading'), text: z.string() }),
  z.object({ id: z.string(), kind: z.literal('text'), text: z.string() }),
  z.object({ id: z.string(), kind: z.literal('figures'), figures: z.array(z.object({ id: z.string(), label: z.string(), sub: z.string().optional(), value: z.string().nullable(), from: DashFromPhoneSchema.optional() })) }),
  z.object({ id: z.string(), kind: z.literal('chart'), title: z.string(), bars: z.array(z.object({ label: z.string(), value: z.number() })), from: DashFromPhoneSchema.optional() }),
  z.object({ id: z.string(), kind: z.literal('table'), title: z.string(), head: z.array(z.string()), rows: z.array(z.array(z.string())), numeric: z.array(z.boolean()), from: DashFromPhoneSchema.optional() })
])
export const DashboardPhoneViewSchema = z.object({ itemId: z.string(), rev: z.number().int(), title: z.string(), blocks: z.array(DashBlockPhoneSchema), asOf: z.number().nullable(), stale: z.boolean(), failed: z.string().nullable() })
export const HistoryVersionsPhoneSchema = z.object({
  versions: z.array(z.object({ id: z.string(), at: z.number(), label: z.string().optional(), by: z.array(z.string()) })),
  shared: z.boolean(),
  names: z.record(z.string(), z.string())
})
/** `work.history.restore`: written at once (with the version cut just before, which Undo goes back to), or, on a document others can open, a branch of suggestions. */
export const HistoryWritePhoneSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('direct'), versionId: z.string().optional(), beforeVersionId: z.string().optional() }),
  z.object({ mode: z.literal('branch'), branchId: z.string(), versionId: z.string() })
])
const InlineOpWireSchema = z.object({ op: z.enum(['=', '-', '+']), text: z.string() })
/** A document's render for the phone's Page Preview (`work.formats.preview`): which, how large, how many pages. */
export const PreviewAnswerPhoneSchema = z.object({ rev: z.string(), size: z.number(), pages: z.number().int() })
/** One range of a render's PDF, base64 (`work.formats.previewRead`). */
export const PreviewBytesSchema = z.object({ data: z.string() })
export const HistoryComparePhoneSchema = z.object({
  diff: z.object({
    stats: z.object({ same: z.number().int(), added: z.number().int(), removed: z.number().int(), changed: z.number().int(), moved: z.number().int() }),
    rows: z.array(
      z.object({
        kind: z.enum(['added', 'removed', 'changed', 'moved']),
        id: z.string(),
        left: z.object({ text: z.string() }).optional(),
        right: z.object({ text: z.string() }).optional(),
        inline: z.array(InlineOpWireSchema).optional(),
        by: z.array(z.string()).optional()
      })
    )
  }),
  names: z.record(z.string(), z.string())
})
/** A document as the phone's comments and review name it: `doc` is what the `work.docs` push names it by. */
export const DocOpenPhoneSchema = z.object({ doc: z.string(), title: z.string(), role: z.enum(['edit', 'view']), shared: z.boolean(), mode: z.enum(['suggests', 'writes']) })
/** A document's comment threads; a body is the editor's blocks as JSON text. */
export const DocThreadsPhoneSchema = z.object({
  rows: z.array(
    z.object({
      thread: z.object({ publicId: z.string(), quote: z.string().optional(), resolved: z.boolean(), createdAt: z.number(), deletedAt: z.number().nullable() }),
      comments: z.array(z.object({ publicId: z.string(), body: z.string(), authorMemberId: z.string(), createdAt: z.number(), deletedAt: z.number().nullable() }))
    })
  ),
  names: z.record(z.string(), z.string())
})
/** What a thread change answers: the thread made (create), the comment made (reply, `publicId`), or `ok`. */
export const DocThreadAnswerPhoneSchema = z.object({ ok: z.literal(true).optional(), thread: z.object({ publicId: z.string() }).optional(), publicId: z.string().optional() })
/** A document's pending branches of suggestions: per block the id to decide by and its words before and after. */
export const HistoryBranchesPhoneSchema = z.object({
  branches: z.array(
    z.object({
      id: z.string(),
      authors: z.array(z.string()),
      label: z.string(),
      at: z.number(),
      /** the branch as it was read: sent back with a decision, so one an agent changed since is refused */
      editedAt: z.number().int().optional(),
      diff: z.object({
        rows: z.array(z.object({ kind: z.enum(['added', 'removed', 'changed', 'moved']), id: z.string(), left: z.object({ text: z.string() }).optional(), right: z.object({ text: z.string() }).optional() }))
      })
    })
  ),
  names: z.record(z.string(), z.string())
})
/** A cell as the phone reads it: its value or its formula. */
export const SheetCellPhoneSchema = z.object({ v: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(), f: z.string().optional() })
export const SheetPhoneViewSchema = z.object({
  itemId: z.string(),
  name: z.string(),
  rev: z.number().int(),
  shared: z.boolean(),
  mode: z.enum(['suggests', 'writes']),
  readOnly: z.string().optional(),
  /** each tab's name by its sheet id, so a cell's address names its tab; absent from an older host */
  tabs: z.record(z.string(), z.string()).optional(),
  suggestions: z.array(
    z.object({
      id: z.string(),
      changeSet: z.string(),
      by: z.string(),
      /** Univer's sheet id, not the tab's name */
      sheet: z.string(),
      row: z.number().int(),
      col: z.number().int(),
      base: SheetCellPhoneSchema.nullable(),
      proposed: SheetCellPhoneSchema.nullable(),
      state: z.enum(['pending', 'conflict', 'orphaned', 'accepted', 'rejected']),
      reason: z.string().optional()
    })
  ),
  /** formats and rules an agent proposed, said in words, decided by their ids through `work.sheets.review` as a cell is */
  changes: z
    .array(
      z.object({
        id: z.string(),
        changeSet: z.string(),
        kind: z.enum(['format', 'rule', 'table', 'page', 'note', 'chart', 'view']),
        words: z.string(),
        state: z.enum(['pending', 'orphaned']),
        reason: z.string().optional()
      })
    )
    .optional()
})
export const BrowserStateSchema = z.object({
  sessionId: z.string(),
  driver: z.enum(BROWSER_DRIVERS),
  needs: z.string().nullable(),
  site: z.object({ url: z.string(), name: z.string() }).nullable(),
  sources: z.array(PortalSourceSchema),
  since: z.number().int()
})
export const RoutinePhoneRowSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  kind: z.enum(ROUTINE_KINDS),
  name: z.string(),
  words: z.string(),
  ends: RoutineEndsSchema,
  enabled: z.boolean(),
  proposed: z.boolean(),
  nextAt: z.number().int().nullable(),
  lastAt: z.number().int().nullable(),
  running: z.boolean(),
  ended: z.boolean(),
  waiting: z.string().nullable()
})
export const RoutinesListSchema = z.object({ routines: z.array(RoutinePhoneRowSchema) })
/**
 * A Microsoft form as the phone lists it (`work.msforms.list`, which answers each form's whole view: the phone reads
 * these fields of it). It opens in Safari: the response link while collecting, else the builder made from the id.
 */
export const MsFormPhoneRowSchema = z.object({
  formId: z.string(),
  tenant: z.string(),
  title: z.string(),
  state: z.enum(['draft', 'collecting', 'closed']),
  count: z.number().int(),
  link: z.string().nullable(),
  /** answers he has not looked at since (M5b: the answers page marks them seen) */
  unseen: z.number().int().optional(),
  /** what Forms last could not finish, in words */
  stopped: z.string().nullable().optional()
})
export const MsFormsListPhoneSchema = z.object({ forms: z.array(MsFormPhoneRowSchema) })
/** A document's threads, branches, mode or last write changed: a screen holding it reads again. */
export const WorkDocsPushSchema = push('work.docs', { doc: z.string(), threads: z.literal(true).optional(), branches: z.literal(true).optional() })
/** Something landed on a sheet: a screen holding its item reads again. */
export const WorkSheetsPushSchema = push('work.sheets', { sessionId: z.string(), itemId: z.string(), rev: z.number().int() })
/** A routine or watch changed on this host. */
export const WorkRoutinesPushSchema = push('work.routines', { workspaceId: z.string(), id: z.string() })

// ── All of Work on the iPhone, M1 ──
export const TasksDoneSchema = z.object({ threadId: z.string().nullable(), nextId: z.string().nullable() })
export const MailNudgeAnswerSchema = z.object({ sessionId: z.string() })
export const ChatWaitingSchema = z.object({
  chatId: z.string(),
  chat: z.string(),
  who: z.string(),
  text: z.string(),
  at: z.number(),
  source: z.enum(CHAT_SOURCES)
})
export const MessagesUnansweredSchema = z.object({ rows: z.array(ChatWaitingSchema) })
// ── M2b: Messages on the phone (his reply through the host; the conversations are LifeKit's own reads) ──
export const MessagesSendSchema = z.object({ id: z.string() })
export const MessagesAttemptSchema = z.object({
  state: z.enum(['none', 'sending', 'sent', 'refused', 'unknown']),
  id: z.string().optional(),
  words: z.string().optional()
})
export const MessagesUndoSchema = z.object({ text: z.string() })
export const ChatHitSchema = z.object({
  chatId: z.string(),
  messageId: z.string(),
  chat: z.string(),
  who: z.string(),
  text: z.string(),
  at: z.number(),
  source: z.enum(CHAT_SOURCES)
})
export const MessagesSearchSchema = z.object({ hits: z.array(ChatHitSchema) })
export const MessagesUnreadSchema = z.object({ unread: z.number().int(), newest: z.number().optional() })
export const ChatDraftSchema = z.object({
  id: z.string(),
  chatId: z.string(),
  sessionId: z.string().nullable(),
  thread: z.string().optional(),
  text: z.string(),
  at: z.number()
})
export const MessagesDraftsSchema = z.object({ drafts: z.array(ChatDraftSchema) })
export const MoneyOwedRowSchema = z.object({
  workspaceId: z.string(),
  sector: SectorKeySchema.nullable(),
  row: z.number().int(),
  who: z.string(),
  what: z.string(),
  amount: z.number().int(),
  since: z.string().nullable(),
  way: z.enum(['toHim', 'byHim']),
  reimburse: z.boolean(),
  both: z.boolean().optional()
})
export const MoneyOwedSchema = z.object({
  rows: z.array(MoneyOwedRowSchema),
  toConfirm: z.number().int(),
  problems: z.array(z.string()).optional()
})
export const PrepUpcomingSchema = z.object({
  workspaceId: z.string(),
  sector: SectorKeySchema,
  eventId: z.string(),
  title: z.string(),
  startsAt: z.number(),
  endsAt: z.number(),
  with: z.array(z.string()),
  state: z.enum(['none', 'working', 'briefed', 'after'])
})
export const PrepUpcomingAnswerSchema = z.object({ meetings: z.array(PrepUpcomingSchema) })
export const ReviewReadySchema = z.object({ from: z.number(), madeAt: z.number() }).nullable()
// ── M5a: the week and the money on the phone (docs/agents/work-review.md, work-money.md "The phone") ──
/** `work.review.list`: the weeks a host kept, newest first, and the zone its routine makes weeks in. */
export const ReviewKeptListSchema = z.object({
  weeks: z.array(z.object({ from: z.number(), to: z.number(), tz: z.string(), madeAt: z.number(), by: z.enum(['routine', 'owner']) })),
  tz: z.string()
})
/** `work.review.settle`: the press's undo token (null where the write cannot be taken back), and a nudge's thread. */
export const ReviewSettledSchema = z.object({ undo: z.string().nullable(), sessionId: z.string().optional() })
/** A ledger row as the phone shows it (`LedgerRow` in work/money.ts): the recent rows of a span. */
const MoneyLedgerRowPhoneSchema = z.object({
  row: z.number().int(),
  ref: z.string().nullable(),
  date: z.string().nullable(),
  who: z.string(),
  what: z.string(),
  category: z.string(),
  in: z.number(),
  out: z.number(),
  status: z.enum(['Paid', 'Unpaid', 'To reimburse', 'Reimbursed', 'Requested']),
  paidOn: z.string().nullable(),
  receipt: z.string()
})
/** An open row (`OwedRow`): what Paid names (`ref`, `row`, `sig` are the host's `RowAt`). */
const MoneyOpenRowPhoneSchema = z.object({
  row: z.number().int(),
  ref: z.string().nullable(),
  sig: z.string(),
  who: z.string(),
  what: z.string(),
  amount: z.number(),
  since: z.string().nullable(),
  way: z.enum(['toHim', 'byHim']),
  reimburse: z.boolean(),
  both: z.boolean()
})
/** One thing that waits for his accept (`ToConfirm`). */
const MoneyWaitingPhoneSchema = z.object({
  id: z.string(),
  state: z.enum(['reading', 'ready']),
  source: z.enum(['drop', 'phone', 'mail', 'agent']),
  name: z.string().nullable(),
  picture: z.boolean(),
  fields: z.object({
    amount: z.number().nullable(),
    date: z.string().nullable(),
    who: z.string().nullable(),
    category: z.string().nullable(),
    way: z.enum(['in', 'out']).optional(),
    what: z.string().optional()
  }),
  threadId: z.string().optional(),
  at: z.number()
})
/** Why the books cannot be read as money (`MoneyProblem`): the phone says one line of it and points to the sheet. */
const MoneyProblemPhoneSchema = z.object({
  kind: z.enum(['columns', 'undated', 'mileage']),
  missing: z.array(z.string()).optional(),
  renamed: z.array(z.string()).optional(),
  rows: z.array(z.number()).optional(),
  book: z.enum(['mileage']).optional(),
  reason: z.enum(['outside', 'columns', 'unreadable', 'twice']).optional(),
  waits: z.boolean().optional(),
  twice: z.array(z.string()).optional()
})
/**
 * `work.money.read` as the phone shows a job's Money: To confirm, what is owed, the span's sums and its rows. It leaves out
 * the chart's months, the categories' bars, the calendar's offers, the rate, the sellers and the folder (the desktop's).
 */
export const MoneyReadPhoneSchema = z.object({
  made: z.boolean(),
  any: z.boolean(),
  period: z.object({ from: z.string(), to: z.string() }),
  rows: z.array(MoneyLedgerRowPhoneSchema),
  sums: z.object({ in: z.number(), out: z.number(), net: z.number(), owedToHim: z.number(), heOwes: z.number() }),
  owed: z.array(MoneyOpenRowPhoneSchema),
  miles: z.object({ miles: z.number(), value: z.number(), rate: z.number().nullable() }),
  categories: z.array(z.string()),
  toConfirm: z.array(MoneyWaitingPhoneSchema),
  problems: z.array(MoneyProblemPhoneSchema)
})
export const MoneySumsSchema = z.object({
  rows: z.array(
    z.object({
      workspaceId: z.string(),
      sector: SectorKeySchema.nullable(),
      in: z.number(),
      out: z.number(),
      owedToHim: z.number(),
      heOwes: z.number(),
      miles: z.number(),
      currency: z.literal('USD'),
      problem: z.literal(true).optional()
    })
  )
})
/** A write's answer (`MoneyActed`): what it wrote, or `changed` (the row no longer reads as the phone saw it; nothing was written). */
export const MoneyActedPhoneSchema = z.object({
  ok: z.literal(true).optional(),
  ref: z.string().nullable().optional(),
  row: z.number().int().optional(),
  suggested: z.literal(true).optional(),
  changed: z.literal(true).optional()
})
export const MoneyDroppedSchema = z.object({ dropped: z.boolean() })
export const MoneyPictureSchema = z.object({ mime: z.string(), name: z.string(), size: z.number(), parts: z.number().int(), dataBase64: z.string() })
// ── M5b: a job's small places (docs/agents/ios-client.md "A job's small places") ──
/** A play as the phone lists it (`work.routines.plays`): Run with what it takes. */
export const PlayPhoneRowSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  name: z.string(),
  instructions: z.string(),
  takes: z.array(z.enum(PLAY_TAKES)),
  proposed: z.boolean(),
  host: z.string()
})
export const PlaysListPhoneSchema = z.object({ plays: z.array(PlayPhoneRowSchema) })
/** `work.routines.playStart`: the Work thread it started. */
export const PlayStartedSchema = z.object({ sessionId: z.string() })
/** One run of a routine (`work.routines.runs`, `runNow`). */
export const RoutineRunPhoneSchema = z.object({
  id: z.string(),
  routineId: z.string(),
  sessionId: z.string().nullable(),
  firedAt: z.number(),
  cause: z.string(),
  folded: z.number().int(),
  state: z.enum(ROUTINE_RUN_STATES),
  summary: z.string(),
  open: RoutineJobOpenSchema.optional()
})
export const RoutineRunsPhoneSchema = z.object({ runs: z.array(RoutineRunPhoneSchema) })
/** A template on the job's shelf, as Files' New lists it: its fields are the ones it asks for. */
export const TemplatePhoneSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(TEMPLATE_KINDS),
  form: z.enum(TEMPLATE_FORMS),
  where: z.enum(['job', 'all', 'starter']),
  fields: z.array(z.string())
})
export const TemplatesListPhoneSchema = z.object({ templates: z.array(TemplatePhoneSchema), hidden: z.number().int() })
/** `work.templates.make`: the file's title, and the fields still in it as written. */
export const TemplateMadePhoneSchema = z.object({ kind: z.enum(TEMPLATE_KINDS), title: z.string(), unfilled: z.array(z.string()) })
/** One of our forms in the job's Forms list (`work.forms.list`, `kind: 'ours'`). */
export const FormListPhoneRowSchema = z.object({
  id: z.string(),
  title: z.string(),
  state: z.enum(['draft', 'open', 'closed']),
  updatedAt: z.number()
})
/** `work.forms.close`: the form as it stands after his Close or Reopen. */
export const FormStatePhoneSchema = z.object({ itemId: z.string(), state: z.enum(['draft', 'open', 'closed']) })
/** A Microsoft form's answers (`work.msforms.responses`): newest first, in the order of `columns`. */
export const MsFormResponsesPhoneSchema = z.object({
  rev: z.number().int(),
  columns: z.array(z.object({ id: z.string(), label: z.string() })),
  rows: z.array(z.array(z.string())),
  count: z.number().int(),
  cut: z.boolean(),
  at: z.number().nullable(),
  stale: z.boolean(),
  none: z.boolean()
})
/** A row's fix on Connections (shared/work/health.ts `HealthFix`). */
export const HealthFixPhoneSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('run'), label: z.string(), method: z.string(), params: z.record(z.string(), z.unknown()).optional() }),
  z.object({ kind: z.literal('open'), label: z.string(), url: z.string() }),
  z.object({ kind: z.literal('page'), label: z.string(), page: z.string() })
])
export const HealthRowPhoneSchema = z.object({
  id: z.string(),
  group: z.string(),
  title: z.string(),
  state: z.enum(['working', 'broken', 'needs-you']),
  line: z.string().optional(),
  at: z.number().optional(),
  fix: HealthFixPhoneSchema.optional(),
  until: z.number().optional(),
  shared: z.literal(true).optional()
})
/** One host's `work.health`. */
export const HealthReportPhoneSchema = z.object({ host: z.string(), at: z.number(), rows: z.array(HealthRowPhoneSchema) })
/** A thing with a known end (`work.lapses`). */
export const LapsePhoneSchema = z.object({ id: z.string(), title: z.string(), until: z.number() })
/** The Windows VM's state as the Computers page draws it (`work.winvm.state`, `wake`, `sleep` and the `work.winvm` push). */
export const WinvmStatePhoneSchema = z.object({
  state: z.enum(WINVM_STATES),
  step: z.string().nullable(),
  error: z.string().nullable(),
  cannot: z.string().nullable(),
  since: z.number(),
  wakeMs: z.number().nullable().optional(),
  heldAsleep: z.boolean().optional()
})
export const WorkWinvmPushSchema = push('work.winvm', { state: WinvmStatePhoneSchema })
/** The job's plays changed on this host: Plays reads again. */
export const WorkPlaysPushSchema = push('work.routines.plays', { workspaceId: z.string() })
export const ClashLeaveSchema = z.object({
  leaveAt: z.number(),
  minutes: z.number().optional(),
  miles: z.number().optional(),
  from: z.enum(['start', 'event']),
  fromTitle: z.string().optional(),
  measured: z.boolean()
})
// Today's clash rows need the events, their times and places, and the drive summary.
export const ClashSidePhoneSchema = z.object({
  eventId: z.string(),
  sector: SectorKeySchema,
  workspaceId: z.string().optional(),
  title: z.string(),
  startsAt: z.number(),
  endsAt: z.number(),
  place: z.string().optional(),
  location: z.string().optional(),
  // M2c: the clash sheet offers the ways out each event allows, and says a change on its calendar tells its guests.
  guests: z.boolean().optional(),
  can: z.array(z.enum(['decline', 'propose', 'move', 'late'])).optional()
})
export const ClashPhoneRowSchema = z.object({
  id: z.string(),
  kind: z.enum(['overlap', 'drive']),
  a: ClashSidePhoneSchema,
  b: ClashSidePhoneSchema,
  minutes: z.number().optional(),
  miles: z.number().optional(),
  measured: z.boolean().optional(),
  shortBy: z.number().optional()
})
export const ClashLeaveRowSchema = ClashLeaveSchema.extend({ eventId: z.string() })
export const ClashesListPhoneSchema = z.object({
  clashes: z.array(ClashPhoneRowSchema),
  leaves: z.array(ClashLeaveRowSchema)
})
// ── M2c: a meeting's page, a clash's answer, People's forms (docs/agents/ios-client.md "Work on the phone") ──
// A meeting's page as the phone draws it: the facts, the brief, his notes, the outcome and what waits. The phone
// leaves out the people added by hand, a file's chip (a press opens a url alone) and the notes file's own source.
export const PrepLinePhoneSchema = z.object({
  text: z.string(),
  ref: z.object({ table: z.enum(['mailThreads', 'tasks', 'events', 'docs', 'people']), id: z.string() }).optional()
})
export const PrepFilePhoneSchema = z.object({ title: z.string(), url: z.string().optional() })
export const PrepTaskPhoneSchema = z.object({
  id: z.string(),
  title: z.string(),
  dueAt: z.number().optional(),
  dueTimed: z.boolean().optional(),
  why: z.enum(['asked', 'waiting']).optional(),
  who: z.string().optional()
})
export const PrepSuggestionPhoneSchema = z.object({
  id: z.string(),
  title: z.string(),
  who: z.string().optional(),
  due: z.number().optional(),
  dueTimed: z.boolean().optional(),
  quote: z.string().optional(),
  state: z.enum(['proposed', 'filed', 'rejected']),
  lifeosTaskId: z.string().optional()
})
export const PrepPagePhoneSchema = z.object({
  workspaceId: z.string(),
  sector: SectorKeySchema,
  event: z.object({
    id: z.string(),
    title: z.string(),
    startsAt: z.number(),
    endsAt: z.number().optional(),
    allDay: z.boolean(),
    location: z.string().optional(),
    leaveAt: z.number().optional()
  }),
  people: z.array(z.object({
    name: z.string(),
    address: z.string().optional(),
    personId: z.string().optional(),
    added: z.boolean().optional(),
    declined: z.boolean().optional(),
    mail: z.object({ id: z.string(), subject: z.string(), at: z.number(), unread: z.boolean() }).optional()
  })),
  morePeople: z.number().int(),
  tasks: z.array(PrepTaskPhoneSchema),
  files: z.array(PrepFilePhoneSchema),
  last: z.object({
    eventId: z.string(),
    title: z.string(),
    startsAt: z.number(),
    decided: z.array(PrepLinePhoneSchema),
    open: z.array(PrepLinePhoneSchema),
    tasks: z.array(PrepTaskPhoneSchema)
  }).nullable(),
  doc: z.object({
    brief: z.object({ matters: z.array(PrepLinePhoneSchema), agreed: z.array(PrepLinePhoneSchema), files: z.array(PrepFilePhoneSchema), at: z.number() }).nullable(),
    notes: z.object({ text: z.string(), at: z.number(), file: CanvasSourceSchema.optional() }).nullable(),
    after: z.object({
      summary: z.array(PrepLinePhoneSchema),
      decisions: z.array(PrepLinePhoneSchema),
      questions: z.array(PrepLinePhoneSchema),
      tasks: z.array(PrepSuggestionPhoneSchema),
      at: z.number()
    }).nullable()
  }),
  rev: z.number().int(),
  state: z.enum(['none', 'working', 'briefed', 'after']),
  briefSessionId: z.string().nullable(),
  followSessionId: z.string().nullable(),
  briefUntil: z.number().nullable(),
  followUntil: z.number().nullable(),
  briefStartedAt: z.number().nullable(),
  followStartedAt: z.number().nullable(),
  drafts: z.array(z.object({ outboxId: z.string(), subject: z.string(), to: z.array(z.string()) })),
  notesFile: z.object({ kind: z.enum(['meeting', 'document']), title: z.string(), error: z.string().optional() }).nullable(),
  problems: z.array(z.enum(['people', 'tasks', 'last', 'drafts']))
})
export const PrepPageAnswerSchema = z.object({ page: PrepPagePhoneSchema })
/** `conflict`: another window kept other notes meanwhile, and nothing was written. */
export const PrepNotesAnswerSchema = z.object({ page: PrepPagePhoneSchema, conflict: z.boolean().optional() })
export const PrepDecideAnswerSchema = z.object({ page: PrepPagePhoneSchema, failed: z.array(z.object({ id: z.string(), error: z.string() })) })
export const PrepThreadAnswerSchema = z.object({ sessionId: z.string(), itemId: z.string().optional() })
export const ClashMilesSchema = z.object({ miles: z.number(), minutes: z.number(), measured: z.boolean() })
export const ClashAnsweredSchema = z.object({ queued: z.boolean() })
/** `work.msforms.byPerson`: each address asked, with the job's forms it answered, newest answer first. */
export const MsFormAnsweredSchema = z.object({ formId: z.string(), title: z.string(), tenant: z.string(), at: z.number().nullable() })
export const MsFormsByPersonSchema = z.object({ email: z.string(), forms: z.array(MsFormAnsweredSchema) })
/** `work.projects.overview`: a job's live LifeOS projects, as the places a new thread can file in name them. `mirrorId`
 *  is the host's row that holds a project's threads, null until its first one. */
export const WorkPlacesPhoneSchema = z.object({
  jobs: z.array(
    z.object({
      workspaceId: z.string(),
      projects: z.array(z.object({ id: z.string(), name: z.string(), targetDate: z.number().int().nullable(), mirrorId: z.string().nullable() })),
      down: z.string().optional()
    })
  )
})
export const WorkMessagesPushSchema = push('work.messages', { workspaceId: z.string(), unread: z.number().int(), drafts: z.number().int().optional() })
export const WorkMoneyPushSchema = push('work.money', { workspaceId: z.string(), toConfirm: z.number().int() })
export const WorkPrepPushSchema = push('work.prep', { workspaceId: z.string(), eventId: z.string(), rev: z.number().int() })
export const WorkClashesPushSchema = push('work.clashes', {})
/** The links between jobs and repos (contract-work-links.ts): the phone lists a job's repos inside it. */
export const WorkLinksPhoneSchema = z.object({ links: z.array(WorkspaceLinkSchema) })
export const WorkLinksPushSchema = push('work.links', { links: z.array(WorkspaceLinkSchema) })
export const WorkReviewPushSchema = push('work.review', { from: z.number(), madeAt: z.number(), seen: z.boolean() })
export const WorkMsformsPushSchema = push('work.msforms', { workspaceId: z.string(), formId: z.string(), view: MsFormPhoneRowSchema.nullable() })

// ── M3c: Share on the phone and the clicker (docs/agents/work-guests.md and work-slides.md "The phone") ──

/** What became of a Create link by its attempt key, read without making anything (guests/attempts.ts). */
export const GuestAttemptSchema = z.object({ state: z.enum(['none', 'making', 'made', 'refused', 'unknown']), linkId: z.string().optional(), words: z.string().optional() })
/** What a show's next press shows: a build of this slide, the next slide, the end, or the show closing. */
export const ShowNextPhoneSchema = z.object({
  kind: z.enum(['build', 'slide', 'end', 'close']),
  step: z.number().int().optional(),
  of: z.number().int().optional(),
  number: z.number().int().optional(),
  title: z.string().optional()
})
/** A running show as the clicker reads it (`ShowLive`). */
export const ShowLivePhoneSchema = z.object({
  showId: z.string(),
  itemId: z.string(),
  title: z.string(),
  rev: z.number().int(),
  slide: z.number().int(),
  count: z.number().int(),
  step: z.number().int(),
  steps: z.number().int(),
  next: ShowNextPhoneSchema,
  notes: z.string(),
  timer: z.object({ elapsed: z.number(), paused: z.boolean(), target: z.number().nullable() }),
  blank: z.boolean(),
  ended: z.boolean()
})
export const ShowStatePhoneSchema = z.object({ shows: z.array(ShowLivePhoneSchema) })
/** A press's answer: `applied`, or `dropped` (ended, or moved on from the state it was made on), with the show now. */
export const ShowPressAnswerPhoneSchema = z.object({ applied: z.literal(true).optional(), dropped: z.enum(['ended', 'moved']).optional(), live: ShowLivePhoneSchema.nullable() })
/** A running show changed, began or ended (`live` null). */
export const WorkSlidesShowPushSchema = push('work.slides.show', { itemId: z.string(), showId: z.string(), live: ShowLivePhoneSchema.nullable() })

// ── Files (the files pillar's F9: the phone's Files place, docs/agents/work-files.md "The phone") ──

export const FilePlaceStateSchema = z.object({
  state: z.enum(PLACE_STATES),
  detail: z.string().optional(),
  at: z.number().optional(),
  lifeos: z.enum(LifeosStateSchema.options.map((o) => o.shape.state.value).filter((s) => s !== 'connected') as [Exclude<LifeosStateName, 'connected'>, ...Exclude<LifeosStateName, 'connected'>[]]).optional()
})
export const FilePlaceSchema = z.object({
  id: z.string(),
  kind: z.enum(PLACE_KINDS),
  name: z.string(),
  host: z.string(),
  env: z.string(),
  shared: z.boolean(),
  can: z.array(z.enum(FILE_VERBS)),
  state: FilePlaceStateSchema,
  root: FolderRefSchema,
  key: z.string().optional(),
  group: z.string().optional(),
  vm: z.boolean().optional(),
  bin: z.literal(false).optional(),
  web: z.string().nullable().optional(),
  count: z.number().optional(),
  makes: z.array(z.enum(MAKE_KINDS)).optional(),
  own: z.array(z.enum(OWN_FORMS)).optional(),
  copyOut: z.literal(true).optional()
})
export const FileEntryStateSchema = z.discriminatedUnion('is', [
  z.object({ is: z.literal('cloud') }),
  z.object({ is: z.literal('suggestions'), count: z.number() }),
  z.object({ is: z.literal('present'), who: z.string() }),
  z.object({ is: z.literal('writing') })
])
export const FileEntrySchema = z.object({
  key: z.string(),
  ref: CanvasSourceSchema.nullable(),
  folder: FolderRefSchema.nullable(),
  name: z.string(),
  kind: z.enum(ENTRY_KINDS),
  size: z.number().optional(),
  changed: z.number().optional(),
  revision: z.string().optional(),
  by: z.string().optional(),
  byMaker: z.literal(true).optional(),
  local: z.boolean().optional(),
  shared: z.boolean().optional(),
  state: FileEntryStateSchema.optional(),
  where: z.object({ place: z.string(), name: z.string(), trail: z.array(z.string()) }).optional(),
  project: z.object({ id: z.string(), name: z.string() }).optional(),
  madeBy: z.string().optional(),
  fresh: z.boolean().optional(),
  starred: z.boolean().optional(),
  held: z.object({ id: z.string(), verb: z.enum(['make', 'rename', 'move', 'copy', 'trash']) }).optional(),
  unsent: z.enum(['refused', 'changed', 'gone']).optional(),
  answersTo: z.object({ title: z.string(), ref: CanvasSourceSchema }).optional()
})
/** `work.files.places`, as the phone reads it: `sources` (why a Teams place is not listed) stays the desktop's. */
export const FilesPlacesPhoneSchema = z.object({ host: z.string(), places: z.array(FilePlaceSchema), rev: z.number() })
export const FilesListingSchema = z.object({
  entries: z.array(FileEntrySchema),
  next: z.string().optional(),
  stale: z.literal(true).optional(),
  place: z.string().optional(),
  trail: z.array(z.object({ name: z.string(), at: FolderRefSchema })).optional(),
  asOf: z.number().optional(),
  more: z.literal(true).optional(),
  asleep: z.array(z.string()).optional(),
  byName: z.array(z.string()).optional(),
  sleeping: z.enum(['asleep', 'waking']).optional(),
  pending: z.array(z.string()).optional(),
  parts: z.number().optional()
})
export const FilesStatSchema = z.object({ entries: z.array(FileEntrySchema.nullable()) })
export const FilesHomeSchema = z.object({ waiting: z.array(FileEntrySchema), starred: z.array(FileEntrySchema), recent: z.array(FileEntrySchema) })
export const FilesThreadsSchema = z.object({ threads: z.array(z.object({ sessionId: z.string(), itemId: z.string(), source: CanvasSourceSchema })) })
/** `work.files.read`: a frame of a file's own bytes (base64), by version. Named apart from the PDF's and the deck's `FileBytes`. */
export const FileReadSchema = z.object({ data: z.string(), size: z.number(), version: z.string(), changed: z.number(), end: z.boolean(), locked: z.string().optional() })
/** `work.files.preview`: a page as a PNG, or the one sentence why there is none. One object, so either answer decodes. */
export const FilePreviewPhoneSchema = z.object({ png: z.string().optional(), pages: z.number().optional(), width: z.number().optional(), height: z.number().optional(), version: z.string().optional(), none: z.string().optional() })
export const FilesThumbsSchema = z.object({ thumbs: z.array(z.string().nullable()) })
/** `work.files.open`, as the phone reads it: the item the Files pane now holds, or the thread that already shows the file. The tabs stay the desktop's. */
export const FilesOpenedPhoneSchema = z.object({ rev: z.number(), tabId: z.string().optional(), item: CanvasItemSchema.optional(), held: z.object({ sessionId: z.string(), itemId: z.string() }).optional() })
export const FileDoneSchema = z.object({ entries: z.array(FileEntrySchema), refused: z.array(z.object({ name: z.string(), text: z.string(), unknown: z.boolean().optional(), i: z.number().int().optional() })), trashed: z.array(z.string()).optional(), gone: z.array(z.object({ name: z.string(), to: z.enum(['onedrive', 'team', 'pc']) })).optional(), op: z.string(), ids: z.record(z.string(), z.object({ id: z.string(), from: z.string().optional(), version: z.string().optional() })).optional(), unlisted: z.array(z.string()).optional(), order: z.array(z.number().int()).optional() })
/** `landed`: the op's file was already made at a commit whose answer was lost (files/upload.ts): nothing more to send. */
export const FilesUploadBegunSchema = z.object({ uploadId: z.string(), landed: z.literal(true).optional() })
export const FilesStarredSchema = z.object({ starred: z.boolean() })
/** `work.files.names`: Go to's rows as he types, recents first. */
export const FilesNamesSchema = z.object({ entries: z.array(FileEntrySchema) })
/** `work.files.searches`, as the phone reads a saved search: read here, made on the desktop. `docs` (the Docs view's own spec) stays the desktop's. */
export const SavedFileSearchPhoneSchema = z.object({ id: z.string(), name: z.string(), query: z.string(), filter: FileSearchFilterSchema.optional() })
export const FilesSearchesSchema = z.object({ searches: z.array(SavedFileSearchPhoneSchema) })
/** `work.office.live.address`: a shared Office file's web address and its app, for the phone's Open in Word. */
export const OfficeLiveAddressSchema = z.object({ address: z.string().nullable(), app: z.enum(['word', 'excel', 'powerpoint']).nullable(), home: z.enum(['Teams', 'OneDrive']).optional() })
/** Something of a workspace's Files changed on its host: a folder (`at`, its key), the tabs, or the places. */
export const WorkFilesPushSchema = push('work.files', { workspaceId: z.string(), at: z.string().optional(), tabs: z.number().optional(), places: z.literal(true).optional(), marks: z.literal(true).optional(), opening: z.object({ of: z.string(), done: z.number(), total: z.number() }).optional() })
/**
 * The digest (contract-work-digest.ts, docs/agents/work-digest.md "The phone"): the ledger a host keeps of what
 * Work told him, the days it made a digest of, and the time and levels he set. A tell's target is one flat object
 * on the phone, every field optional, so Swift reads `open.held` without trying the union's branches in order
 * (`{held, thread}` would decode as a bare `{thread}`); its pin is `Reads`.
 */
export const TellOpenPhoneSchema = z.object({
  thread: z.string().optional(),
  view: z.string().optional(),
  workspaceId: z.string().optional(),
  at: z.string().optional(),
  place: z.string().optional(),
  held: HeldRefSchema.optional(),
  settings: z.string().optional()
})
export const TellHowSchema = z.enum(['waiting', 'digest', 'now'])
export const TellRowPhoneSchema = z.object({
  id: z.string(),
  host: z.string(),
  kind: z.string(),
  group: TellGroupSchema,
  workspaceId: z.string().nullable(),
  sector: SectorKeySchema.nullable(),
  title: z.string(),
  detail: z.string().optional(),
  open: TellOpenPhoneSchema.optional(),
  by: z.number().optional(),
  key: z.string().optional(),
  at: z.number(),
  how: TellHowSchema,
  day: z.string().nullable(),
  toldAt: z.number().nullable()
})
export const DigestDayWireSchema = z.object({ day: z.string(), madeAt: z.number(), seenAt: z.number().nullable(), count: z.number().int() })
export const DigestListPhoneSchema = z.object({
  days: z.array(DigestDayWireSchema),
  rows: z.array(TellRowPhoneSchema),
  waiting: z.number().int(),
  groups: z.array(TellGroupSchema)
})
export const DigestSettingsWireSchema = z.object({ at: z.string(), zone: z.string(), levels: DigestLevelsSchema, nextAt: z.number() })
/** A day was made or seen, a row told or replaced, a row went (`gone`: its id), or the settings changed. */
export const WorkDigestPushSchema = push('work.digest', {
  day: DigestDayWireSchema.optional(),
  row: TellRowPhoneSchema.optional(),
  gone: z.string().optional(),
  settings: DigestSettingsWireSchema.optional()
})

/** Computer use (contract-computer.ts): who is being driven on this host; the phone's Computers row reads it too. */
export const ComputerPushSchema = push('computer', {
  service: ComputerServiceStateSchema,
  sessions: z.array(ComputerSessionRowSchema)
})
/** The live preview (contract-computer.ts): to the Mac desktop's own socket, never a remote one. */
export const ComputerFramePushSchema = push('computer-frame', {
  preview: z.string(),
  seq: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  data: z.string()
})
export const ComputerClickPushSchema = push('computer-click', {
  preview: z.string(),
  at: z.array(z.number()),
  width: z.number().int(),
  height: z.number().int()
})
export const ComputerPreviewPushSchema = push('computer-preview', {
  preview: z.string(),
  state: z.enum(['live', 'ended']),
  reason: z.enum(PREVIEW_END_REASONS).optional(),
  app: z.string().optional(),
  window: z.string().nullable().optional(),
  target: z.string().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional()
})
/** Who watches this machine's windows (contract-video.ts): to its own desktop's sockets, never a remote one. */
export const VideoWatchersPushSchema = push('video-watchers', { watchers: z.array(VideoWatcherSchema) })
/** The thread's computer history (contract-computer.ts): to the Mac desktop's own socket that read the key, never a remote one. */
export const ComputerHistoryPushSchema = push('computer-history', {
  key: z.string(),
  call: ComputerHistoryCallSchema.optional(),
  gone: z.literal(true).optional()
})

/** Asks on his other computers this socket may answer, whole, after `macBridge.far.list` (D1a). */
export const FarAsksPushSchema = push('macBridge.far', { asks: z.array(FarAskSchema) })

/** Servers' lists that changed, whole, to a socket that asked `servers.state {watch}` (servers/state.ts `applyServers` joins it). */
export const ServersPushSchema = push('servers', { rev: z.number().int().nonnegative(), change: ServersStateSchema.omit({ rev: true }).partial() })

/**
 * Every push a remote connection can receive. Out by rule: the singular
 * `event`, `session`, `live-edit` and `build` frames (local sockets), the
 * peer-link pushes (`account`, `accounts-removed`, `asker-removed`, `memory.nudge`, `harness.nudge`,
 * `release-available`, `live-work`, `peer.call`, `peer.identity`), the Mac's own renderer's
 * (`macBridge.request`, `macBridge.resolved`), `deploy-master`,
 * `file-event`, `sync` and `resume` (a desktop window's dial asks it, never the phone's); a client that meets one
 * keeps it as unknown.
 */
export const RemotePushSchema = z.discriminatedUnion('push', [
  HelloPushSchema,
  ResyncPushSchema,
  WorkspacesPushSchema,
  ProjectsPushSchema,
  EventsPushSchema,
  SessionsPushSchema,
  LiveEditsPushSchema,
  BuildsPushSchema,
  QueuePushSchema,
  NotesPushSchema,
  LooksPushSchema,
  ModelTestsPushSchema,
  SessionRemovedPushSchema,
  SessionMovedPushSchema,
  BatchPushSchema,
  BatchDeltaPushSchema,
  BoardPushSchema,
  BoardStatusPushSchema,
  BoardEtaPushSchema,
  MasterEtaPushSchema,
  MasterLinePushSchema,
  BoardSeenPushSchema,
  RunPlanPushSchema,
  RunPlanLivePushSchema,
  BootResumePushSchema,
  ResourcesPushSchema,
  AccountsPushSchema,
  HostDevicesPushSchema,
  HostLogPushSchema,
  MacBridgeHeldPushSchema,
  PresencePushSchema,
  HostNamePushSchema,
  HostsPushSchema,
  HostsOrderPushSchema,
  CopiesHeldPushSchema,
  FarAsksPushSchema,
  WorkPushSchema,
  WorkOutboxPushSchema,
  WorkOutboxResultPushSchema,
  WorkOutboxRequestPushSchema,
  WorkLifeosPushSchema,
  AwayPushSchema,
  WorkRulesPushSchema,
  WorkGuestsPushSchema,
  WorkCanvasPushSchema,
  WorkCanvasFetchPushSchema,
  WorkRoutinesPushSchema,
  WorkFilesPushSchema,
  WorkDigestPushSchema,
  WorkDocsPushSchema,
  WorkSheetsPushSchema,
  WorkMessagesPushSchema,
  WorkMoneyPushSchema,
  WorkPrepPushSchema,
  WorkClashesPushSchema,
  WorkLinksPushSchema,
  WorkReviewPushSchema,
  WorkMsformsPushSchema,
  WorkSlidesShowPushSchema,
  WorkWinvmPushSchema,
  WorkPlaysPushSchema,
  ComputerPushSchema,
  ServersPushSchema
])

// ── the pins ────────────────────────────────────────────────────────────
// Each line fails the typecheck when the interface and the schema part.

type PushOf<P extends ServerPush['push']> = Extract<ServerPush, { push: P }>
export type WireSchemaPins = [
  Expect<Equal<z.infer<typeof ProviderIdSchema>, ProviderId>>,
  Expect<Equal<z.infer<typeof ReasoningSchema>, Reasoning>>,
  Expect<Equal<z.infer<typeof AgentTypeSchema>, AgentType>>,
  Expect<Equal<z.infer<typeof AccountProviderSchema>, AccountProvider>>,
  Expect<Mirror<typeof AccountPinsSchema, AccountPins>>,
  Expect<Mirror<typeof ModelInfoSchema, ModelInfo>>,
  Expect<Mirror<typeof ProviderInfoSchema, ProviderInfo>>,
  Expect<Equal<z.infer<typeof CapabilitySchema>, Capability>>,
  Expect<Mirror<typeof OmittedBodySchema, OmittedBody>>,
  Expect<Mirror<typeof WireToolPreviewSchema, WireToolPreview>>,
  Expect<Equal<WireAgentEvent['type'], AgentEvent['type']>>,
  Expect<AgentEvent extends WireAgentEvent ? true : false>,
  Expect<Mirror<typeof EventRowSchema, WireEventRow>>,
  Expect<Mirror<typeof EventsPageSchema, WireEventsPage>>,
  Expect<Mirror<typeof SessionMetaSchema, WireSessionMeta>>,
  Expect<Mirror<typeof SessionPageSchema, WireSessionPage>>,
  Expect<Mirror<typeof SessionChangesSchema, WireSessionChanges>>,
  Expect<Mirror<typeof RerouteAnswerSchema, RerouteAnswer>>,
  Expect<Mirror<typeof ReviewOverrideAnswerSchema, ReviewOverrideAnswer>>,
  Expect<Mirror<typeof WorkspaceMetaSchema, WorkspaceMeta>>,
  Expect<Mirror<typeof ProjectMetaSchema, ProjectMeta>>,
  Expect<Mirror<typeof WorkspaceIconSchema, WorkspaceIcon>>,
  Expect<Mirror<typeof SessionSearchHitSchema, SessionSearchHit>>,
  Expect<Mirror<typeof SessionSearchResultSchema, SessionSearchResult>>,
  Expect<Mirror<typeof ProjectSearchMatchSchema, ProjectSearchMatch>>,
  Expect<Mirror<typeof ProjectSearchResultSchema, ProjectSearchResult>>,
  Expect<Mirror<typeof NoteSearchHitSchema, NoteSearchHit>>,
  Expect<Mirror<typeof NoteSearchResultSchema, NoteSearchResult>>,
  Expect<Mirror<typeof GithubInboxAuthSchema, GithubInboxAuth>>,
  Expect<Mirror<typeof GithubInboxPersonSchema, GithubInboxPerson>>,
  Expect<Mirror<typeof GithubInboxItemSchema, GithubInboxItem>>,
  Expect<Mirror<typeof GithubInboxRepoSchema, GithubInboxRepo>>,
  Expect<Mirror<typeof GithubInboxSnapshotSchema, GithubInboxSnapshot>>,
  Expect<Mirror<typeof GitHubWorkItemDetailsSchema, GitHubWorkItemDetails>>,
  Expect<Mirror<typeof GitHubWorkItemCommentSchema, GitHubWorkItemComment>>,
  Expect<Mirror<typeof GitHubWorkItemThreadSchema, GitHubWorkItemThread>>,
  Expect<Mirror<typeof GitHubPrFileSchema, GitHubPrFile>>,
  Expect<Mirror<typeof GitHubPrDiffSchema, GitHubPrDiff>>,
  Expect<Equal<z.infer<typeof GithubInboxChecksSchema>, GithubInboxChecks>>,
  Expect<Equal<z.infer<typeof GithubInboxReviewDecisionSchema>, GithubInboxReviewDecision>>,
  Expect<Mirror<typeof FileChangeSchema, FileChange>>,
  Expect<Mirror<typeof QueuedMessageSchema, QueuedMessage>>,
  Expect<Equal<z.infer<typeof QueueAddResultSchema>, QueueAddResult>>,
  Expect<Equal<z.infer<typeof ForwardResultSchema>, ForwardResult>>,
  Expect<Equal<z.infer<typeof ForwardFilesLeftSchema>, ForwardFilesLeft>>,
  Expect<Mirror<typeof RemoteStatusSchema, RemoteStatus>>,
  Expect<Mirror<typeof PushStatusSchema, PushStatus>>,
  Expect<Mirror<typeof RemoteKeySchema, RemoteKey>>,
  Expect<Mirror<typeof RemotePairingSchema, RemotePairing>>,
  Expect<Mirror<typeof RemoteSessionSchema, RemoteSession>>,
  Expect<Mirror<typeof FsMediaSchema, FsMedia>>,
  Expect<Mirror<typeof AttachmentRangeSchema, AttachmentRange>>,
  Expect<Mirror<typeof FsPageSchema, FsPage>>,
  Expect<Reads<typeof FsPagePartPhoneSchema, FsPagePart>>,
  Expect<Mirror<typeof FsEntrySchema, FsEntry>>,
  Expect<Mirror<typeof FsProjectFileSchema, FsProjectFile>>,
  Expect<Reads<typeof MadeRowSchema, MadeRow>>,
  Expect<Reads<typeof MadeListPhoneSchema, MadeList>>,
  Expect<Reads<typeof MadeViewPhoneSchema, ResourceView>>,
  Expect<Mirror<typeof BuildOutputSchema, BuildOutput>>,
  Expect<Equal<z.infer<typeof BuildRunSchema>['status'], BuildStatus>>,
  Expect<Mirror<typeof BuildRunSchema, BuildRun>>,
  Expect<Mirror<typeof HostPresenceSchema, HostPresence>>,
  Expect<Mirror<typeof HelloPushSchema, PushOf<'hello'>>>,
  Expect<Mirror<typeof ResyncPushSchema, PushOf<'resync'>>>,
  Expect<Mirror<typeof PresencePushSchema, PushOf<'presence'>>>,
  Expect<Mirror<typeof HostNamePushSchema, PushOf<'host-name'>>>,
  Expect<Mirror<typeof HostsPushSchema, PushOf<'hosts'>>>,
  Expect<Mirror<typeof HostsAnswerSchema, HostsAnswer>>,
  Expect<Mirror<typeof SyncAnswerSchema, SyncAnswer>>,
  Expect<Reads<typeof FleetWantsPhoneSchema, FleetWants>>,
  Expect<Reads<typeof DoctorAppsPhoneSchema, DoctorGetResult>>,
  Expect<Mirror<typeof HostsOrderPushSchema, PushOf<'hosts-order'>>>,
  Expect<Mirror<typeof CopiesHeldPushSchema, PushOf<'copies-held'>>>,
  Expect<Reads<typeof FarAsksPushSchema, PushOf<'macBridge.far'>>>,
  Expect<Mirror<typeof WorkspacesPushSchema, PushOf<'workspaces'>>>,
  Expect<Mirror<typeof ProjectsPushSchema, PushOf<'projects'>>>,
  Expect<
    Mirror<typeof EventsPushSchema, Flat<Omit<PushOf<'events'>, 'rows'> & { rows: WireEventRow[] }>>
  >,
  Expect<
    Mirror<
      typeof SessionsPushSchema,
      Flat<Omit<PushOf<'sessions'>, 'sessions'> & { sessions: WireSessionMeta[] }>
    >
  >,
  Expect<Mirror<typeof LiveEditsPushSchema, PushOf<'live-edits'>>>,
  Expect<Mirror<typeof BuildsPushSchema, PushOf<'builds'>>>,
  Expect<Mirror<typeof QueuePushSchema, PushOf<'queue'>>>,
  Expect<Mirror<typeof SessionRemovedPushSchema, PushOf<'session-removed'>>>,
  Expect<Reads<typeof SessionMovePreviewPhoneSchema, SessionMovePreview>>,
  Expect<Reads<typeof SessionMovePhoneSchema, SessionMoveResult>>,
  Expect<Mirror<typeof SessionMovedPushSchema, PushOf<'session-moved'>>>,
  // the 2026-10-21/22 features
  Expect<Equal<z.infer<typeof NoticeKindSchema>, NoticeKind>>,
  Expect<Mirror<typeof BuildFactsSchema, BuildFacts>>,
  Expect<Mirror<typeof SessionBatchResultSchema, SessionBatchResult>>,
  Expect<Mirror<typeof BatchChildrenSchema, { children: WireSessionMeta[] }>>,
  Expect<Reads<typeof RunPlanPhoneSchema, RunPlanResult>>,
  Expect<Reads<typeof SisterPhoneSchema, SisterView>>,
  Expect<Mirror<typeof ThreadNotesDocSchema, ThreadNotesDoc>>,
  Expect<Equal<z.infer<typeof ReviewSettingsSchema>, ReviewSettings>>,
  Expect<Equal<z.infer<typeof PlanSettingsSchema>, PlanSettings>>,
  Expect<Equal<z.infer<typeof ThreadResourceKindSchema>, ThreadResourceKind>>,
  Expect<Mirror<typeof ThreadResourceSchema, ThreadResource>>,
  Expect<Mirror<typeof PortForwardInfoSchema, PortForwardInfo>>,
  Expect<Mirror<typeof ThreadResourceRemovalSchema, ThreadResourceRemoval>>,
  Expect<Mirror<typeof SessionBatchResultSchema, SessionBatchResult>>,
  Expect<Mirror<typeof ResourcesPushSchema, PushOf<'resources'>>>,
  // The account shapes are subsets of the desktop's (ProfileView carries
  // more), so the check is `extends`, as AgentEvent's is.
  Expect<AccountsSnapshot extends z.infer<typeof AccountsSnapshotSchema> ? true : false>,
  Expect<PushOf<'accounts'>['snapshot'] extends z.infer<typeof AccountsSnapshotSchema> ? true : false>,
  Expect<Mirror<typeof HostDevicesHostSchema, HostDevicesHost>>,
  Expect<Equal<z.infer<typeof HostJobPhaseSchema>, HostJobPhase>>,
  Expect<Mirror<typeof HostJobStatusSchema, HostJobStatus>>,
  Expect<Mirror<typeof DeployStatusSchema, DeployStatus>>,
  Expect<Mirror<typeof MacBridgeThreadStateSchema, MacBridgeThreadState>>,
  Expect<Mirror<typeof NotesPushSchema, PushOf<'notes'>>>,
  Expect<Mirror<typeof LooksPushSchema, PushOf<'looks'>>>,
  Expect<Mirror<typeof ModelTestsPushSchema, PushOf<'tests.run'>>>,
  Expect<Mirror<typeof BatchPushSchema, PushOf<'batch'>>>,
  Expect<Mirror<typeof BatchDeltaPushSchema, PushOf<'batch-delta'>>>,
  Expect<Mirror<typeof BoardPushSchema, PushOf<'board'>>>,
  Expect<Mirror<typeof BoardStatusPushSchema, PushOf<'board-status'>>>,
  Expect<Mirror<typeof BoardEtaPushSchema, PushOf<'board-eta'>>>,
  Expect<Mirror<typeof MasterEtaPushSchema, PushOf<'master-eta'>>>,
  Expect<Mirror<typeof MasterLinePushSchema, PushOf<'master-line'>>>,
  Expect<Mirror<typeof BoardSeenPushSchema, PushOf<'board-seen'>>>,
  Expect<Mirror<typeof RunPlanPushSchema, PushOf<'run-plan'>>>,
  Expect<Mirror<typeof RunPlanLivePushSchema, PushOf<'run-plan-live'>>>,
  Expect<Mirror<typeof TaskLogSchema, TaskLog>>,
  Expect<Reads<typeof BatchBoardSchema, BatchBoard>>,
  Expect<Mirror<typeof BootResumePushSchema, PushOf<'boot-resume'>>>,
  Expect<Mirror<typeof HostDevicesPushSchema, PushOf<'host.devices'>>>,
  Expect<Mirror<typeof HostLogPushSchema, PushOf<'host-log'>>>,
  Expect<Mirror<typeof MacBridgeHeldPushSchema, PushOf<'macBridge.held'>>>,
  Expect<Mirror<typeof WorkPushSchema, PushOf<'work'>>>,
  Expect<Mirror<typeof WorkOutboxPushSchema, PushOf<'work.outbox'>>>,
  Expect<Mirror<typeof WorkOutboxResultPushSchema, PushOf<'work.outbox.result'>>>,
  Expect<Mirror<typeof WorkOutboxRequestPushSchema, PushOf<'work.outbox.request'>>>,
  Expect<Mirror<typeof WorkLifeosPushSchema, PushOf<'work.lifeos'>>>,
  Expect<Mirror<typeof AwayPushSchema, PushOf<'away'>>>,
  Expect<Mirror<typeof WorkRulesPushSchema, PushOf<'work.rules'>>>,
  Expect<Mirror<typeof WorkGuestsPushSchema, PushOf<'work.guests'>>>,
  Expect<Reads<typeof WorkSlidesShowPushSchema, PushOf<'work.slides.show'>>>,
  Expect<Reads<typeof ShowLivePhoneSchema, ShowLive>>,
  Expect<Reads<typeof ShowPressAnswerPhoneSchema, ShowPressAnswer>>,
  Expect<Mirror<typeof GuestAttemptSchema, GuestAttemptAnswer>>,
  Expect<Mirror<typeof WorkCanvasPushSchema, PushOf<'work.canvas'>>>,
  Expect<Mirror<typeof WorkCanvasFetchPushSchema, PushOf<'work.canvas.fetch'>>>,
  Expect<Mirror<typeof CanvasFetchedSchema, { size: number }>>,
  Expect<Mirror<typeof CanvasBytesSchema, { data: string; size: number }>>,
  Expect<Mirror<typeof CanvasKeptSchema, { path: string; name: string }>>,
  Expect<Mirror<typeof MailWaitingSchema, MailWaiting>>,
  Expect<Mirror<typeof MailChatFoundSchema, MailChatFound>>,
  Expect<Mirror<typeof WorkRoutinesPushSchema, PushOf<'work.routines'>>>,
  Expect<Mirror<typeof TasksDoneSchema, TasksDone>>,
  Expect<Mirror<typeof MailNudgeAnswerSchema, { sessionId: string }>>,
  Expect<Mirror<typeof MessagesUnansweredSchema, MessagesUnansweredAnswer>>,
  Expect<Mirror<typeof MessagesSendSchema, MessagesSendAnswer>>,
  Expect<Mirror<typeof MessagesAttemptSchema, MessagesAttemptAnswer>>,
  Expect<Mirror<typeof MessagesUndoSchema, { text: string }>>,
  Expect<Mirror<typeof MessagesSearchSchema, MessagesSearchAnswer>>,
  Expect<Mirror<typeof MessagesUnreadSchema, MessagesUnread>>,
  Expect<Mirror<typeof MessagesDraftsSchema, MessagesDraftsAnswer>>,
  Expect<Mirror<typeof MoneyOwedSchema, MoneyOwed>>,
  Expect<Mirror<typeof PrepUpcomingAnswerSchema, { meetings: PrepUpcoming[] }>>,
  Expect<Mirror<typeof ReviewReadySchema, ReviewReady>>,
  Expect<Mirror<typeof ReviewKeptListSchema, { weeks: ReviewKept[]; tz: string }>>,
  Expect<Mirror<typeof ReviewSettledSchema, ReviewSettled>>,
  Expect<Reads<typeof MoneyReadPhoneSchema, MoneyRead>>,
  Expect<Mirror<typeof MoneySumsSchema, MoneySums>>,
  Expect<Reads<typeof MoneyActedPhoneSchema, MoneyActed>>,
  Expect<Mirror<typeof MoneyDroppedSchema, { dropped: boolean }>>,
  Expect<Mirror<typeof MoneyPictureSchema, MoneyPicture>>,
  // M5b: a job's small places
  Expect<Reads<typeof PlaysListPhoneSchema, { plays: PlayRow[] }>>,
  Expect<Mirror<typeof PlayStartedSchema, { sessionId: string }>>,
  Expect<Mirror<typeof RoutineRunPhoneSchema, RoutineRun>>,
  Expect<Mirror<typeof RoutineRunsPhoneSchema, { runs: RoutineRun[] }>>,
  Expect<Reads<typeof TemplatesListPhoneSchema, TemplatesList>>,
  Expect<Reads<typeof TemplateMadePhoneSchema, TemplateMade>>,
  Expect<Reads<typeof FormListPhoneRowSchema, FormListRow & { state: FormState }>>,
  Expect<Reads<typeof FormStatePhoneSchema, FormView>>,
  Expect<Mirror<typeof MsFormResponsesPhoneSchema, MsFormResponses>>,
  Expect<Reads<typeof MsFormPhoneRowSchema, MsFormView>>,
  Expect<Reads<typeof HealthReportPhoneSchema, HealthReport>>,
  Expect<Reads<typeof LapsePhoneSchema, Lapse>>,
  Expect<Reads<typeof WinvmStatePhoneSchema, WinvmState>>,
  Expect<Reads<typeof WorkWinvmPushSchema, Extract<WinvmPush, { push: 'work.winvm' }>>>,
  Expect<Mirror<typeof WorkPlaysPushSchema, PlaysPush>>,
  Expect<Reads<typeof ClashesListPhoneSchema, ClashList>>,
  Expect<Mirror<typeof ClashLeaveSchema, ClashLeave>>,
  Expect<Reads<typeof PrepPageAnswerSchema, { page: PrepPage }>>,
  Expect<Reads<typeof PrepNotesAnswerSchema, { page: PrepPage; conflict?: true }>>,
  Expect<Reads<typeof PrepDecideAnswerSchema, { page: PrepPage; failed: { id: string; error: string }[] }>>,
  Expect<Mirror<typeof PrepThreadAnswerSchema, { sessionId: string; itemId?: string }>>,
  Expect<Mirror<typeof ClashMilesSchema, ClashMiles>>,
  Expect<Mirror<typeof ClashAnsweredSchema, ClashAnswered>>,
  Expect<Mirror<typeof WorkMessagesPushSchema, PushOf<'work.messages'>>>,
  Expect<Reads<typeof WorkPlacesPhoneSchema, TrackerOverview>>,
  Expect<Mirror<typeof WorkMoneyPushSchema, PushOf<'work.money'>>>,
  Expect<Mirror<typeof WorkPrepPushSchema, PushOf<'work.prep'>>>,
  Expect<Mirror<typeof WorkClashesPushSchema, PushOf<'work.clashes'>>>,
  Expect<Reads<typeof WorkLinksPhoneSchema, LinksAnswer>>,
  Expect<Mirror<typeof WorkLinksPushSchema, PushOf<'work.links'>>>,
  Expect<Mirror<typeof WorkReviewPushSchema, PushOf<'work.review'>>>,
  Expect<Reads<typeof WorkMsformsPushSchema, PushOf<'work.msforms'>>>,
  Expect<Mirror<typeof WorkFilesPushSchema, PushOf<'work.files'>>>,
  Expect<Mirror<typeof FilePlaceSchema, FilePlace>>,
  Expect<Mirror<typeof FileEntrySchema, FileEntry>>,
  Expect<Reads<typeof FilesPlacesPhoneSchema, FilesPlaces>>,
  Expect<Mirror<typeof FilesListingSchema, FilesListing>>,
  Expect<Mirror<typeof FilesHomeSchema, FilesHome>>,
  Expect<Mirror<typeof FileReadSchema, FilesReadBytes>>,
  Expect<Reads<typeof FilePreviewPhoneSchema, FilePreview>>,
  Expect<Reads<typeof FilesOpenedPhoneSchema, FilesOpened>>,
  Expect<Mirror<typeof FileDoneSchema, FileDone>>,
  Expect<Mirror<typeof FilesNamesSchema, { entries: FileEntry[] }>>,
  Expect<Reads<typeof SavedFileSearchPhoneSchema, SavedFileSearch>>,
  Expect<Mirror<typeof OfficeLiveAddressSchema, OfficeLiveAddress>>,
  Expect<Reads<typeof WorkDigestPushSchema, PushOf<'work.digest'>>>,
  Expect<Reads<typeof TellOpenPhoneSchema, TellOpen>>,
  Expect<Reads<typeof TellRowPhoneSchema, TellRow>>,
  Expect<Equal<z.infer<typeof TellHowSchema>, TellHow>>,
  Expect<Mirror<typeof DigestDayWireSchema, DigestDay>>,
  Expect<Reads<typeof DigestListPhoneSchema, DigestList>>,
  // The phone leaves `setAt` out: only a desktop window brings hosts to the newest.
  Expect<Reads<typeof DigestSettingsWireSchema, DigestSettings>>,
  Expect<Mirror<typeof CanvasItemSchema, CanvasItem>>,
  Expect<Mirror<typeof MailSendAnswerSchema, MailSendAnswer>>,
  Expect<Reads<typeof GuestCreatedSchema, GuestCreated | GuestCreatedAgain>>,
  Expect<Mirror<typeof FormResponsesSchema, FormResponses>>,
  Expect<Mirror<typeof BrowserStateSchema, BrowserState>>,
  Expect<Mirror<typeof MediaRangeSchema, MediaRange>>,
  Expect<Reads<typeof LifeosJwtAnswerSchema, LifeosJwtAnswer>>,
  Expect<Reads<typeof VideoOpenWireSchema, VideoOpenAnswer>>,
  Expect<Mirror<typeof ComputerSessionsAnswerSchema, ComputerSessionsAnswer>>,
  Expect<Reads<typeof WorkspaceWorkSettingsWireSchema, WorkspaceWorkSettings>>,
  Expect<Reads<typeof PdfPhoneViewSchema, PdfView>>,
  Expect<Reads<typeof DeckPhoneViewSchema, DeckView>>,
  Expect<Reads<typeof MediaPhoneViewSchema, MediaView>>,
  Expect<Reads<typeof MeetingPhoneSchema, Meeting>>,
  Expect<Reads<typeof MeetingDecideAnswerSchema, { meeting: Meeting; failed: { id: string; error: string }[] }>>,
  Expect<Mirror<typeof MeetingRecordingRangeSchema, MeetingRecordingRange>>,
  Expect<Reads<typeof HistoryWritePhoneSchema, HistoryWrite>>,
  Expect<Reads<typeof DashboardPhoneViewSchema, DashboardView>>,
  Expect<Reads<typeof HistoryVersionsPhoneSchema, HistoryVersions>>,
  Expect<Reads<typeof HistoryComparePhoneSchema, HistoryCompare>>,
  Expect<Reads<typeof PreviewAnswerPhoneSchema, PreviewAnswer>>,
  Expect<Mirror<typeof PreviewBytesSchema, { data: string }>>,
  Expect<Reads<typeof RoutinePhoneRowSchema, RoutineRow>>,
  Expect<Reads<typeof DocOpenPhoneSchema, DocOpen>>,
  Expect<Reads<typeof DocThreadsPhoneSchema, { rows: DocThreadRow[]; names: Record<string, string> }>>,
  // what docs/threads.ts changeThread answers
  Expect<Reads<typeof DocThreadAnswerPhoneSchema, DocThreadRow | DocThreadRow['comments'][number] | { ok: true }>>,
  Expect<Reads<typeof HistoryBranchesPhoneSchema, { branches: HistoryBranch[]; names: Record<string, string> }>>,
  Expect<Reads<typeof SheetPhoneViewSchema, SheetView>>,
  Expect<Reads<typeof WorkDocsPushSchema, DocsPush>>,
  Expect<Reads<typeof WorkSheetsPushSchema, SheetsPush>>,
  // what rules/store.ts proposalsForDraft answers (a draft with no row: no workspace)
  Expect<Mirror<typeof RulesForDraftSchema, { workspaceId: string | null; proposals: RuleProposal[] }>>,
  Expect<Reads<typeof GuestLinkRowSchema, GuestLinkRow>>,
  Expect<Mirror<typeof HouseRuleSchema, HouseRule>>,
  Expect<Mirror<typeof EditOpSchema, EditOp>>,
  Expect<Mirror<typeof DraftEditSchema, DraftEdit>>,
  Expect<Mirror<typeof RuleProposalSchema, RuleProposal>>,
  Expect<Mirror<typeof RulesPageSchema, RulesPage>>,
  Expect<Mirror<typeof VoiceFactsSchema, VoiceFacts>>,
  Expect<Mirror<typeof WorkResultSchema, WorkResult>>,
  Expect<Mirror<typeof OutboxGrantSchema, OutboxGrant>>,
  Expect<Mirror<typeof OutboxItemSchema, OutboxItem>>,
  Expect<Mirror<typeof OutboxRequestSchema, OutboxRequest>>,
  Expect<Mirror<typeof DecisionResultSchema, DecisionResult>>,
  Expect<Mirror<typeof ToolRulesCardSchema, ToolRulesCard>>,
  Expect<Mirror<typeof LifeosStatusSchema, LifeosStatus>>,
  Expect<Mirror<typeof CaptureStateSchema, CaptureState>>,
  Expect<Mirror<typeof CaptureFiledSchema, CaptureFiled>>,
  // A hit is the contract's own SearchHitSchema (what `work.search.opened` takes back); the rest of the answer is read whole.
  Expect<Mirror<typeof MentionAnswerSchema, MentionAnswer>>,
  Expect<Reads<typeof SearchAnswerSchema, Omit<SearchAnswer, 'groups'> & { groups: (Omit<SearchGroup, 'hits'> & { hits: z.infer<typeof SearchHitSchema>[] })[] }>>,
  Expect<Mirror<typeof MoneyStateSchema, MoneyState>>,
  Expect<Mirror<typeof MoneyReceiptFieldsSchema, ReceiptFields>>,
  Expect<Mirror<typeof MoneyReceivedSchema, MoneyReceived>>,
  Expect<Mirror<typeof ComputerPushSchema, PushOf<'computer'>>>,
  Expect<Mirror<typeof ServersPushSchema, PushOf<'servers'>>>,
  Expect<Mirror<typeof ComputerFramePushSchema, PushOf<'computer-frame'>>>,
  Expect<Mirror<typeof ComputerClickPushSchema, PushOf<'computer-click'>>>,
  Expect<Mirror<typeof ComputerPreviewPushSchema, PushOf<'computer-preview'>>>,
  Expect<Mirror<typeof ComputerHistoryPushSchema, PushOf<'computer-history'>>>,
  Expect<Mirror<typeof VideoWatchersPushSchema, PushOf<'video-watchers'>>>,
  Expect<Mirror<typeof HarnessEnvironmentStatusSchema, HarnessEnvironmentStatus>>,
  Expect<Mirror<typeof HarnessSyncStatusSchema, HarnessSyncStatus>>,
  Expect<Mirror<typeof MemoryEnvironmentStatusSchema, MemoryEnvironmentStatus>>,
  Expect<Mirror<typeof MemoryConflictSchema, MemoryConflict>>,
  Expect<Mirror<typeof MemorySyncStatusSchema, MemorySyncStatus>>,
  Expect<Mirror<typeof MacBridgeHeldSchema, MacBridgeHeld>>,
  Expect<Mirror<typeof MacBridgeLoadSchema, MacBridgeLoad>>,
  Expect<Mirror<typeof MacBridgeCallSchema, MacBridgeCall>>,
  Expect<Mirror<typeof MacBridgeActivityHostSchema, MacBridgeActivityHost>>,
  Expect<Mirror<typeof MacBridgeActivitySchema, MacBridgeActivity>>
]
