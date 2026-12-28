/**
 * The Swift contract: zod → JSON Schema → Swift source.
 *
 *   bun run gen:swift             writes ios/TempCodeContract/Sources/TempCodeContract/Generated/
 *   bun run check:swift-contract  regenerates into a temp dir and diffs; exit 1 on any difference
 *
 * SUBSET is the one list of what the phone speaks: a method with its params
 * (read from src/shared/contract.ts) and its output (src/shared/wireSchemas.ts),
 * a push, or a named type. To cover another method, add a line, run
 * gen:swift and commit the output; check:swift-contract runs with the
 * typecheck, so a stale Generated/ fails the release gate.
 *
 * The emitter maps JSON Schema to Swift a human would write: structs for
 * objects (nested types for anonymous shapes), String-backed enums with an
 * `unknown(String)` case for literal unions, enums with associated values
 * and an `unknown(JSONValue)` case for discriminated unions, `[String: T]`
 * for records, Int for `.int()` and Double for every other number, no Date
 * anywhere. Optional (`.optional()`) is `T?` left out when nil; nullable
 * (`.nullable()`) is `T?` written as `null`; a request field that is both
 * is `Patch<T>?`. Output is deterministic: SUBSET order, schema key order.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { CONTRACT_VERSION, METHOD_CAPABILITY } from '../src/shared/capabilities'
import { ArchiveResultSchema, ClientRequestSchema, SuccessorPlanSchema } from '../src/shared/contract'
import {
  BatchEtaSchema,
  ComingSchema,
  EtaBasisSchema,
  EtaBoardResultSchema,
  EtaGetResultSchema,
  EtaSchema,
  EtaStepSchema,
  EtaUsualResultSchema,
  EtaReportResultSchema,
  EtaWaitSchema,
  ThreadEtaSchema,
  UsualSchema
} from '../src/shared/contract-eta'
import { AwayHistoryPage } from '../src/shared/contract-awayHistory'
import { RevealAnswerSchema, RevealTargetSchema } from '../src/shared/contract-work-reveal'
import { SyncStatusSchema } from '../src/shared/syncStatus'
import { SearchHitSchema, SearchOpenSchema } from '../src/shared/contract-work-search'
import { ResultRefSchema, ReviewPinSchema, ReviewPinsSchema } from '../src/shared/contract-reviewPins'
import { ReviewBodySchema } from '../src/shared/contract-work-review'
import { VideoCopyAnswerSchema } from '../src/shared/contract-video'
import * as S from '../src/shared/contract-servers'
import {
  BatchAdoptResultSchema,
  BatchRulesSchema,
  BatchDoneResultSchema,
  BatchStateSchema,
  BatchStepKindSchema,
  BatchStepSchema,
  BatchStepSpecSchema,
  BatchTimelineSchema,
  TimelineEntrySchema,
  BatchStepStatusSchema,
  AwayStretchSchema,
  BatchBlockedSchema,
  BatchChildSchema,
  BoardDigestSchema,
  BoardWaitSchema,
  FeedSeenSchema,
  FeedSummarySchema,
  MasterBriefSchema,
  MasterBriefsSchema,
  MasterStatusSchema,
  NeedsYouSchema
} from '../src/shared/contract-batch'
import { HostJobSchema } from '../src/shared/contract-host'
import { DesignSystemSchema, LookSizeSchema, LookThemeSchema } from '../src/shared/designSystem'
import { LookBuiltSchema, LookNoteSchema, LookPickSchema, LookPointSchema, LookSchema, ThreadLooksSchema } from '../src/shared/looks'
import {
  DeviceHolderSchema,
  HostDevicesReportSchema,
  HostLoadSchema,
  PhoneConnectionSchema,
  PhoneSchema,
  SimulatorSchema,
  SimulatorStateSchema,
  XcodeInfoSchema
} from '../src/shared/contract-hostdevices'
import {
  AudienceSchema,
  CapabilitySchema,
  PairBodySchema,
  PushEnvironmentSchema,
  PushEventSchema,
  WebhookEventSchema
} from '../src/shared/contract-remote'
import { ProjectModeSchema, ThreadTypeSchema } from '../src/shared/domain'
import {
  MilestoneLinkSchema,
  ProjectPlanMilestoneSchema,
  ProjectPlanStateSchema,
  ProjectPlanTickAnswerSchema
} from '../src/shared/contract-projectplan'
import {
  AttachmentBeginAnswerSchema,
  AttachmentChunkAnswerSchema,
  AttachmentSettingsSchema,
  CommittedAttachmentSchema
} from '../src/shared/contract-attachments'
import {
  AttachmentSchema,
  AwayNoticeSchema,
  FailureKindSchema,
  FailureSchema,
  LimitWindowSchema,
  NoticeKindSchema,
  PermissionPolicySchema,
  PreambleStampSchema,
  SessionStatusSchema
} from '../src/shared/events'
import { GateNoticeSchema, GateStepSchema } from '../src/shared/gate'
import { LandingNoticeSchema, ReviewFindingSchema, ReviewNoticeSchema, ReviewScopeSchema, ReviewSettingsSchema } from '../src/shared/review'
import { PlanScopeSchema, PlanSettingsSchema } from '../src/shared/plans'
import { ProjectSettingsBundleSchema } from '../src/shared/projectLinks'
import { BuildConfigSchema } from '../src/shared/build'
import { TurnPassSchema } from '../src/shared/turnpass'
import { ModelPolicySchema, OrchestrationRulesSchema } from '../src/shared/rules'
import { ThreadDefaultsSchema } from '../src/shared/defaults'
import { MacBridgePolicySchema } from '../src/shared/contract-macbridge'
import { ResourceAction } from '../src/shared/contract-resources-made'
import { CheckpointStatusSchema } from '../src/shared/contract-checkpoint'
import { ReviewSeatViewSchema, ReviewViewSchema } from '../src/shared/contract-reviewView'
import { RunningReportSchema, RunningScopeSchema, RunningThingSchema } from '../src/shared/running'
import * as W from '../src/shared/wireSchemas'
import { FolderRefSchema } from '../src/shared/contract-work-files'
import { FrameTableSchema } from '../src/shared/contract-work-media'
import { CanvasItemSchema, CanvasSourceSchema, ContextChipSchema } from '../src/shared/work/canvas'
import { SessionScopeSchema, WorkspaceKindSchema } from '../src/shared/work/ids'
import { WorkSettingsSchema } from '../src/shared/work/scope'
import { WorkspaceLinkSchema } from '../src/shared/contract-work-links'
import { DecisionResultSchema, OutboxItemSchema, OutboxRequestRowSchema, OutboxRequestSchema } from '../src/shared/contract-work-outbox'
import { HeldRefSchema } from '../src/shared/work/acts'
import { TellGroupSchema, TellLevelSchema } from '../src/shared/work/tell'
import { AwayDecidedSchema, AwayStateSchema } from '../src/shared/away'
import { ComputerServiceStateSchema, ComputerSessionRowSchema } from '../src/shared/contract-computer'

// ── the subset ──────────────────────────────────────────────────────────

type NamedEntry = { kind: 'type'; id: string; schema: z.ZodType }
type UnionEntry = {
  kind: 'union'
  id: string
  schema: z.ZodType
  discriminator: string
  suffix: string
}
type MethodEntry = { kind: 'method'; method: string; output: z.ZodType; params?: z.ZodType }
export type SubsetEntry = NamedEntry | UnionEntry | MethodEntry

export const type = (id: string, schema: z.ZodType): NamedEntry => ({ kind: 'type', id, schema })
/** A discriminated union: each branch becomes `<PascalCase(value)><suffix>`. */
export const union = (
  id: string,
  schema: z.ZodType,
  discriminator: string,
  suffix: string
): UnionEntry => ({
  kind: 'union',
  id,
  schema,
  discriminator,
  suffix
})
/** `params`: the one branch the phone sends of a method whose params are a union, which has no struct of its own. */
export const method = (name: string, output: z.ZodType, params?: z.ZodType): MethodEntry => ({
  kind: 'method',
  method: name,
  output,
  ...(params ? { params } : {})
})

export const SUBSET: SubsetEntry[] = [
  // literal unions
  type('ProviderId', W.ProviderIdSchema),
  type('Reasoning', W.ReasoningSchema),
  type('AgentType', W.AgentTypeSchema),
  type('ThreadType', ThreadTypeSchema),
  type('ProjectMode', ProjectModeSchema),
  type('SessionStatus', SessionStatusSchema),
  type('PermissionPolicy', PermissionPolicySchema),
  type('Capability', CapabilitySchema),
  type('Audience', AudienceSchema),
  type('WebhookEvent', WebhookEventSchema),
  type('PushEnvironment', PushEnvironmentSchema),
  type('PushEvent', PushEventSchema),
  type('LimitBucket', (LimitWindowSchema as z.ZodUnion<[z.ZodType, z.ZodType]>).options[0]),
  type('ScreenState', W.ScreenStateSchema),
  type('PowerState', W.PowerStateSchema),
  type('GithubInboxChecks', W.GithubInboxChecksSchema.unwrap()),
  type('GithubInboxReviewDecision', W.GithubInboxReviewDecisionSchema),
  type('NoticeKind', NoticeKindSchema),
  type('ThreadResourceKind', W.ThreadResourceKindSchema),
  type('HostJob', HostJobSchema),
  type('HostJobPhase', W.HostJobPhaseSchema),
  type('BatchStepKind', BatchStepKindSchema),
  type('BatchStepStatus', BatchStepStatusSchema),
  // named so BatchRules and batch.setRules's partial share one enum each and a BatchRules can be sent whole
  type('BatchLand', BatchRulesSchema.shape.land),
  type('BatchThen', BatchRulesSchema.shape.then),
  type('SimulatorState', SimulatorStateSchema),
  type('PhoneConnection', PhoneConnectionSchema),
  type('ReviewOutcome', ReviewNoticeSchema.shape.outcome),
  // bodies and rows
  type('OmittedBody', W.OmittedBodySchema),
  type('Body', W.BodySchema),
  type('Attachment', AttachmentSchema),
  type('ToolPreview', W.WireToolPreviewSchema),
  type('LimitModel', (LimitWindowSchema as z.ZodUnion<[z.ZodType, z.ZodType]>).options[1]),
  type('LimitWindow', LimitWindowSchema),
  type('FailureKind', FailureKindSchema),
  type('Failure', FailureSchema),
  // named before the shapes that reuse it (hello, /api/hello, PeerState), so it is emitted once
  type('BuildFacts', W.BuildFactsSchema),
  // the host's own rows: the review and gate payloads a notice carries, the preamble stamp
  type('PreambleStamp', PreambleStampSchema),
  type('ReviewFinding', ReviewFindingSchema),
  type('ResultRef', ResultRefSchema),
  type('ReviewPin', ReviewPinSchema),
  type('ReviewPinsSnapshot', ReviewPinsSchema),
  type('ReviewNotice', ReviewNoticeSchema),
  type('LandingNotice', LandingNoticeSchema),
  type('GateStep', GateStepSchema),
  type('GateNotice', GateNoticeSchema),
  type('AwayNotice', AwayNoticeSchema),
  type('RerouteAnswer', W.RerouteAnswerSchema),
  type('ReviewOverrideAnswer', W.ReviewOverrideAnswerSchema),
  union('AgentEvent', W.WireAgentEventSchema, 'type', 'Event'),
  type('EventRow', W.EventRowSchema),
  type('EventsPage', W.EventsPageSchema),
  // Work (src/shared/work): the names a session, a workspace and a create carry, before the shapes that use them.
  // The phone's Work screens (M46) add each pillar's methods and pushes here as they are built.
  type('WorkspaceKind', WorkspaceKindSchema),
  type('SessionScope', SessionScopeSchema),
  type('WorkSettings', WorkSettingsSchema),
  union('CanvasSource', CanvasSourceSchema, 'at', 'Source'),
  type('ContextChip', ContextChipSchema),
  // sessions, projects, workspaces, the catalog
  type('SessionMeta', W.SessionMetaSchema),
  type('SessionPage', W.SessionPageSchema),
  type('SessionChanges', W.SessionChangesSchema),
  type('ThreadResource', W.ThreadResourceSchema),
  type('ThreadResourceRemoval', W.ThreadResourceRemovalSchema),
  type('SessionBatchResult', W.SessionBatchResultSchema),
  type('WorkspaceMeta', W.WorkspaceMetaSchema),
  type('WorkspaceIcon', W.WorkspaceIconSchema),
  type('ProjectMeta', W.ProjectMetaSchema),
  type('FileChange', W.FileChangeSchema),
  type('QueuedMessage', W.QueuedMessageSchema),
  type('AccountPins', W.AccountPinsSchema),
  type('AccountProfile', W.AccountProfileSchema),
  type('UsageWindow', W.UsageWindowSchema),
  type('UsageReport', W.UsageReportSchema),
  type('AccountHeadroom', W.AccountHeadroomSchema),
  type('ProviderAccounts', W.ProviderAccountsSchema),
  type('AccountsSnapshot', W.AccountsSnapshotSchema),
  type('ModelInfo', W.ModelInfoSchema),
  type('ProviderInfo', W.ProviderInfoSchema),
  type('SessionSearchHit', W.SessionSearchHitSchema),
  type('SessionSearchResult', W.SessionSearchResultSchema),
  type('ProjectSearchMatch', W.ProjectSearchMatchSchema),
  type('ProjectSearchResult', W.ProjectSearchResultSchema),
  type('NoteSearchHit', W.NoteSearchHitSchema),
  type('NoteSearchResult', W.NoteSearchResultSchema),
  // master threads (contract-batch.ts)
  type('BatchStepSpec', BatchStepSpecSchema),
  type('BatchStep', BatchStepSchema),
  type('BatchRules', BatchRulesSchema),
  // named so the `batch-delta` push's state shares them with BatchState
  type('BatchChild', BatchChildSchema),
  type('BatchBlocked', BatchBlockedSchema),
  type('BatchState', BatchStateSchema),
  type('BatchAdoptResult', BatchAdoptResultSchema),
  type('TimelineEntry', TimelineEntrySchema),
  // named so batch.timeline, batch.board, batch.seen and the board-seen push share one mark
  type('FeedSeen', FeedSeenSchema),
  type('FeedSummary', FeedSummarySchema),
  type('AwayStretch', AwayStretchSchema),
  type('BatchTimeline', BatchTimelineSchema),
  // expected times (contract-eta.ts)
  type('EtaWait', EtaWaitSchema),
  type('EtaBasis', EtaBasisSchema),
  type('Eta', EtaSchema),
  type('EtaStep', EtaStepSchema),
  type('ThreadEta', ThreadEtaSchema),
  type('Coming', ComingSchema),
  type('BatchEta', BatchEtaSchema),
  type('Usual', UsualSchema),
  type('NeedsYou', NeedsYouSchema),
  type('BoardWait', BoardWaitSchema),
  type('BoardDigest', BoardDigestSchema),
  type('MasterStatus', MasterStatusSchema),
  // the Masters page (batch.masters)
  type('MasterBrief', MasterBriefSchema),
  type('MasterBriefs', MasterBriefsSchema),
  // a thread's things: what it runs, its review's seats
  type('RunningScope', RunningScopeSchema),
  type('ReviewSeatView', ReviewSeatViewSchema),
  // notes, the project plan, reviews, plans, resources, the launch mirror
  type('ReviewSettings', ReviewSettingsSchema),
  type('PlanSettings', PlanSettingsSchema),
  // devices on a Mac, deploy from the app, the Mac bridge's thread switch (contract-hostdevices.ts, contract-host.ts, contract-macbridge.ts)
  type('DeviceHolder', DeviceHolderSchema),
  type('Simulator', SimulatorSchema),
  type('Phone', PhoneSchema),
  type('XcodeInfo', XcodeInfoSchema),
  type('HostLoad', HostLoadSchema),
  type('RunningThing', RunningThingSchema),
  type('RunningReport', RunningReportSchema),
  type('HostDevicesReport', HostDevicesReportSchema),
  type('HostDevicesHost', W.HostDevicesHostSchema),
  type('HostJobStatus', W.HostJobStatusSchema),
  type('DeployStatus', W.DeployStatusSchema),
  type('HostLogSnapshot', W.HostLogSnapshotSchema),
  type('MacBridgeThreadState', W.MacBridgeThreadStateSchema),
  // GitHub inbox and work items
  type('GithubInboxAuth', W.GithubInboxAuthSchema),
  type('GithubInboxPerson', W.GithubInboxPersonSchema),
  type('GithubInboxItem', W.GithubInboxItemSchema),
  type('GithubInboxRepo', W.GithubInboxRepoSchema),
  type('GithubInboxSnapshot', W.GithubInboxSnapshotSchema),
  type('GitHubWorkItemDetails', W.GitHubWorkItemDetailsSchema),
  type('GitHubWorkItemComment', W.GitHubWorkItemCommentSchema),
  type('GitHubWorkItemThread', W.GitHubWorkItemThreadSchema),
  type('GitHubPrFile', W.GitHubPrFileSchema),
  type('GitHubPrDiff', W.GitHubPrDiffSchema),
  // remote access, over the socket and over HTTP
  type('RemoteStatus', W.RemoteStatusSchema),
  type('RemoteKey', W.RemoteKeySchema),
  type('RemotePairing', W.RemotePairingSchema),
  type('RemoteSession', W.RemoteSessionSchema),
  type('PushStatus', W.PushStatusSchema),
  type('CreatedKey', W.CreatedKeySchema),
  type('CreatedPairing', W.CreatedPairingSchema),
  // the relay (contract-relay.ts): a host reachable through the paired one, and its state
  type('HostPresence', W.HostPresenceSchema),
  // a computer's facts, its sync and its updates (plan two's J2: the phone's Computers)
  type('HostEntry', W.HostEntrySchema),
  type('SyncRecord', SyncStatusSchema),
  type('SyncComputer', W.SyncComputerSchema),
  type('SyncAnswer', W.SyncAnswerSchema),
  type('FleetWantView', W.FleetWantPhoneSchema),
  type('FleetHold', W.FleetHoldSchema),
  type('FleetWantsAnswer', W.FleetWantsPhoneSchema),
  type('DoctorApp', W.DoctorAppPhoneSchema),
  type('DoctorApps', W.DoctorAppsPhoneSchema),
  type('HelloResponse', W.HelloResponseSchema),
  type('PairBody', PairBodySchema),
  type('PairKeyResponse', W.PairKeyResponseSchema),
  type('TicketResponse', W.TicketResponseSchema),
  type('HttpError', W.HttpErrorSchema),
  type('FsMedia', W.FsMediaSchema),
  // attachments uploaded to a thread's host (contract-attachments.ts)
  type('AttachmentBeginAnswer', AttachmentBeginAnswerSchema),
  type('AttachmentChunkAnswer', AttachmentChunkAnswerSchema),
  type('CommittedAttachment', CommittedAttachmentSchema),
  type('AttachmentSettings', AttachmentSettingsSchema),
  // pushes
  type('LiveEdit', W.LiveEditSchema),
  type('BuildOutput', W.BuildOutputSchema),
  type('BuildRun', W.BuildRunSchema),
  type('BuildUpdate', W.BuildUpdateSchema),
  type('ThreadNotesDoc', W.ThreadNotesDocSchema),
  // Thread 25: the plan flow and project settings on the phone.
  type('PlanScope', PlanScopeSchema),
  type('ReviewScope', ReviewScopeSchema),
  type('ModelPolicy', ModelPolicySchema),
  type('OrchestrationRules', OrchestrationRulesSchema),
  // a host's activity (iOS thread 21): the sync lines and the Mac bridge's calls
  type('HarnessEnvironmentStatus', W.HarnessEnvironmentStatusSchema),
  type('HarnessSyncStatus', W.HarnessSyncStatusSchema),
  type('MemoryEnvironmentStatus', W.MemoryEnvironmentStatusSchema),
  type('MemoryConflict', W.MemoryConflictSchema),
  type('MemorySyncStatus', W.MemorySyncStatusSchema),
  type('MacBridgePolicy', MacBridgePolicySchema),
  type('MacBridgeHeld', W.MacBridgeHeldSchema),
  type('MacBridgeLoad', W.MacBridgeLoadSchema),
  type('MacBridgeCall', W.MacBridgeCallSchema),
  type('MacBridgeActivityHost', W.MacBridgeActivityHostSchema),
  type('MacBridgeActivity', W.MacBridgeActivitySchema),
  // asks answered from afar (D1a, shared/farAsks.ts)
  type('FarAsk', W.FarAskSchema),
  type('Ok', W.OkSchema),
  type('ComputerServiceState', ComputerServiceStateSchema),
  type('ComputerSessionRow', ComputerSessionRowSchema),
  // Servers (contract-servers.ts, docs/agents/servers.md "14. The phone"): his machines over SSH. `Server` is taken by a thread's row.
  type('ServerAccess', S.ServerAccessSchema),
  type('ServerAct', S.ServerActSchema),
  type('ServerActor', S.ServerActorSchema),
  type('ServerGroup', S.ServerGroupSchema),
  type('ServerAuth', S.ServerAuthSchema),
  type('ServerRow', S.ServerSchema),
  type('ServerLive', S.ServerLiveSchema),
  type('ServerKey', S.ServerKeySchema),
  type('ServerHostKey', S.ServerHostKeySchema),
  type('ServerPair', S.ServerPairSchema),
  type('TerminalDriver', S.TerminalDriverSchema),
  type('ServerTerminal', S.ServerTerminalSchema),
  type('ServerRun', S.ServerRunSchema),
  type('ServerWait', S.ServerWaitSchema),
  type('ServerPass', S.ServerPassSchema),
  type('ServerFile', S.ServerFileSchema),
  type('TransferPlace', S.TransferPlaceSchema),
  type('ServerTransfer', S.ServerTransferSchema),
  type('ServerWeb', S.ServerWebSchema),
  type('ServersServiceState', S.ServersServiceStateSchema),
  type('ServersState', S.ServersStateSchema),
  type('ServerTest', S.ServerTestSchema),
  type('StreamOpenAnswer', S.StreamOpenAnswerSchema),
  type('RunOutput', S.RunOutputSchema),
  type('ServerFileList', S.FileListSchema),
  type('ServerFileStat', S.FileStatSchema),
  type('ServerFilePiece', S.FilePieceSchema),
  type('ServerFileWritten', S.FileWrittenSchema),
  union('ServerPush', W.RemotePushSchema, 'push', 'Push'),
  // methods: params from contract.ts, outputs from the handlers in server/index.ts
  // Servers: what the phone asks of home (the box), on its own socket alone (SERVERS_NOT_CARRIED)
  ...(['servers.state', 'servers.test', 'servers.disconnect', 'servers.secret.set', 'servers.hostKey.accept', 'servers.signIn.answer', 'servers.waits.decide', 'servers.pass.end', 'servers.terminal.open', 'servers.terminal.attach', 'servers.terminal.drive', 'servers.terminal.rename', 'servers.terminal.close', 'servers.run.output', 'servers.run.stop', 'servers.files.list', 'servers.files.stat', 'servers.files.read', 'servers.files.write', 'servers.files.change', 'servers.transfers.act'] as const).map((name) => method(name, S.SERVERS_ANSWERS[name])),
  method('catalog.get', W.CatalogSchema),
  method('workspace.list', z.array(W.WorkspaceMetaSchema)),
  method('project.list', z.array(W.ProjectMetaSchema)),
  method('project.changes', z.array(W.FileChangeSchema)),
  method('project.diff', z.string()),
  method('fs.media', W.FsMediaSchema.nullable()),
  method('file.read', z.string().nullable()),
  method('session.list', W.SessionPageSchema),
  method('session.changes', W.SessionChangesSchema),
  method('session.events', W.EventsPageSchema),
  method('session.rowBody', z.object({ row: W.EventRowSchema })),
  method('session.subscribe', z.null()),
  method('session.unsubscribe', z.null()),
  // the thread the phone's screen shows, so its rows reach it as they land (docs/IOS-DESIGN.md "Streaming")
  method('session.focus', z.null()),
  method('session.send', z.null()),
  method('session.interrupt', z.null()),
  method('session.approve', z.null()),
  method('session.answer', z.null()),
  method('session.permission', z.null()),
  // the model menu's Speed section
  method('session.tune', z.null()),
  method('session.create', W.SessionMetaSchema),
  method('session.rename', z.null()),
  method('session.archive', ArchiveResultSchema.nullable()),
  method('session.pin', z.null()),
  method('session.pause', z.null()),
  method('session.resume', z.null()),
  // the failure card's Retry and Route automatically, the review card's Merge anyway
  method('session.continue', z.null()),
  method('session.reroute', W.RerouteAnswerSchema),
  method('review.override', W.ReviewOverrideAnswerSchema),
  // master threads, the queue, the launch mirror, notes
  method('session.setMaster', z.null()),
  method('session.successorPlan', SuccessorPlanSchema),
  // read marks: the host owns a thread's read mark (SessionMeta.readAt)
  // A saved-result link checks its source. Ending the watch returns null.
  method('reviewPins.list', ReviewPinsSchema.nullable()),
  method('session.markRead', z.null()),
  method('session.markUnread', z.null()),
  method('session.move.preview', W.SessionMovePreviewPhoneSchema),
  method('session.move', W.SessionMovePhoneSchema),
  method('session.clearNeed', z.null()),
  method('session.start', W.SessionStartedSchema),
  method('session.batch', W.SessionBatchResultSchema),
  method('resources.list', z.object({ resources: z.array(W.ThreadResourceSchema) })),
  method('resources.listAll', z.object({ resources: z.array(W.ThreadResourceSchema) })),
  method('resources.remove', z.object({ results: z.array(W.ThreadResourceRemovalSchema) })),
  method('accounts.list', W.AccountsSnapshotSchema),
  method('project.setAccounts', z.null()),
  method('workspace.setAccounts', z.null()),
  method('batch.get', BatchStateSchema),
  method('batch.board', W.BatchBoardSchema),
  method('batch.clearNeed', BatchStateSchema),
  method('batch.children', W.BatchChildrenSchema),
  // the master's run plan and its sister's answers, both read only
  type('RunPlanAnswer', W.RunPlanPhoneSchema),
  method('runPlan.get', W.RunPlanPhoneSchema),
  type('SisterAnswers', W.SisterPhoneSchema),
  method('sister.get', W.SisterPhoneSchema),
  method('batch.timeline', BatchTimelineSchema),
  // the seen mark of a master's account: the host keeps it, the phone moves it as the desktop does
  method('batch.seen', FeedSeenSchema),
  // Summarize: the phone's press is the desktop's, and what it archived rides every timeline answer
  method('batch.summarize', FeedSummarySchema),
  method('batch.masters', MasterBriefsSchema),
  // Archive done's eligibility as it stands at the press: the sheet asks it where the host offers it
  method('batch.done', BatchDoneResultSchema),
  method('eta.get', EtaGetResultSchema),
  method('eta.board', EtaBoardResultSchema),
  method('eta.usual', EtaUsualResultSchema),
  method('eta.report', EtaReportResultSchema),
  method('batch.setRules', BatchStateSchema),
  method('batch.stopStep', W.BatchStoppedSchema),
  method('batch.adopt', BatchAdoptResultSchema),
  method('batch.archive', W.SessionBatchResultSchema),
  // the project plan's link (the rest of projectPlan.*, review.*, plans.* and the preamble setters are thread 17's and 25's rows below)
  method('projectPlan.linkOf', MilestoneLinkSchema.nullable()),
  // devices on a Mac, deploy from the app, the Mac bridge, accounts
  method('host.devices.hosts', z.array(W.HostDevicesHostSchema)),
  method('host.devices', HostDevicesReportSchema),
  method('host.devices.watch', HostDevicesReportSchema),
  method('host.devices.unwatch', W.HostDevicesOkSchema),
  method('host.simulator.shutdown', HostDevicesReportSchema),
  method('host.simulator.delete', HostDevicesReportSchema),
  method('host.device.openXcode', W.HostDeviceOpenedSchema),
  method('host.deployStatus', W.DeployStatusSchema),
  method('host.deploy', W.DeployStatusSchema),
  method('host.log', W.HostLogSnapshotSchema),
  method('hosts.facts', W.HostsAnswerSchema),
  method('hosts.unwatch', W.HostDevicesOkSchema),
  method('sync.status', W.SyncAnswerSchema),
  method('sync.now', W.SyncAnswerSchema),
  method('fleet.wants', W.FleetWantsPhoneSchema),
  method('fleet.update.run', W.FleetWantsPhoneSchema),
  method('fleet.update.cancel', W.FleetWantsPhoneSchema),
  method('doctor.get', W.DoctorAppsPhoneSchema),
  method('running.get', RunningReportSchema),
  method('macBridge.thread.get', W.MacBridgeThreadStateSchema),
  method('queue.list', z.array(W.QueuedMessageSchema)),
  method('queue.add', W.QueueAddResultSchema),
  method('queue.remove', z.null()),
  method('queue.update', z.null()),
  method('queue.reorder', z.null()),
  method('queue.compactNext', W.QueueAddResultSchema),
  method('queue.steer', z.null()),
  method('session.forward', W.ForwardResultSchema),
  method('session.alsoSend', W.ForwardResultSchema),
  method('session.forwardFiles', W.ForwardFilesLeftSchema),
  // a running item's output, read from an offset: the phone's follow-the-tail page
  method('session.taskLog', W.TaskLogSchema),
  // Stop on one background task, for a host without `running.stop`
  method('session.stopTask', z.null()),
  // the composer's meter: compact now, as the desktop's does
  method('session.compact', z.null()),
  // his Stop on one thing a thread runs (docs/agents/what-is-running.md)
  method('running.stop', z.object({ stopped: z.boolean(), why: z.string().optional() })),
  // a thread's review with its rounds, the files it changed with his Undo and Keep
  method('reviews.view', ReviewViewSchema.nullable()),
  method('checkpoint.status', CheckpointStatusSchema),
  method('checkpoint.undo', CheckpointStatusSchema),
  method('checkpoint.keep', CheckpointStatusSchema),
  method('session.notes.get', W.ThreadNotesDocSchema),
  method('session.notes.set', W.ThreadNotesDocSchema),
  // a photo or file from the phone lands in the thread's attachment dir
  method('attachment.begin', AttachmentBeginAnswerSchema),
  method('attachment.chunk', AttachmentChunkAnswerSchema),
  method('attachment.commit', CommittedAttachmentSchema),
  method('attachment.abort', z.null()),
  method('attachment.settings', AttachmentSettingsSchema),
  // a picture on the thread's host as a data URL (a look's picture and its small copy), fenced to the attachment roots
  method('attachment.read', z.string()),
  method('attachment.readRange', W.AttachmentRangeSchema),
  method('remote.status', W.RemoteStatusSchema),
  method('remote.keys.list', z.array(W.RemoteKeySchema)),
  method('remote.keys.create', W.CreatedKeySchema),
  method('remote.keys.revoke', z.boolean()),
  method('remote.pairings.create', W.CreatedPairingSchema),
  method('remote.pairings.list', z.array(W.RemotePairingSchema)),
  method('remote.pairings.revoke', z.boolean()),
  method('remote.sessions.list', z.array(W.RemoteSessionSchema)),
  method('remote.sessions.revoke', z.boolean()),
  method('remote.settings.set', W.RemoteStatusSchema),
  // push (thread L6)
  method('remote.push.register', W.PushStatusSchema),
  method('remote.push.unregister', W.PushStatusSchema),
  method('remote.push.status', W.PushStatusSchema),
  method('remote.push.activity', z.null()),
  method('workspace.icon', W.WorkspaceIconSchema),
  method('github.inbox', W.GithubInboxSnapshotSchema),
  method('github.inboxRefresh', W.GithubInboxSnapshotSchema),
  method('github.details', W.GitHubWorkItemDetailsSchema),
  method('github.thread', W.GitHubWorkItemThreadSchema),
  method('github.prDiff', W.GitHubPrDiffSchema),
  method('session.search', W.SessionSearchResultSchema),
  method('search.project', W.ProjectSearchResultSchema),
  // the project plan (contract-projectplan.ts): the phone's milestone rows, the options card and the chip
  type('ProjectPlanMilestone', ProjectPlanMilestoneSchema),
  type('ProjectPlanState', ProjectPlanStateSchema),
  type('MilestoneLink', MilestoneLinkSchema),
  type('ProjectPlanTickAnswer', ProjectPlanTickAnswerSchema),
  method('projectPlan.get', ProjectPlanStateSchema.nullable()),
  method('projectPlan.pin', ProjectPlanStateSchema.nullable()),
  method('projectPlan.tick', ProjectPlanTickAnswerSchema),
  method('projectPlan.link', z.null()),
  method('notes.search', W.NoteSearchResultSchema),
  // Thread 25: the plan flow and project settings on the phone.
  method('plan.implement', W.SessionMetaSchema),
  method('plans.get', PlanScopeSchema),
  method('plans.set', z.null()),
  method('review.get', ReviewScopeSchema),
  method('review.set', z.null()),
  method('project.setPreamble', z.null()),
  method('workspace.setPreamble', z.null()),
  // a workspace's design system and a prototype's looks (designSystem.ts, looks.ts), for the phone's looks
  type('DesignSystem', DesignSystemSchema),
  type('LookSize', LookSizeSchema),
  type('LookTheme', LookThemeSchema),
  type('Look', LookSchema),
  type('LookPick', LookPickSchema),
  type('LookPoint', LookPointSchema),
  type('LookNote', LookNoteSchema),
  type('ThreadLooks', ThreadLooksSchema),
  type('LookBuilt', LookBuiltSchema),
  method('workspace.setDesignSystem', z.null()),
  method('workspace.detectDesignSystem', DesignSystemSchema.nullable()),
  method('looks.get', ThreadLooksSchema),
  method('looks.list', z.array(ThreadLooksSchema)),
  method('looks.build', LookBuiltSchema),
  method('looks.note', ThreadLooksSchema),
  method('looks.note.remove', ThreadLooksSchema),
  method('looks.notes.send', ThreadLooksSchema),
  // one project across hosts: a linked project's settings live on its home (shared/projectLinks.ts)
  type('BuildConfig', BuildConfigSchema),
  type('TurnPass', TurnPassSchema),
  type('ProjectSettingsBundle', ProjectSettingsBundleSchema),
  type('EnsureLinkedResult', W.EnsureLinkedResultSchema),
  method('project.settings.get', ProjectSettingsBundleSchema),
  method('project.settings.set', z.null()),
  method('project.ensureLinked', W.EnsureLinkedResultSchema),
  // where a new thread files (docs/IOS-DESIGN.md "Where a new thread files"): a repo's own row, a job's LifeOS projects
  method('project.create', W.ProjectMetaSchema),
  method('work.projects.overview', W.WorkPlacesPhoneSchema),
  method('work.project.open', W.ProjectMetaSchema),
  method('rules.get', z.object({ rules: OrchestrationRulesSchema, overridden: z.boolean() })),
  method('rules.set', z.null()),
  // Report to Docket's master (`reportTo`) rides the global thread defaults: read, and laid on the set as it stands
  type('ThreadDefaults', ThreadDefaultsSchema),
  method('defaults.get', z.object({ defaults: ThreadDefaultsSchema, overridden: z.boolean() })),
  method('defaults.set', z.null()),
  // a host's activity (iOS thread 21): the sync lines and the Mac bridge's calls
  method('harness.status', W.HarnessSyncStatusSchema),
  method('harness.sync', W.HarnessSyncStatusSchema),
  method('memory.status', W.MemorySyncStatusSchema),
  method('memory.sync', W.MemorySyncStatusSchema),
  method('macBridge.activity', W.MacBridgeActivitySchema),
  method('macBridge.stop', W.OkSchema),
  method('macBridge.far.list', z.array(W.FarAskSchema)),
  method('macBridge.far.decide', W.OkSchema),
  // Work: the switch on a host (Settings → Work on the phone writes it to every host it is linked to)
  method('work.get', WorkSettingsSchema),
  method('work.set', WorkSettingsSchema),
  // Which repos are part of which job: one list of workspaces, as the desktop's tabs (docs/IOS-DESIGN.md "The shape")
  type('WorkspaceLink', WorkspaceLinkSchema),
  method('work.links.list', W.WorkLinksPhoneSchema),
  // Work on the phone (milestone 46): the Outbox, Results, grants and tool rules, LifeOS's state, Away
  type('HeldRef', HeldRefSchema),
  type('AwayState', AwayStateSchema),
  type('AwayDecided', AwayDecidedSchema),
  type('OutboxItem', OutboxItemSchema),
  type('WorkResult', W.WorkResultSchema),
  type('OutboxGrant', W.OutboxGrantSchema),
  type('ToolRulesCard', W.ToolRulesCardSchema),
  type('LifeosStatus', W.LifeosStatusSchema),
  type('AwaySnapshot', W.AwaySnapshotSchema),
  method('work.outbox.list', W.OutboxListSchema),
  method('work.outbox.get', OutboxItemSchema),
  method('work.outbox.send', OutboxItemSchema),
  method('work.outbox.discard', OutboxItemSchema),
  method('work.outbox.edit', OutboxItemSchema),
  // Outbox 2 (M6): Send later, a scheduled send's Cancel and Send now, Undo, Ask the thread again, and a thread's request
  type('DecisionResult', DecisionResultSchema),
  type('OutboxRequestRow', OutboxRequestRowSchema),
  type('OutboxRequest', OutboxRequestSchema),
  method('work.outbox.decide', W.OutboxDecideAnswerSchema),
  method('work.outbox.askAgain', OutboxItemSchema),
  method('work.outbox.cancelSend', OutboxItemSchema),
  method('work.outbox.sendNow', OutboxItemSchema),
  method('work.outbox.undoSend', W.OutboxUndoSendSchema),
  method('work.outbox.requests', z.object({ requests: z.array(OutboxRequestSchema) })),
  method('work.outbox.request.get', OutboxRequestSchema),
  method('work.outbox.request.view', OutboxRequestRowSchema),
  method('work.outbox.decline', OutboxRequestSchema),
  method('work.outbox.grant', W.OutboxGrantSchema),
  method('work.outbox.grants', z.object({ grants: z.array(W.OutboxGrantSchema) })),
  // a new Work workspace from Home's Work band (`kind: 'work'`, a sector)
  method('workspace.create', W.WorkspaceMetaSchema),
  method('work.outbox.ungrant', W.OutboxGrantSchema),
  method('work.outbox.rules', z.object({ addons: z.array(W.ToolRulesCardSchema) })),
  method('work.outbox.setRules', W.ToolRulesCardSchema),
  method('work.outbox.results', z.object({ results: z.array(W.WorkResultSchema) })),
  method('work.outbox.undo', W.WorkResultSchema),
  method('work.lifeos.status', W.LifeosStatusSchema),
  // house rules (milestone 39): the phone's rules page
  type('HouseRule', W.HouseRuleSchema),
  type('RuleProposal', W.RuleProposalSchema),
  method('work.rules.list', W.RulesPageSchema),
  method('work.rules.voice', W.VoiceFactsSchema),
  method('work.rules.add', W.HouseRuleSchema),
  method('work.rules.edit', W.HouseRuleSchema),
  method('work.rules.remove', z.object({ removed: z.boolean() })),
  method('work.rules.order', z.object({ ok: z.literal(true) })),
  method('work.rules.decide', W.RuleProposalSchema),
  // guest links (milestone 31): Settings → Work lists, rekeys and revokes them
  type('GuestLinkRow', W.GuestLinkRowSchema),
  method('work.guests.list', z.array(W.GuestLinkRowSchema)),
  method('work.guests.rekey', z.object({ url: z.string().optional(), again: z.literal(true).optional() })),
  method('work.guests.revoke', z.object({ ok: z.literal(true) })),
  // Work on the phone, milestone 47: LifeOS's screens through the host's JWT, a mail's Send, a
  // thread's items and each kind the phone draws, the hosted editor's ticket, Share, routines
  type('CanvasItem', CanvasItemSchema),
  method('work.lifeos.jwt', W.LifeosJwtAnswerSchema),
  method('work.mail.send', W.MailSendAnswerSchema),
  method('work.rules.forDraft', W.RulesForDraftSchema),
  method('work.workspace.get', W.WorkspaceWorkSettingsWireSchema),
  method('work.workspace.set', W.WorkspaceWorkSettingsWireSchema),
  method('work.canvas.list', W.CanvasItemsSchema),
  method('work.canvas.open', CanvasItemSchema),
  method('work.canvas.close', z.null()),
  // M4a: the composer's `@` in a Work thread (a hit is the chip a pick adds), and the Item segment's order
  type('MentionHit', W.MentionHitSchema),
  type('MentionAnswer', W.MentionAnswerSchema),
  method('work.canvas.mentions', W.MentionAnswerSchema),
  method('work.canvas.reorder', W.CanvasItemsSchema),
  method('work.guests.ticket', W.GuestTicketSchema),
  method('work.guests.create', W.GuestCreatedSchema),
  type('PdfPhoneView', W.PdfPhoneViewSchema),
  type('FileBytes', W.FileBytesSchema),
  method('work.pdf.open', W.PdfPhoneViewSchema),
  method('work.pdf.read', W.FileBytesSchema),
  type('PdfFirstPage', W.PdfFirstPageSchema),
  method('work.pdf.first', W.PdfFirstPageSchema),
  // the reader's highlights, notes and form fields (M3b): each answers the view as the host now draws it
  type('PdfFieldPhone', W.PdfFieldPhoneSchema),
  type('PdfMarkPhone', W.PdfMarkPhoneSchema),
  method('work.pdf.mark', W.PdfPhoneViewSchema),
  method('work.pdf.unmark', W.PdfPhoneViewSchema),
  method('work.pdf.setField', W.PdfPhoneViewSchema),
  method('work.pdf.review', W.PdfPhoneViewSchema),
  type('DeckPhoneView', W.DeckPhoneViewSchema),
  method('work.slides.open', W.DeckPhoneViewSchema),
  method('work.slides.read', W.FileBytesSchema),
  method('work.slides.slide', W.FileBytesSchema),
  method('work.slides.review', W.DeckPhoneViewSchema),
  type('FrameTable', FrameTableSchema),
  type('MediaPlay', W.MediaPlaySchema),
  type('MediaPhoneNote', W.MediaPhoneNoteSchema),
  type('MediaPhoneView', W.MediaPhoneViewSchema),
  method('work.media.view', W.MediaPhoneViewSchema),
  method('work.media.note', W.MediaPhoneNoteSchema),
  method('work.media.segment', W.Base64DataSchema),
  method('work.media.tile', W.Base64DataSchema),
  type('MediaRange', W.MediaRangeSchema),
  method('media.read', W.MediaRangeSchema.nullable()),
  // a thread's pages and files, read over the lane of the computer they are on (docs/agents/ios-client.md "Files anywhere")
  type('FsPage', W.FsPageSchema),
  type('FsPagePart', W.FsPagePartPhoneSchema),
  type('FsEntry', W.FsEntrySchema),
  type('FsProjectFile', W.FsProjectFileSchema),
  method('fs.page', W.FsPageSchema.nullable()),
  method('fs.pagePart', W.FsPagePartPhoneSchema.nullable()),
  method('page.read', W.PageReadSchema),
  method('fs.list', z.array(W.FsEntrySchema)),
  method('fs.projectFiles', z.array(W.FsProjectFileSchema)),
  // Resources made for him: a thread's, a job's and a master's (contract-resources-made.ts)
  type('MadeOpen', W.MadeOpenSchema),
  type('MadeVersion', W.MadeVersionSchema),
  type('MadeRow', W.MadeRowSchema),
  type('MadeView', W.MadeViewPhoneSchema),
  method('resources.made.list', W.MadeListPhoneSchema),
  method('resources.made.change', W.MadeViewPhoneSchema, ResourceAction.options[0]),
  method('resources.pictures.get', W.PictureSetPhoneSchema),
  type('MeetingPhone', W.MeetingPhoneSchema),
  method('work.meetings.get', W.MeetingAnswerSchema),
  // a recording's player reads it by range; his word on the tasks it yielded files them in LifeOS (M3b)
  method('work.meetings.recording', W.MeetingRecordingRangeSchema),
  method('work.meetings.decide', W.MeetingDecideAnswerSchema),
  type('FormResponses', W.FormResponsesSchema),
  method('work.forms.responses', W.FormResponsesSchema),
  type('DashSheetPhone', W.DashSheetPhoneSchema),
  type('DashFromPhone', W.DashFromPhoneSchema),
  type('DashBlockPhone', W.DashBlockPhoneSchema),
  type('DashboardPhoneView', W.DashboardPhoneViewSchema),
  method('work.dashboards.open', W.DashboardPhoneViewSchema),
  method('work.dashboards.review', W.DashboardPhoneViewSchema),
  type('HistoryVersionsPhone', W.HistoryVersionsPhoneSchema),
  type('HistoryComparePhone', W.HistoryComparePhoneSchema),
  method('work.history.versions', W.HistoryVersionsPhoneSchema),
  method('work.history.compare', W.HistoryComparePhoneSchema),
  // Restore (M3b): written at once on his own document, a branch of suggestions on one others can open
  type('HistoryWritePhone', W.HistoryWritePhoneSchema),
  method('work.history.restore', W.HistoryWritePhoneSchema),
  // the phone's comments and review (PF2): a document's threads and pending branches, a sheet's suggestions
  type('DocOpenPhone', W.DocOpenPhoneSchema),
  type('DocThreadsPhone', W.DocThreadsPhoneSchema),
  type('DocThreadAnswerPhone', W.DocThreadAnswerPhoneSchema),
  type('HistoryBranchesPhone', W.HistoryBranchesPhoneSchema),
  type('SheetCellPhone', W.SheetCellPhoneSchema),
  type('SheetPhoneView', W.SheetPhoneViewSchema),
  // Page Preview on the phone: a document as its Word file, drawn on the host and read by range.
  method('work.formats.preview', W.PreviewAnswerPhoneSchema),
  method('work.formats.previewRead', W.PreviewBytesSchema),
  method('work.docs.open', W.DocOpenPhoneSchema),
  method('work.docs.threads', W.DocThreadsPhoneSchema),
  method('work.docs.thread', W.DocThreadAnswerPhoneSchema),
  method('work.history.branches', W.HistoryBranchesPhoneSchema),
  method('work.history.decide', z.object({ left: z.number().int() })),
  method('work.sheets.open', W.SheetPhoneViewSchema),
  method('work.sheets.review', W.SheetPhoneViewSchema),
  type('BrowserState', W.BrowserStateSchema),
  method('work.browser.state', W.BrowserStateSchema),
  method('work.browser.drive', W.BrowserStateSchema),
  type('RoutinePhoneRow', W.RoutinePhoneRowSchema),
  method('work.routines.list', W.RoutinesListSchema),
  method('work.routines.pause', W.RoutinePhoneRowSchema),
  // Microsoft forms: the job's forms, each opened in Safari (docs/agents/ios-client.md "Microsoft forms")
  type('MsFormPhoneRow', W.MsFormPhoneRowSchema),
  method('work.msforms.list', W.MsFormsListPhoneSchema),
  // capture from anywhere: the phone's voice note (docs/agents/work-capture.md "The phone")
  type('CaptureState', W.CaptureStateSchema),
  type('CaptureFiled', W.CaptureFiledSchema),
  method('work.capture.state', W.CaptureStateSchema),
  method('work.capture.file', W.CaptureFiledSchema),
  // M4b: Search's Work scope (docs/agents/work-search.md "The wire"): both speeds in one method, and his mark for Recent
  type('WorkSearchOpen', SearchOpenSchema),
  type('WorkSearchHit', SearchHitSchema),
  type('WorkSearchAnswer', W.SearchAnswerSchema),
  method('work.search.query', W.SearchAnswerSchema),
  method('work.search.opened', z.object({})),
  // screen use: which Work screens he opens, sent and never awaited (docs/agents/work.md "Screen use")
  method('work.use.opened', z.null()),
  // money: the phone's receipt (docs/agents/work-money.md "The phone")
  type('MoneyState', W.MoneyStateSchema),
  type('MoneyReceiptFields', W.MoneyReceiptFieldsSchema),
  type('MoneyReceived', W.MoneyReceivedSchema),
  method('work.money.state', W.MoneyStateSchema),
  method('work.money.parse', W.MoneyReceiptFieldsSchema),
  method('work.money.receive', W.MoneyReceivedSchema),
  // M1: Today’s reads and presses (the Outbox's requests are Outbox 2's, above).
  type('TasksDone', W.TasksDoneSchema),
  type('ChatWaiting', W.ChatWaitingSchema),
  type('MoneyOwedRow', W.MoneyOwedRowSchema),
  type('MoneyOwed', W.MoneyOwedSchema),
  type('PrepUpcoming', W.PrepUpcomingSchema),
  type('ClashSide', W.ClashSidePhoneSchema),
  type('ClashPhoneRow', W.ClashPhoneRowSchema),
  type('ClashLeaveRow', W.ClashLeaveRowSchema),
  type('ClashLeave', W.ClashLeaveSchema),
  method('work.tasks.done', W.TasksDoneSchema),
  method('work.mail.nudge', W.MailNudgeAnswerSchema),
  method('work.messages.unanswered', W.MessagesUnansweredSchema),
  method('work.money.owed', W.MoneyOwedSchema),
  method('work.prep.upcoming', W.PrepUpcomingAnswerSchema),
  method('work.review.ready', W.ReviewReadySchema),
  // M5a: the week (each host's part, merged on the phone by the port of review.ts) and a job's Money
  type('ReviewBody', ReviewBodySchema),
  type('ReviewKeptList', W.ReviewKeptListSchema),
  type('ReviewSettled', W.ReviewSettledSchema),
  type('MoneyReadPhone', W.MoneyReadPhoneSchema),
  type('MoneySums', W.MoneySumsSchema),
  type('MoneyActed', W.MoneyActedPhoneSchema),
  type('MoneyPicture', W.MoneyPictureSchema),
  method('work.review.week', ReviewBodySchema),
  method('work.review.list', W.ReviewKeptListSchema),
  method('work.review.settle', W.ReviewSettledSchema),
  method('work.review.undo', W.OkSchema),
  method('work.review.seen', W.OkSchema),
  method('work.money.read', W.MoneyReadPhoneSchema),
  method('work.money.sums', W.MoneySumsSchema),
  method('work.money.accept', W.MoneyActedPhoneSchema),
  method('work.money.drop', W.MoneyDroppedSchema),
  method('work.money.picture', W.MoneyPictureSchema),
  method('work.money.paid', W.MoneyActedPhoneSchema),
  // M5b: a job's small places. Plays run with a short input, routines run now with their last runs, a template made
  // in Files' New, a dashboard read again, our forms and Microsoft's (Reopen asks approve on the host), Connections
  // per host, the Windows VM's state with Wake and Sleep, the far clipboard's text after his copy.
  type('PlayPhoneRow', W.PlayPhoneRowSchema),
  type('RoutineRunPhone', W.RoutineRunPhoneSchema),
  type('TemplatePhone', W.TemplatePhoneSchema),
  type('FormListPhoneRow', W.FormListPhoneRowSchema),
  type('MsFormResponsesPhone', W.MsFormResponsesPhoneSchema),
  type('HealthRowPhone', W.HealthRowPhoneSchema),
  type('HealthReportPhone', W.HealthReportPhoneSchema),
  type('LapsePhone', W.LapsePhoneSchema),
  type('WinvmStatePhone', W.WinvmStatePhoneSchema),
  method('work.routines.plays', W.PlaysListPhoneSchema),
  method('work.routines.playStart', W.PlayStartedSchema),
  method('work.routines.runs', W.RoutineRunsPhoneSchema),
  method('work.routines.runNow', W.RoutineRunPhoneSchema.nullable()),
  method('work.templates.list', W.TemplatesListPhoneSchema),
  method('work.templates.make', W.TemplateMadePhoneSchema),
  method('work.dashboards.refresh', W.DashboardPhoneViewSchema),
  method('work.forms.list', z.array(W.FormListPhoneRowSchema)),
  method('work.forms.close', W.FormStatePhoneSchema),
  method('work.msforms.get', W.MsFormPhoneRowSchema),
  method('work.msforms.responses', W.MsFormResponsesPhoneSchema),
  method('work.msforms.close', W.MsFormPhoneRowSchema),
  method('work.msforms.seen', W.MsFormPhoneRowSchema),
  method('work.health', W.HealthReportPhoneSchema),
  method('work.lapses', z.array(W.LapsePhoneSchema)),
  method('work.winvm.state', W.WinvmStatePhoneSchema),
  method('work.winvm.wake', W.WinvmStatePhoneSchema),
  method('work.winvm.sleep', W.WinvmStatePhoneSchema),
  method('video.copy', VideoCopyAnswerSchema),
  method('work.clashes.list', W.ClashesListPhoneSchema),
  method('work.clashes.leave', W.ClashLeaveSchema.nullable()),
  // M2b: Messages on the phone. His reply goes through the host with an attempt key it answers once; the
  // conversations themselves are LifeKit's live reads on the LifeOS session, not this wire.
  type('ChatHit', W.ChatHitSchema),
  type('ChatDraft', W.ChatDraftSchema),
  type('MessagesAttempt', W.MessagesAttemptSchema),
  type('MessagesUnread', W.MessagesUnreadSchema),
  method('work.messages.send', W.MessagesSendSchema),
  method('work.messages.attempt', W.MessagesAttemptSchema),
  method('work.messages.undo', W.MessagesUndoSchema),
  method('work.messages.retry', z.object({})),
  method('work.messages.search', W.MessagesSearchSchema),
  method('work.messages.unread', W.MessagesUnreadSchema),
  method('work.messages.drafts', W.MessagesDraftsSchema),
  method('work.messages.dropDraft', z.object({})),
  // M2c: a meeting's page (Work/Prep), a clash's sheet, People's forms answered. The person's page itself is
  // LifeOS's `people:page` through LifeKit, joined with `work.guests.list` and this; there is no `work.people.*`.
  type('PrepLine', W.PrepLinePhoneSchema),
  type('PrepFile', W.PrepFilePhoneSchema),
  type('PrepTask', W.PrepTaskPhoneSchema),
  type('PrepSuggestion', W.PrepSuggestionPhoneSchema),
  type('PrepPagePhone', W.PrepPagePhoneSchema),
  type('PrepThreadStarted', W.PrepThreadAnswerSchema),
  type('ClashMiles', W.ClashMilesSchema),
  type('MsFormAnswered', W.MsFormAnsweredSchema),
  type('MsFormsByPerson', W.MsFormsByPersonSchema),
  method('work.prep.page', W.PrepPageAnswerSchema),
  method('work.prep.brief', W.PrepThreadAnswerSchema),
  method('work.prep.notes', W.PrepNotesAnswerSchema),
  method('work.prep.followUp', W.PrepThreadAnswerSchema),
  method('work.prep.decide', W.PrepDecideAnswerSchema),
  method('work.prep.people', W.PrepPageAnswerSchema),
  method('work.clashes.miles', W.ClashMilesSchema.nullable()),
  method('work.clashes.waive', z.null()),
  method('work.clashes.answer', W.ClashAnsweredSchema),
  method('work.msforms.byPerson', z.array(W.MsFormsByPersonSchema)),
  // the Files place on the phone (the files pillar's F9, docs/agents/work-files.md "The phone"): places, folders and
  // lenses, a file's bytes and previews, the marks, New, rename, Trash and Put back, and an upload into a folder
  type('FolderRef', FolderRefSchema),
  type('FilePlace', W.FilePlaceSchema),
  type('FileEntry', W.FileEntrySchema),
  type('FilesListing', W.FilesListingSchema),
  type('FileRead', W.FileReadSchema),
  type('FilePreview', W.FilePreviewPhoneSchema),
  type('FileDone', W.FileDoneSchema),
  type('FilesPlaces', W.FilesPlacesPhoneSchema),
  type('SavedFileSearch', W.SavedFileSearchPhoneSchema),
  type('FilesHome', W.FilesHomeSchema),
  type('FilesOpened', W.FilesOpenedPhoneSchema),
  method('work.files.places', W.FilesPlacesPhoneSchema),
  method('work.files.list', W.FilesListingSchema),
  method('work.files.stat', W.FilesStatSchema),
  method('work.files.home', W.FilesHomeSchema),
  method('work.files.search', W.FilesListingSchema),
  method('work.files.threads', W.FilesThreadsSchema),
  method('work.files.read', W.FileReadSchema),
  method('work.files.preview', W.FilePreviewPhoneSchema),
  method('work.files.thumbs', W.FilesThumbsSchema),
  method('work.files.open', W.FilesOpenedPhoneSchema),
  method('work.files.star', W.FilesStarredSchema),
  method('work.files.seen', z.null()),
  method('work.files.make', W.FileDoneSchema),
  method('work.files.rename', W.FileDoneSchema),
  method('work.files.move', W.FileDoneSchema),
  method('work.files.copy', W.FileDoneSchema),
  method('work.files.names', W.FilesNamesSchema),
  method('work.files.searches', W.FilesSearchesSchema),
  // what the far desktop answers to the method asked: decoded by the caller as that method's answer
  method('work.files.across', z.unknown()),
  method('work.files.trash', W.FileDoneSchema),
  method('work.files.restore', W.FileDoneSchema),
  method('work.files.upload', W.FilesUploadBegunSchema),
  // the phone's Open in Word on a shared Office file's facts (docs/agents/work-files.md "The phone")
  method('work.office.live.address', W.OfficeLiveAddressSchema),
  // the digest (docs/agents/work-digest.md "The phone"): the list, the settings, a day opened
  type('TellGroup', TellGroupSchema),
  type('TellLevel', TellLevelSchema),
  type('TellOpen', W.TellOpenPhoneSchema),
  type('RevealTarget', RevealTargetSchema),
  method('work.reveal', RevealAnswerSchema),
  type('TellRow', W.TellRowPhoneSchema),
  type('DigestDay', W.DigestDayWireSchema),
  type('DigestSettings', W.DigestSettingsWireSchema),
  method('work.digest.list', W.DigestListPhoneSchema),
  method('work.digest.get', W.DigestSettingsWireSchema),
  method('work.digest.set', W.DigestSettingsWireSchema),
  method('work.digest.seen', z.null()),
  method('away.get', W.AwaySnapshotSchema),
  method('away.history', AwayHistoryPage),
  method('away.set', z.object({ state: W.AwaySnapshotSchema.shape.state })),
  // live video of the computer an agent drives (docs/agents/live-video.md): a stream's ticket, and who is driven where
  type('VideoOpenAnswer', W.VideoOpenWireSchema),
  method('video.open', W.VideoOpenWireSchema),
  method('video.close', z.null()),
  // the phone's full screen drives (A9): his text into the page, Take Over and Hand Back, Stop
  method('video.paste', z.null()),
  type('ComputerSessionsAnswer', W.ComputerSessionsAnswerSchema),
  method('computer.sessions', W.ComputerSessionsAnswerSchema),
  method('computer.stop', z.object({ stopped: z.boolean() })),
  method('computer.drive', z.object({ driver: z.enum(['owner', 'agent']) })),
  // M3c: Share on the phone, the one sheet the desktop has (fb35a39d8): an item's links, its role, and Create link's
  // attempt key read back; the clicker's show and its press (its push rides RemotePushSchema).
  type('GuestAttempt', W.GuestAttemptSchema),
  method('work.guests.forItem', z.array(W.GuestLinkRowSchema)),
  method('work.guests.setRole', z.object({ ok: z.literal(true) })),
  method('work.guests.attempt', W.GuestAttemptSchema),
  // Who can open a link and the people under it (docs/agents/work-guests.md "Who can open"): the rule, Remove, Allow again.
  method('work.guests.setAccess', z.object({ ok: z.literal(true) })),
  method('work.guests.removePerson', z.object({ ok: z.literal(true) })),
  method('work.guests.allowPerson', z.object({ ok: z.literal(true) })),
  type('ShowLive', W.ShowLivePhoneSchema),
  method('work.slides.show.state', W.ShowStatePhoneSchema),
  method('work.slides.show.press', W.ShowPressAnswerPhoneSchema),
  // M2a: Mail as a place. A mail he timed moved, sent now or taken back; Waiting on's settings read; the chat beside
  // a mail found or adopted; a mail's file fetched onto its host, read by range and kept in the workspace (its
  // progress rides the `work.canvas.fetch` push). The mail itself is LifeKit's live reads on the LifeOS session.
  type('MailWaiting', W.MailWaitingSchema),
  method('work.mail.waiting', W.MailWaitingSchema),
  method('work.mail.reschedule', z.null()),
  method('work.mail.sendNow', W.MailSendNowSchema),
  method('work.mail.cancel', W.MailCancelSchema),
  method('work.mail.chat.adopt', z.object({ ok: z.literal(true) })),
  method('work.mail.chat.find', W.MailChatFoundSchema),
  method('work.canvas.fetch', W.CanvasFetchedSchema),
  method('work.canvas.read', W.CanvasBytesSchema),
  method('work.canvas.keep', W.CanvasKeptSchema)
]

/** Enum values that need an explicit Swift case name. */
const CASE_NAMES: Record<string, string> = {
  '5h': 'fiveHours',
  '': 'none',
  // a word diff's runs (house rules' evidence)
  '=': 'kept',
  '-': 'removed',
  '+': 'added',
  SUCCESS: 'success',
  FAILURE: 'failure',
  PENDING: 'pending',
  ERROR: 'error',
  EXPECTED: 'expected',
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changesRequested',
  REVIEW_REQUIRED: 'reviewRequired',
  CONFIRMED: 'confirmed',
  PLAUSIBLE: 'plausible'
}

// ── zod → JSON Schema ───────────────────────────────────────────────────

interface JS {
  $ref?: string
  type?: string
  properties?: Record<string, JS>
  required?: string[]
  items?: JS
  enum?: string[]
  const?: unknown
  anyOf?: JS[]
  oneOf?: JS[]
  additionalProperties?: JS | boolean
  propertyNames?: JS
}

const PARAMS = '__params:'
const OUTPUT = '__output:'

interface MethodShape {
  method: string
  /** the registry id of the params object, or null for a method without params */
  paramsId: string | null
  /** the registry id of the output schema: a named type's, or this method's own */
  outputId: string
}

/** Where a method's params come from: the zod of its params object, or null for none. */
export interface MethodSource {
  params(method: string): z.ZodType | null
}

/** The phone's methods: params read from ClientRequestSchema, never a local-only one. */
export const CLIENT_METHODS: MethodSource = {
  params(method) {
    const request = ClientRequestSchema.options.find((o) => o.shape.method.value === method)
    if (!request) throw new Error(`${method} is not in ClientRequestSchema`)
    // A method only the renderer's loopback socket may call never reaches a
    // phone: the capability gate refuses every remote caller before the handler.
    if (METHOD_CAPABILITY[method as keyof typeof METHOD_CAPABILITY] === 'local')
      throw new Error(`${method} is local-only (capabilities.ts); a phone can never call it`)
    const raw = (request.shape as { params?: z.ZodType }).params ?? null
    return raw instanceof z.ZodOptional ? (raw.unwrap() as z.ZodType) : raw
  }
}

/** The schemas the subset names (and the params of its methods), one JSON Schema each. */
export function jsonSchemas(
  subset: readonly SubsetEntry[] = SUBSET,
  source: MethodSource = CLIENT_METHODS
): { defs: Record<string, JS>; methods: MethodShape[] } {
  const registry = z.registry<{ id: string }>()
  // The same schema instance keeps its first id (a named type an output
  // reuses, the `Id` params several remote.* methods share).
  const add = (schema: z.ZodType, id: string): string => {
    if (!registry.has(schema)) registry.add(schema, { id })
    return registry.get(schema)!.id
  }
  const methods: MethodShape[] = []
  for (const entry of subset) {
    if (entry.kind === 'type') add(entry.schema, entry.id)
    else if (entry.kind === 'union') {
      add(entry.schema, entry.id)
      const options = (entry.schema as unknown as z.ZodDiscriminatedUnion<z.ZodObject[]>).options
      for (const branch of options) {
        const literal = (branch.shape[entry.discriminator] as z.ZodLiteral<string>).value
        add(branch, pascal(literal) + entry.suffix)
      }
    } else {
      const whole = source.params(entry.method)
      const params = entry.params ?? whole
      methods.push({
        method: entry.method,
        paramsId: params ? add(params, PARAMS + entry.method) : null,
        outputId: add(entry.output, OUTPUT + entry.method)
      })
    }
  }
  const convert = (io: 'input' | 'output'): Record<string, JS> =>
    z.toJSONSchema(registry, { uri: (id) => `#/$defs/${id}`, io, unrepresentable: 'any' })
      .schemas as Record<string, JS>
  const output = convert('output')
  const input = convert('input')
  const defs: Record<string, JS> = {}
  for (const [id, schema] of Object.entries(output))
    defs[id] = id.startsWith(PARAMS) ? input[id] : schema
  return { defs, methods }
}

// ── naming ──────────────────────────────────────────────────────────────

const KEYWORDS = new Set(
  'associatedtype class deinit enum extension fileprivate func import init inout internal let operator private precedencegroup protocol public rethrows static struct subscript typealias var break case catch continue default defer do else fallthrough for guard if in repeat return throw switch where while any as await false is nil self super throws true try Any Self Type Protocol some'.split(
    ' '
  )
)
const ident = (name: string): string => (KEYWORDS.has(name) ? `\`${name}\`` : name)

function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
}
export function pascal(text: string): string {
  return words(text)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join('')
}
function camel(text: string): string {
  if (CASE_NAMES[text]) return CASE_NAMES[text]
  const p = pascal(text)
  const out = p[0].toLowerCase() + p.slice(1)
  return /^[0-9]/.test(out) ? `_${out}` : out
}
function singular(name: string): string {
  if (/ies$/.test(name)) return name.slice(0, -3) + 'y'
  if (/(ss|us)$/.test(name)) return name
  if (/(ses|xes|shes|ches)$/.test(name)) return name.slice(0, -2)
  if (/s$/.test(name)) return name.slice(0, -1)
  return name
}
const refName = (ref: string): string => ref.slice(ref.lastIndexOf('/') + 1)
const methodTypeName = (name: string): string => pascal(name)

// ── Swift emission ──────────────────────────────────────────────────────

type Lines = string[]
const indent = (lines: Lines, by = 1): Lines => lines.map((l) => (l ? '    '.repeat(by) + l : l))

interface Resolved {
  /** the Swift type expression, without `?` */
  type: string
  /** the schema admits `null` */
  nullable: boolean
  /** the schema is `unknown` (`{}`) */
  unknown: boolean
}

interface Emitter {
  defs: Record<string, JS>
  /** `sorted values` → registered enum name, so inline enums reuse the named type */
  enumNames: Map<string, string>
  /** branch def name → discriminator key, for payload structs */
  branchKeys: Map<string, string>
  /** Inside the `Methods` namespace: top-level names a method type shadows (remote.status vs RemoteStatus). */
  shadowed: Set<string>
}

/** A top-level type name as written where a sibling declaration might shadow it. */
const named = (em: Emitter, name: string): string =>
  em.shadowed.has(name) ? `TempCodeContract.${name}` : name

const enumKey = (values: string[]): string => JSON.stringify([...values].sort())

/** The Swift type for `schema`; anonymous shapes become nested declarations in `sink`, named `hint`. */
function resolve_(
  em: Emitter,
  schema: JS,
  hint: string,
  direction: 'in' | 'out',
  sink: Lines
): Resolved {
  if (schema.$ref) return { type: named(em, refName(schema.$ref)), nullable: false, unknown: false }
  if (schema.anyOf) {
    const branches = schema.anyOf.filter((b) => b.type !== 'null')
    const nullable = branches.length < schema.anyOf.length
    if (branches.length === 1) {
      const inner = resolve_(em, branches[0], hint, direction, sink)
      return { ...inner, nullable: nullable || inner.nullable }
    }
    sink.push(...untaggedUnion(em, hint, branches, direction, sink))
    return { type: hint, nullable, unknown: false }
  }
  if (schema.oneOf) {
    sink.push(...taggedUnion(em, hint, schema.oneOf, discriminatorOf(em, schema.oneOf), direction))
    return { type: hint, nullable: false, unknown: false }
  }
  if (schema.enum) {
    const interned = em.enumNames.get(enumKey(schema.enum))
    if (interned) return { type: named(em, interned), nullable: false, unknown: false }
    sink.push(...stringEnum(hint, schema.enum))
    return { type: hint, nullable: false, unknown: false }
  }
  switch (schema.type) {
    case 'string':
      return { type: 'String', nullable: false, unknown: false }
    case 'number':
      return { type: 'Double', nullable: false, unknown: false }
    case 'integer':
      return { type: 'Int', nullable: false, unknown: false }
    case 'boolean':
      return { type: 'Bool', nullable: false, unknown: false }
    case 'array': {
      const item = resolve_(em, schema.items ?? {}, singular(hint), direction, sink)
      return { type: `[${item.type}${item.nullable ? '?' : ''}]`, nullable: false, unknown: false }
    }
    case 'object': {
      if (schema.properties) {
        sink.push(...struct(em, hint, schema, direction, null))
        return { type: hint, nullable: false, unknown: false }
      }
      if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
        const value = resolve_(em, schema.additionalProperties, singular(hint), direction, sink)
        return {
          type: `[String: ${value.type}${value.nullable ? '?' : ''}]`,
          nullable: false,
          unknown: false
        }
      }
      return { type: 'JSONValue', nullable: false, unknown: true }
    }
    case 'null':
      return { type: 'NoOutput', nullable: false, unknown: false }
    default:
      return { type: 'JSONValue', nullable: false, unknown: true }
  }
}

/** The property every branch fixes with a `const`: the union's tag. */
function discriminatorOf(em: Emitter, branches: JS[]): string {
  const candidates = branches.map((b) => {
    const def = b.$ref ? em.defs[refName(b.$ref)] : b
    return new Set(
      Object.entries(def.properties ?? {})
        .filter(([, p]) => p.const !== undefined)
        .map(([k]) => k)
    )
  })
  const shared = [...candidates[0]].filter((k) => candidates.every((c) => c.has(k)))
  if (shared.length !== 1)
    throw new Error(`no single discriminator among ${shared.join(', ') || 'none'}`)
  return shared[0]
}

interface Field {
  key: string
  name: string
  type: string
  /** the key may be absent on the wire */
  optional: boolean
  /** the value may be `null`; written as `null` when required */
  nullable: boolean
}

function fields(
  em: Emitter,
  schema: JS,
  direction: 'in' | 'out',
  skipKey: string | null,
  nested: Lines
): Field[] {
  const required = new Set(schema.required ?? [])
  const out: Field[] = []
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    if (key === skipKey) continue
    // `Patch` is the request wrapper (`Patch<T>`): a field of that name gets another type name.
    const r = resolve_(em, prop, pascal(key) === 'Patch' ? 'Changes' : pascal(key), direction, nested)
    const optional = !required.has(key) || r.unknown
    let type = r.type
    if (optional && r.nullable && direction === 'in') type = `Patch<${type}>`
    out.push({
      key,
      name: ident(key),
      type,
      optional,
      nullable: r.nullable && !(optional && direction === 'in')
    })
  }
  return out
}

function struct(
  em: Emitter,
  name: string,
  schema: JS,
  direction: 'in' | 'out',
  skipKey: string | null
): Lines {
  const nested: Lines = []
  const props = fields(em, schema, direction, skipKey, nested)
  const body: Lines = []
  if (nested.length) body.push(...nested, '')
  for (const f of props)
    body.push(`public let ${f.name}: ${f.type}${f.optional || f.nullable ? '?' : ''}`)
  if (props.length) body.push('')
  const params = props.map(
    (f) => `${f.name}: ${f.type}${f.optional || f.nullable ? '?' : ''}${f.optional ? ' = nil' : ''}`
  )
  if (params.length === 0) body.push('public init() {}')
  else {
    body.push(`public init(${params.join(', ')}) {`)
    for (const f of props) body.push(`    self.${f.name} = ${f.name}`)
    body.push('}')
  }
  // A required nullable field must be written as `null`; synthesized encoding would leave it out.
  if (props.some((f) => f.nullable && !f.optional)) {
    body.push(
      '',
      `private enum CodingKeys: String, CodingKey {`,
      `    case ${props.map((f) => f.name).join(', ')}`,
      `}`,
      ''
    )
    body.push(
      'public func encode(to encoder: any Encoder) throws {',
      '    var container = encoder.container(keyedBy: CodingKeys.self)'
    )
    for (const f of props) {
      body.push(
        `    try container.${f.optional ? 'encodeIfPresent' : 'encode'}(${f.name}, forKey: .${f.name})`
      )
    }
    body.push('}')
  }
  return [`public struct ${name}: Codable, Hashable, Sendable {`, ...indent(body), '}']
}

function stringEnum(name: string, values: string[]): Lines {
  const cases = values.map((v) => ({ value: v, name: ident(camel(v)) }))
  // A union whose own literal is "unknown" (FailureKind) keeps that case for
  // the literal; the fallback for a value this build does not know is then
  // `unrecognized(String)`, since Swift refuses two cases of one name.
  const fallback = cases.some((c) => c.name === 'unknown') ? 'unrecognized' : 'unknown'
  return [
    `public enum ${name}: RawRepresentable, Codable, Hashable, Sendable {`,
    ...indent([
      ...cases.map((c) => `case ${c.name}`),
      '/// A value this build does not know; `rawValue` keeps it.',
      `case ${fallback}(String)`,
      '',
      'public init(rawValue: String) {',
      '    switch rawValue {',
      ...cases.map((c) => `    case ${JSON.stringify(c.value)}: self = .${c.name}`),
      `    default: self = .${fallback}(rawValue)`,
      '    }',
      '}',
      '',
      'public var rawValue: String {',
      '    switch self {',
      ...cases.map((c) => `    case .${c.name}: ${JSON.stringify(c.value)}`),
      `    case .${fallback}(let value): value`,
      '    }',
      '}'
    ]),
    '}'
  ]
}

function taggedUnion(
  em: Emitter,
  name: string,
  branches: JS[],
  key: string,
  direction: 'in' | 'out'
): Lines {
  const nested: Lines = []
  const cases = branches.map((b, i) => {
    let payload: string
    let def: JS
    if (b.$ref) {
      payload = refName(b.$ref)
      def = em.defs[payload]
    } else {
      payload = `Case${i}`
      def = b
      nested.push(...struct(em, payload, b, direction, key))
    }
    const value = def.properties?.[key]?.const
    if (typeof value !== 'string')
      throw new Error(`${name}: branch ${payload} has no string ${key}`)
    return { value, name: ident(camel(value)), payload }
  })
  const body: Lines = []
  if (nested.length) body.push(...nested, '')
  body.push(
    ...cases.map((c) => `case ${c.name}(${c.payload})`),
    `/// A \`${key}\` this build does not know: the whole object, untouched.`,
    'case unknown(JSONValue)',
    '',
    `private enum Tag: String, CodingKey {`,
    `    case ${ident(key)}${KEYWORDS.has(key) ? ` = "${key}"` : ''}`,
    '}',
    '',
    'public init(from decoder: any Decoder) throws {',
    `    let tag = try decoder.container(keyedBy: Tag.self).decode(String.self, forKey: .${ident(key)})`,
    '    switch tag {',
    ...cases.map(
      (c) =>
        `    case ${JSON.stringify(c.value)}: self = .${c.name}(try ${c.payload}(from: decoder))`
    ),
    '    default: self = .unknown(try JSONValue(from: decoder))',
    '    }',
    '}',
    '',
    'public func encode(to encoder: any Encoder) throws {',
    '    switch self {',
    ...cases.map(
      (c) =>
        `    case .${c.name}(let value): try Self.encode(tag: ${JSON.stringify(c.value)}, value, to: encoder)`
    ),
    '    case .unknown(let value): try value.encode(to: encoder)',
    '    }',
    '}',
    '',
    'private static func encode(tag: String, _ value: some Encodable, to encoder: any Encoder) throws {',
    '    var container = encoder.container(keyedBy: Tag.self)',
    `    try container.encode(tag, forKey: .${ident(key)})`,
    '    try value.encode(to: encoder)',
    '}'
  )
  return [`public enum ${name}: Codable, Hashable, Sendable {`, ...indent(body), '}']
}

/**
 * What a union's inline object branch must hold before it is tried, as Swift
 * conditions ahead of its decode. A generated enum keeps a value it does not
 * know (`unknown(String)`) and a literal field decodes as any string, so an
 * object branch that pins a field to a literal would otherwise take every
 * object with its keys, a later branch's known shape included (a chip's
 * `{at: 'lifeos', table: 'docs'}` is a `CanvasSource`, not a task, mail or
 * event ref). Such a branch is tried only when its literal fields and its
 * required enum fields hold values the schema lists. A branch with no
 * literal field, a named branch and a union of one are left as they were.
 */
function branchGuard(branch: JS, branches: number): string {
  if (branches < 2 || branch.$ref || branch.type !== 'object') return ''
  const props = Object.entries(branch.properties ?? {})
  if (!props.some(([, p]) => typeof p.const === 'string')) return ''
  const required = new Set(branch.required ?? [])
  const conditions: string[] = []
  for (const [key, p] of props) {
    if (typeof p.const === 'string') conditions.push(`probe[${JSON.stringify(key)}]?.stringValue == ${JSON.stringify(p.const)}`)
    else if (required.has(key) && p.enum?.every((v) => typeof v === 'string'))
      conditions.push(`[${p.enum.map((v) => JSON.stringify(v)).join(', ')}].contains(probe[${JSON.stringify(key)}]?.stringValue ?? "")`)
  }
  return `let probe = try? container.decode(JSONValue.self), ${conditions.join(', ')}, `
}

/** Branch types with no name of their own land in `parent` (the enclosing
 *  struct, so `ToolPreview.Line` beside `ToolPreview.Lines`), else inside. */
function untaggedUnion(
  em: Emitter,
  name: string,
  branches: JS[],
  direction: 'in' | 'out',
  parent: Lines | null = null
): Lines {
  const nested: Lines = []
  const cases = branches.map((b, i) => {
    const r = resolve_(
      em,
      b,
      b.type === 'array' ? singular(name) : `${name}Case${i}`,
      direction,
      parent ?? nested
    )
    const caseName = b.$ref
      ? camel(r.type)
      : b.enum && em.enumNames.get(enumKey(b.enum))
        ? camel(r.type)
        : b.type === 'array'
          ? 'array'
          : b.type === 'object'
            ? 'object'
            : b.type === 'boolean'
              ? 'bool'
              : (b.type ?? 'value')
    return { name: ident(caseName), type: r.type, guard: branchGuard(b, branches.length) }
  })
  // Two branches that come out as one Swift case (a string or the literal `'live'`, two tuple
  // shapes that are both `[JSONValue]`) are one case: the first decodes and encodes both.
  .filter((c, i, all) => all.findIndex((d) => d.name === c.name && d.type === c.type) === i)
  // Two branches of different types under one name (two inline objects) cannot share a case: the later ones take their type's suffix.
  .map((c, i, all) => (all.findIndex((d) => d.name === c.name) === i ? c : { ...c, name: ident(`${c.name}${c.type.replace(/^.*Case/, '')}`) }))
  const body: Lines = []
  if (nested.length) body.push(...nested, '')
  body.push(
    ...cases.map((c) => `case ${c.name}(${c.type})`),
    '/// A shape this build does not know, untouched.',
    'case unknown(JSONValue)',
    '',
    'public init(from decoder: any Decoder) throws {',
    '    let container = try decoder.singleValueContainer()',
    // A guarded branch takes only the values its literals name, so it is tried first: an open branch after it
    // (a union that keeps any tag as `.unknown`) would otherwise take a shape the guarded one knows.
    ...[...cases.filter((c) => c.guard), ...cases.filter((c) => !c.guard)].map(
      (c) =>
        `    if ${c.guard}let value = try? container.decode(${c.type}.self) { self = .${c.name}(value); return }`
    ),
    '    self = .unknown(try container.decode(JSONValue.self))',
    '}',
    '',
    'public func encode(to encoder: any Encoder) throws {',
    '    var container = encoder.singleValueContainer()',
    '    switch self {',
    ...cases.map((c) => `    case .${c.name}(let value): try container.encode(value)`),
    '    case .unknown(let value): try container.encode(value)',
    '    }',
    '}'
  )
  return [`public enum ${name}: Codable, Hashable, Sendable {`, ...indent(body), '}']
}

/** A named definition from the subset as a top-level declaration. */
function declaration(em: Emitter, name: string, schema: JS): Lines {
  const sink: Lines = []
  if (schema.enum) return stringEnum(name, schema.enum)
  if (schema.oneOf)
    return taggedUnion(em, name, schema.oneOf, discriminatorOf(em, schema.oneOf), 'out')
  if (schema.anyOf) {
    const branches = schema.anyOf.filter((b) => b.type !== 'null')
    if (branches.length > 1) return untaggedUnion(em, name, branches, 'out')
  }
  if (schema.type === 'object' && schema.properties)
    return struct(em, name, schema, 'out', em.branchKeys.get(name) ?? null)
  const r = resolve_(em, schema, name, 'out', sink)
  return [...sink, `public typealias ${name} = ${r.type}${r.nullable ? '?' : ''}`]
}

function methodDeclaration(em: Emitter, shape: MethodShape): Lines {
  const name = methodTypeName(shape.method)
  const body: Lines = [`public static let name = ${JSON.stringify(shape.method)}`, '']
  if (!shape.paramsId) body.push('public typealias Params = NoParams')
  else if (shape.paramsId.startsWith(PARAMS))
    body.push(...struct(em, 'Params', em.defs[shape.paramsId], 'in', null))
  else body.push(`public typealias Params = ${named(em, shape.paramsId)}`)
  body.push('')
  const output = em.defs[shape.outputId]
  if (!shape.outputId.startsWith(OUTPUT))
    body.push(`public typealias Output = ${named(em, shape.outputId)}`)
  else if (output.type === 'object' && output.properties)
    body.push(...struct(em, 'Output', output, 'out', null))
  else body.push(...anonymousOutput(em, output))
  return [`public enum ${name}: ContractMethod {`, ...indent(body), '}']
}

/**
 * An anonymous output (a union, an enum, a list or optional of one). A shape
 * declared under the name `Output` is the output itself, with no alias: `typealias
 * Output = Output` does not compile. Wrapped (`Output?`, `[Output]`), the
 * nested shape takes the name `Value` instead.
 */
function anonymousOutput(em: Emitter, output: JS): Lines {
  const sink: Lines = []
  const r = resolve_(em, output, 'Output', 'out', sink)
  const type = `${r.type}${r.nullable ? '?' : ''}`
  if (type === 'Output') return sink
  if (!declares(sink, 'Output')) return [...sink, `public typealias Output = ${type}`]
  const renamed: Lines = []
  const v = resolve_(em, output, 'Value', 'out', renamed)
  return [...renamed, `public typealias Output = ${v.type}${v.nullable ? '?' : ''}`]
}

const declares = (lines: Lines, name: string): boolean =>
  lines.some((l) => new RegExp(`^public (?:struct|enum) ${name}\\b`).test(l))

const HEADER = [
  '// Generated by scripts/gen-swift-contract.ts from src/shared — do not edit.',
  '// Regenerate with `bun run gen:swift`; `bun run check:swift-contract` fails the gate when this is stale.',
  ''
]

export interface GenerateOptions {
  /** where each method's params come from (default: the phone's ClientRequestSchema) */
  methods?: MethodSource
  /** the comment lines that open every file */
  header?: string[]
  /** the body of Contract.swift */
  contract?: string[]
}

export function generate(subset: readonly SubsetEntry[] = SUBSET, options: GenerateOptions = {}): Record<string, string> {
  const met = new Set<string>()
  for (const entry of subset) {
    const key = entry.kind === 'method' ? entry.method : entry.id
    // Two branches that each add a method merge without a conflict, and Swift would hold it twice.
    if (met.has(key)) throw new Error(`gen:swift: ${key} is in the subset twice`)
    met.add(key)
  }
  const { defs, methods } = jsonSchemas(subset, options.methods)
  const em: Emitter = { defs, enumNames: new Map(), branchKeys: new Map(), shadowed: new Set() }
  for (const entry of subset) {
    if (entry.kind === 'type' && defs[entry.id]?.enum)
      em.enumNames.set(enumKey(defs[entry.id].enum!), entry.id)
    if (entry.kind === 'union') {
      for (const branch of defs[entry.id].oneOf ?? [])
        if (branch.$ref) em.branchKeys.set(refName(branch.$ref), entry.discriminator)
    }
  }
  const files: Record<string, Lines> = { 'Enums.swift': [], 'Types.swift': [] }
  const push = (file: string, lines: Lines): void => {
    files[file] ??= []
    if (files[file].length) files[file].push('')
    files[file].push(...lines)
  }
  for (const entry of subset) {
    if (entry.kind === 'type')
      push(
        defs[entry.id].enum ? 'Enums.swift' : 'Types.swift',
        declaration(em, entry.id, defs[entry.id])
      )
    else if (entry.kind === 'union') {
      const file = `${entry.id}.swift`
      for (const branch of defs[entry.id].oneOf ?? [])
        if (branch.$ref)
          push(file, declaration(em, refName(branch.$ref), defs[refName(branch.$ref)]))
      push(file, declaration(em, entry.id, defs[entry.id]))
    }
  }
  // `Methods`, not `Method`: Foundation re-exports the Objective-C runtime, whose `Method` would make the name ambiguous in every client file.
  const methodLines: Lines = [
    '/// One type per request method: its wire name, `Params` and `Output`.',
    'public enum Methods {'
  ]
  em.shadowed = new Set(methods.map((m) => methodTypeName(m.method)))
  for (const shape of methods) methodLines.push(...indent(methodDeclaration(em, shape)), '')
  em.shadowed = new Set()
  methodLines.pop()
  methodLines.push('}')
  files['Methods.swift'] = methodLines
  files['Contract.swift'] = options.contract ?? [
    '/// `hello.contract` of the server this package was generated against (src/shared/capabilities.ts CONTRACT_VERSION).',
    `public let contractVersion: Int = ${CONTRACT_VERSION}`
  ]
  const out: Record<string, string> = {}
  for (const [file, lines] of Object.entries(files)) {
    const needsFoundation = lines.some(
      (l) => l.includes('JSONValue') || l.includes('Decoder') || l.includes('Encoder')
    )
    out[file] = [
      ...(options.header ?? HEADER),
      ...(needsFoundation ? ['import Foundation', ''] : []),
      ...lines,
      ''
    ].join('\n')
  }
  return out
}

// ── files ───────────────────────────────────────────────────────────────

const here = dirname(fileURLToPath(import.meta.url))
export const GENERATED_DIR = resolve(
  here,
  '..',
  'ios',
  'TempCodeContract',
  'Sources',
  'TempCodeContract',
  'Generated'
)

function writeAll(dir: string, files: Record<string, string>): void {
  mkdirSync(dir, { recursive: true })
  for (const name of readdirSync(dir))
    if (name.endsWith('.swift') && !(name in files)) rmSync(join(dir, name))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
}

/**
 * Writes `files` into `dir`, or with `--check` regenerates them into a temp
 * dir and diffs: exit 1 on any difference. `check` and `gen` are the package
 * scripts' names, for the messages.
 */
export function writeOrCheck(dir: string, files: Record<string, string>, names: { check: string; gen: string }): void {
  if (process.argv.includes('--check')) {
    const tmp = mkdtempSync(join(tmpdir(), 'tc-swift-contract-'))
    try {
      writeAll(tmp, files)
      if (!existsSync(dir)) {
        console.error(`${names.check}: ${dir} is missing; run bun run ${names.gen}`)
        process.exit(1)
      }
      const diff = spawnSync('diff', ['-ru', dir, tmp], { encoding: 'utf8' })
      if (diff.status !== 0) {
        console.error(diff.stdout || diff.stderr)
        console.error(`${names.check}: the generated Swift is stale — run bun run ${names.gen} and commit Generated/`)
        process.exit(1)
      }
      console.log(`${names.check}: ${Object.keys(files).length} files match`)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  } else {
    writeAll(dir, files)
    for (const [name, text] of Object.entries(files)) console.log(`${name}: ${text.split('\n').length} lines`)
  }
}

if (import.meta.main) writeOrCheck(GENERATED_DIR, generate(), { check: 'check:swift-contract', gen: 'gen:swift' })
